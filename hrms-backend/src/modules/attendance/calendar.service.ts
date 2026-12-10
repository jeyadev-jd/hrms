import type { Tx } from '../../lib/prisma';
import { prisma } from '../../lib/prisma';
import { eachDay, toDate, ymd } from '../../lib/dates';

/** Which shift applies to an employee on a date (dated assignment). */
export async function shiftOn(db: Tx | typeof prisma, employeeId: bigint, date: string) {
  const d = toDate(date);
  const a = await db.employeeShift.findFirst({
    where: { employeeId, effectiveFrom: { lte: d }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: d } }] },
    include: { shift: true },
  });
  return a?.shift ?? null;
}

const weekOfMonth = (date: string) => Math.ceil(Number(date.slice(8, 10)) / 7);

/**
 * Non-working days for an employee in [from, to]: mandatory holidays of their location and weekly offs
 * of their location or assigned shift (FR-LEV-004, FR-ATT-007). Returns map date -> 'holiday' | 'weekly_off'.
 */
export async function nonWorkingDays(db: Tx | typeof prisma, employeeId: bigint, from: string, to: string) {
  const emp = await db.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { locationId: true } });
  const assignments = await db.employeeShift.findMany({
    where: { employeeId, effectiveFrom: { lte: toDate(to) }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(from) } }] },
    select: { shiftId: true, effectiveFrom: true, effectiveTo: true },
  });
  const [holidays, rules] = await Promise.all([
    emp.locationId
      ? db.holiday.findMany({ where: { locationId: emp.locationId, isOptional: false, date: { gte: toDate(from), lte: toDate(to) } }, select: { date: true } })
      : Promise.resolve([]),
    db.weeklyOffRule.findMany({
      where: { OR: [...(emp.locationId ? [{ locationId: emp.locationId, shiftId: null }] : []), { shiftId: { in: assignments.map((a) => a.shiftId) } }] },
    }),
  ]);

  const out = new Map<string, 'holiday' | 'weekly_off'>();
  const holidaySet = new Set(holidays.map((h) => ymd(h.date)));
  for (const day of eachDay(from, to)) {
    if (holidaySet.has(day)) { out.set(day, 'holiday'); continue; }
    const dow = toDate(day).getUTCDay();
    const shiftId = assignments.find((a) => ymd(a.effectiveFrom) <= day && (!a.effectiveTo || ymd(a.effectiveTo) >= day))?.shiftId;
    // Shift-level rules override location rules when the shift has any.
    const shiftRules = shiftId ? rules.filter((r) => r.shiftId === shiftId) : [];
    const applicable = shiftRules.length ? shiftRules : rules.filter((r) => r.shiftId === null);
    if (applicable.some((r) => r.weekday === dow && (r.weekOfMonth === null || r.weekOfMonth === weekOfMonth(day)))) out.set(day, 'weekly_off');
  }
  return out;
}
