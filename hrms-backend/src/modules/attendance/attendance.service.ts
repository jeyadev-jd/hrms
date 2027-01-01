import { getSetting } from '../../lib/settings';
import type { AttendanceEvent, DayStatus, Shift } from '@prisma/client';
import { LONG_TX_MS, prisma, withTx, type Tx } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { sha256 } from '../../lib/crypto';
import { notFound, unprocessable } from '../../lib/errors';
import { distanceM, localDate, minutesBetween, toDate, ymd, zonedInstant } from '../../lib/dates';
import type { AuthContext, RequestMeta } from '../../lib/context';
import { nonWorkingDays, shiftOn } from './calendar.service';
import { evaluatePunch } from '../anomaly/anomaly.service';
import { expectVersion } from '../../lib/version';
import { Prisma } from '@prisma/client';

// JD-5 / FR-ATT-010: track only days this run actually acquired. Manual
// locks (including legacy rows with no owner) are never released by payroll.
export async function lockRunDays(tx: Tx, ctx: AuthContext, m: RequestMeta, runId: bigint, from: string, to: string, employeeIds: bigint[]) {
  const where = { date: { gte: toDate(from), lte: toDate(to) }, employeeId: { in: employeeIds } };
  const acquired = await tx.attendanceDay.updateManyAndReturn({
    where: { ...where, isLocked: false }, data: { isLocked: true, payrollLockId: runId }, select: { id: true },
  });
  // An entity move or a changed cut-off may overlap an earlier window.
  // A review must not rely on another editable run's reversible lock.
  const overlap = await tx.attendanceDay.findFirst({
    where: { ...where, payrollLockId: { not: runId }, payrollLock: { status: { in: ['processing', 'review'] } } }, select: { id: true },
  });
  if (overlap) throw unprocessable('Another payroll run has locked this attendance window', 'LOCKED');
  await audit(tx, ctx, m, { action: 'lock', module: 'attendance', entityId: `${from}..${to}`, newValue: { rows: acquired.length, employees: employeeIds.length, runId: String(runId) } });
  return acquired.map(day => day.id);
}

export async function releaseRunDays(tx: Tx, runId: bigint, acquired?: bigint[]) {
  if (!acquired) {
    const result = await tx.attendanceDay.updateMany({
      where: { payrollLockId: runId }, data: { isLocked: false, payrollLockId: null },
    });
    return result.count;
  }
  // A failed re-process must retain every day held by the prior review.
  return tx.$executeRaw`UPDATE attendance_days SET is_locked = FALSE, payroll_lock_id = NULL, updated_at = now()
    WHERE payroll_lock_id = ${runId} AND id = ANY(${acquired}::bigint[])`;
}

function nextDate(date: string) {
  const day = toDate(date);
  day.setUTCDate(day.getUTCDate() + 1);
  return ymd(day);
}

function shiftWindow(shift: Shift, date: string, tz: string) {
  const start = zonedInstant(date, shift.startTime, tz);
  const endDate = shift.crossesMidnight || shift.endTime <= shift.startTime ? nextDate(date) : date;
  const end = zonedInstant(endDate, shift.endTime, tz); // FR-ATT-003 night shifts
  const scheduled = minutesBetween(start, end) - shift.breakMinutes;
  return { start, end, scheduled };
}

type PunchTime = Pick<AttendanceEvent, 'type' | 'punchedAt'>;

// FR-ATT-003: a checkout follows its preceding check-in across local midnight.
function attendanceAnchor(punch: PunchTime, previous: PunchTime | null) {
  return punch.type === 'out' && previous?.type === 'in' ? previous.punchedAt : punch.punchedAt;
}

/** Pair punches in order; an 'in' followed by an 'out' counts as worked time (FR-ATT-002). */
export function workedFromPunches(events: PunchTime[]) {
  let worked = 0;
  let openIn: Date | null = null;
  for (const e of events) {
    if (e.type === 'in') openIn ??= e.punchedAt;
    else if (openIn) { worked += minutesBetween(openIn, e.punchedAt); openIn = null; }
  }
  const ins = events.filter((e) => e.type === 'in');
  const outs = events.filter((e) => e.type === 'out');
  return { worked, firstIn: ins[0]?.punchedAt ?? null, lastOut: outs.at(-1)?.punchedAt ?? null, open: openIn !== null };
}

/** FR-ATT-005/006: recalculate one employee-day from the punch log against the assigned shift. */
export async function recomputeDay(tx: Tx, employeeId: bigint, date: string) {
  const emp = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { location: { select: { timeZone: true } } } });
  const tz = emp.location?.timeZone ?? 'Asia/Kolkata';
  const existing = await tx.attendanceDay.findUnique({ where: { employeeId_date: { employeeId, date: toDate(date) } } });
  if (existing?.isLocked) return existing;

  const shift = await shiftOn(tx, employeeId, date);
  const win = shift ? shiftWindow(shift, date, tz) : null;
  const from = zonedInstant(date, '00:00', tz);
  const midnight = zonedInstant(nextDate(date), '00:00', tz);
  // FR-ATT-002: include all check-ins on the local date plus any overnight checkout.
  const to = win ? new Date(Math.max(midnight.getTime(), win.end.getTime() + 8 * 3_600_000)) : midnight;
  const candidates = await tx.attendanceEvent.findMany({
    where: { employeeId, punchedAt: { gte: from, lt: to } },
    orderBy: [{ punchedAt: 'asc' }, { id: 'asc' }],
    select: { type: true, punchedAt: true },
  });
  const previous = candidates[0]?.type === 'out' ? await tx.attendanceEvent.findFirst({
    where: { employeeId, punchedAt: { lt: from } },
    orderBy: [{ punchedAt: 'desc' }, { id: 'desc' }],
    select: { type: true, punchedAt: true },
  }) : null;
  const events = candidates.filter((event, index) => {
    const anchor = attendanceAnchor(event, index === 0 ? previous : candidates[index - 1]);
    return anchor >= from && anchor < midnight;
  });

  const p = workedFromPunches(events);
  const worked = Math.max(0, p.worked - (win && p.worked > 5 * 60 ? shift!.breakMinutes : 0));
  const late = win && p.firstIn ? Math.max(0, minutesBetween(win.start, p.firstIn) > shift!.graceMinutes ? minutesBetween(win.start, p.firstIn) : 0) : 0;
  const early = win && p.lastOut && !p.open ? Math.max(0, minutesBetween(p.lastOut, win.end)) : 0;
  const extra = win ? worked - win.scheduled : 0;
  const overtime = win && extra >= shift!.otThresholdMin ? extra : 0; // FR-OTC-001 (approval before payroll)

  const off = (await nonWorkingDays(tx, employeeId, date, date)).get(date);
  const onLeave = await tx.leaveRequest.findFirst({ where: { employeeId, status: { in: ['approved', 'cancel_requested'] }, startDate: { lte: toDate(date) }, endDate: { gte: toDate(date) } }, select: { id: true, isHalfDay: true } });
  const scheduled = win?.scheduled ?? 8 * 60;
  // D3: thresholds come from the declared attendance.policy setting (defaults 0.75 / 0.4).
  const { presentRatio: PRESENT_RATIO, halfDayRatio: HALF_RATIO } = await getSetting<{ presentRatio: number; halfDayRatio: number }>('attendance.policy', tx);
  let status: DayStatus;
  // NK-7 / FR-ATT-006: an open punch is provisional until local shift end.
  // After that only paired minutes count, including earlier completed intervals.
  const live = p.open && Date.now() < (win?.end ?? midnight).getTime();
  if (live || (worked > 0 && worked >= scheduled * PRESENT_RATIO)) status = 'present';
  else if (worked > 0 && worked >= scheduled * HALF_RATIO) status = 'half_day';
  else if (off) status = off;
  else if (onLeave && !events.length && !existing?.leaveRequestId &&
    (existing?.status === 'half_day' || existing?.status === 'on_duty')) return existing;
  else if (onLeave) status = onLeave.isHalfDay ? 'half_day' : 'on_leave';
  else status = events.length && !p.open ? 'half_day' : 'absent';

  // FR-LEV-008: a worked day must never be deleted by a later cancellation.
  const leaveRequestId = !events.length && !off && onLeave ? onLeave.id : null;
  const data = { leaveRequestId, shiftId: shift?.id ?? null, firstIn: p.firstIn, lastOut: p.lastOut, workedMinutes: worked, lateMinutes: late, earlyExitMinutes: early, overtimeMinutes: overtime, status };
  return tx.attendanceDay.upsert({ where: { employeeId_date: { employeeId, date: toDate(date) } }, create: { employeeId, date: toDate(date), ...data }, update: data });
}

export interface PunchInput { type?: 'in' | 'out'; lat?: number; lng?: number; deviceId?: string; source?: 'web' | 'mobile' }

/** FR-ATT-001 + workflow 8.3: store punch, recompute day, run anomaly rules - one transaction. */
export async function punch(ctx: AuthContext, m: RequestMeta, input: PunchInput) {
  if (!ctx.employeeId) throw notFound('Employee record');
  const employeeId = ctx.employeeId;
  return withTx(async (tx) => {
    const emp = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { status: true, geoConsent: true, location: true } });
    if (emp.status === 'inactive' || emp.status === 'terminated') throw unprocessable('Employee is not active');
    const now = new Date();
    const tz = emp.location?.timeZone ?? 'Asia/Kolkata';

    // Geo only with consent (FR-PRV-001). Outside fence: flag, or block when configured (FR-ATT-011).
    const hasGeo = emp.geoConsent && input.lat !== undefined && input.lng !== undefined;
    const loc = emp.location;
    let outsideM: number | null = null;
    if (hasGeo && loc?.geoLat != null && loc.geoRadiusM) {
      const d = distanceM(input.lat!, input.lng!, Number(loc.geoLat), Number(loc.geoLng));
      if (d > loc.geoRadiusM) outsideM = Math.round(d);
    }
    if (outsideM !== null && loc?.geoBlock) throw unprocessable(`You are ${outsideM} m from ${loc.name}; check-in outside the office is not allowed`, 'OUTSIDE_GEOFENCE');

    const last = await tx.attendanceEvent.findFirst({ where: { employeeId }, orderBy: [{ punchedAt: 'desc' }, { id: 'desc' }] });
    const type = input.type ?? (last && last.type === 'in' && now.getTime() - last.punchedAt.getTime() < 20 * 3_600_000 ? 'out' : 'in');
    const event = await tx.attendanceEvent.create({
      data: {
        employeeId, punchedAt: now, type, source: input.source ?? 'web', ip: m.ip,
        deviceHash: input.deviceId ? sha256(input.deviceId) : null,
        geoLat: hasGeo ? input.lat : null, geoLng: hasGeo ? input.lng : null,
      },
    });
    const dayOfShift = localDate(attendanceAnchor(event, last), tz);
    const day = await recomputeDay(tx, employeeId, dayOfShift);
    const flags = await evaluatePunch(tx, event, last, { locationId: loc?.id ?? null, outsideM, timeZone: tz });
    await audit(tx, ctx, m, { action: `punch_${type}`, module: 'attendance', entityId: event.id, newValue: { type, source: event.source, geo: hasGeo, flags } });
    return { event, day, flags };
  });
}

/** FR-ATT-010 / NK-1: use the same entity and cutoff rules as the insert trigger. */
export async function periodLocked(tx: Tx, date: string, employeeId: bigint) {
  const [row] = await tx.$queryRaw<{ locked: boolean }[]>`
    SELECT hrms_attendance_locked(${employeeId}::bigint, ${date}::date) AS locked`;
  return row.locked;
}

// FR-ATT-003/008: the request date identifies the shift, not necessarily the checkout date.
export async function regularisationTimes(tx: Tx, employeeId: bigint, date: string, tz: string, inTime?: string, outTime?: string) {
  const requestedIn = inTime ? zonedInstant(date, inTime, tz) : null;
  let requestedOut = outTime ? zonedInstant(date, outTime, tz) : null;
  if (outTime && requestedOut) {
    const shift = await shiftOn(tx, employeeId, date);
    const overnight = shift && (shift.crossesMidnight || shift.endTime <= shift.startTime);
    const day = requestedIn ? null : await tx.attendanceDay.findUnique({
      where: { employeeId_date: { employeeId, date: toDate(date) } }, select: { firstIn: true },
    });
    const start = requestedIn ?? day?.firstIn;
    if (overnight && (start ? requestedOut < start : outTime < shift.startTime))
      requestedOut = zonedInstant(nextDate(date), outTime, tz);
    if (start && requestedOut <= start)
      throw unprocessable('Checkout must follow check-in for the assigned shift', 'INVALID_PUNCH_ORDER');
  }
  return { requestedIn, requestedOut };
}

// FR-ATT-010: payroll may have closed since submission. Hold existing day rows until commit.
export async function checkRegularisationLocks(tx: Tx, employeeId: bigint, date: string, tz: string, requestedOut: Date | null) {
  const dates = new Set([date]);
  if (requestedOut) dates.add(localDate(requestedOut, tz));
  for (const d of [...dates].sort()) {
    const [day] = await tx.$queryRaw<{ is_locked: boolean }[]>`
      SELECT is_locked FROM attendance_days WHERE employee_id = ${employeeId} AND date = ${toDate(d)}::date FOR UPDATE`;
    if (day?.is_locked || await periodLocked(tx, d, employeeId))
      throw unprocessable('Attendance for this date is locked', 'LOCKED');
  }
}

/** FR-ATT-009: HR manual correction with reason, audited old -> new. */
export async function correctDay(ctx: AuthContext, m: RequestMeta, employeeId: bigint, date: string, patch: { status?: DayStatus; firstIn?: Date; lastOut?: Date }, reason: string, version?: number) {
  return withTx(async (tx) => {
    // D-07: lock the day row and compare versions before correcting it.
    const current = await expectVersion(tx, 'attendance_days', Prisma.sql`employee_id = ${employeeId} AND date = ${toDate(date)}::date`, version);
    const before = await tx.attendanceDay.findUnique({ where: { employeeId_date: { employeeId, date: toDate(date) } } });
    if (before?.isLocked || (await periodLocked(tx, date, employeeId))) throw unprocessable('Attendance for this period is locked', 'LOCKED');
    const worked = patch.firstIn && patch.lastOut ? minutesBetween(patch.firstIn, patch.lastOut) : undefined;
    const data = { ...patch, leaveRequestId: null, ...(worked !== undefined ? { workedMinutes: Math.max(0, worked) } : {}) };
    const row = current !== null && before
      ? await tx.attendanceDay.update({ where: { id: before.id }, data })
      : await tx.attendanceDay.create({ data: { employeeId, date: toDate(date), status: 'absent', ...data } });
    await audit(tx, ctx, m, { action: 'correct', module: 'attendance', entityId: `${employeeId}:${date}`, oldValue: before, newValue: { ...data, reason } });
    return row;
  });
}

/** Locks the period's attendance; with employeeIds, only for those people (one legal entity's run). */
export async function lockPeriod(ctx: AuthContext, m: RequestMeta, from: string, to: string, employeeIds?: bigint[]) {
  return withTx(async (tx) => {
    const r = await tx.attendanceDay.updateMany({ where: { date: { gte: toDate(from), lte: toDate(to) }, isLocked: false, ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) }, data: { isLocked: true } });
    await audit(tx, ctx, m, { action: 'lock', module: 'attendance', entityId: `${from}..${to}`, newValue: { rows: r.count, employees: employeeIds?.length ?? 'all' } });
    return r.count;
  });
}

export { prisma };

export interface DevicePunch { employeeCode: string; at: string; type?: 'in' | 'out' }
/**
 * FR-ATT-013: punches from a biometric device or its middleware, in bulk. Each punch is stored as a 'device'
 * event; a repeat of the same employee + second is skipped, so a device may resend safely. Unknown codes and
 * punches on locked days are reported, not stored. Affected days are recomputed like a web punch.
 */
export async function importPunches(ctx: AuthContext, m: RequestMeta, deviceId: string, punches: DevicePunch[]) {
  const codes = [...new Set(punches.map((p) => p.employeeCode))];
  const emps = await prisma.employee.findMany({ where: { employeeCode: { in: codes }, deletedAt: null }, select: { id: true, employeeCode: true, status: true, location: { select: { timeZone: true } } } });
  const byCode = new Map(emps.map((e) => [e.employeeCode, e]));
  const rejected: { index: number; employeeCode: string; reason: string }[] = [];
  let stored = 0, duplicates = 0;
  const deviceHash = sha256(deviceId);
  await withTx(async (tx) => {
    const days = new Map<string, { employeeId: bigint; date: string }>();
    const ordered = punches.map((p, index) => ({ ...p, index, when: new Date(p.at) })).sort((a, b) => a.when.getTime() - b.when.getTime());
    for (const p of ordered) {
      const e = byCode.get(p.employeeCode);
      if (!e) { rejected.push({ index: p.index, employeeCode: p.employeeCode, reason: 'UNKNOWN_EMPLOYEE' }); continue; }
      if (e.status === 'inactive' || e.status === 'terminated') { rejected.push({ index: p.index, employeeCode: p.employeeCode, reason: 'NOT_ACTIVE' }); continue; }
      const tz = e.location?.timeZone ?? 'Asia/Kolkata';
      const sec = new Date(Math.floor(p.when.getTime() / 1000) * 1000);
      if (await tx.attendanceEvent.findFirst({ where: { employeeId: e.id, punchedAt: { gte: sec, lt: new Date(sec.getTime() + 1000) } }, select: { id: true } })) { duplicates++; continue; }
      const last = await tx.attendanceEvent.findFirst({ where: { employeeId: e.id, punchedAt: { lt: p.when } }, orderBy: [{ punchedAt: 'desc' }, { id: 'desc' }] });
      const type = p.type ?? (last && last.type === 'in' && p.when.getTime() - last.punchedAt.getTime() < 20 * 3_600_000 ? 'out' : 'in');
      const date = localDate(attendanceAnchor({ type, punchedAt: p.when }, last), tz);
      if (await periodLocked(tx, date, e.id) || (await tx.attendanceDay.findUnique({ where: { employeeId_date: { employeeId: e.id, date: toDate(date) } }, select: { isLocked: true } }))?.isLocked) {
        rejected.push({ index: p.index, employeeCode: p.employeeCode, reason: 'LOCKED' }); continue;
      }
      await tx.attendanceEvent.create({ data: { employeeId: e.id, punchedAt: p.when, type, source: 'device', deviceHash } });
      days.set(`${e.id}:${date}`, { employeeId: e.id, date });
      stored++;
    }
    for (const d of days.values()) await recomputeDay(tx, d.employeeId, d.date);
    await audit(tx, ctx, m, { action: 'punch_import', module: 'attendance', entityId: deviceHash.slice(0, 16), newValue: { received: punches.length, stored, duplicates, rejected: rejected.length, days: days.size } });
  }, { timeoutMs: LONG_TX_MS });
  return { received: punches.length, stored, duplicates, rejected };
}
