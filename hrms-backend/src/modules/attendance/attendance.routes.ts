import { Router } from 'express';
import { z } from 'zod';
import type { AttendanceDay, Prisma } from '@prisma/client';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, reqStr, ymdStr, hhmm } from '../../lib/validate';
import { meta, type AuthContext } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { badRequest, forbidden, notFound, unprocessable } from '../../lib/errors';
import { localDate, toDate, ymd } from '../../lib/dates';
import { cursorQuery, encodeCursor, listPageQuery, pageArgs, pageResult } from '../../lib/pagination';
import { permit } from '../../middleware/core';
import { idempotent } from '../../middleware/idempotency';
import { assertEmployeeInScope, can, employeeScopeWhere } from '../rbac/rbac.service';
import { registerApprovalHandler, startApproval } from '../approvals/approvals.service';
import { evaluateRegularisation } from '../anomaly/anomaly.service';
import * as svc from './attendance.service';

export const attendanceRouter = Router();

async function target(ctx: AuthContext, perm: string, publicId?: string) {
  if (!publicId) { if (!ctx.employeeId) throw notFound('Employee record'); return ctx.employeeId; }
  const e = await prisma.employee.findUnique({ where: { publicId }, select: { id: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(ctx, perm, e.id);
  return e.id;
}

const dayDto = (d: AttendanceDay) => ({
  date: ymd(d.date), status: d.status, firstIn: d.firstIn, lastOut: d.lastOut, workedMinutes: d.workedMinutes,
  lateMinutes: d.lateMinutes, earlyExitMinutes: d.earlyExitMinutes, overtimeMinutes: d.overtimeMinutes, isLocked: d.isLocked, version: d.version,
});

attendanceRouter.post('/attendance/punches', permit('attendance:create'), idempotent, async (req, res) => {
  const b = parse(z.object({
    type: z.enum(['in', 'out']).optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
    deviceId: z.string().min(8).max(200).optional(), source: z.enum(['web', 'mobile']).optional(),
  }).strict().refine((x) => (x.lat === undefined) === (x.lng === undefined), 'lat and lng go together'), req.body ?? {});
  const r = await svc.punch(req.auth!, meta(req), b);
  // Employees never see anomaly flags (FR-ANO-006).
  res.status(201).json({ type: r.event.type, punchedAt: r.event.punchedAt, day: dayDto(r.day) });
});

// FR-ATT-012: monthly calendar for self / team / all per scope.
attendanceRouter.get('/attendance/days', permit('attendance:read'), async (req, res) => {
  const q = parse(z.object({ employeeId: z.string().uuid().optional(), from: ymdStr, to: ymdStr }).strict(), req.query);
  if (q.to < q.from || toDate(q.to).getTime() - toDate(q.from).getTime() > 62 * 86_400_000) throw badRequest('Range must be 0-62 days');
  const employeeId = await target(req.auth!, 'attendance:read', q.employeeId);
  const rows = await prisma.attendanceDay.findMany({ where: { employeeId, date: { gte: toDate(q.from), lte: toDate(q.to) } }, orderBy: { date: 'asc' } });
  res.json({ items: rows.map(dayDto) });
});

/** Team / all view for one date (dashboard "who is in today"). */
attendanceRouter.get('/attendance/daily', permit('attendance:read'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, date: ymdStr, status: z.enum(['present', 'absent', 'half_day', 'on_leave', 'holiday', 'weekly_off', 'on_duty']).optional() }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'attendance:read');
  const where = { date: toDate(q.date), status: q.status, employee: scope };
  const [rows, groups] = await Promise.all([
    prisma.attendanceDay.findMany({ where, include: { employee: { select: { publicId: true, firstName: true, lastName: true, employeeCode: true } } }, orderBy: { employee: { employeeCode: 'asc' } }, ...pageArgs(q) }),
    prisma.attendanceDay.groupBy({ by: ['status'], where, _count: true }),
  ]);
  const items = rows.map((d) => ({ employee: { id: d.employee.publicId, code: d.employee.employeeCode, name: [d.employee.firstName, d.employee.lastName].filter(Boolean).join(' ') }, ...dayDto(d) }));
  // Counts cover every matching row, not only this page.
  res.json({ ...pageResult(items, groups.reduce((n, g) => n + g._count, 0), q), counts: Object.fromEntries(groups.map((g) => [g.status, g._count])) });
});

// FR-DLD-002: keyset pagination over the raw punch log.
attendanceRouter.get('/attendance/events', permit('attendance:read'), async (req, res) => {
  const q = parse(z.object({ employeeId: z.string().uuid().optional(), ...cursorQuery }).strict(), req.query);
  const employeeId = await target(req.auth!, 'attendance:read', q.employeeId);
  const rows = await prisma.attendanceEvent.findMany({
    where: { employeeId, ...(q.cursor ? { id: { lt: BigInt(q.cursor) } } : {}) }, orderBy: { id: 'desc' }, take: q.limit + 1,
    select: { id: true, publicId: true, type: true, punchedAt: true, source: true },
  });
  const more = rows.length > q.limit;
  const items = rows.slice(0, q.limit);
  res.json({ items: items.map((e) => ({ id: e.publicId, type: e.type, punchedAt: e.punchedAt, source: e.source })), nextCursor: more ? encodeCursor(items.at(-1)!.id) : null });
});

attendanceRouter.patch('/attendance/days/:employeeId/:date', permit('attendance:update'), async (req, res) => {
  const p = parse(z.object({ employeeId: z.string().uuid(), date: ymdStr }).strict(), req.params);
  if (!can(req.auth!, 'attendance:update', 'all')) throw forbidden();
  const b = parse(z.object({
    status: z.enum(['present', 'absent', 'half_day', 'on_leave', 'holiday', 'weekly_off', 'on_duty']).optional(),
    firstIn: z.string().datetime({ offset: true }).optional(), lastOut: z.string().datetime({ offset: true }).optional(), reason: reqStr(500, 5),
    version: z.number().int().positive().optional(),
  }).strict(), req.body);
  const employeeId = await target(req.auth!, 'attendance:update', p.employeeId);
  const d = await svc.correctDay(req.auth!, meta(req), employeeId, p.date, { status: b.status, firstIn: b.firstIn ? new Date(b.firstIn) : undefined, lastOut: b.lastOut ? new Date(b.lastOut) : undefined }, b.reason, b.version);
  res.json(dayDto(d));
});

// FR-ATT-013: bulk punches from a biometric device (or its middleware, signed in as an HR service user).
attendanceRouter.post('/attendance/punch-import', permit('attendance:update'), async (req, res) => {
  if (!can(req.auth!, 'attendance:update', 'all')) throw forbidden();
  const b = parse(z.object({
    deviceId: z.string().trim().min(1).max(100),
    punches: z.array(z.object({
      employeeCode: z.string().trim().min(1).max(30),
      at: z.string().datetime({ offset: true }),
      type: z.enum(['in', 'out']).optional(),
    }).strict()).min(1).max(2000),
  }).strict(), req.body);
  const future = b.punches.findIndex((p) => new Date(p.at).getTime() > Date.now() + 5 * 60_000);
  if (future >= 0) throw unprocessable(`Punch ${future} is in the future`, 'FUTURE_PUNCH');
  res.json(await svc.importPunches(req.auth!, meta(req), b.deviceId, b.punches));
});

// FR-ATT-010: lock a payroll period.
attendanceRouter.post('/attendance/lock', permit('attendance:update'), async (req, res) => {
  if (!can(req.auth!, 'attendance:update', 'all')) throw forbidden();
  const b = parse(z.object({ from: ymdStr, to: ymdStr }).strict(), req.body);
  res.json({ locked: await svc.lockPeriod(req.auth!, meta(req), b.from, b.to) });
});

// ---------- regularisation (FR-ATT-008) ----------
attendanceRouter.post('/attendance/regularisations', permit('attendance:create'), idempotent, async (req, res) => {
  const b = parse(z.object({ date: ymdStr, inTime: hhmm.optional(), outTime: hhmm.optional(), reason: reqStr(1000, 5) }).strict()
    .refine((x) => x.inTime || x.outTime, 'inTime or outTime is required'), req.body);
  const employeeId = req.auth!.employeeId;
  if (!employeeId) throw notFound('Employee record');
  const r = await withTx(async (tx) => {
    const emp = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { locationId: true, location: { select: { timeZone: true } } } });
    const tz = emp.location?.timeZone ?? 'Asia/Kolkata';
    if (b.date > localDate(new Date(), tz)) throw badRequest('Cannot regularise a future date');
    const times = await svc.regularisationTimes(tx, employeeId, b.date, tz, b.inTime, b.outTime);
    await svc.checkRegularisationLocks(tx, employeeId, b.date, tz, times.requestedOut);
    const row = await tx.attendanceRegularisation.create({
      data: { employeeId, date: toDate(b.date), reason: b.reason, ...times },
    });
    await startApproval(tx, 'regularisation', employeeId, { regularisationId: row.id });
    await evaluateRegularisation(tx, employeeId, emp.locationId);
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'attendance.regularisation', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json({ id: r.publicId, date: b.date, status: r.status });
});

attendanceRouter.get('/attendance/regularisations', permit('attendance:read'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional() }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'attendance:read');
  const where = { employee: scope, status: q.status };
  const [rows, total] = await Promise.all([
    prisma.attendanceRegularisation.findMany({ where, include: { employee: { select: { publicId: true, firstName: true } } }, orderBy: { id: 'desc' }, ...pageArgs(q) }),
    prisma.attendanceRegularisation.count({ where }),
  ]);
  res.json(pageResult(rows.map((r) => ({ id: r.publicId, employee: { id: r.employee.publicId, name: r.employee.firstName }, date: ymd(r.date), requestedIn: r.requestedIn, requestedOut: r.requestedOut, reason: r.reason, status: r.status })), total, q));
});

registerApprovalHandler('regularisation', {
  permission: 'attendance:approve',
  async describe(a) {
    const r = await prisma.attendanceRegularisation.findUnique({ where: { id: a.regularisationId! }, include: { employee: { select: { firstName: true } } } });
    return { title: `${r?.employee.firstName}: attendance regularisation for ${r ? ymd(r.date) : ''}`, link: '/attendance/regularisations' };
  },
  async onApproved(tx, a, ctx, m) {
    const r = await tx.attendanceRegularisation.findUniqueOrThrow({
      where: { id: a.regularisationId! },
      include: { employee: { select: { userId: true, location: { select: { timeZone: true } } } } },
    });
    const tz = r.employee.location?.timeZone ?? 'Asia/Kolkata';
    await svc.checkRegularisationLocks(tx, r.employeeId, ymd(r.date), tz, r.requestedOut);
    if (r.requestedIn && r.requestedOut && r.requestedOut <= r.requestedIn)
      throw unprocessable('Invalid punch order. Resubmit this correction for the assigned shift.', 'INVALID_PUNCH_ORDER');
    const events: Prisma.AttendanceEventCreateManyInput[] = [];
    if (r.requestedIn) events.push({ employeeId: r.employeeId, punchedAt: r.requestedIn, type: 'in', source: 'web', ip: 'regularisation', deviceHash: `regularisation:${r.publicId}` });
    if (r.requestedOut) events.push({ employeeId: r.employeeId, punchedAt: r.requestedOut, type: 'out', source: 'web', ip: 'regularisation', deviceHash: `regularisation:${r.publicId}` });
    await tx.attendanceEvent.createMany({ data: events });
    await tx.attendanceRegularisation.update({ where: { id: r.id }, data: { status: 'approved' } });
    const day = await svc.recomputeDay(tx, r.employeeId, ymd(r.date));
    await audit(tx, ctx, m, { action: 'apply', module: 'attendance.regularisation', entityId: r.publicId, newValue: { status: day.status, workedMinutes: day.workedMinutes } });
    await notify(tx, r.employee.userId, { type: 'regularisation', title: `Regularisation for ${ymd(r.date)} approved` });
  },
  async onRejected(tx, a, ctx, m, comment) {
    const r = await tx.attendanceRegularisation.update({ where: { id: a.regularisationId! }, data: { status: 'rejected' } });
    await audit(tx, ctx, m, { action: 'reject', module: 'attendance.regularisation', entityId: r.publicId, newValue: { comment } });
    const u = await tx.employee.findUnique({ where: { id: r.employeeId }, select: { userId: true } });
    await notify(tx, u?.userId, { type: 'regularisation', title: `Regularisation for ${ymd(r.date)} rejected` });
  },
});

// ---------- shifts (FR-ATT-003/004) ----------
const shiftBody = z.object({
  name: reqStr(60), startTime: hhmm, endTime: hhmm, breakMinutes: z.number().int().min(0).max(240).default(0),
  graceMinutes: z.number().int().min(0).max(120).default(0), otThresholdMin: z.number().int().min(0).max(480).default(30), crossesMidnight: z.boolean().optional(),
}).strict();
const shiftDto = (s: Prisma.ShiftGetPayload<object>) => ({ id: s.publicId, version: s.version, name: s.name, startTime: s.startTime, endTime: s.endTime, breakMinutes: s.breakMinutes, graceMinutes: s.graceMinutes, otThresholdMin: s.otThresholdMin, crossesMidnight: s.crossesMidnight, isActive: s.isActive });

attendanceRouter.get('/shifts', permit('shifts:read'), async (_req, res) => {
  res.json({ items: (await prisma.shift.findMany({ orderBy: { name: 'asc' } })).map(shiftDto) });
});
attendanceRouter.post('/shifts', permit('shifts:create'), async (req, res) => {
  const b = parse(shiftBody, req.body);
  const s = await withTx(async (tx) => {
    const row = await tx.shift.create({ data: { ...b, crossesMidnight: b.crossesMidnight ?? b.endTime <= b.startTime } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'shifts', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json(shiftDto(s));
});

const assignBody = z.object({ shiftId: z.string().uuid(), effectiveFrom: ymdStr, effectiveTo: ymdStr.optional() }).strict()
  .refine((x) => !x.effectiveTo || x.effectiveTo >= x.effectiveFrom, { message: 'effectiveTo must be on or after effectiveFrom', path: ['effectiveTo'] });
async function assignShift(req: Parameters<Parameters<typeof attendanceRouter.post>[1]>[0], b: { employeeId: string; shiftId: string; effectiveFrom: string; effectiveTo?: string }) {
  return withTx(async (tx) => {
    const [emp, shift] = await Promise.all([tx.employee.findUnique({ where: { publicId: b.employeeId } }), tx.shift.findUnique({ where: { publicId: b.shiftId } })]);
    if (!emp) throw notFound('Employee');
    if (!shift) throw notFound('Shift');
    // Close an open-ended earlier assignment; any remaining overlap is rejected by the exclusion constraint.
    const dayBefore = new Date(toDate(b.effectiveFrom).getTime() - 86_400_000);
    await tx.employeeShift.updateMany({ where: { employeeId: emp.id, effectiveTo: null, effectiveFrom: { lt: toDate(b.effectiveFrom) } }, data: { effectiveTo: dayBefore } });
    const row = await tx.employeeShift.create({ data: { employeeId: emp.id, shiftId: shift.id, effectiveFrom: toDate(b.effectiveFrom), effectiveTo: b.effectiveTo ? toDate(b.effectiveTo) : null } });
    await audit(tx, req.auth!, meta(req), { action: 'assign', module: 'shifts', entityId: row.publicId, newValue: b });
    return row;
  });
}

attendanceRouter.post('/shifts/assignments', permit('shifts:create'), async (req, res) => {
  const b = parse(z.object({ employeeId: z.string().uuid(), shiftId: z.string().uuid(), effectiveFrom: ymdStr, effectiveTo: ymdStr.optional() }).strict()
    .refine((x) => !x.effectiveTo || x.effectiveTo >= x.effectiveFrom, { message: 'effectiveTo must be on or after effectiveFrom', path: ['effectiveTo'] }), req.body);
  const r = await assignShift(req, b);
  res.status(201).json({ id: r.publicId, ...b });
});

/** Same assignment, addressed from the employee: POST /employees/:id/shifts with effective dates. */
attendanceRouter.post('/employees/:id/shifts', permit('shifts:create'), async (req, res) => {
  const { id } = parse(z.object({ id: z.string().uuid() }).strict(), req.params);
  const b = { employeeId: id, ...parse(assignBody, req.body) };
  const r = await assignShift(req, b);
  res.status(201).json({ id: r.publicId, ...b });
});

attendanceRouter.get('/employees/:id/shifts', permit('shifts:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const employeeId = await target(req.auth!, 'shifts:read', id);
  const rows = await prisma.employeeShift.findMany({ where: { employeeId }, include: { shift: true }, orderBy: { effectiveFrom: 'desc' } });
  res.json({ items: rows.map((a) => ({ id: a.publicId, shift: shiftDto(a.shift), effectiveFrom: ymd(a.effectiveFrom), effectiveTo: a.effectiveTo ? ymd(a.effectiveTo) : null })) });
});

