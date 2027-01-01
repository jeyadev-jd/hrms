import { compOffPlan, settleLeave } from './comp-off';
import { getSetting } from '../../lib/settings';
import type { ApprovalRequest, LeaveRequest, LeaveStatus } from '@prisma/client';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { badRequest, conflict, notFound, unprocessable } from '../../lib/errors';
import { eachDay, localDate, toDate, ymd } from '../../lib/dates';
import type { AuthContext, RequestMeta } from '../../lib/context';
import { registerApprovalHandler, startApproval, cancelApproval } from '../approvals/approvals.service';
import { recomputeDay } from '../attendance/attendance.service';
import { nonWorkingDays } from '../attendance/calendar.service';
import { lockBalance, post } from './ledger';

async function history(tx: Tx, r: LeaveRequest, to: LeaveStatus, by: bigint | null, remarks?: string) {
  await tx.leaveRequestHistory.create({ data: { leaveRequestId: r.id, fromStatus: r.status, toStatus: to, changedBy: by, remarks } });
}

interface LeavePolicy { allowBackdatedDays: number; sandwichRule: boolean; proRataOnJoin: boolean; negativeBalanceDays: number }

/**
 * FR-LEV-004: days that count as leave. Holidays and weekly offs are left out, unless the company turns on the
 * sandwich rule (CR-14), in which case non-working days *between* two leave days count too; leading and trailing
 * ones never do.
 */
function leaveCalendar(range: string[], off: { has(d: string): boolean }, halfDay: boolean, sandwich: boolean) {
  const work = range.filter((d) => !off.has(d));
  if (!work.length) return { totalDays: 0, excluded: [...range], counted: [] as string[] };
  const first = range.indexOf(work[0]), last = range.indexOf(work[work.length - 1]);
  const counted = sandwich ? range.slice(first, last + 1) : work;
  const excluded = range.filter((d) => !counted.includes(d));
  return { totalDays: halfDay ? 0.5 : counted.length, excluded, counted };
}

export function leaveDayCount(...args: Parameters<typeof leaveCalendar>) {
  const { totalDays, excluded } = leaveCalendar(...args);
  return { totalDays, excluded };
}

export async function countLeaveDays(employeeId: bigint, start: string, end: string, halfDay: boolean, db: Tx | typeof prisma = prisma) {
  const off = await nonWorkingDays(db, employeeId, start, end);
  const { sandwichRule } = await getSetting<LeavePolicy>('leave.policy', db);
  return leaveDayCount([...eachDay(start, end)], off, halfDay, sandwichRule).totalDays;
}

/**
 * C-12: what the employee sees before submitting. Read-only: no locks, no writes. Runs the same checks as
 * apply() and reports each failure instead of throwing, so the form can show them all at once.
 */
export async function preview(employeeId: bigint, input: { leaveTypeId?: string; startDate: string; endDate: string; isHalfDay: boolean }) {
  const violations: { code: string; message: string }[] = [];
  const v = (code: string, message: string) => violations.push({ code, message });
  if (input.endDate < input.startDate) v('BAD_RANGE', 'endDate must not be before startDate');
  if (input.isHalfDay && input.startDate !== input.endDate) v('HALF_DAY_RANGE', 'Half-day leave must be a single day');
  if (input.startDate.slice(0, 4) !== input.endDate.slice(0, 4)) v('CROSSES_YEAR', 'Split leave that crosses a year into two requests');
  const { allowBackdatedDays, sandwichRule, negativeBalanceDays } = await getSetting<LeavePolicy>('leave.policy');
  if (input.startDate < ymd(new Date(Date.now() - allowBackdatedDays * 86_400_000))) v('BACKDATED', `Leave can be applied at most ${allowBackdatedDays} days back`);

  const range = input.endDate >= input.startDate ? [...eachDay(input.startDate, input.endDate)] : [];
  const off = range.length ? await nonWorkingDays(prisma, employeeId, input.startDate, input.endDate) : new Set<string>();
  const { totalDays, excluded, counted } = leaveCalendar(range, off, input.isHalfDay, sandwichRule);
  if (range.length && totalDays < 0.5) v('NO_WORKING_DAYS', 'The selected dates are all holidays or weekly offs');

  const overlaps = range.length ? await prisma.leaveRequest.findMany({
    where: { employeeId, status: { in: ['pending', 'approved', 'cancel_requested'] }, startDate: { lte: toDate(input.endDate) }, endDate: { gte: toDate(input.startDate) } },
    select: { publicId: true, startDate: true, endDate: true, status: true, leaveType: { select: { name: true } } },
  }) : [];
  if (overlaps.length) v('OVERLAP', 'You already have leave on some of these dates');

  let balance: { available: number; after: number; isPaid: boolean } | null = null;
  if (input.leaveTypeId) {
    const [type, emp] = await Promise.all([
      prisma.leaveType.findUnique({ where: { publicId: input.leaveTypeId } }),
      prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { gender: true, probationEndDate: true } }),
    ]);
    if (!type || !type.isActive) v('NO_TYPE', 'Leave type not found');
    else {
      const elig = (type.eligibility ?? {}) as { gender?: string; allowDuringProbation?: boolean };
      if (elig.gender && emp.gender?.toLowerCase() !== elig.gender.toLowerCase()) v('NOT_ELIGIBLE', `${type.name} is not available to this employee`);
      if (elig.allowDuringProbation === false && emp.probationEndDate && ymd(emp.probationEndDate) >= input.startDate) v('NOT_ELIGIBLE', `${type.name} is not available during probation`);
      const b = await prisma.leaveBalance.findUnique({ where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId: type.id, year: Number(input.startDate.slice(0, 4)) } } });
      const plan = type.code === 'CO' ? await compOffPlan({ employeeId, leaveTypeId: type.id, year: Number(input.startDate.slice(0, 4)) }, counted, input.isHalfDay) : null;
      const available = plan?.available ?? (b ? Number(b.allocated) - Number(b.used) - Number(b.pending) : 0);
      balance = { available, after: available - totalDays, isPaid: type.isPaid };
      if (plan ? !plan.portions : type.isPaid && available + negativeBalanceDays < totalDays) v('INSUFFICIENT_BALANCE', `Insufficient balance: ${available} available, ${totalDays} requested`);
    }
  }
  return {
    totalDays, excludedDays: excluded, balance,
    overlaps: overlaps.map((o) => ({ id: o.publicId, startDate: ymd(o.startDate), endDate: ymd(o.endDate), status: o.status, leaveType: o.leaveType.name })),
    violations, ok: violations.length === 0,
  };
}

export interface ApplyInput { employeeId: bigint; leaveTypeId: string; startDate: string; endDate: string; isHalfDay: boolean; reason: string }

export async function apply(ctx: AuthContext, m: RequestMeta, input: ApplyInput) {
  if (input.endDate < input.startDate) throw badRequest('endDate must not be before startDate');
  if (input.isHalfDay && input.startDate !== input.endDate) throw badRequest('Half-day leave must be a single day');
  if (input.startDate.slice(0, 4) !== input.endDate.slice(0, 4)) throw badRequest('Split leave that crosses a year into two requests');
  // D3: leave.policy.allowBackdatedDays was declared but never enforced.
  const { allowBackdatedDays, negativeBalanceDays } = await getSetting<LeavePolicy>('leave.policy');
  const earliest = ymd(new Date(Date.now() - allowBackdatedDays * 86_400_000));
  if (input.startDate < earliest) throw badRequest(`Leave can be applied at most ${allowBackdatedDays} days back; ask HR for a correction`);

  return withTx(async (tx) => {
    const [type, emp] = await Promise.all([
      tx.leaveType.findUnique({ where: { publicId: input.leaveTypeId } }),
      tx.employee.findUniqueOrThrow({ where: { id: input.employeeId }, select: { id: true, gender: true, probationEndDate: true, status: true, firstName: true } }),
    ]);
    if (!type || !type.isActive) throw notFound('Leave type');
    if (emp.status === 'inactive' || emp.status === 'terminated') throw unprocessable('Employee is not active');

    const elig = (type.eligibility ?? {}) as { gender?: string; allowDuringProbation?: boolean };
    if (elig.gender && emp.gender?.toLowerCase() !== elig.gender.toLowerCase()) throw unprocessable(`${type.name} is not available to this employee`, 'NOT_ELIGIBLE');
    if (elig.allowDuringProbation === false && emp.probationEndDate && ymd(emp.probationEndDate) >= input.startDate)
      throw unprocessable(`${type.name} is not available during probation`, 'NOT_ELIGIBLE');

    const off = await nonWorkingDays(tx, emp.id, input.startDate, input.endDate);
    const { sandwichRule } = await getSetting<LeavePolicy>('leave.policy', tx);
    const { totalDays: days, counted } = leaveCalendar([...eachDay(input.startDate, input.endDate)], off, input.isHalfDay, sandwichRule);
    if (days < 0.5) throw unprocessable('The selected dates are all holidays or weekly offs', 'NO_WORKING_DAYS');

    const key = { employeeId: emp.id, leaveTypeId: type.id, year: Number(input.startDate.slice(0, 4)) };
    const plan = type.code === 'CO' ? await compOffPlan(key, counted, input.isHalfDay, tx) : null;
    const available = plan?.available ?? (await lockBalance(tx, key)).available;
    if (plan ? !plan.portions : type.isPaid && available + negativeBalanceDays < days)
      throw unprocessable(`Insufficient balance: ${available} available, ${days} requested`, 'INSUFFICIENT_BALANCE');

    // Exclusion constraint rejects overlap with pending/approved leave (FR-LEV-005) -> mapped to 409 OVERLAP.
    const req = await tx.leaveRequest.create({
      data: { employeeId: emp.id, appliedBy: ctx.employeeId === emp.id ? null : ctx.userId, leaveTypeId: type.id, startDate: toDate(input.startDate), endDate: toDate(input.endDate), isHalfDay: input.isHalfDay, totalDays: days, reason: input.reason, status: 'pending' },
    });
    await tx.leaveRequestHistory.create({ data: { leaveRequestId: req.id, fromStatus: null, toStatus: 'pending', changedBy: ctx.userId } });
    if (plan?.portions) {
      for (const part of plan.portions) await post(tx, { ...key, year: part.year }, 'reserve', part.days,
        { compOffId: part.compOffId ?? undefined, leaveRequestId: req.id, createdBy: ctx.userId });
    } else await post(tx, key, 'reserve', days, { leaveRequestId: req.id, createdBy: ctx.userId }); // FR-LEV-006
    await startApproval(tx, 'leave', emp.id, { leaveRequestId: req.id }, days);
    await audit(tx, ctx, m, { action: 'create', module: 'leave', entityId: req.publicId, newValue: { ...input, employeeId: undefined, totalDays: days } });
    return req;
  });
}

const userOf = async (tx: Tx, employeeId: bigint) => (await tx.employee.findUnique({ where: { id: employeeId }, select: { userId: true } }))?.userId;

// FR-LEV-004/007: charging leave under a sandwich policy does not change the work calendar.
async function markAttendance(tx: Tx, r: LeaveRequest) {
  const start = ymd(r.startDate), end = ymd(r.endDate);
  const off = await nonWorkingDays(tx, r.employeeId, start, end);
  const status = r.isHalfDay ? 'half_day' : 'on_leave';
  for (const d of eachDay(start, end)) {
    if (off.has(d)) continue;
    await tx.$executeRaw`
      INSERT INTO attendance_days (employee_id, date, status, leave_request_id, updated_at)
      VALUES (${r.employeeId}, ${toDate(d)}, ${status}::"DayStatus", ${r.id}, now())
      ON CONFLICT (employee_id, date) DO UPDATE
        SET status = EXCLUDED.status, leave_request_id = EXCLUDED.leave_request_id, updated_at = now()
      WHERE NOT attendance_days.is_locked AND attendance_days.status = 'absent'
        AND attendance_days.first_in IS NULL AND attendance_days.last_out IS NULL
        AND attendance_days.worked_minutes = 0`;
  }
}

// FR-LEV-008: remove only this request's empty markers. Never predict a future absence.
async function clearLeaveAttendance(tx: Tx, r: LeaveRequest) {
  const employee = await tx.employee.findUniqueOrThrow({
    where: { id: r.employeeId }, select: { location: { select: { timeZone: true } } },
  });
  const today = toDate(localDate(new Date(), employee.location?.timeZone ?? 'Asia/Kolkata'));
  const where = {
    employeeId: r.employeeId, leaveRequestId: r.id, isLocked: false,
    firstIn: null, lastOut: null, workedMinutes: 0,
  };
  await tx.attendanceDay.deleteMany({ where: { ...where, date: { gte: today } } });
  // A manager may decide after the leave started. Restore completed days from their punch history.
  const past = await tx.attendanceDay.findMany({ where: { ...where, date: { lt: today } }, select: { date: true } });
  for (const day of past) await recomputeDay(tx, r.employeeId, ymd(day.date));
}

registerApprovalHandler('leave', {
  permission: 'leave_requests:approve',
  async describe(tx, a) {
    const r = await tx.leaveRequest.findUnique({ where: { id: a.leaveRequestId! }, include: { employee: { select: { firstName: true, lastName: true } }, leaveType: { select: { code: true } } } });
    const who = r ? [r.employee.firstName, r.employee.lastName].filter(Boolean).join(' ') : 'Employee';
    const what = r?.status === 'cancel_requested' ? 'cancellation' : 'leave';
    return { title: `${who}: ${r?.leaveType.code} ${what} ${r ? `${ymd(r.startDate)} → ${ymd(r.endDate)} (${r.totalDays} d)` : ''}`, link: `/leave/requests/${r?.publicId}` };
  },
  // FR-LEV-007: lock balance, recheck, update, ledger, audit - one transaction (the caller's).
  async onApproved(tx, a: ApprovalRequest, ctx, m) {
    const r = await tx.leaveRequest.findUniqueOrThrow({ where: { id: a.leaveRequestId! }, include: { leaveType: true } });
    if (r.status === 'pending') {
      await settleLeave(tx, r, 'approve', ctx.userId);
      await tx.leaveRequest.update({ where: { id: r.id }, data: { status: 'approved' } });
      await history(tx, r, 'approved', ctx.userId);
      await markAttendance(tx, r);
    } else if (r.status === 'cancel_requested') {
      await settleLeave(tx, r, 'reverse', ctx.userId, 'cancellation');
      await tx.leaveRequest.update({ where: { id: r.id }, data: { status: 'cancelled' } });
      await history(tx, r, 'cancelled', ctx.userId, 'cancellation approved');
      await clearLeaveAttendance(tx, r);
    } else throw conflict('Leave request is not awaiting a decision');
    await audit(tx, ctx, m, { action: 'approve', module: 'leave', entityId: r.publicId, oldValue: { status: r.status }, newValue: { status: r.status === 'pending' ? 'approved' : 'cancelled' } });
    await notify(tx, await userOf(tx, r.employeeId), { type: 'leave_decision', title: `Your ${r.leaveType.code} ${r.status === 'pending' ? 'leave' : 'cancellation'} was approved`, link: `/leave/requests/${r.publicId}` });
  },
  async onRejected(tx, a, ctx, m, comment) {
    const r = await tx.leaveRequest.findUniqueOrThrow({ where: { id: a.leaveRequestId! }, include: { leaveType: true } });
    if (r.status === 'pending') {
      await settleLeave(tx, r, 'release', ctx.userId);
      await tx.leaveRequest.update({ where: { id: r.id }, data: { status: 'rejected' } });
      await history(tx, r, 'rejected', ctx.userId, comment);
    } else if (r.status === 'cancel_requested') {
      await tx.leaveRequest.update({ where: { id: r.id }, data: { status: 'approved' } });
      await history(tx, r, 'approved', ctx.userId, `cancellation rejected${comment ? `: ${comment}` : ''}`);
    } else throw conflict('Leave request is not awaiting a decision');
    await audit(tx, ctx, m, { action: 'reject', module: 'leave', entityId: r.publicId, oldValue: { status: r.status }, newValue: { comment } });
    await notify(tx, await userOf(tx, r.employeeId), { type: 'leave_decision', title: `Your ${r.leaveType.code} request was rejected`, link: `/leave/requests/${r.publicId}` });
  },
});

/** FR-LEV-008: cancel pending leave directly; approved future leave needs approval to cancel. */
export async function cancel(ctx: AuthContext, m: RequestMeta, publicId: string, reason?: string) {
  return withTx(async (tx) => {
    const locked = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM leave_requests WHERE public_id = ${publicId}::uuid FOR UPDATE`;
    if (!locked.length) throw notFound('Leave request');
    const r = await tx.leaveRequest.findUniqueOrThrow({ where: { id: locked[0].id } });
    if (r.employeeId !== ctx.employeeId && !ctx.perms.has('leave_requests:update')) throw notFound('Leave request');

    if (r.status === 'pending') {
      await settleLeave(tx, r, 'release', ctx.userId, 'cancelled');
      await tx.leaveRequest.update({ where: { id: r.id }, data: { status: 'cancelled' } });
      await cancelApproval(tx, { leaveRequestId: r.id });
      await history(tx, r, 'cancelled', ctx.userId, reason);
    } else if (r.status === 'approved') {
      if (ymd(r.startDate) <= ymd(new Date())) throw unprocessable('Only future leave can be cancelled; ask HR for a correction');
      await tx.leaveRequest.update({ where: { id: r.id }, data: { status: 'cancel_requested' } });
      await history(tx, r, 'cancel_requested', ctx.userId, reason);
      await startApproval(tx, 'leave', r.employeeId, { leaveRequestId: r.id }, Number(r.totalDays));
    } else throw conflict(`A ${r.status} request cannot be cancelled`);

    await audit(tx, ctx, m, { action: 'cancel', module: 'leave', entityId: r.publicId, oldValue: { status: r.status }, newValue: { reason } });
    return tx.leaveRequest.findUniqueOrThrow({ where: { id: r.id } });
  });
}

/** HR credit or lapse (opening balances, adjustments). Positive days -> credit, negative -> lapse. */
export async function adjust(ctx: AuthContext, m: RequestMeta, employeeId: bigint, leaveTypeId: string, year: number, days: number, note: string) {
  return withTx(async (tx) => {
    const type = await tx.leaveType.findUnique({ where: { publicId: leaveTypeId } });
    if (!type) throw notFound('Leave type');
    const key = { employeeId, leaveTypeId: type.id, year };
    const before = await lockBalance(tx, key);
    if (days < 0 && before.available < -days) throw unprocessable('Lapse would make the balance negative');
    await post(tx, key, days >= 0 ? 'credit' : 'lapse', Math.abs(days), { note, createdBy: ctx.userId });
    await audit(tx, ctx, m, { action: 'adjust', module: 'leave.balance', entityId: `${employeeId}:${type.code}:${year}`, oldValue: before, newValue: { days, note } });
    return lockBalance(tx, key);
  });
}

/** New joiners: credit yearly quotas pro-rata from the joining date (workflow 8.5). */
export async function creditOnJoin(tx: Tx, employeeId: bigint, joiningDate: string, actor: bigint | null) {
  const year = Number(joiningDate.slice(0, 4));
  const monthsLeft = 12 - Number(joiningDate.slice(5, 7)) + 1;
  const { proRataOnJoin } = await getSetting<LeavePolicy>('leave.policy', tx); // CR-14
  for (const t of await tx.leaveType.findMany({ where: { isActive: true, isPaid: true } })) {
    const quota = Number(t.annualQuota);
    if (!quota) continue;
    const days = t.accrual === 'monthly' ? quota / 12 : proRataOnJoin ? Math.round((quota * monthsLeft) / 12 * 2) / 2 : quota;
    if (days <= 0) continue;
    const key = { employeeId, leaveTypeId: t.id, year };
    await lockBalance(tx, key);
    await post(tx, key, 'credit', Number(days.toFixed(2)), { note: t.accrual === 'monthly' ? 'monthly accrual' : proRataOnJoin ? 'pro-rata on joining' : 'full quota on joining', createdBy: actor });
  }
}
