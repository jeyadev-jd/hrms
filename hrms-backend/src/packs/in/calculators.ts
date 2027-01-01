/**
 * India pack calculators (v0.3 §4 as amended by the review, CR-10/11). Order matters: wage rule and bonus feed
 * PF/ESI, and TDS sees the bonus. Behaviour is identical to the pre-pack engine (payroll-engine.test.ts proves it).
 */
import { r2 } from '../engine';
import type { CalcContext, Calculator } from '../types';
import type { StatutoryRates, PtSlabRow } from './statutory';
import { professionalTax } from './statutory';
import { annualTax, housingPay, hraExemption, monthlyTds, type TaxRegime } from './tds';

export interface IndiaParams {
  rates: StatutoryRates; ptSlabs: PtSlabRow[];
  tax: {
    regime: TaxRegime; ytdTaxableIncome: number; ytdTds: number; monthsLeftInclThis: number;
    prevEmployerIncome?: number; prevEmployerTds?: number; exemptions?: number;
    closingHousing?: Parameters<typeof hraExemption>[0];
  };
  lwf?: { employee: number; employer: number };
  wageRule?: { enabled: boolean; minShare: number };
  bonus?: { enabled: boolean; rate: number; eligibilityCeiling: number; calcCeiling: number };
}
const P = (ctx: CalcContext) => ctx.params as unknown as IndiaParams;
const flag = (ctx: CalcContext, k: string) => ctx.structure.flags[k] !== false;
const S = (ctx: CalcContext) => ctx.statutory as Record<string, number | boolean>;

/** Code wages: PF-wage components, topped up to minShare of total remuneration (Labour Codes, D15). */
export function codeWages(pfWage: number, totalRemuneration: number, rule?: { enabled: boolean; minShare: number }) {
  if (!rule?.enabled || totalRemuneration <= 0) return { wages: pfWage, addBack: 0 };
  const floor = totalRemuneration * rule.minShare;
  const addBack = pfWage < floor ? r2(Math.min(totalRemuneration, floor) - pfWage) : 0;
  return { wages: r2(pfWage + addBack), addBack };
}

const wageRule: Calculator = {
  code: 'in.wage_rule', label: 'Labour Codes wage definition',
  run(ctx) {
    const cw = codeWages(r2(ctx.sums.byClass.pf ?? 0), r2(ctx.sums.structural), P(ctx).wageRule);
    Object.assign(S(ctx), { pfWage: cw.wages, codeWagesAddBack: cw.addBack, esiWageActual: r2(ctx.sums.byClass.esi ?? 0) });
  },
};

const bonus: Calculator = {
  code: 'in.bonus', label: 'Statutory bonus (Code on Wages)', obligation: 'bonus',
  run(ctx) {
    const b = P(ctx).bonus;
    const fixed = codeWages(ctx.structure.lines.filter((c) => c.classes.includes('pf')).reduce((a, c) => a + c.monthly, 0), ctx.structure.lines.reduce((a, c) => a + c.monthly, 0), P(ctx).wageRule).wages;
    const amount = b?.enabled && fixed <= b.eligibilityCeiling && ctx.factor > 0 ? r2(Math.min(fixed, b.calcCeiling) * b.rate * ctx.factor) : 0;
    if (amount > 0) { ctx.lines.push({ code: 'BONUS', name: 'Statutory bonus', kind: 'earning', amount, sortOrder: 490 }); ctx.sums.gross = r2(ctx.sums.gross + amount); ctx.sums.taxable = r2(ctx.sums.taxable + amount); }
    S(ctx).bonus = amount;
  },
};

const pf: Calculator = {
  code: 'in.pf', label: 'EPF / EPS / EDLI (EPF & MP Act 1952)',
  run(ctx) {
    const R = P(ctx).rates; const on = flag(ctx, 'pfApplicable'); const pfWage = Number(S(ctx).pfWage ?? 0);
    const pfBase = on ? (R.pfOnActualWage ? pfWage : Math.min(pfWage, R.pfWageCeiling)) : 0;
    const epfEmployee = Math.round(pfBase * R.pfEmployeeRate);
    const epsBase = Math.min(pfWage, R.pfWageCeiling);
    const eps = on ? Math.min(Math.round(epsBase * R.epsRate), Math.round(R.pfWageCeiling * R.epsRate)) : 0;
    const epfEmployer = on ? Math.round(pfBase * R.pfEmployerRate) - eps : 0;
    const edli = on ? r2(Math.min(pfWage, R.pfWageCeiling) * R.edliRate) : 0;
    const pfAdmin = on ? r2(Math.min(pfWage, R.pfWageCeiling) * R.pfAdminRate) : 0;
    Object.assign(S(ctx), { epfWage: pfBase, epsWage: on ? epsBase : 0, edliWage: on ? Math.min(pfWage, R.pfWageCeiling) : 0, epfEmployee, epfEmployer, eps, edli, pfAdmin });
  },
};

const esi: Calculator = {
  code: 'in.esi', label: 'ESI (ESI Act 1948)',
  run(ctx) {
    const R = P(ctx).rates; const esiWage = Number(S(ctx).esiWageActual ?? 0);
    // Coverage decided on FIXED monthly gross, so LOP never changes eligibility.
    const fixed = ctx.structure.lines.filter((c) => c.classes.includes('esi')).reduce((s, c) => s + c.monthly, 0);
    const covered = flag(ctx, 'esiApplicable') && fixed <= R.esiWageThreshold;
    const dailyAvg = ctx.daysForSalary > 0 ? esiWage / ctx.daysForSalary : 0;
    const esiEmployee = covered && esiWage > 0 && dailyAvg > R.esiDailyExemption ? Math.ceil(esiWage * R.esiEmployeeRate) : 0;
    const esiEmployer = covered && esiWage > 0 ? Math.ceil(esiWage * R.esiEmployerRate) : 0;
    Object.assign(S(ctx), { esiCovered: covered, esiWage: covered ? esiWage : 0, esiEmployee, esiEmployer });
  },
};

const pt: Calculator = {
  code: 'in.pt', label: 'Professional tax (state)',
  run(ctx) { S(ctx).pt = flag(ctx, 'ptApplicable') ? professionalTax(P(ctx).ptSlabs, ctx.sums.gross, ctx.month, ctx.employee.gender) : 0; },
};

const tds: Calculator = {
  code: 'in.tds', label: 'TDS on salary (s.192)',
  run(ctx) {
    const t = P(ctx).tax;
    const fixedTaxable = ctx.structure.lines.filter((c) => c.isTaxable).reduce((s, c) => s + c.monthly, 0);
    const monthsLeft = ctx.employee.leavesThisPeriod ? 1 : t.monthsLeftInclThis;
    const projected = (t.prevEmployerIncome ?? 0) + t.ytdTaxableIncome + ctx.sums.taxable + fixedTaxable * Math.max(0, monthsLeft - 1);
    let exemptions = t.exemptions ?? 0;
    if (t.closingHousing) {
      const prior = t.closingHousing;
      const current = housingPay(ctx.lines.filter(l => l.kind === 'earning'));
      exemptions = hraExemption({ ...prior, basic: prior.basic + current.basic, hraReceived: prior.hraReceived + current.hraReceived });
    }
    const declared = Number((ctx.params as { declaredDeductionsOverride?: number }).declaredDeductionsOverride ?? ctx.structure.flags.declaredDeductions ?? 0) + exemptions;
    const amount = ctx.sums.gross > 0 ? monthlyTds({ projectedAnnualIncome: projected, deductedSoFar: t.ytdTds + (t.prevEmployerTds ?? 0), monthsLeft, regime: t.regime, declaredDeductions: declared }) : 0;
    Object.assign(S(ctx), { tds: amount, taxableThisMonth: ctx.sums.taxable, projectedAnnualIncome: r2(projected), projectedAnnualTax: annualTax(projected, t.regime, declared) });
  },
};

const lwf: Calculator = {
  code: 'in.lwf', label: 'Labour Welfare Fund (state)',
  run(ctx) { const l = P(ctx).lwf; Object.assign(S(ctx), { lwfEmployee: ctx.sums.gross > 0 ? (l?.employee ?? 0) : 0, lwfEmployer: ctx.sums.gross > 0 ? (l?.employer ?? 0) : 0 }); },
};

/** Writes the payslip lines in the order and numbering the pre-pack engine used. */
const post: Calculator = {
  code: 'in.lines', label: 'India payslip lines',
  run(ctx) {
    const s = S(ctx) as Record<string, number>;
    const ded: [string, string, number][] = [['EPF', 'Provident Fund (Employee 12%)', s.epfEmployee], ['ESI', 'ESI (Employee 0.75%)', s.esiEmployee], ['PT', 'Professional Tax', s.pt], ['TDS', 'Income Tax (TDS)', s.tds], ['LWF', 'Labour Welfare Fund', s.lwfEmployee]];
    ded.forEach(([code, name, amount], n) => { if (amount > 0) ctx.lines.push({ code, name, kind: 'deduction', amount, sortOrder: 600 + n }); });
    const er: [string, string, number][] = [['ER_EPF', 'Employer EPF (3.67%)', s.epfEmployer], ['ER_EPS', 'Employer EPS (8.33%)', s.eps], ['ER_EDLI', 'EDLI (0.5%)', s.edli], ['ER_PFADMIN', 'EPF Admin Charges (0.5%)', s.pfAdmin], ['ER_ESI', 'Employer ESI (3.25%)', s.esiEmployer], ['ER_LWF', 'Employer LWF', s.lwfEmployer]];
    er.forEach(([code, name, amount], n) => { if (amount > 0) ctx.lines.push({ code, name, kind: 'employer', amount, sortOrder: 800 + n }); });
    s.pfWage = Number(S(ctx).pfWage ?? 0);
    s.ncpDays = ctx.lopDays; // non-contributing period days for the PF ECR
    delete (s as Record<string, unknown>).esiWageActual;
  },
};

export const INDIA_CALCULATORS: Calculator[] = [wageRule, bonus, pf, esi, pt, tds, lwf, post];
