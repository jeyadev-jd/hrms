import { conflict } from '../../lib/errors';
import type { Tx } from '../../lib/prisma';

/** JD-3 / FR-PEN-004: different request keys and even different entities may
 * target the same employee. Lock in a stable order before looking for overlaps.
 * The lock lasts until the caller creates the run, saves slips or finalises. */
export async function assertSettlementAvailable(
  tx: Tx, period: Date, employeeIds: bigint[], current?: { id: bigint; stage: 'process' | 'finalise' },
) {
  if (!employeeIds.length) return;
  await tx.$queryRaw`SELECT id FROM employees WHERE id = ANY(${employeeIds}::bigint[])
    ORDER BY id FOR NO KEY UPDATE`;

  const duplicate = () => conflict('Another payroll run already covers this settlement.', 'DUPLICATE_SETTLEMENT');
  // A named off-cycle run reserves its employees from creation, before slips exist.
  // A correction for a leaver also computes full settlement pay.
  if (!current && await tx.payrollRun.findFirst({
    where: { period, kind: 'off_cycle', employeeIds: { hasSome: employeeIds } },
    select: { id: true },
  })) throw duplicate();

  // A regular review prepared before separation has no settlement. Allow an
  // off-cycle exit then: JD-1 requires the regular review to be recalculated.
  // For overlapping legacy reviews only the first may become final.
  // A corrected last working date must not pay the same exit again in a
  // different month. Older slips may only have the run reason or the
  // automatic leave payout as evidence of the settlement.
  const [other] = await tx.$queryRaw<{ id: bigint }[]>`
    SELECT p.id FROM payslips p
    JOIN payroll_runs r ON r.id = p.run_id
    JOIN employees e ON e.id = p.employee_id
    WHERE p.employee_id = ANY(${employeeIds}::bigint[])
      AND r.id IS DISTINCT FROM ${current?.id ?? null}::bigint
      AND (
        (r.period = ${period}::date AND (
          r.status IN ('finalised', 'paid')
          OR (${current?.stage !== 'finalise'} AND r.status IN ('processing', 'review')
            AND (r.kind = 'off_cycle' OR p.snapshot ->> 'settlementDate' IS NOT NULL
              OR p.snapshot ->> 'encashment' IS NOT NULL))
        ))
        OR (r.status IN ('finalised', 'paid')
          AND r.period >= date_trunc('month', e.joining_date)::date
          AND (r.reason = 'final_settlement'
            OR p.snapshot ->> 'settlementDate' IS NOT NULL
            OR p.snapshot ->> 'encashment' IS NOT NULL))
      )
    LIMIT 1`;
  if (other) throw duplicate();
}

/** Working-day arithmetic for settlement deadlines (Mon-Fri; holidays are not subtracted - confirm locally). */
export function addWorkingDays(from: string, n: number): string {
  const d = new Date(`${from}T00:00:00.000Z`);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}
