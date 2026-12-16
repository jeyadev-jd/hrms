/**
 * UAE calculators (review §9). No personal income tax on salary, so no tax calculator.
 * Figures come from pack settings; a UAE payroll specialist must confirm them before go-live.
 */
import { r2 } from '../engine';
import type { CalcContext, Calculator } from '../types';

export const GCC = ['AE', 'SA', 'KW', 'QA', 'BH', 'OM'];

export interface UaeParams {
  pension: { employeeRate: number; employerRate: number; governmentShare: number; governmentShareBelow: number; minSalary: number; maxSalary: number; components: string[] };
  gratuity: { daysFirstFive: number; daysAfterFive: number; minYears: number; capMonths: number };
  savings: { rateUnderFive: number; rateFiveAndOver: number };
  dews?: { rateUnderFive: number; rateFiveAndOver: number; excludeNationalities: string[] };
  /** Contribution salary approved in January (or at joining), fixed for the calendar year. */
  pensionBase?: number;
}
const P = (ctx: CalcContext) => ctx.params as unknown as UaeParams;
const basicMonthly = (ctx: CalcContext) => ctx.structure.lines.filter((l) => l.classes.includes('basic')).reduce((a, l) => a + l.monthly, 0);

/** Completed service in years (fractional), from joining to the end date. */
export function serviceYears(joining: Date, end: Date) {
  return Math.max(0, (end.getTime() - joining.getTime()) / (365 * 86_400_000));
}
const periodEnd = (ctx: CalcContext) => new Date(Date.UTC(ctx.year, ctx.month, 0));

/** GPSSA for UAE nationals (ADPF in Abu Dhabi). Other GCC nationals: GCC extension, flagged for manual setup. */
export const pension: Calculator = {
  code: 'ae.pension', label: 'Pension (GPSSA / ADPF / GCC extension)', obligation: 'pension',
  run(ctx) {
    const nat = ctx.employee.nationality;
    if (!nat || !GCC.includes(nat)) return;
    if (nat !== 'AE') { ctx.statutory.pensionNote = `GCC extension (${nat}): contributions follow the home-country scheme; set them as adjustments`; return; }
    const p = P(ctx).pension;
    const fund = (ctx.employee.region ?? '').toLowerCase() === 'abu dhabi' ? 'ADPF' : 'GPSSA';
    const base = Math.min(p.maxSalary, Math.max(p.minSalary, P(ctx).pensionBase ?? 0));
    if (!base || ctx.factor <= 0) return;
    const employee = r2(base * p.employeeRate * ctx.factor);
    const govt = base < p.governmentShareBelow ? r2(base * p.governmentShare * ctx.factor) : 0;
    const employer = r2(base * p.employerRate * ctx.factor - govt);
    ctx.lines.push({ code: 'PENSION', name: `${fund} pension (${Math.round(p.employeeRate * 100)}%)`, kind: 'deduction', amount: employee, sortOrder: 600 });
    ctx.lines.push({ code: 'ER_PENSION', name: `Employer ${fund} pension`, kind: 'employer', amount: employer, sortOrder: 800 });
    Object.assign(ctx.statutory, { pensionFund: fund, pensionBase: base, pensionEmployee: employee, pensionEmployer: employer, pensionGovernment: govt });
  },
};

/** Gratuity: monthly provision, and the payout in the final settlement. */
export function uaeGratuity(p: UaeParams['gratuity'], basic: number, joining: Date, lastDay: Date) {
  const years = serviceYears(joining, lastDay);
  if (years < p.minYears) return null;
  const daily = (basic * 12) / 365;
  const days = p.daysFirstFive * Math.min(years, 5) + p.daysAfterFive * Math.max(0, years - 5);
  return { years: r2(years), days: r2(days), amount: r2(Math.min(daily * days, basic * p.capMonths)) };
}

export const gratuity: Calculator = {
  code: 'ae.gratuity', label: 'End-of-service gratuity', obligation: 'end_of_service', isDefault: true,
  run(ctx) {
    const basic = basicMonthly(ctx);
    const e = ctx.employee;
    const years = serviceYears(e.joiningDate, e.lastWorkingDate ?? periodEnd(ctx));
    const perYear = years < 5 ? P(ctx).gratuity.daysFirstFive : P(ctx).gratuity.daysAfterFive;
    ctx.accruals.push({ code: 'EOSG_PROVISION', label: 'Gratuity provision', amount: r2(((basic * 12) / 365) * perYear / 12 * ctx.factor) });
    if (e.leavesThisPeriod && e.lastWorkingDate) {
      const g = uaeGratuity(P(ctx).gratuity, basic, e.joiningDate, e.lastWorkingDate);
      if (g) { ctx.lines.push({ code: 'EOSG', name: `End-of-service gratuity (${g.years} yrs)`, kind: 'earning', amount: g.amount, sortOrder: 495 }); ctx.statutory.gratuity = g; }
    }
  },
};

const monthlyContribution = (code: string, name: string, rates: { rateUnderFive: number; rateFiveAndOver: number }, ctx: CalcContext) => {
  const years = serviceYears(ctx.employee.joiningDate, periodEnd(ctx));
  const rate = years < 5 ? rates.rateUnderFive : rates.rateFiveAndOver;
  const amount = r2(basicMonthly(ctx) * rate * ctx.factor);
  if (amount > 0) ctx.lines.push({ code, name, kind: 'employer', amount, sortOrder: 810 });
  return { rate, amount };
};

/** FR-PEN-003: alternative to gratuity the employer may choose per legal entity. */
export const savingsScheme: Calculator = {
  code: 'ae.savings_scheme', label: 'Alternative end-of-service savings scheme', obligation: 'end_of_service',
  run(ctx) { ctx.statutory.savings = monthlyContribution('ER_SAVINGS', 'End-of-service savings scheme', P(ctx).savings, ctx); },
};

/** DIFC: DEWS instead of gratuity, for employees not on a GCC pension. */
export const dews: Calculator = {
  code: 'difc.dews', label: 'DEWS (DIFC)', obligation: 'end_of_service',
  run(ctx) {
    const d = P(ctx).dews!;
    if (ctx.employee.nationality && d.excludeNationalities.includes(ctx.employee.nationality)) return;
    ctx.statutory.dews = monthlyContribution('ER_DEWS', 'DEWS contribution', d, ctx);
  },
};

/** Final-settlement leave pay: basic per calendar day. */
export const uaeDailyBasic = (lines: { classes: string[]; monthly: number }[]) => (lines.filter((l) => l.classes.includes('basic')).reduce((a, l) => a + l.monthly, 0) * 12) / 365;
