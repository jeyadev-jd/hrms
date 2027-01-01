import type { Prisma } from '@prisma/client';
import type { Tx } from '../../lib/prisma';
import { paidWeight, type SalaryWindow } from './proration';
import { ymd } from '../../lib/dates';
import { payoutPeriod } from './reimbursement.routes';

import { roundFor } from '../../packs/engine';

type RevisionLine = { component: { kind: 'earning' | 'deduction' }; monthlyAmount: Prisma.Decimal };
type PaidMonth = {
  days?: { calendar: number; forSalary: number };
  proration?: SalaryWindow & { factor: number };
};

/** JD-4: use the frozen fraction of salary, not today's policy. JD-6: use the same
 * paid dates as the original payroll, with proportional fallback for older slips. */
export function revisionFactor(snap: PaidMonth, period: Date, from: Date) {
  const paid = snap.proration;
  const days = snap.days;
  if (!days?.calendar) return 0;
  const factor = paid?.factor ?? Math.max(0, Math.min(1, days.forSalary / days.calendar));
  if (paid) {
    const total = paidWeight(paid);
    return total ? factor * (paidWeight(paid, ymd(from)) / total) : 0;
  }
  const start = period.getTime();
  const end = start + days.calendar * 86_400_000;
  if (from.getTime() >= end || end <= start) return 0;
  return factor * ((end - Math.max(start, from.getTime())) / (end - start));
}

/**
 * N-05 / S-05: arrears for a back-dated salary revision.
 * For every month already paid in a locked regular run (finalised or paid) on or after `from`, the difference between
 * the new and the old monthly amount of each structure line, scaled by the days that month actually paid for
 * and, in the revision month, by the portion of employment from `from`.
 * The total per month becomes one taxable adjustment ("ARREARS") in the next open month. A pay cut gives a negative
 * total, which becomes a recovery (deduction). Locked months are never changed.
 * Statutory contribution bases follow the pack's treatment of the adjustment, not a re-run of the old month.
 */
export async function createArrears(tx: Tx, employeeId: bigint, from: Date, newLines: RevisionLine[], createdBy: bigint, revisionRef: string) {
  const fromMonth = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  const slips = await tx.payslip.findMany({
    where: { employeeId, run: { kind: 'regular', status: { in: ['finalised', 'paid'] }, period: { gte: fromMonth } } },
    select: { snapshot: true, currency: true, run: { select: { period: true } } }, orderBy: { run: { period: 'asc' } },
  });
  if (!slips.length) return [];
  // The revision route closes its predecessor the day before the new rate.
  // Comparing to the original slip again would pay a previous increase twice.
  const previous = await tx.salaryStructure.findFirst({
    where: { employeeId, effectiveTo: new Date(from.getTime() - 86_400_000) },
    include: { lines: { include: { component: { select: { kind: true } } } } },
  });
  if (!previous) return [];
  const payIn = await payoutPeriod(tx, employeeId);

  const out: { month: string; amount: number; id: string }[] = [];
  for (const s of slips) {
    const p = s.run.period;
    const factor = revisionFactor(s.snapshot as PaidMonth, p, from);
    const round = roundFor(s.currency);
    const pay = (lines: RevisionLine[]) => lines.reduce((sum, l) =>
      sum + (l.component.kind === 'deduction' ? -1 : 1) * round(Number(l.monthlyAmount) * factor), 0);
    const diff = round(pay(newLines) - pay(previous.lines));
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
