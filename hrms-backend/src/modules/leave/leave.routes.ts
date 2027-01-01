import { grantRemainders } from './comp-off';
import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { LONG_TX_MS, prisma, withTx, type Tx } from '../../lib/prisma';
import { parse, idParam, reqStr, optStr, ymdStr } from '../../lib/validate';
import { meta, type AuthContext } from '../../lib/context';
import { audit, diff } from '../../lib/audit';
import { notFound, forbidden, conflict, unprocessable } from '../../lib/errors';
import { getSetting } from '../../lib/settings';
import { getPack } from '../../packs/registry';
import { defaultEntity, entityIdOf, packCodeFor, regularRunFor } from '../org/entities';
import { toDate, ymd } from '../../lib/dates';
import { pageArgs, pageQuery, pageResult, listPageQuery } from '../../lib/pagination';
import { idempotent } from '../../middleware/idempotency';
import { permit } from '../../middleware/core';
import { assertEmployeeInScope, employeeScopeWhere, can } from '../rbac/rbac.service';
import * as svc from './leave.service';
import { lockBalance, post } from './ledger';
import { decide } from '../approvals/approvals.service';
import { expectVersion, versionField } from '../../lib/version';

export const leaveRouter = Router();

/** Resolve the target employee: self by default; someone else only within scope. */
async function targetEmployee(ctx: AuthContext, perm: string, publicId?: string): Promise<bigint> {
  if (!publicId) {
    if (!ctx.employeeId) throw notFound('Employee record');
    return ctx.employeeId;
  }
  const e = await prisma.employee.findUnique({ where: { publicId }, select: { id: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(ctx, perm, e.id);
  return e.id;
}

// ---------- leave types (FR-LEV-001) ----------
type LT = Prisma.LeaveTypeGetPayload<object>;
const typeDto = (t: LT) => ({
  id: t.publicId, code: t.code, name: t.name, isPaid: t.isPaid, annualQuota: Number(t.annualQuota), accrual: t.accrual,
  carryForwardLimit: Number(t.carryForwardLimit), encashable: t.encashable, eligibility: t.eligibility, isActive: t.isActive, version: t.version,
});
const typeBody = z.object({
  code: reqStr(10).regex(/^[A-Z0-9]+$/i), name: reqStr(80), isPaid: z.boolean().default(true),
  annualQuota: z.number().min(0).max(365).default(0), accrual: z.enum(['yearly', 'monthly']).default('yearly'),
  carryForwardLimit: z.number().min(0).max(365).default(0), encashable: z.boolean().default(false),
  eligibility: z.object({ gender: z.string().max(20).optional(), allowDuringProbation: z.boolean().optional() }).strict().default({}),
}).strict();

leaveRouter.get('/leave-types', permit('leave_policies:read', 'leave_requests:read'), async (_req, res) => {
  res.json({ items: (await prisma.leaveType.findMany({ orderBy: { code: 'asc' } })).map(typeDto) });
});
leaveRouter.post('/leave-types', permit('leave_policies:create'), async (req, res) => {
  const b = parse(typeBody, req.body);
  const t = await withTx(async (tx) => {
    const row = await tx.leaveType.create({ data: { ...b, code: b.code.toUpperCase() } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'leave.type', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json(typeDto(t));
});
leaveRouter.patch('/leave-types/:id', permit('leave_policies:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { version, ...b } = parse(typeBody.partial().extend({ isActive: z.boolean().optional(), ...versionField }).strict(), req.body);
  const t = await withTx(async (tx) => {
    const before = await tx.leaveType.findUnique({ where: { publicId: id } });
    if (!before) throw notFound('Leave type');
    await expectVersion(tx, 'leave_types', Prisma.sql`id = ${before.id}`, version);
    const row = await tx.leaveType.update({ where: { id: before.id }, data: { ...b, code: b.code?.toUpperCase() } });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'leave.type', entityId: id, ...diff(before, b) });
    return row;
  });
  res.json(typeDto(t));
});

// ---------- balances & ledger (FR-ESS-002) ----------
leaveRouter.get('/leave/balances', permit('leave_requests:read'), async (req, res) => {
  const q = parse(z.object({ employeeId: z.string().uuid().optional(), year: z.coerce.number().int().min(2000).max(2100).default(new Date().getFullYear()) }).strict(), req.query);
  const employeeId = await targetEmployee(req.auth!, 'leave_requests:read', q.employeeId);
  const rows = await prisma.leaveBalance.findMany({
    where: { employeeId, OR: [{ year: q.year }, { year: q.year - 1, leaveType: { code: 'CO' } }] },
    include: { leaveType: true },
  });
  // FR-OTC-003: show eligible opening credit without duplicating it in the ledger.
  const items = rows.filter((b) => b.year === q.year).map((b) => {
    const n = { allocated: Number(b.allocated), used: Number(b.used), pending: Number(b.pending) };
    return { leaveType: { id: b.leaveType.publicId, code: b.leaveType.code, name: b.leaveType.name }, year: b.year, ...n, available: n.allocated - n.used - n.pending };
  });
  const today = ymd(new Date());
  const asOf = today.slice(0, 4) === String(q.year) ? today : `${q.year}-01-01`;
  for (const b of rows.filter((row) => row.leaveType.code === 'CO')) {
    const grants = await grantRemainders(prisma, b, Number(b.allocated) - Number(b.used) - Number(b.pending));
    const free = grants.filter((g) => !g.end || g.end >= asOf).reduce((sum, g) => sum + g.days, 0);
    let item = items.find((x) => x.leaveType.code === 'CO');
    if (!item && free > 0) {
      item = { leaveType: { id: b.leaveType.publicId, code: b.leaveType.code, name: b.leaveType.name }, year: q.year, allocated: 0, used: 0, pending: 0, available: 0 };
      items.push(item);
    }
    if (item) {
      const delta = b.year === q.year ? free - (Number(b.allocated) - Number(b.used) - Number(b.pending)) : free;
      item.available += delta;
      item.allocated += delta;
    }
  }
  res.json({ items });
});

leaveRouter.get('/leave/ledger', permit('leave_requests:read'), async (req, res) => {
  const q = parse(z.object({ employeeId: z.string().uuid().optional(), year: z.coerce.number().int().min(2000).max(2100).default(new Date().getFullYear()) }).strict(), req.query);
  const employeeId = await targetEmployee(req.auth!, 'leave_requests:read', q.employeeId);
  const rows = await prisma.leaveLedger.findMany({ where: { employeeId, year: q.year }, include: { leaveType: { select: { code: true } }, leaveRequest: { select: { publicId: true } } }, orderBy: { id: 'asc' }, take: 1000 });
  res.json({ items: rows.map((l) => ({ at: l.createdAt, leaveType: l.leaveType.code, entryType: l.entryType, days: Number(l.days), leaveRequestId: l.leaveRequest?.publicId ?? null, note: l.note })) });
});

leaveRouter.post('/leave/adjustments', permit('leave_policies:update'), idempotent, async (req, res) => {
  const b = parse(z.object({
    employeeId: z.string().uuid(), leaveTypeId: z.string().uuid(), year: z.number().int().min(2000).max(2100),
    days: z.number().min(-365).max(365).refine((d) => d !== 0 && Number.isInteger(d * 2), 'non-zero, in steps of 0.5'), note: reqStr(300),
  }).strict(), req.body);
  const employeeId = await targetEmployee(req.auth!, 'leave_policies:update', b.employeeId);
  const r = await svc.adjust(req.auth!, meta(req), employeeId, b.leaveTypeId, b.year, b.days, b.note);
  res.json({ allocated: r.allocated, used: r.used, pending: r.pending, available: r.available });
});

async function yearEndPlan(db: Tx | typeof prisma, year: number) {
  const balances = await db.leaveBalance.findMany({
    // NK-9: comp-off follows each grant's own expiry, not the year end.
    where: { year, leaveType: { code: { not: 'CO' } } }, include: { leaveType: true },
    orderBy: [{ employeeId: 'asc' }, { leaveTypeId: 'asc' }],
  });
  return balances.map((x) => {
    const available = Number(x.allocated) - Number(x.used) - Number(x.pending);
    const carry = Math.max(0, Math.min(available, Number(x.leaveType.carryForwardLimit)));
    return { employeeId: x.employeeId, leaveTypeId: x.leaveTypeId, code: x.leaveType.code, available, carry, lapse: Math.max(0, available - carry), pending: Number(x.pending) };
  }).filter((p) => p.available > 0);
}

/** FR-LEV-011: year-end carry-forward and lapse. dryRun (default) returns the preview for review. */
leaveRouter.post('/leave/year-end', permit('leave_policies:update'), async (req, res) => {
  const b = parse(z.object({ year: z.number().int().min(2000).max(2100), dryRun: z.boolean().default(true) }).strict(), req.body);
  // NK-10: a retry must read the balances again, never reuse a pre-transaction preview.
  const plan = b.dryRun ? await yearEndPlan(prisma, b.year) : await withTx(async (tx) => {
    const plan = await yearEndPlan(tx, b.year);
    for (const p of plan) {
      const from = { employeeId: p.employeeId, leaveTypeId: p.leaveTypeId, year: b.year };
      await lockBalance(tx, from);
      if (p.lapse > 0) await post(tx, from, 'lapse', p.lapse, { note: 'year-end lapse', createdBy: req.auth!.userId });
      if (p.carry > 0) {
        await post(tx, from, 'lapse', p.carry, { note: `carried to ${b.year + 1}`, createdBy: req.auth!.userId });
        const to = { ...from, year: b.year + 1 };
        await lockBalance(tx, to);
        await post(tx, to, 'credit', p.carry, { note: `carry-forward from ${b.year}`, createdBy: req.auth!.userId });
      }
    }
    await audit(tx, req.auth!, meta(req), { action: 'year_end', module: 'leave', entityId: String(b.year), newValue: { rows: plan.length } });
    return plan;
  }, { serializable: true, timeoutMs: LONG_TX_MS });
  // D-03: no internal ids in responses. Per-type totals cover every row, not just the first 500 shown.
  const summary = Object.values(plan.reduce<Record<string, { code: string; employees: number; carry: number; lapse: number }>>((m, p) => {
    const x = (m[p.code] ??= { code: p.code, employees: 0, carry: 0, lapse: 0 }); x.employees++; x.carry += p.carry; x.lapse += p.lapse; return m;
  }, {}));
  res.json({ dryRun: b.dryRun, rows: plan.length, summary, items: plan.slice(0, 500).map(({ employeeId: _e, leaveTypeId: _l, ...p }) => p) });
});

// ---------- requests ----------
type LR = Prisma.LeaveRequestGetPayload<{ include: { leaveType: true; employee: { select: { publicId: true; firstName: true; lastName: true; employeeCode: true } } } }>;
const reqInclude = { leaveType: true, employee: { select: { publicId: true, firstName: true, lastName: true, employeeCode: true } } } as const;
const reqDto = (r: LR) => ({
  id: r.publicId, employee: { id: r.employee.publicId, code: r.employee.employeeCode, name: [r.employee.firstName, r.employee.lastName].filter(Boolean).join(' ') },
  leaveType: { id: r.leaveType.publicId, code: r.leaveType.code }, startDate: ymd(r.startDate), endDate: ymd(r.endDate),
  isHalfDay: r.isHalfDay, totalDays: Number(r.totalDays), reason: r.reason, status: r.status, createdAt: r.createdAt, appliedOnBehalf: r.appliedBy !== null,
});

leaveRouter.post('/leave-requests/preview', permit('leave_requests:create'), async (req, res) => {
  const b = parse(z.object({ leaveTypeId: z.string().uuid().optional(), startDate: ymdStr, endDate: ymdStr, isHalfDay: z.boolean().default(false), employeeId: z.string().uuid().optional() }).strict(), req.body);
  const employeeId = await targetEmployee(req.auth!, 'leave_requests:create', b.employeeId);
  res.json(await svc.preview(employeeId, b));
});

leaveRouter.post('/leave-requests', permit('leave_requests:create', 'leave_on_behalf:create'), idempotent, async (req, res) => {
  const b = parse(z.object({
    leaveTypeId: z.string().uuid(), startDate: ymdStr, endDate: ymdStr, isHalfDay: z.boolean().default(false),
    reason: reqStr(1000, 3), employeeId: z.string().uuid().optional(),
  }).strict().refine((x) => x.endDate >= x.startDate, { message: 'endDate must not be before startDate', path: ['endDate'] })
    .refine((x) => !x.isHalfDay || x.startDate === x.endDate, { message: 'half-day only on single-day leave', path: ['isHalfDay'] }), req.body);
  // Own leave needs leave_requests:create. For someone else, leave_on_behalf:create at their scope is enough;
  // otherwise leave_requests:create at their scope (HR) still works.
  let employeeId: bigint;
  if (!b.employeeId || !can(req.auth!, 'leave_on_behalf:create')) {
    if (!can(req.auth!, 'leave_requests:create')) throw forbidden();
    employeeId = await targetEmployee(req.auth!, 'leave_requests:create', b.employeeId);
  } else {
    employeeId = await targetEmployee(req.auth!, 'leave_on_behalf:create', b.employeeId);
  }
  const r = await svc.apply(req.auth!, meta(req), { ...b, employeeId });
  res.status(201).json(reqDto(await prisma.leaveRequest.findUniqueOrThrow({ where: { id: r.id }, include: reqInclude })));
});

leaveRouter.get('/leave-requests', permit('leave_requests:read'), async (req, res) => {
  const q = parse(z.object({
    ...pageQuery, status: z.enum(['pending', 'approved', 'rejected', 'cancel_requested', 'cancelled']).optional(),
    employeeId: z.string().uuid().optional(), from: ymdStr.optional(), to: ymdStr.optional(), mine: z.enum(['true', 'false']).optional(),
  }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'leave_requests:read');
  if (q.employeeId) await targetEmployee(req.auth!, 'leave_requests:read', q.employeeId);
  const where: Prisma.LeaveRequestWhereInput = {
    employee: { AND: [scope, q.employeeId ? { publicId: q.employeeId } : {}, q.mine === 'true' ? { id: req.auth!.employeeId ?? -1n } : {}] },
    status: q.status,
    ...(q.from ? { endDate: { gte: toDate(q.from) } } : {}),
    ...(q.to ? { startDate: { lte: toDate(q.to) } } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.leaveRequest.findMany({ where, include: reqInclude, orderBy: { startDate: q.order }, ...pageArgs(q) }),
    prisma.leaveRequest.count({ where }),
  ]);
  res.json(pageResult(items.map(reqDto), total, q));
});

leaveRouter.get('/leave-requests/:id', permit('leave_requests:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const r = await prisma.leaveRequest.findUnique({ where: { publicId: id }, include: { ...reqInclude, history: { orderBy: { id: 'asc' } } } });
  if (!r) throw notFound('Leave request');
  await assertEmployeeInScope(req.auth!, 'leave_requests:read', r.employeeId);
  res.json({ ...reqDto(r), history: r.history.map((h) => ({ from: h.fromStatus, to: h.toStatus, remarks: h.remarks, at: h.createdAt })) });
});

leaveRouter.post('/leave-requests/:id/cancel', permit('leave_requests:create', 'leave_requests:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ reason: optStr(500) }).strict(), req.body ?? {});
  const r = await svc.cancel(req.auth!, meta(req), id, b.reason);
  res.json(reqDto(await prisma.leaveRequest.findUniqueOrThrow({ where: { id: r.id }, include: reqInclude })));
});

// Convenience wrappers over the approval engine for the SRS sample endpoints.
for (const decision of ['approve', 'reject'] as const) {
  leaveRouter.post(`/leave-requests/:id/${decision}`, permit('leave_requests:approve'), async (req, res) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ comment: optStr(1000) }).strict(), req.body ?? {});
    const lr = await prisma.leaveRequest.findUnique({ where: { publicId: id }, select: { id: true } });
    if (!lr) throw notFound('Leave request');
    const a = await prisma.approvalRequest.findFirst({ where: { leaveRequestId: lr.id, status: 'pending' }, select: { publicId: true } });
    if (!a) throw notFound('Pending approval');
    res.json(await decide(req.auth!, meta(req), a.publicId, decision, b.comment));
  });
}

// FR-LEV-010: team leave calendar.
leaveRouter.get('/leave/calendar', permit('leave_requests:read'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, from: ymdStr, to: ymdStr }).strict(), req.query);
  if (!can(req.auth!, 'leave_requests:read', 'team')) throw forbidden();
  const scope = await employeeScopeWhere(req.auth!, 'leave_requests:read');
  // Pages are people, not requests, so nobody's month is split over two pages.
  const inRange = { status: { in: ['approved', 'pending', 'cancel_requested'] }, startDate: { lte: toDate(q.to) }, endDate: { gte: toDate(q.from) } } satisfies Prisma.LeaveRequestWhereInput;
  const people = { AND: [scope, { leaveRequests: { some: inRange } }] };
  const [page, total] = await Promise.all([
    prisma.employee.findMany({ where: people, select: { id: true }, orderBy: { employeeCode: 'asc' }, ...pageArgs(q) }),
    prisma.employee.count({ where: people }),
  ]);
  const rows = await prisma.leaveRequest.findMany({
    where: { ...inRange, employeeId: { in: page.map((e) => e.id) } }, include: reqInclude, orderBy: [{ employee: { employeeCode: 'asc' } }, { startDate: 'asc' }],
  });
  res.json(pageResult(rows.map(reqDto), total, q));
});

/**
 * N-03: encash unused leave while employed. Only encashable leave types. In one transaction: the days leave
 * the ledger (debit under the balance lock) and an earning adjustment is queued for that month's payroll.
 * The entity's pack prices a day (local wage base); the month must not be finalised yet.
 */
leaveRouter.post('/leave-encashments', permit('leave_policies:update'), idempotent, async (req, res) => {
  const b = parse(z.object({
    employeeId: z.string().uuid(), leaveTypeId: z.string().uuid(), days: z.number().positive().max(365).multipleOf(0.5),
    period: z.string().regex(/^\d{4}-\d{2}$/).optional(), reason: reqStr(500, 3),
  }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const [e, t] = await Promise.all([
      tx.employee.findUnique({ where: { publicId: b.employeeId }, select: { id: true, deletedAt: true, legalEntityId: true, location: { select: { legalEntityId: true } } } }),
      tx.leaveType.findUnique({ where: { publicId: b.leaveTypeId } }),
    ]);
    if (!e || e.deletedAt) throw notFound('Employee');
    if (!t) throw notFound('Leave type');
    await assertEmployeeInScope(req.auth!, 'leave_policies:update', e.id);
    if (!t.encashable) throw unprocessable(`${t.name} is not encashable`, 'NOT_ENCASHABLE');
    const period = b.period ?? ymd(new Date()).slice(0, 7);
    const periodDate = toDate(`${period}-01`);
    const run = await regularRunFor(tx, e.id, periodDate);
    if (run && ['finalised', 'paid'].includes(run.status)) throw conflict('That month is finalised; choose the next month');

    const key = { employeeId: e.id, leaveTypeId: t.id, year: Number(period.slice(0, 4)) };
    const bal = await lockBalance(tx, key);
    if (bal.available < b.days) throw unprocessable(`Only ${bal.available} day(s) available`, 'INSUFFICIENT_BALANCE');

    const structure = await tx.salaryStructure.findFirst({
      where: { employeeId: e.id, effectiveFrom: { lte: periodDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: periodDate } }] },
      orderBy: { effectiveFrom: 'desc' }, include: { lines: { include: { component: true } } },
    });
    if (!structure) throw unprocessable('No salary structure for that month', 'NO_STRUCTURE');
    const ent = await tx.legalEntity.findUnique({ where: { id: entityIdOf(e, (await defaultEntity(tx)).id) } });
    const pack = getPack(packCodeFor(ent!, periodDate));
    const lines = structure.lines.filter(l => l.component.kind === 'earning').map((l) => ({ code: l.component.code, name: l.component.name, monthly: Number(l.monthlyAmount), isTaxable: l.component.isTaxable, sortOrder: l.component.sortOrder, classes: pack.componentClasses(l.component) }));
    const { encashmentDivisor } = await getSetting<{ encashmentDivisor: number }>('payroll.policy');
    const dayRate = pack.encashmentDayRate
      ? await pack.encashmentDayRate(lines, encashmentDivisor)
      : Math.round((lines.filter((l) => l.classes.includes('basic')).reduce((a, l) => a + l.monthly, 0) / encashmentDivisor) * 100) / 100;
    const amount = Math.round(dayRate * b.days * 100) / 100;

    await post(tx, key, 'debit', b.days, { note: `Encashed ${b.days} day(s), paid in ${period}`, createdBy: req.auth!.userId });
    const adj = await tx.payrollAdjustment.create({ data: {
      employeeId: e.id, period: periodDate, code: 'LEAVE_ENC', label: `Leave encashment (${b.days} days ${t.code})`, kind: 'earning',
      amount, isTaxable: true, reason: b.reason, createdBy: req.auth!.userId,
    } });
    await audit(tx, req.auth!, meta(req), { action: 'encash', module: 'leave.encashment', entityId: adj.publicId, newValue: { employeeId: b.employeeId, leaveType: t.code, days: b.days, period, dayRate, amount } });
    return { id: adj.publicId, employeeId: b.employeeId, leaveTypeId: b.leaveTypeId, days: b.days, period, dayRate, amount, currency: ent!.currency };
  });
  res.status(201).json(out);
});
