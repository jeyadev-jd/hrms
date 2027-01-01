/**
 * Core payroll engine (review R2, FR-PEN-001..005). Pure: no I/O, no country rules.
 * It prorates the structure, adds one-time adjustments, runs the pack's ordered calculators and totals the result.
 */
import type { Adjustment, CalcContext, Calculator, ComponentLine, EmployeeFacts, JurisdictionPack } from './types';

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** FR-PEN-005: rounding follows the currency's minor unit. */
export const roundFor = (currency: string) => (n: number) => {
  const d = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const f = 10 ** d;
  return Math.round((n + Number.EPSILON) * f) / f;
};

export interface EngineInput {
  month: number; year: number; calendarDays: number; payableDays: number; lopDays: number;
  /** 'calendar' = days in the month; a number = fixed month length (30, 26). */
  payDivisor?: 'calendar' | number;
  /** ISO currency; totals round to its minor unit (FR-PEN-005). Default 2 decimals. */
  currency?: string;
  structure: { lines: ComponentLine[]; flags: Record<string, unknown> };
  adjustments: Adjustment[];
  employee: EmployeeFacts;
  params: Record<string, unknown>;
}

/** FR-PEN-003: from alternatives for one obligation, keep the entity's choice or the default. */
export function selectCalculators(list: Calculator[], choices: Record<string, string> = {}): Calculator[] {
  return list.filter((c) => {
    if (!c.obligation) return true;
    const group = list.filter((x) => x.obligation === c.obligation);
    if (group.length === 1) return true;
    const chosen = choices[c.obligation];
    return chosen ? chosen === c.code : !!c.isDefault;
  });
}

/** JD-4 / FR-PAY-005: a complete month earns one salary. For a partial
 * month, count employed days up to the divisor, then subtract LOP once. */
export function salaryFactor(calendar: number, payable: number, lop: number, basis: EngineInput['payDivisor']) {
  const divisor = typeof basis === 'number' ? basis : calendar;
  if (calendar <= 0 || divisor <= 0 || payable <= lop) return 0;
  const credited = payable >= calendar ? divisor : Math.min(payable, divisor);
  return Math.min(1, Math.max(0, r2(credited - lop) / divisor));
}

export function runEngine(i: EngineInput, calculators: Calculator[]) {
  const rd = i.currency ? roundFor(i.currency) : r2;
  const daysForSalary = Math.max(0, r2(i.payableDays - i.lopDays));
  const factor = salaryFactor(i.calendarDays, i.payableDays, i.lopDays, i.payDivisor);

  const ctx: CalcContext = {
    month: i.month, year: i.year, calendarDays: i.calendarDays, payableDays: i.payableDays, lopDays: i.lopDays, daysForSalary, factor,
    structure: { ...i.structure, lines: i.structure.lines.filter(c => c.kind !== 'deduction') },
    employee: i.employee, params: i.params, lines: [], statutory: {}, accruals: [],
    sums: { gross: 0, taxable: 0, structural: 0, byClass: {} },
  };

  for (const c of [...i.structure.lines].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const amt = rd(c.monthly * factor);
    if (amt <= 0) continue;
    ctx.lines.push({ code: c.code, name: c.name, kind: c.kind ?? 'earning', amount: amt, sortOrder: c.sortOrder });
    if (c.kind === 'deduction') continue;
    ctx.sums.gross += amt; ctx.sums.structural += amt;
    if (c.isTaxable) ctx.sums.taxable += amt;
    for (const k of c.classes) ctx.sums.byClass[k] = (ctx.sums.byClass[k] ?? 0) + amt;
  }
  for (const [n, a] of i.adjustments.filter((x) => x.kind === 'earning').entries()) {
    ctx.lines.push({ code: a.code, name: a.label, kind: 'earning', amount: rd(a.amount), sortOrder: 500 + n });
    ctx.sums.gross += a.amount;
    if (a.isTaxable) ctx.sums.taxable += a.amount;
  }
  ctx.sums.gross = rd(ctx.sums.gross); ctx.sums.taxable = rd(ctx.sums.taxable); ctx.sums.structural = rd(ctx.sums.structural);
  for (const k of Object.keys(ctx.sums.byClass)) ctx.sums.byClass[k] = rd(ctx.sums.byClass[k]);

  for (const calc of calculators) calc.run(ctx);

  for (const [n, a] of i.adjustments.filter((x) => x.kind === 'deduction').entries())
    ctx.lines.push({ code: a.code, name: a.label, kind: 'deduction', amount: rd(a.amount), sortOrder: 700 + n });

  const gross = rd(ctx.lines.filter((l) => l.kind === 'earning').reduce((s, l) => s + l.amount, 0));
  const deductions = rd(ctx.lines.filter((l) => l.kind === 'deduction').reduce((s, l) => s + l.amount, 0));
  const employerContrib = rd(ctx.lines.filter((l) => l.kind === 'employer').reduce((s, l) => s + l.amount, 0));
  const net = rd(gross - deductions);
  if (net < 0) throw new Error('NEGATIVE_NET');
  return { daysForSalary, gross, deductions, net, employerCost: rd(gross + employerContrib), lines: ctx.lines, statutory: ctx.statutory, accruals: ctx.accruals };
}

export function runPack(pack: JurisdictionPack, i: EngineInput, choices: Record<string, string> = {}) {
  return runEngine({ currency: pack.currency, ...i }, selectCalculators(pack.calculators, choices));
}
