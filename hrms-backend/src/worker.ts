/**
 * Background worker (SRS 4.1). Runs outbox jobs after their transaction commits, with retry and backoff,
 * plus periodic maintenance. Uses FOR UPDATE SKIP LOCKED so several workers can run safely.
 */
import { Prisma } from '@prisma/client';
import { beat } from './lib/monitor';
import { prisma, withTx } from './lib/prisma';
import { logger } from './lib/logger';
import { audit } from './lib/audit';
import { notify, notifyOnce } from './lib/jobs';
import { localDate, toDate, ymd } from './lib/dates';
import { ledgerMismatches, lockBalance, post } from './modules/leave/ledger';
import { recomputeDay } from './modules/attendance/attendance.service';
import { revokeAllSessions } from './modules/auth/sessions';
import { sendPasswordLink } from './modules/auth/auth.service';
import { removeObject } from './lib/storage';
import { approversNow } from './modules/approvals/approvals.service';
import './modules/leave/leave.service'; // registers approval handlers used by escalation descriptions
import { recoverStaleImports, runImport } from './modules/imports/imports';
import { sendMail } from './lib/mailer';
import { lapseCompOffs } from './modules/workforce/workforce.routes';
import { securityScan } from './lib/monitor';
import { purgeRateLimits } from './lib/rate-store';
import { checklistReminders } from './modules/checklists/checklists';
import { failExport, purgeExports, renderExport } from './modules/platform/exports';
import { certificateReminders } from './modules/talent/talent.routes';
import { breachReminders, enforceRetention } from './modules/privacy/privacy.routes';

const MAX_ATTEMPTS = 5;
/** `final`: the last attempt, after which the job is not retried. */
type Handler = (payload: Record<string, unknown>, run: { final: boolean }) => Promise<void>;

let stopping = false;
let current: { what: string; since: number } | null = null;

/** Notify many people in batches. A retry after a partial run skips those already told. */
async function fanout(userIds: bigint[], n: { type: string; title: string; link: string }, since: Date) {
  const told = new Set((await prisma.notification.findMany({ where: { ...n, createdAt: { gte: since } }, select: { userId: true } })).map((x) => x.userId));
  const todo = userIds.filter((id) => !told.has(id));
  for (let i = 0; i < todo.length; i += 200)
    await prisma.notification.createMany({ data: todo.slice(i, i + 200).map((userId) => ({ userId, ...n })) });
}

const handlers: Record<string, Handler> = {
  /** FR-DLD-006: render a large report export. */
  async 'export.render'(p, { final }) { await renderExport(p, final); },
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
  /** HP-2: password reset and invite emails. The payload names the user and the kind of link, never the link. */
  async 'auth.link'(p) { await sendPasswordLink(BigInt(p.userId as string), p.kind === 'invite' ? 'invite' : 'reset'); },
  /** HP-3: delete stored files after the change that dropped them has committed. */
  async 'files.remove'(p) { for (const key of p.keys as string[]) await removeObject(key); },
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
    await fanout(users.map((u) => u.userId!), { type: 'announcement', title: a.title, link: '/announcements' }, a.createdAt);
  },
  /** FR-ANN-002: ask everyone to acknowledge a new policy version. */
  async 'policy.fanout'(p) {
    const pol = await prisma.policy.findUnique({ where: { id: BigInt(p.policyId as string) } });
    if (!pol) return;
    const users = await prisma.employee.findMany({ where: { deletedAt: null, status: { in: ['active', 'on_notice'] }, userId: { not: null } }, select: { userId: true } });
    await fanout(users.map((u) => u.userId!), { type: 'policy', title: `Please read and acknowledge: ${pol.title} (v${pol.version})`, link: '/announcements' }, pol.createdAt);
  },
  /** FR-ANO-004: alert HR Admins about a new flag. */
  async 'anomaly.alert'(p) {
    const hr = await prisma.userRole.findMany({ where: { role: { name: 'HR Admin' }, user: { isActive: true } }, select: { userId: true } });
    await withTx(async (tx) => {
      for (const u of hr) await notify(tx, u.userId, { type: 'anomaly', title: `Attendance anomaly: ${p.ruleCode}`, link: `/anomalies/${p.anomalyId}`, email: false });
    });
  },
};

/** AS-7: claimed jobs not finished yet (id -> attempt). The heartbeat renews them, so stuckJobs leaves them alone. */
const inHand = new Map<bigint, number>();

export async function runJobs(): Promise<number> {
  const jobs = await prisma.$queryRaw<{ id: bigint; name: string; payload: Record<string, unknown>; attempts: number }[]>`
    UPDATE jobs SET status = 'running', attempts = attempts + 1, run_at = now()
    WHERE id IN (SELECT id FROM jobs WHERE status = 'queued' AND run_at <= now() ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED)
    RETURNING id, name, payload, attempts`;
  for (const j of jobs) inHand.set(j.id, j.attempts);
  for (const j of jobs) {
    // The attempt number fences the row: a worker that lost the job to another one must not write its result.
    const mine = { id: j.id, attempts: j.attempts, status: 'running' as const };
    if (stopping) {
      await prisma.job.updateMany({ where: mine, data: { status: 'queued', attempts: j.attempts - 1 } });
      inHand.delete(j.id);
      continue;
    }
    const final = j.attempts >= MAX_ATTEMPTS;
    current = { what: j.name, since: Date.now() };
    try {
      const h = handlers[j.name];
      if (!h) throw new Error(`no handler for ${j.name}`);
      await h(j.payload, { final });
      await prisma.job.updateMany({ where: mine, data: { status: 'done' } });
    } catch (err) {
      // NFR-PERF-005: exponential backoff.
      await prisma.job.updateMany({ where: mine, data: { status: final ? 'failed' : 'queued', lastError: String((err as Error).message).slice(0, 500), runAt: new Date(Date.now() + 2 ** j.attempts * 30_000) } });
      logger.warn({ jobId: j.id.toString(), name: j.name, attempt: j.attempts, failed: final }, 'job failed');
    } finally {
      inHand.delete(j.id);
      current = null;
    }
  }
  return jobs.length;
}

/** AS-8: delete in batches, so a large backlog cannot exceed the 10 s statement timeout. Table names are literals below. */
async function deleteInBatches(table: 'sessions' | 'password_reset_tokens' | 'notifications' | 'idempotency_keys' | 'jobs', where: Prisma.Sql) {
  const t = Prisma.raw(`"${table}"`);
  while (await prisma.$executeRaw(Prisma.sql`DELETE FROM ${t} WHERE ctid = ANY(ARRAY(SELECT ctid FROM ${t} WHERE ${where} LIMIT 5000))`));
}

/** Periodic, idempotent maintenance. */
export const maintenance: Record<string, () => Promise<void>> = {
  async auditPartitions() {
    await prisma.$executeRaw`SELECT hrms_ensure_audit_partition((date_trunc('month', now()) + make_interval(months => m))::date) FROM generate_series(0, 3) m`;
  },
  async cleanup() {
    const cutoff = new Date(Date.now() - 30 * 86_400_000);
    await deleteInBatches('sessions', Prisma.sql`expires_at < ${cutoff}`);
    await deleteInBatches('password_reset_tokens', Prisma.sql`expires_at < ${cutoff}`);
    await deleteInBatches('notifications', Prisma.sql`read_at < ${new Date(Date.now() - 180 * 86_400_000)}`);
    await deleteInBatches('idempotency_keys', Prisma.sql`created_at < ${new Date(Date.now() - 86_400_000)}`);
    await deleteInBatches('jobs', Prisma.sql`status IN ('done', 'failed') AND created_at < ${cutoff}`);
  },
  /**
   * W-05: a worker that died mid-job leaves it "running". A live worker renews run_at (heartbeat), so after
   * 15 minutes without a renewal the job is abandoned: it goes back to the queue, or to
   * "failed" (dead letter, kept with its last error for review) once it has used its 5 attempts.
   */
  async stuckJobs() {
    const stale = new Date(Date.now() - 15 * 60_000);
    await recoverStaleImports(stale);
    const dead = await prisma.job.updateManyAndReturn({ where: { status: 'running', runAt: { lt: stale }, attempts: { gte: MAX_ATTEMPTS } }, data: { status: 'failed', lastError: 'worker stopped while running (dead letter)' } });
    for (const j of dead) if (j.name === 'export.render') await failExport(j.payload as Record<string, unknown>, 'worker stopped while running');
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
  /** FR-SEP-001: remind manager and HR once, from 15 days before probation ends. A range, so a missed run catches up. */
  async probationReminders() {
    const due = await prisma.employee.findMany({
      where: { probationEndDate: { gte: toDate(ymd(new Date())), lte: toDate(ymd(new Date(Date.now() + 15 * 86_400_000))) }, status: 'active', deletedAt: null },
      select: { firstName: true, employeeCode: true, probationEndDate: true, manager: { select: { userId: true } } },
    });
    const hr = await prisma.userRole.findMany({ where: { role: { name: 'HR Admin' }, user: { isActive: true } }, select: { userId: true } });
    for (const e of due) await withTx(async (tx) => {
      for (const uid of new Set([e.manager?.userId, ...hr.map((h) => h.userId)]))
        await notifyOnce(tx, uid, { type: 'probation', title: `Probation of ${e.firstName} (${e.employeeCode}) ends on ${ymd(e.probationEndDate!)}` }, 30 * 86_400_000);
    });
  },
  /** FR-DOC-004: documents expiring in 30 days → remind the employee and HR once. */
  async documentExpiry() {
    // Every document in the window; each one is marked in its own transaction, so a retry continues where it stopped.
    const soon = await prisma.document.findMany({
      where: { deletedAt: null, reminderAt: null, expiryDate: { lte: new Date(Date.now() + 30 * 86_400_000) } },
      include: { employee: { select: { userId: true, firstName: true, employeeCode: true } } },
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
    let after = 0n;
    for (;;) {
      const page = await prisma.approvalRequest.findMany({ where: { status: 'pending', id: { gt: after } }, include: { flow: { include: { steps: true } } }, orderBy: { id: 'asc' }, take: 200 });
      if (!page.length) return;
      after = page[page.length - 1].id;
      for (const r of page) {
        if (r.lastRemindedAt && r.lastRemindedAt >= r.updatedAt) continue; // this step already had its reminder
        const hours = r.flow?.steps.find((s) => s.level === r.currentLevel)?.escalateAfterH ?? 48;
        if (Date.now() - r.updatedAt.getTime() < hours * HOUR) continue;
        await withTx(async (tx) => {
          // Raw SQL: a Prisma update would also move updated_at, which is when the current step started.
          const claimed = await tx.$executeRaw`UPDATE approval_requests SET last_reminded_at = now()
            WHERE id = ${r.id} AND status = 'pending' AND current_level = ${r.currentLevel} AND (last_reminded_at IS NULL OR last_reminded_at < updated_at)`;
          if (!claimed) return;
          for (const uid of await approversNow(tx, r))
            await notify(tx, uid, { type: 'approval_reminder', title: `Reminder: a ${r.requestType} request is waiting for you`, link: '/approvals' });
        });
      }
    }
  },
};

const HOUR = 3_600_000;
const EVERY_MS: Record<string, number> = {
  auditPartitions: 24 * HOUR, cleanup: 24 * HOUR, ledgerCheck: 24 * HOUR, separations: HOUR,
  probationReminders: 12 * HOUR, approvalReminders: HOUR,
  documentExpiry: 24 * HOUR, compOffExpiry: 24 * HOUR, retention: 24 * HOUR, breachReminders: HOUR, certificateReminders: 12 * HOUR, purgeExports: 6 * HOUR, checklistReminders: 12 * HOUR, securityScan: 5 * 60_000,
  // Twice a day: a 24 h interval slips a little each run and would one day skip a calendar date.
  stuckJobs: 5 * 60_000, attendanceDays: 12 * HOUR, leaveAccrual: 6 * HOUR,
};
const TASK_LEASE = '5 minutes';
const RETRY_MS = 15 * 60_000;

/**
 * AS-7: one worker runs a task per interval. The row in system_heartbeats is both the lock and the last-run time,
 * so two workers do not repeat a task and neither does a restart. A worker that dies mid-task stops renewing the
 * row, and another one takes the task over after the lease.
 */
export async function claimTask(name: string, everyMs: number) {
  return await prisma.$executeRaw`
    INSERT INTO system_heartbeats (component, beat_at, info) VALUES (${`task:${name}`}, now(), '{"state":"running"}')
    ON CONFLICT (component) DO UPDATE SET beat_at = now(), info = COALESCE(system_heartbeats.info, '{}') || '{"state":"running"}'
    WHERE CASE WHEN system_heartbeats.info->>'state' = 'running' THEN system_heartbeats.beat_at < now() - ${TASK_LEASE}::interval
               ELSE system_heartbeats.beat_at < now() - make_interval(secs => ${everyMs / 1000}::float8) END` === 1;
}

/** A failed task is due again after 15 minutes instead of a whole interval. */
export async function finishTask(name: string, everyMs: number, error: string | null) {
  const beatAt = new Date(Date.now() - (error ? Math.max(0, everyMs - RETRY_MS) : 0));
  await prisma.systemHeartbeat.update({ where: { component: `task:${name}` }, data: { beatAt, info: { state: 'done', lastRun: new Date().toISOString(), lastError: error } } });
}

async function runMaintenance() {
  for (const [name, fn] of Object.entries(maintenance)) {
    if (stopping) return;
    if (!await claimTask(name, EVERY_MS[name])) continue;
    current = { what: `task:${name}`, since: Date.now() };
    let error: string | null = null;
    try { await fn(); } catch (err) {
      error = String((err as Error)?.message ?? err).slice(0, 300);
      logger.error({ err, task: name }, 'maintenance failed');
    }
    current = null;
    await finishTask(name, EVERY_MS[name], error);
  }
}

/** Monitoring: runs on its own timer, so a long job does not look like a dead worker; also renews what is in hand. */
export async function heartbeat() {
  if (inHand.size) await prisma.job.updateMany({ where: { status: 'running', OR: [...inHand].map(([id, attempts]) => ({ id, attempts })) }, data: { runAt: new Date() } });
  if (current?.what.startsWith('task:')) await prisma.$executeRaw`UPDATE system_heartbeats SET beat_at = now() WHERE component = ${current.what} AND info->>'state' = 'running'`;
  const rows = await prisma.systemHeartbeat.findMany({ where: { component: { startsWith: 'task:' } } });
  const tasks = Object.fromEntries(rows.map((r) => {
    const info = (r.info ?? {}) as { lastRun?: string; lastError?: string | null };
    return [r.component.slice(5), { lastRun: info.lastRun ?? null, lastError: info.lastError ?? null }];
  }).filter(([name]) => (name as string) in maintenance));
  await beat('worker', { pid: process.pid, tasks, current: current && { what: current.what, since: new Date(current.since).toISOString() } });
}

async function loop() {
  let lastSweep = 0;
  while (!stopping) {
    try {
      const n = await runJobs();
      if (Date.now() - lastSweep > 30_000) { lastSweep = Date.now(); await runMaintenance(); }
      if (!n && !stopping) await new Promise((r) => setTimeout(r, 2000));
    } catch (err) {
      logger.error({ err }, 'worker loop error');
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

// Tests import the functions above without starting the loop.
if (process.env.NODE_ENV !== 'test') {
  process.on('SIGTERM', () => { stopping = true; });
  process.on('SIGINT', () => { stopping = true; });
  const beatSafely = () => void heartbeat().catch((err) => logger.error({ err }, 'heartbeat failed'));
  logger.info('HRMS worker started');
  beatSafely();
  const timer = setInterval(beatSafely, 15_000);
  void loop().finally(async () => { clearInterval(timer); await prisma.$disconnect(); });
}
