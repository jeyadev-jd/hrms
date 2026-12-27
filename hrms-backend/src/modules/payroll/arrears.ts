import type { Tx } from '../../lib/prisma';
import { ymd } from '../../lib/dates';
import { payoutPeriod } from './reimbursement.routes';

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * N-05 / S-05: arrears for a back-dated salary revision.
 * For every month already paid in a locked regular run (finalised or paid) on or after `from`, the difference between
 * the new and the old monthly amount of each structure line, scaled by the days that month actually paid for
 * (snapshot days.forSalary / days.calendar) and, in the revision month, by the share of the month from `from`.
 * The total per month becomes one taxable adjustment ("ARREARS") in the next open month. A pay cut gives a negative
 * total, which becomes a recovery (deduction). Locked months are never changed.
 * Statutory contribution bases follow the pack's treatment of the adjustment, not a re-run of the old month.
 */
export async function createArrears(tx: Tx, employeeId: bigint, from: Date, newLines: { code: string; monthly: number }[], createdBy: bigint, revisionRef: string) {
  const fromMonth = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  const slips = await tx.payslip.findMany({
    where: { employeeId, run: { kind: 'regular', status: { in: ['finalised', 'paid'] }, period: { gte: fromMonth } } },
    select: { snapshot: true, run: { select: { period: true } } }, orderBy: { run: { period: 'asc' } },
  });
  if (!slips.length) return [];
  const newBy = new Map(newLines.map((l) => [l.code.toUpperCase(), l.monthly]));
  const structIds = [...new Set(slips.map((s) => (s.snapshot as { structureId?: string }).structureId).filter((x): x is string => !!x))];
  const structs = await tx.salaryStructure.findMany({ where: { publicId: { in: structIds } }, include: { lines: { include: { component: { select: { code: true } } } } } });
  const oldBy = new Map(structs.map((s) => [s.publicId, new Map(s.lines.map((l) => [l.component.code.toUpperCase(), Number(l.monthlyAmount)]))]));
  const payIn = await payoutPeriod(tx, employeeId);

  const out: { month: string; amount: number; id: string }[] = [];
  for (const s of slips) {
    const snap = s.snapshot as { structureId?: string; days?: { calendar: number; forSalary: number } };
    const old = snap.structureId ? oldBy.get(snap.structureId) : undefined;
    if (!old || !snap.days?.calendar) continue;
    let factor = Math.max(0, Math.min(1, snap.days.forSalary / snap.days.calendar));
    const p = s.run.period;
    if (p.getTime() === fromMonth.getTime() && from.getUTCDate() > 1) factor *= (snap.days.calendar - from.getUTCDate() + 1) / snap.days.calendar;
    const codes = new Set([...newBy.keys(), ...old.keys()]);
    let diff = 0;
    for (const c of codes) diff += ((newBy.get(c) ?? 0) - (old.get(c) ?? 0)) * factor;
    diff = r2(diff);
    if (Math.abs(diff) < 0.01) continue;
    const month = ymd(p).slice(0, 7);
    const row = await tx.payrollAdjustment.create({
      data: {
        employeeId, period: payIn, code: 'ARREARS', label: `Salary arrears ${month}`, kind: diff > 0 ? 'earning' : 'deduction',
        amount: Math.abs(diff), isTaxable: true, reason: `Back-dated revision ${revisionRef} from ${ymd(from)}`, createdBy,
      },
    });
    out.push({ month, amount: diff, id: row.publicId });
  }
  return out;
}
