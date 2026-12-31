import type { LeaveRequest } from '@prisma/client';
import { toDate, ymd } from '../../lib/dates';
import { prisma, type Tx } from '../../lib/prisma';
import { lockBalance, post, type BalanceKey } from './ledger';

type Portion = { year: number; days: number; compOffId?: bigint | null };

function available(b: { allocated: unknown; used: unknown; pending: unknown }) {
  return Math.max(0, Number(b.allocated) - Number(b.used) - Number(b.pending));
}

// FR-OTC-003. Look at ALL open grants before filtering on eligibility. Older
// ledger rows have no grant link. Assign that usage earliest-expiry first by
// distributing the remaining balance from the latest grant backwards.
export async function grantRemainders(db: Tx | typeof prisma, key: BalanceKey, free: number) {
  const grants = await db.compOffRequest.findMany({
    where: { employeeId: key.employeeId, status: 'approved', lapsedAt: null,
      workDate: { gte: toDate(`${key.year}-01-01`), lt: toDate(`${key.year + 1}-01-01`) } },
    orderBy: [{ expiresOn: 'desc' }, { workDate: 'desc' }],
    select: { id: true, days: true, workDate: true, expiresOn: true,
      ledger: { select: { entryType: true, days: true } } },
  });
  const result: (Portion & { start: string; end: string | null })[] = grants.map((g) => {
    let remaining = Number(g.days);
    for (const entry of g.ledger) {
      if (entry.entryType === 'release') remaining += Number(entry.days);
      else if (entry.entryType !== 'credit') remaining -= Number(entry.days);
    }
    const days = Math.max(0, Math.min(remaining, free));
    free -= days;
    return { compOffId: g.id, year: key.year, days, start: ymd(g.workDate), end: g.expiresOn && ymd(g.expiresOn) };
  }).reverse();
  // HR adjustments without a grant remain available only in their own year.
  if (free > 0) result.push({ year: key.year, days: free, start: `${key.year}-01-01`, end: `${key.year}-12-31` });
  return result;
}

// Expiry policy is capped at 365 days. Always take locks in ascending year order.
export async function compOffPlan(key: BalanceKey, dates: string[], half: boolean, tx?: Tx) {
  const grants: Awaited<ReturnType<typeof grantRemainders>> = [];
  for (const year of [key.year - 1, key.year]) {
    const k = { ...key, year };
    const existing = await (tx ?? prisma).leaveBalance.findUnique({ where: { employeeId_leaveTypeId_year: k } });
    if (!existing) continue;
    const b = tx ? await lockBalance(tx, k) : existing;
    if (available(b) > 0) grants.push(...await grantRemainders(tx ?? prisma, k, available(b)));
  }
  grants.sort((a, b) => (a.end ?? '9999').localeCompare(b.end ?? '9999'));
  const portions = new Map<bigint | null | undefined, Portion>();
  const today = ymd(new Date());
  const eligible = (date: string) => grants.filter((g) => g.start <= date && (!g.end || (g.end >= date && g.end >= today)));
  const free = dates.length ? eligible(dates[0]).reduce((sum, g) => sum + g.days, 0) : 0;
  for (const date of dates) {
    let need = half ? 0.5 : 1;
    for (const g of eligible(date)) {
      const take = Math.min(need, g.days);
      if (!take) continue;
      const part = portions.get(g.compOffId) ?? { compOffId: g.compOffId, year: g.year, days: 0 };
      part.days += take;
      portions.set(g.compOffId, part);
      g.days -= take;
      need -= take;
      if (!need) break;
    }
    if (need) return { available: free, portions: null };
  }
  return { available: free, portions: [...portions.values()] };
}

// FR-LEV-007. Follow the original funding even when the leave date falls in another year.
export async function settleLeave(tx: Tx, r: LeaveRequest, action: 'approve' | 'release' | 'reverse', createdBy: bigint, note?: string) {
  const parts: Portion[] = await tx.leaveLedger.findMany({
    where: { leaveRequestId: r.id, entryType: 'reserve' }, orderBy: { year: 'asc' },
    select: { year: true, days: true, compOffId: true },
  }).then((rows) => rows.map((row) => ({ ...row, days: Number(row.days) })));
  if (!parts.length) parts.push({ year: r.startDate.getUTCFullYear(), days: Number(r.totalDays) });
  for (const { year, days, compOffId } of parts) {
    const key = { employeeId: r.employeeId, leaveTypeId: r.leaveTypeId, year };
    await lockBalance(tx, key);
    const extra = { compOffId: compOffId ?? undefined, leaveRequestId: r.id, createdBy, note };
    if (action !== 'reverse') await post(tx, key, 'release', days, extra);
    if (action !== 'release') await post(tx, key, 'debit', action === 'reverse' ? -days : days, extra);
    if (compOffId && action !== 'approve') {
      const grant = await tx.compOffRequest.findUniqueOrThrow({ where: { id: compOffId } });
      if (grant.lapsedAt) await post(tx, key, 'lapse', days, { ...extra, note: 'Released after comp-off expiry' });
    }
  }
}
