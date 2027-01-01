import { grantRemainders } from '../leave/comp-off';
import { getSetting } from '../../lib/settings';
import { employeeEntityId, packCodeFor } from '../org/entities';
import { getPack } from '../../packs/registry';
import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { parse, idParam, reqStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import { listPageQuery, pageArgs, pageQuery, pageResult } from '../../lib/pagination';
import { permit } from '../../middleware/core';
import { idempotent } from '../../middleware/idempotency';
import { assertEmployeeInScope, can, employeeScopeWhere } from '../rbac/rbac.service';
import { cancelApproval, registerApprovalHandler, startApproval } from '../approvals/approvals.service';
import { nonWorkingDays } from '../attendance/calendar.service';
import { lockBalance, post } from '../leave/ledger';
import { payoutPeriod } from '../payroll/reimbursement.routes';

/** FR-OTC-001..003 overtime and compensatory off; FR-SEP-001/002 probation outcomes. */
export const workforceRouter = Router();

const empSel = { publicId: true, employeeCode: true, firstName: true, lastName: true } as const;
const empOut = (e: { publicId: string; employeeCode: string; firstName: string; lastName: string | null }) => ({ id: e.publicId, code: e.employeeCode, name: [e.firstName, e.lastName].filter(Boolean).join(' ') });

// Defaults live in lib/settings.ts; the fallback argument is kept only for the type.
async function settingOf<T>(key: string, _fallback: T): Promise<T> {
  return getSetting<T>(key);
}
async function userOf(tx: Tx, employeeId: bigint) {
  return (await tx.employee.findUnique({ where: { id: employeeId }, select: { userId: true } }))?.userId;
}
const listQuery = z.object({ ...pageQuery, status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(), mine: z.enum(['true', 'false']).optional() }).strict();

// ---------------- overtime ----------------
workforceRouter.post('/overtime-requests', permit('overtime:create'), idempotent, async (req, res) => {
  const b = parse(z.object({ date: ymdStr, minutes: z.number().int().min(15).max(960).optional(), reason: reqStr(500, 3) }).strict(), req.body);
  const employeeId = req.auth!.employeeId;
  if (!employeeId) throw notFound('Employee record');
  if (b.date > ymd(new Date())) throw badRequest('Overtime can only be claimed after it is worked');
  const r = await withTx(async (tx) => {
    const day = await tx.attendanceDay.findUnique({ where: { employeeId_date: { employeeId, date: toDate(b.date) } } });
    const computed = day?.overtimeMinutes ?? 0;
    if (!computed) throw badRequest('No overtime recorded for that day (punch out after shift end plus threshold)');
    const minutes = Math.min(b.minutes ?? computed, computed);
    const dup = await tx.overtimeRequest.findUnique({ where: { employeeId_date: { employeeId, date: toDate(b.date) } } });
    if (dup && dup.status !== 'cancelled' && dup.status !== 'rejected') throw conflict('Overtime already claimed for that day');
    const row = dup
      ? await tx.overtimeRequest.update({ where: { id: dup.id }, data: { minutes, reason: b.reason, status: 'pending', approvedMinutes: null } })
      : await tx.overtimeRequest.create({ data: { employeeId, date: toDate(b.date), minutes, reason: b.reason } });
    await startApproval(tx, 'overtime', employeeId, { overtimeId: row.id });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'overtime', entityId: row.publicId, newValue: { date: b.date, minutes } });
    return row;
  });
  res.status(201).json({ id: r.publicId, date: b.date, minutes: r.minutes, status: r.status });
});

workforceRouter.get('/overtime-requests', permit('overtime:read'), async (req, res) => {
  const q = parse(listQuery, req.query);
  const scope = await employeeScopeWhere(req.auth!, 'overtime:read');
  const where: Prisma.OvertimeRequestWhereInput = { status: q.status, employee: { AND: [scope, q.mine === 'true' ? { id: req.auth!.employeeId ?? -1n } : {}] } };
  const [rows, total] = await Promise.all([prisma.overtimeRequest.findMany({ where, include: { employee: { select: empSel } }, orderBy: { date: 'desc' }, ...pageArgs(q) }), prisma.overtimeRequest.count({ where })]);
  res.json(pageResult(rows.map((r) => ({ id: r.publicId, employee: empOut(r.employee), date: ymd(r.date), minutes: r.minutes, approvedMinutes: r.approvedMinutes, reason: r.reason, status: r.status })), total, q));
});

workforceRouter.post('/overtime-requests/:id/cancel', permit('overtime:create'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTx(async (tx) => {
    const r = await tx.overtimeRequest.findUnique({ where: { publicId: id } });
    if (!r || r.employeeId !== req.auth!.employeeId) throw notFound('Request');
    // FR-AUD-001/002: only the transaction that cancels a pending request records the change.
    const changed = await tx.overtimeRequest.updateMany({
      where: { id: r.id, status: 'pending' }, data: { status: 'cancelled' },
    });
    if (!changed.count) throw conflict('Only pending requests can be cancelled');
    await cancelApproval(tx, { overtimeId: r.id });
    await audit(tx, req.auth!, meta(req), {
      action: 'cancel', module: 'overtime', entityId: r.publicId,
      oldValue: { status: 'pending' }, newValue: { status: 'cancelled' },
    });
  });
  res.status(204).end();
});

/** FR-OTC-001 / NK-3: use the wage basis in force when the overtime was worked. */
export async function overtimeAmount(tx: Tx, employeeId: bigint, date: Date, minutes: number) {
  const s = await tx.salaryStructure.findFirst({
    where: { employeeId, effectiveFrom: { lte: date }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }] },
    include: { lines: { include: { component: true } } },
  });
  if (!s) return 0;
  const entity = await tx.legalEntity.findUniqueOrThrow({ where: { id: await employeeEntityId(tx, employeeId) } });
  const pack = getPack(packCodeFor(entity, date));
  const ordinary = s.lines.filter(l => l.component.kind === 'earning' && pack.componentClasses(l.component).includes(pack.overtime.wageClass))
    .reduce((a, l) => a + Number(l.monthlyAmount), 0);
  const policy = await getSetting<{ daysPerMonth: number; hoursPerDay: number; rateMultiplier: number }>(pack.overtime.setting, tx);
  return Math.round((ordinary / policy.daysPerMonth / policy.hoursPerDay) * policy.rateMultiplier * (minutes / 60) * 100) / 100;
}

registerApprovalHandler('overtime', {
  permission: 'overtime:approve',
  async describe(tx, a) {
    const r = await tx.overtimeRequest.findUnique({ where: { id: a.overtimeId! }, include: { employee: { select: { firstName: true } } } });
    return { title: `${r?.employee.firstName}: overtime ${r ? `${Math.floor(r.minutes / 60)}h ${r.minutes % 60}m on ${ymd(r.date)}` : ''}`, link: '/attendance' };
  },
  async onApproved(tx, a, ctx, m) {
    const r0 = await tx.overtimeRequest.findUniqueOrThrow({ where: { id: a.overtimeId! } });
    const r = await tx.overtimeRequest.update({ where: { id: r0.id }, data: { status: 'approved', approvedMinutes: r0.minutes } });
    const mins = r0.minutes;
    const amount = await overtimeAmount(tx, r.employeeId, r.date, mins);
    if (amount > 0) {
      const period = await payoutPeriod(tx, r.employeeId, r.date);
      await tx.payrollAdjustment.create({ data: { employeeId: r.employeeId, period, code: 'OT', label: `Overtime ${ymd(r.date)} (${mins} min)`, kind: 'earning', amount, isTaxable: true, reason: `Overtime ${r.publicId}`, createdBy: ctx.userId } });
    }
    await audit(tx, ctx, m, { action: 'approve', module: 'overtime', entityId: r.publicId, newValue: { minutes: mins, amount } });
    await notify(tx, await userOf(tx, r.employeeId), { type: 'overtime', title: `Overtime on ${ymd(r.date)} approved` });
  },
  async onRejected(tx, a, ctx, m, comment) {
    const r = await tx.overtimeRequest.update({ where: { id: a.overtimeId! }, data: { status: 'rejected' } });
    await audit(tx, ctx, m, { action: 'reject', module: 'overtime', entityId: r.publicId, newValue: { comment } });
    await notify(tx, await userOf(tx, r.employeeId), { type: 'overtime', title: `Overtime on ${ymd(r.date)} rejected` });
  },
});

// ---------------- compensatory off ----------------
workforceRouter.post('/comp-off-requests', permit('overtime:create'), idempotent, async (req, res) => {
  const b = parse(z.object({ workDate: ymdStr, days: z.union([z.literal(0.5), z.literal(1)]).default(1), reason: reqStr(500, 3) }).strict(), req.body);
  const employeeId = req.auth!.employeeId;
  if (!employeeId) throw notFound('Employee record');
  if (b.workDate > ymd(new Date())) throw badRequest('Claim comp-off after working the day');
  const policy = await settingOf('attendance.compOff', { claimWithinDays: 30, expiryDays: 90 });
  if ((Date.now() - toDate(b.workDate).getTime()) / 86_400_000 > policy.claimWithinDays) throw badRequest(`Comp-off must be claimed within ${policy.claimWithinDays} days`);
  const r = await withTx(async (tx) => {
    const off = await nonWorkingDays(tx, employeeId, b.workDate, b.workDate);
    if (!off.size) throw badRequest('That date is a working day; comp-off is only for holidays and weekly offs');
    const day = await tx.attendanceDay.findUnique({ where: { employeeId_date: { employeeId, date: toDate(b.workDate) } } });
    const need = b.days === 1 ? 6 * 60 : 3 * 60;
    if (!day || day.workedMinutes < need) throw badRequest(`Need at least ${need / 60} worked hours on that day`);
    const dup = await tx.compOffRequest.findUnique({ where: { employeeId_workDate: { employeeId, workDate: toDate(b.workDate) } } });
    if (dup && !['cancelled', 'rejected'].includes(dup.status)) throw conflict('Comp-off already claimed for that day');
    const row = dup
      ? await tx.compOffRequest.update({ where: { id: dup.id }, data: { days: b.days, reason: b.reason, status: 'pending' } })
      : await tx.compOffRequest.create({ data: { employeeId, workDate: toDate(b.workDate), days: b.days, reason: b.reason } });
    await startApproval(tx, 'comp_off', employeeId, { compOffId: row.id });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'comp_off', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json({ id: r.publicId, workDate: b.workDate, days: Number(r.days), status: r.status });
});

workforceRouter.get('/comp-off-requests', permit('overtime:read'), async (req, res) => {
  const q = parse(listQuery, req.query);
  const scope = await employeeScopeWhere(req.auth!, 'overtime:read');
  const where: Prisma.CompOffRequestWhereInput = { status: q.status, employee: { AND: [scope, q.mine === 'true' ? { id: req.auth!.employeeId ?? -1n } : {}] } };
  const [rows, total] = await Promise.all([prisma.compOffRequest.findMany({ where, include: { employee: { select: empSel } }, orderBy: { workDate: 'desc' }, ...pageArgs(q) }), prisma.compOffRequest.count({ where })]);
  res.json(pageResult(rows.map((r) => ({ id: r.publicId, employee: empOut(r.employee), workDate: ymd(r.workDate), days: Number(r.days), reason: r.reason, status: r.status, expiresOn: r.expiresOn ? ymd(r.expiresOn) : null, lapsed: !!r.lapsedAt })), total, q));
});

export async function compOffType(tx: Tx) {
  return tx.leaveType.upsert({ where: { code: 'CO' }, create: { code: 'CO', name: 'Compensatory Off', annualQuota: 0, isPaid: true }, update: {} });
}

registerApprovalHandler('comp_off', {
  permission: 'overtime:approve',
  async describe(tx, a) {
    const r = await tx.compOffRequest.findUnique({ where: { id: a.compOffId! }, include: { employee: { select: { firstName: true } } } });
    return { title: `${r?.employee.firstName}: comp-off ${r ? Number(r.days) : ''} day for ${r ? ymd(r.workDate) : ''}`, link: '/attendance' };
  },
  async onApproved(tx, a, ctx, m) {
    const policy = await settingOf('attendance.compOff', { claimWithinDays: 30, expiryDays: 90 });
    const r0 = await tx.compOffRequest.findUniqueOrThrow({ where: { id: a.compOffId! } });
    const expiresOn = toDate(ymd(new Date(r0.workDate.getTime() + policy.expiryDays * 86_400_000)));
    const r = await tx.compOffRequest.update({ where: { id: r0.id }, data: { status: 'approved', expiresOn } });
    const t = await compOffType(tx);
    const k = { employeeId: r.employeeId, leaveTypeId: t.id, year: r.workDate.getUTCFullYear() };
    await lockBalance(tx, k);
    await post(tx, k, 'credit', Number(r.days), { compOffId: r.id, note: `Comp-off for ${ymd(r.workDate)} (expires ${ymd(expiresOn)})`, createdBy: ctx.userId });
    await audit(tx, ctx, m, { action: 'approve', module: 'comp_off', entityId: r.publicId, newValue: { expiresOn: ymd(expiresOn) } });
    await notify(tx, await userOf(tx, r.employeeId), { type: 'comp_off', title: `Comp-off credited; use by ${ymd(expiresOn)}`, link: '/leave' });
  },
  async onRejected(tx, a, ctx, m, comment) {
    const r = await tx.compOffRequest.update({ where: { id: a.compOffId! }, data: { status: 'rejected' } });
    await audit(tx, ctx, m, { action: 'reject', module: 'comp_off', entityId: r.publicId, newValue: { comment } });
    await notify(tx, await userOf(tx, r.employeeId), { type: 'comp_off', title: `Comp-off for ${ymd(r.workDate)} rejected` });
  },
});

/** FR-OTC-003: lapse expired comp-off credits not already used. Called by the worker daily. */
export async function lapseCompOffs(today = new Date()) {
  const due = await prisma.compOffRequest.findMany({ where: { status: 'approved', lapsedAt: null, expiresOn: { lt: toDate(ymd(today)) } }, orderBy: { expiresOn: 'asc' } });
  let lapsed = 0;
  for (const r of due) {
    lapsed += await withTx(async (tx) => {
      const t = await compOffType(tx);
      const k = { employeeId: r.employeeId, leaveTypeId: t.id, year: r.workDate.getUTCFullYear() };
      const bal = await lockBalance(tx, k);
      const grants = await grantRemainders(tx, k, bal.available);
      const amount = grants.find((g) => g.compOffId === r.id)?.days ?? 0;
      const claim = await tx.compOffRequest.updateMany({
        where: { id: r.id, status: 'approved', lapsedAt: null, expiresOn: { lt: toDate(ymd(today)) } },
        data: { lapsedAt: new Date() },
      });
      if (!claim.count) return 0;
      if (amount > 0) await post(tx, k, 'lapse', amount, { compOffId: r.id, note: `Comp-off for ${ymd(r.workDate)} expired` });
      await audit(tx, null, null, { action: 'lapse', module: 'comp_off', entityId: r.publicId, newValue: { days: amount } });
      return amount;
    });
  }
  return lapsed;
}

// ---------------- probation (FR-SEP-002) ----------------
workforceRouter.post('/employees/:id/probation', permit('probation:create'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ outcome: z.enum(['confirm', 'extend', 'end']), newEndDate: ymdStr.optional(), reason: reqStr(1000, 3) }).strict()
    .refine((x) => x.outcome !== 'extend' || !!x.newEndDate, { message: 'newEndDate is required to extend', path: ['newEndDate'] }), req.body);
  const e = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true, probationEndDate: true, status: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'probation:create', e.id);
  if (e.id === req.auth!.employeeId) throw forbidden('You cannot decide your own probation');
  if (!e.probationEndDate || e.status !== 'active') throw conflict('Employee is not on probation');
  if (b.outcome === 'extend' && b.newEndDate! <= ymd(e.probationEndDate)) throw badRequest('New end date must be after the current one');
  const r = await withTx(async (tx) => {
    const open = await tx.probationAction.findFirst({ where: { employeeId: e.id, status: 'pending' } });
    if (open) throw conflict('A probation decision is already waiting for approval');
    const row = await tx.probationAction.create({ data: { employeeId: e.id, outcome: b.outcome, newEndDate: b.newEndDate ? toDate(b.newEndDate) : null, reason: b.reason, createdBy: req.auth!.userId } });
    await startApproval(tx, 'probation', e.id, { probationActionId: row.id });
    await audit(tx, req.auth!, meta(req), { action: 'request', module: 'probation', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json({ id: r.publicId, outcome: r.outcome, status: r.status });
});

workforceRouter.get('/employees/:id/probation', permit('probation:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const e = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'employees:read', e.id);
  const rows = await prisma.probationAction.findMany({ where: { employeeId: e.id }, orderBy: { createdAt: 'desc' } });
  res.json({ items: rows.map((r) => ({ id: r.publicId, outcome: r.outcome, newEndDate: r.newEndDate ? ymd(r.newEndDate) : null, reason: r.reason, status: r.status, createdAt: r.createdAt })) });
});

registerApprovalHandler('probation', {
  permission: 'probation:approve',
  async describe(tx, a) {
    const r = await tx.probationAction.findUnique({ where: { id: a.probationActionId! }, include: { employee: { select: { firstName: true, employeeCode: true } } } });
    return { title: `Probation: ${r?.outcome} ${r?.employee.firstName} (${r?.employee.employeeCode})`, link: '/employees' };
  },
  async onApproved(tx, a, ctx, m) {
    const r = await tx.probationAction.update({ where: { id: a.probationActionId! }, data: { status: 'approved' } });
    const e = await tx.employee.findUniqueOrThrow({ where: { id: r.employeeId } });
    const today = toDate(ymd(new Date()));
    if (r.outcome === 'confirm') {
      await tx.employee.update({ where: { id: e.id }, data: { probationEndDate: null, version: { increment: 1 } } });
      await tx.employmentHistory.create({ data: { employeeId: e.id, field: 'probation', oldValue: e.probationEndDate ? ymd(e.probationEndDate) : null, newValue: 'confirmed', effectiveFrom: today, changedBy: ctx.userId } });
    } else if (r.outcome === 'extend') {
      await tx.employee.update({ where: { id: e.id }, data: { probationEndDate: r.newEndDate, version: { increment: 1 } } });
      await tx.employmentHistory.create({ data: { employeeId: e.id, field: 'probation', oldValue: e.probationEndDate ? ymd(e.probationEndDate) : null, newValue: ymd(r.newEndDate!), effectiveFrom: today, changedBy: ctx.userId } });
    } else {
      const lwd = r.newEndDate ?? e.probationEndDate ?? today;
      await recordExitStatus(tx, e, 'on_notice', lwd);
      await tx.employmentHistory.create({ data: { employeeId: e.id, field: 'status', oldValue: e.status, newValue: 'on_notice (probation ended)', effectiveFrom: lwd, changedBy: ctx.userId } });
    }
    await audit(tx, ctx, m, { action: `probation_${r.outcome}`, module: 'employees', entityId: e.publicId, newValue: { newEndDate: r.newEndDate ? ymd(r.newEndDate) : null } });
    const notifyIds = [e.userId, (await tx.user.findFirst({ where: { id: r.createdBy } }))?.id];
    for (const uid of notifyIds) await notify(tx, uid, { type: 'probation', title: `Probation decision for ${e.firstName}: ${r.outcome}` });
  },
  async onRejected(tx, a, ctx, m, comment) {
    const r = await tx.probationAction.update({ where: { id: a.probationActionId! }, data: { status: 'rejected' } });
    await audit(tx, ctx, m, { action: 'reject', module: 'probation', entityId: r.publicId, newValue: { comment } });
    await notify(tx, r.createdBy, { type: 'probation', title: 'Probation decision was rejected by HR' });
  },
});


// ---------------- resignation (N-02: separation through approvals) ----------------
// HR can still record a separation directly (POST /employees/:id/separation); an employee resigns here and the
// approval chain (manager, then HR) decides. Approval sets the employee on notice with the agreed last working day.
const sepOut = (r: { publicId: string; lastWorkingDate: Date; reason: string; status: string; createdAt: Date }) =>
  ({ id: r.publicId, lastWorkingDate: ymd(r.lastWorkingDate), reason: r.reason, status: r.status, createdAt: r.createdAt });

workforceRouter.post('/me/resignation', idempotent, async (req, res) => {
  const b = parse(z.object({ lastWorkingDate: ymdStr, reason: reqStr(1000) }).strict(), req.body);
  const employeeId = req.auth!.employeeId;
  if (!employeeId) throw forbidden('No employee record');
  if (b.lastWorkingDate < ymd(new Date())) throw badRequest('Last working day cannot be in the past');
  const e = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { status: true } });
  if (e.status !== 'active') throw conflict('Only an active employee can resign');
  const row = await withTx(async (tx) => {
    if (await tx.separationRequest.findFirst({ where: { employeeId, status: 'pending' } })) throw conflict('A resignation is already waiting for approval');
    const r = await tx.separationRequest.create({ data: { employeeId, lastWorkingDate: toDate(b.lastWorkingDate), reason: b.reason, createdBy: req.auth!.userId } });
    await startApproval(tx, 'separation', employeeId, { separationRequestId: r.id });
    await audit(tx, req.auth!, meta(req), { action: 'request', module: 'separation', entityId: r.publicId, newValue: b });
    return r;
  });
  res.status(201).json(sepOut(row));
});

workforceRouter.get('/me/resignation', async (req, res) => {
  const rows = await prisma.separationRequest.findMany({ where: { employeeId: req.auth!.employeeId ?? -1n }, orderBy: { id: 'desc' }, take: 20 });
  res.json({ items: rows.map(sepOut) });
});

workforceRouter.delete('/me/resignation/:id', async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTx(async (tx) => {
    const r = await tx.separationRequest.findUnique({ where: { publicId: id } });
    if (!r || r.employeeId !== req.auth!.employeeId) throw notFound('Resignation');
    if (r.status !== 'pending') throw conflict(`A ${r.status} resignation cannot be withdrawn`);
    await tx.separationRequest.update({ where: { id: r.id }, data: { status: 'cancelled' } });
    await cancelApproval(tx, { separationRequestId: r.id });
    await audit(tx, req.auth!, meta(req), { action: 'withdraw', module: 'separation', entityId: id });
  });
  res.status(204).end();
});

workforceRouter.get('/separation-requests', permit('employees:update'), async (req, res) => {
  if (!can(req.auth!, 'employees:update', 'dept')) throw forbidden(); // HR view; employees use /me/resignation
  const q = parse(z.object({ ...listPageQuery, status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional() }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'employees:update');
  const where = { status: q.status, employee: scope };
  const [rows, total] = await Promise.all([prisma.separationRequest.findMany({
    where, orderBy: { id: 'desc' }, ...pageArgs(q),
    include: { employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true } } },
  }), prisma.separationRequest.count({ where })]);
  res.json(pageResult(rows.map((r) => ({ ...sepOut(r), employee: { id: r.employee.publicId, code: r.employee.employeeCode, name: [r.employee.firstName, r.employee.lastName].filter(Boolean).join(' ') } })), total, q));
});

import { recordExitStatus } from '../employees/employees.service';
import { createChecklist } from '../checklists/checklists';
registerApprovalHandler('separation', {
  permission: 'employees:update',
  async describe(tx, a) {
    const r = await tx.separationRequest.findUnique({ where: { id: a.separationRequestId! }, include: { employee: { select: { firstName: true, employeeCode: true } } } });
    return { title: `Resignation: ${r?.employee.firstName} (${r?.employee.employeeCode}), last day ${r ? ymd(r.lastWorkingDate) : ''}`, link: '/approvals' };
  },
  async onApproved(tx, a, ctx, m) {
    const r = await tx.separationRequest.update({ where: { id: a.separationRequestId! }, data: { status: 'approved' } });
    const e = await tx.employee.findUniqueOrThrow({ where: { id: r.employeeId } });
    await recordExitStatus(tx, e, 'on_notice', r.lastWorkingDate);
    await createChecklist(tx, e.id, 'exit', r.lastWorkingDate); // FR-LTR-002
    await tx.employmentHistory.create({ data: { employeeId: e.id, field: 'status', oldValue: e.status, newValue: 'on_notice (resigned)', effectiveFrom: r.lastWorkingDate, changedBy: ctx.userId } });
    await audit(tx, ctx, m, { action: 'separate', module: 'employees', entityId: e.publicId, oldValue: { status: e.status }, newValue: { status: 'on_notice', lastWorkingDate: ymd(r.lastWorkingDate), via: r.publicId } });
    await notify(tx, e.userId, { type: 'separation', title: `Your resignation is accepted. Last working day ${ymd(r.lastWorkingDate)}` });
  },
  async onRejected(tx, a, ctx, m, comment) {
    const r = await tx.separationRequest.update({ where: { id: a.separationRequestId! }, data: { status: 'rejected' } });
    await audit(tx, ctx, m, { action: 'reject', module: 'separation', entityId: r.publicId, newValue: { comment } });
    const e = await tx.employee.findUniqueOrThrow({ where: { id: r.employeeId }, select: { userId: true } });
    await notify(tx, e.userId, { type: 'separation', title: 'Your resignation was not accepted', link: '/me' });
  },
});
