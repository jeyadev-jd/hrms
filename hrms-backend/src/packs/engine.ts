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

export function runEngine(i: EngineInput, calculators: Calculator[]) {
  const daysForSalary = Math.max(0, r2(i.payableDays - i.lopDays));
  const unpaid = (i.calendarDays - i.payableDays) + i.lopDays;
  const factor = typeof i.payDivisor === 'number'
    ? (daysForSalary <= 0 ? 0 : Math.max(0, Math.min(1, (i.payDivisor - unpaid) / i.payDivisor)))
    : (i.calendarDays > 0 ? daysForSalary / i.calendarDays : 0);

  const ctx: CalcContext = {
    month: i.month, year: i.year, calendarDays: i.calendarDays, payableDays: i.payableDays, lopDays: i.lopDays, daysForSalary, factor,
    structure: i.structure, employee: i.employee, params: i.params, lines: [], statutory: {}, accruals: [],
    sums: { gross: 0, taxable: 0, structural: 0, byClass: {} },
  };

  for (const c of [...i.structure.lines].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const amt = r2(c.monthly * factor);
    if (amt <= 0) continue;
    ctx.lines.push({ code: c.code, name: c.name, kind: 'earning', amount: amt, sortOrder: c.sortOrder });
    ctx.sums.gross += amt; ctx.sums.structural += amt;
    if (c.isTaxable) ctx.sums.taxable += amt;
    for (const k of c.classes) ctx.sums.byClass[k] = (ctx.sums.byClass[k] ?? 0) + amt;
  }
  for (const [n, a] of i.adjustments.filter((x) => x.kind === 'earning').entries()) {
    ctx.lines.push({ code: a.code, name: a.label, kind: 'earning', amount: r2(a.amount), sortOrder: 500 + n });
    ctx.sums.gross += a.amount;
    if (a.isTaxable) ctx.sums.taxable += a.amount;
  }
  ctx.sums.gross = r2(ctx.sums.gross); ctx.sums.taxable = r2(ctx.sums.taxable); ctx.sums.structural = r2(ctx.sums.structural);
  for (const k of Object.keys(ctx.sums.byClass)) ctx.sums.byClass[k] = r2(ctx.sums.byClass[k]);

  for (const calc of calculators) calc.run(ctx);

  for (const [n, a] of i.adjustments.filter((x) => x.kind === 'deduction').entries())
    ctx.lines.push({ code: a.code, name: a.label, kind: 'deduction', amount: r2(a.amount), sortOrder: 700 + n });

  const gross = r2(ctx.lines.filter((l) => l.kind === 'earning').reduce((s, l) => s + l.amount, 0));
  const deductions = r2(ctx.lines.filter((l) => l.kind === 'deduction').reduce((s, l) => s + l.amount, 0));
  const employerContrib = r2(ctx.lines.filter((l) => l.kind === 'employer').reduce((s, l) => s + l.amount, 0));
  const net = r2(gross - deductions);
  if (net < 0) throw new Error('NEGATIVE_NET');
  return { daysForSalary, gross, deductions, net, employerCost: r2(gross + employerContrib), lines: ctx.lines, statutory: ctx.statutory, accruals: ctx.accruals };
}
export type EngineResult = ReturnType<typeof runEngine>;

export function runPack(pack: JurisdictionPack, i: EngineInput, choices: Record<string, string> = {}) {
  return runEngine(i, selectCalculators(pack.calculators, choices));
}
