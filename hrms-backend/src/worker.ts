/**
 * Background worker (SRS 4.1). Runs outbox jobs after their transaction commits, with retry and backoff,
 * plus periodic maintenance. Uses FOR UPDATE SKIP LOCKED so several workers can run safely.
 */
import { beat } from './lib/monitor';
import { prisma, withTx } from './lib/prisma';
import { logger } from './lib/logger';
import { audit } from './lib/audit';
import { notify } from './lib/jobs';
import { localDate, toDate, ymd } from './lib/dates';
import { ledgerMismatches, lockBalance, post } from './modules/leave/ledger';
import { recomputeDay } from './modules/attendance/attendance.service';
import { revokeAllSessions } from './modules/auth/sessions';
import { approversNow } from './modules/approvals/approvals.service';
import './modules/leave/leave.service'; // registers approval handlers used by escalation descriptions
import { recoverStaleImports, runImport } from './modules/imports/imports';
import { sendMail } from './lib/mailer';
import { lapseCompOffs } from './modules/workforce/workforce.routes';
import { securityScan } from './lib/monitor';
import { purgeRateLimits } from './lib/rate-store';
import { checklistReminders } from './modules/checklists/checklists';
import { purgeExports, renderExport } from './modules/platform/exports';
import { certificateReminders } from './modules/talent/talent.routes';
import { breachReminders, enforceRetention } from './modules/privacy/privacy.routes';

type Handler = (payload: Record<string, unknown>) => Promise<void>;

const handlers: Record<string, Handler> = {
  /** FR-DLD-006: render a large report export. */
  async 'export.render'(p) { await renderExport(p); },
  /** FR-NOT-002: send through SMTP (lib/mailer). Failures throw so the job is retried by the outbox. */
  async 'email.send'(p) {
    const user = await prisma.user.findUnique({ where: { id: BigInt(p.userId as string) }, select: { email: true, isActive: true } });
    if (!user?.isActive || user.email.endsWith('@invalid.local')) return;
    // N-10: an admin-edited template for this notification type replaces the built-in subject and body.
    const tpl = p.type ? await prisma.notificationTemplate.findUnique({ where: { code: String(p.type) } }) : null;
    const fill = (s: string) => s.replace(/\{\{\s*title\s*\}\}/g, String(p.subject)).replace(/\{\{\s*link\s*\}\}/g, String(p.link ?? ''));
    await sendMail(user.email, tpl ? fill(tpl.subject) : String(p.subject), (p.link as string | null) ?? null, tpl ? fill(tpl.body) : (p.body as string | undefined));
    logger.info({ to: user.email.replace(/^(.).*@/, '$1***@'), subject: p.subject }, 'email sent');
  },
  /** FR-DIM-003: imports run in the background. */
  async 'import.run'(p) {
    await runImport(p.importId as string);
  },
  /** FR-ANN-001: notify the targeted audience in batches. */
  async 'announcement.fanout'(p) {
    const a = await prisma.announcement.findUnique({ where: { id: BigInt(p.announcementId as string) } });
    if (!a) return;
    const users = await prisma.employee.findMany({
      where: { deletedAt: null, status: { in: ['active', 'on_notice'] }, userId: { not: null }, ...(a.departmentIds.length ? { departmentId: { in: a.departmentIds } } : {}) },
      select: { userId: true },
    });
    for (let i = 0; i < users.length; i += 200)
      await prisma.notification.createMany({ data: users.slice(i, i + 200).map((u) => ({ userId: u.userId!, type: 'announcement', title: a.title, link: '/announcements' })) });
  },
  /** FR-ANN-002: ask everyone to acknowledge a new policy version. */
  async 'policy.fanout'(p) {
    const pol = await prisma.policy.findUnique({ where: { id: BigInt(p.policyId as string) } });
    if (!pol) return;
    const users = await prisma.employee.findMany({ where: { deletedAt: null, status: { in: ['active', 'on_notice'] }, userId: { not: null } }, select: { userId: true } });
    for (let i = 0; i < users.length; i += 200)
      await prisma.notification.createMany({ data: users.slice(i, i + 200).map((u) => ({ userId: u.userId!, type: 'policy', title: `Please read and acknowledge: ${pol.title} (v${pol.version})`, link: '/announcements' })) });
  },
  /** FR-ANO-004: alert HR Admins about a new flag. */
  async 'anomaly.alert'(p) {
    const hr = await prisma.userRole.findMany({ where: { role: { name: 'HR Admin' }, user: { isActive: true } }, select: { userId: true } });
    await withTx(async (tx) => {
      for (const u of hr) await notify(tx, u.userId, { type: 'anomaly', title: `Attendance anomaly: ${p.ruleCode}`, link: `/anomalies/${p.anomalyId}`, email: false });
    });
  },
};

async function runJobs(): Promise<number> {
  const jobs = await prisma.$queryRaw<{ id: bigint; name: string; payload: Record<string, unknown>; attempts: number }[]>`
    UPDATE jobs SET status = 'running', attempts = attempts + 1, run_at = now()
    WHERE id IN (SELECT id FROM jobs WHERE status = 'queued' AND run_at <= now() ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED)
    RETURNING id, name, payload, attempts`;
  for (const j of jobs) {
    try {
      const h = handlers[j.name];
      if (!h) throw new Error(`no handler for ${j.name}`);
      await h(j.payload);
      await prisma.job.update({ where: { id: j.id }, data: { status: 'done' } });
    } catch (err) {
      const failed = j.attempts >= 5;
      // NFR-PERF-005: exponential backoff.
      await prisma.job.update({ where: { id: j.id }, data: { status: failed ? 'failed' : 'queued', lastError: String((err as Error).message).slice(0, 500), runAt: new Date(Date.now() + 2 ** j.attempts * 30_000) } });
      logger.warn({ jobId: j.id.toString(), name: j.name, attempt: j.attempts, failed }, 'job failed');
    }
  }
  return jobs.length;
}

/** Periodic, idempotent maintenance. */
const maintenance: Record<string, () => Promise<void>> = {
  async auditPartitions() {
    await prisma.$executeRaw`SELECT hrms_ensure_audit_partition((date_trunc('month', now()) + make_interval(months => m))::date) FROM generate_series(0, 3) m`;
  },
  async cleanup() {
    const cutoff = new Date(Date.now() - 30 * 86_400_000);
    await prisma.session.deleteMany({ where: { expiresAt: { lt: cutoff } } });
    await prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: cutoff } } });
    await prisma.notification.deleteMany({ where: { readAt: { lt: new Date(Date.now() - 180 * 86_400_000) } } });
    await prisma.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 86_400_000) } } });
    await prisma.job.deleteMany({ where: { status: 'done', createdAt: { lt: cutoff } } });
  },
  /**
   * W-05: a worker that died mid-job leaves it "running". After 15 minutes it goes back to the queue, or to
   * "failed" (dead letter, kept with its last error for review) once it has used its 5 attempts.
   */
  async stuckJobs() {
    const stale = new Date(Date.now() - 15 * 60_000);
    await recoverStaleImports(stale);
    await prisma.job.updateMany({ where: { status: 'running', runAt: { lt: stale }, attempts: { gte: 5 } }, data: { status: 'failed', lastError: 'worker stopped while running (dead letter)' } });
    await prisma.job.updateMany({ where: { status: 'running', runAt: { lt: stale } }, data: { status: 'queued', runAt: new Date() } });
  },
  /**
   * W-01: nightly pass of the attendance day builder. Punch-driven rebuilds miss days with no punch at all;
   * this rebuilds yesterday (in each employee's location time zone, D-05) so absences and leave days exist
   * before payroll reads them. Locked days are skipped by recomputeDay itself.
   */
  async attendanceDays() {
    const now = new Date();
    const emps = await prisma.employee.findMany({
      where: { deletedAt: null, status: { in: ['active', 'on_notice'] } },
      select: {
        id: true, joiningDate: true, lastWorkingDate: true, location: { select: { timeZone: true } },
        // NK-7: yesterday's shift may still be running at the nightly check.
        // Fetch recent candidates in bulk for a second pass after overnight shifts end.
        attendanceDays: {
          where: { date: { gte: new Date(now.getTime() - 4 * 86_400_000) }, status: 'present', isLocked: false, firstIn: { not: null } },
          select: { date: true, shift: { select: { crossesMidnight: true, startTime: true, endTime: true } } },
        },
      },
    });
    for (const e of emps) {
      const today = localDate(now, e.location?.timeZone ?? 'Asia/Kolkata');
      const yesterday = ymd(new Date(toDate(today).getTime() - 86_400_000));
      const prior = ymd(new Date(toDate(today).getTime() - 2 * 86_400_000));
      const dates = [yesterday];
      if (e.attendanceDays.some(({ date, shift }) => ymd(date) === prior && shift &&
        (shift.crossesMidnight || shift.endTime <= shift.startTime))) dates.push(prior);
      for (const date of dates) {
        if (date < ymd(e.joiningDate) || (e.lastWorkingDate && date > ymd(e.lastWorkingDate))) continue;
        await withTx((tx) => recomputeDay(tx, e.id, date)).catch((err) => logger.warn({ err: (err as Error).message, employeeId: e.id.toString() }, 'day build failed'));
      }
    }
  },
  /**
   * W-03: monthly accrual for leave types with accrual = monthly (quota / 12 on the 1st of each month).
   * Idempotent: the ledger note carries the month, and a month that already has it is skipped. The joining
   * month is credited by creditOnJoin, so it is skipped here too.
   */
  async leaveAccrual() {
    const ym = ymd(new Date()).slice(0, 7);
    const year = Number(ym.slice(0, 4));
    const note = `monthly accrual ${ym}`;
    const types = await prisma.leaveType.findMany({ where: { isActive: true, isPaid: true, accrual: 'monthly' } });
    if (!types.length) return;
    const emps = await prisma.employee.findMany({ where: { deletedAt: null, status: { in: ['active', 'on_notice'] }, joiningDate: { lt: toDate(`${ym}-01`) } }, select: { id: true } });
    for (const t of types) {
      const days = Number((Number(t.annualQuota) / 12).toFixed(2));
      if (days <= 0) continue;
      for (const e of emps) {
        await withTx(async (tx) => {
          const key = { employeeId: e.id, leaveTypeId: t.id, year };
          await lockBalance(tx, key);
          const done = await tx.leaveLedger.findFirst({ where: { employeeId: e.id, leaveTypeId: t.id, year, note }, select: { id: true } });
          if (!done) await post(tx, key, 'credit', days, { note });
        }).catch((err) => logger.warn({ err: (err as Error).message }, 'accrual failed'));
      }
    }
  },
  /** SRS 11.16: balances must equal ledger sums. */
  async ledgerCheck() {
    const bad = await ledgerMismatches(prisma as never);
    if (bad.length) logger.error({ rows: bad.length }, 'leave balance / ledger mismatch');
  },
  /** FR-SEP-003: disable login after the last working day. */
  async separations() {
    const today = toDate(localDate(new Date(), 'Asia/Kolkata'));
    const leavers = await prisma.employee.findMany({
      where: { lastWorkingDate: { lt: today }, status: { in: ['on_notice', 'inactive', 'terminated'] }, user: { isActive: true } },
      select: { id: true, publicId: true, status: true, userId: true },
    });
    for (const e of leavers) {
      await withTx(async (tx) => {
        await tx.user.update({ where: { id: e.userId! }, data: { isActive: false } });
        await revokeAllSessions(tx, e.userId!);
        if (e.status === 'on_notice') await tx.employee.update({ where: { id: e.id }, data: { status: 'inactive' } });
        await audit(tx, null, null, { action: 'login_disabled', module: 'employees', entityId: e.publicId, newValue: { reason: 'separation' } });
      });
    }
  },
  /** FR-SEP-001: remind manager and HR 15 days before probation ends (once, on that day). */
  async probationReminders() {
    const target = toDate(ymd(new Date(Date.now() + 15 * 86_400_000)));
    const due = await prisma.employee.findMany({ where: { probationEndDate: target, status: 'active' }, select: { firstName: true, employeeCode: true, manager: { select: { userId: true } } } });
    const hr = await prisma.userRole.findMany({ where: { role: { name: 'HR Admin' } }, select: { userId: true } });
    await withTx(async (tx) => {
      for (const e of due)
        for (const uid of [e.manager?.userId, ...hr.map((h) => h.userId)])
          await notify(tx, uid, { type: 'probation', title: `Probation of ${e.firstName} (${e.employeeCode}) ends on ${ymd(target)}` });
    });
  },
  /** FR-DOC-004: documents expiring in 30 days → remind the employee and HR once. */
  async documentExpiry() {
    const soon = await prisma.document.findMany({
      where: { deletedAt: null, reminderAt: null, expiryDate: { lte: new Date(Date.now() + 30 * 86_400_000) } },
      include: { employee: { select: { userId: true, firstName: true, employeeCode: true } } }, take: 500,
    });
    const hr = await prisma.userRole.findMany({ where: { role: { name: 'HR Admin' }, user: { isActive: true } }, select: { userId: true } });
    for (const d of soon) {
      await withTx(async (tx) => {
        const when = d.expiryDate ? ymd(d.expiryDate) : '';
        await notify(tx, d.employee.userId, { type: 'document', title: `Your ${d.type.replace(/_/g, ' ')} expires on ${when}`, link: '/profile' });
        for (const u of hr) await notify(tx, u.userId, { type: 'document', title: `${d.employee.firstName} (${d.employee.employeeCode}): ${d.type.replace(/_/g, ' ')} expires ${when}`, email: false });
        await tx.document.update({ where: { id: d.id }, data: { reminderAt: new Date() } });
      });
    }
  },
  /** FR-OTC-003 */
  async compOffExpiry() {
    const n = await lapseCompOffs();
    if (n) logger.info({ days: n }, 'comp-off lapsed');
  },
  /** NFR-OPS-003: security monitoring over the audit log. */
  async securityScan() { await securityScan(); await purgeRateLimits(); },
  /** FR-LTR-002: checklist tasks due today. */
  async checklistReminders() { await checklistReminders(); },
  /** FR-DLD-006: delete expired export files. */
  async purgeExports() { await purgeExports(); },
  /** FR-LTR-006: certificates expiring in 30 days. */
  async certificateReminders() {
    const r = await certificateReminders();
    if (r.reminded) logger.info(r, 'certificate reminders');
  },
  /** FR-PRV-007: breach notices due within 12 hours or overdue. */
  async breachReminders() {
    const r = await breachReminders();
    if (r.reminded) logger.warn(r, 'breach notices due');
  },
  /** FR-PRV-006 */
  async retention() {
    logger.info(await enforceRetention(), 'retention enforced');
  },
  /** FR-APR-004: remind approvers of requests waiting longer than the step's escalate_after_h. */
  async approvalReminders() {
    const pending = await prisma.approvalRequest.findMany({ where: { status: 'pending' }, include: { flow: { include: { steps: true } } }, take: 500 });
    await withTx(async (tx) => {
      for (const r of pending) {
        const step = r.flow?.steps.find((s) => s.level === r.currentLevel);
        const hours = step?.escalateAfterH ?? 48;
        const age = (Date.now() - r.updatedAt.getTime()) / 3_600_000;
        if (age < hours || age >= hours + 1) continue; // fire once, in the hour after the threshold
        for (const uid of await approversNow(tx, r))
          await notify(tx, uid, { type: 'approval_reminder', title: `Reminder: a ${r.requestType} request is waiting for you`, link: '/approvals' });
      }
    });
  },
};

const lastRun = new Map<string, number>();
const EVERY_MS: Record<string, number> = {
  auditPartitions: 24 * 3_600_000, cleanup: 24 * 3_600_000, ledgerCheck: 24 * 3_600_000, separations: 3_600_000,
  probationReminders: 24 * 3_600_000, approvalReminders: 3_600_000,
  documentExpiry: 24 * 3_600_000, compOffExpiry: 24 * 3_600_000, retention: 24 * 3_600_000, breachReminders: 3_600_000, certificateReminders: 24 * 3_600_000, purgeExports: 6 * 3_600_000, checklistReminders: 24 * 3_600_000, securityScan: 5 * 60_000,
  stuckJobs: 5 * 60_000, attendanceDays: 24 * 3_600_000, leaveAccrual: 6 * 3_600_000,
};

// Monitoring: heartbeat every 15 s with the last result of each maintenance task (lib/monitor.ts).
const taskState: Record<string, { lastRun: string; lastError: string | null }> = {};
let lastBeat = 0;
let stopping = false;
async function loop() {
  while (!stopping) {
    try {
      const n = await runJobs();
      for (const [name, fn] of Object.entries(maintenance)) {
        if (Date.now() - (lastRun.get(name) ?? 0) < EVERY_MS[name]) continue;
        lastRun.set(name, Date.now());
        await fn().then(() => { taskState[name] = { lastRun: new Date().toISOString(), lastError: null }; })
          .catch((err) => { taskState[name] = { lastRun: new Date().toISOString(), lastError: String((err as Error)?.message ?? err).slice(0, 300) }; logger.error({ err, task: name }, 'maintenance failed'); });
      }
      if (Date.now() - lastBeat > 15_000) { lastBeat = Date.now(); await beat('worker', { pid: process.pid, tasks: taskState }).catch((err) => logger.error({ err }, 'heartbeat failed')); }
      if (!n) await new Promise((r) => setTimeout(r, 2000));
    } catch (err) {
      logger.error({ err }, 'worker loop error');
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  await prisma.$disconnect();
}

process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });
logger.info('HRMS worker started');
void loop();
