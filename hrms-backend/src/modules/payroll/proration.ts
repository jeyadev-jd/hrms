import { eachDay, ymd } from '../../lib/dates';
import type { ComponentLine } from '../../packs/types';

export type SalaryWindow = { from: string; to: string; unpaid?: Record<string, number> };

// JD-6 / FR-PAY-005: the engine applies the month factor once. Weight the
// rates by paid dates only. Undated overrides affect the whole month equally.
export function paidWeight(window: SalaryWindow, from = window.from, to = window.to) {
  let days = 0;
  for (const date of eachDay(from < window.from ? window.from : from, to > window.to ? window.to : to)) {
    days += 1 - (window.unpaid?.[date] ?? 0);
  }
  return days;
}

type Rate = { publicId: string; effectiveFrom: Date; effectiveTo: Date | null; lines: ComponentLine[] };

/** JD-6 / FR-PAY-002: structures are non-overlapping, with inclusive end dates.
 * Accumulate before rounding so an unchanged component retains its full value. */
export function prorateSalary(window: SalaryWindow, rates: Rate[]) {
  const total = paidWeight(window);
  const amounts = new Map<string, ComponentLine>();
  const segments = [];
  for (const rate of rates) {
    const start = ymd(rate.effectiveFrom);
    const end = rate.effectiveTo ? ymd(rate.effectiveTo) : window.to;
    const from = start > window.from ? start : window.from;
    const to = end < window.to ? end : window.to;
    if (from > to) continue;
    const weight = paidWeight(window, from, to);
    segments.push({ structureId: rate.publicId, from, to, weight });
    for (const line of rate.lines) {
      const sum = amounts.get(line.code) ?? { ...line, monthly: 0 };
      sum.monthly += Math.round(line.monthly * 100) * weight;
      amounts.set(line.code, sum);
    }
  }
  const lines = [...amounts.values()].map(line => ({ ...line, monthly: total ? line.monthly / (100 * total) : 0 }));
  return { lines, segments };
}
