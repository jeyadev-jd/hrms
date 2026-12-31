import { Prisma, type LedgerEntryType } from '@prisma/client';
import type { Tx } from '../../lib/prisma';

/**
 * Ledger semantics (FR-LEV-002) - balances are a cache of these sums:
 *   allocated = Σcredit − Σlapse     pending = Σreserve − Σrelease     used = Σdebit (negative debit = reversal)
 */
const EFFECT: Record<LedgerEntryType, { col: 'allocated' | 'pending' | 'used'; sign: 1 | -1 }> = {
  credit: { col: 'allocated', sign: 1 },
  lapse: { col: 'allocated', sign: -1 },
  reserve: { col: 'pending', sign: 1 },
  release: { col: 'pending', sign: -1 },
  debit: { col: 'used', sign: 1 },
};

export interface BalanceKey { employeeId: bigint; leaveTypeId: bigint; year: number }

/** Lock (and create if missing) the balance row: SELECT ... FOR UPDATE (FR-LEV-007). */
export async function lockBalance(tx: Tx, k: BalanceKey) {
  await tx.$executeRaw`
    INSERT INTO leave_balances (employee_id, leave_type_id, year) VALUES (${k.employeeId}, ${k.leaveTypeId}, ${k.year})
    ON CONFLICT DO NOTHING`;
  const [row] = await tx.$queryRaw<{ allocated: Prisma.Decimal; used: Prisma.Decimal; pending: Prisma.Decimal; version: number }[]>`
    SELECT allocated, used, pending, version FROM leave_balances
    WHERE employee_id = ${k.employeeId} AND leave_type_id = ${k.leaveTypeId} AND year = ${k.year} FOR UPDATE`;
  const n = { allocated: Number(row.allocated), used: Number(row.used), pending: Number(row.pending) };
  return { ...n, version: row.version, available: n.allocated - n.used - n.pending };
}

/** Append a ledger row and apply it to the cached balance in the same transaction. */
export async function post(
  tx: Tx, k: BalanceKey, entryType: LedgerEntryType, days: number,
  extra: { compOffId?: bigint; leaveRequestId?: bigint; note?: string; createdBy?: bigint | null } = {},
) {
  await tx.leaveLedger.create({ data: { ...k, entryType, days, compOffId: extra.compOffId, leaveRequestId: extra.leaveRequestId, note: extra.note, createdBy: extra.createdBy ?? null } });
  const e = EFFECT[entryType];
  await tx.leaveBalance.update({
    where: { employeeId_leaveTypeId_year: k },
    data: { [e.col]: { increment: e.sign * days }, version: { increment: 1 } },
  });
}

/** Nightly integrity check: rows whose cache differs from the ledger sum (SRS 11.16). */
export async function ledgerMismatches(tx: Tx) {
  return tx.$queryRaw<{ employee_id: bigint; leave_type_id: bigint; year: number }[]>`
    WITH s AS (
      SELECT employee_id, leave_type_id, year,
        COALESCE(SUM(days) FILTER (WHERE entry_type = 'credit'), 0) - COALESCE(SUM(days) FILTER (WHERE entry_type = 'lapse'), 0) AS allocated,
        COALESCE(SUM(days) FILTER (WHERE entry_type = 'reserve'), 0) - COALESCE(SUM(days) FILTER (WHERE entry_type = 'release'), 0) AS pending,
        COALESCE(SUM(days) FILTER (WHERE entry_type = 'debit'), 0) AS used
      FROM leave_ledger GROUP BY 1, 2, 3)
    SELECT b.employee_id, b.leave_type_id, b.year FROM leave_balances b
    LEFT JOIN s USING (employee_id, leave_type_id, year)
    WHERE b.allocated <> COALESCE(s.allocated, 0) OR b.pending <> COALESCE(s.pending, 0) OR b.used <> COALESCE(s.used, 0)`;
}
