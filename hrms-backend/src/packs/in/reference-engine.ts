/**
 * FROZEN v0.3 India engine, kept only as the reference for tests/pack-parity.test.ts (review R2/R3).
 * Do not change it and do not use it in the app: the live path is src/packs/engine.ts + src/packs/in.
 */
import type { StatutoryRates, PtSlabRow } from './statutory';
import { professionalTax } from './statutory';
import { annualTax, monthlyTds, type TaxRegime } from './tds';

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface ComponentLine { code: string; name: string; monthly: number; isTaxable: boolean; isPfWage: boolean; isEsiWage: boolean; sortOrder: number }
export interface Adjustment { code: string; label: string; kind: 'earning' | 'deduction'; amount: number; isTaxable: boolean }

export interface PayInput {
  month: number; // 1-12
  calendarDays: number;
  payableDays: number; // days employed in the month (joining / exit proration)
  lopDays: number;
  structure: { lines: ComponentLine[]; pfApplicable: boolean; esiApplicable: boolean; ptApplicable: boolean; declaredDeductions: number };
  adjustments: Adjustment[];
  rates: StatutoryRates;
  ptSlabs: PtSlabRow[];
  gender?: string | null;
  tax: { regime: TaxRegime; ytdTaxableIncome: number; ytdTds: number; monthsLeftInclThis: number; prevEmployerIncome?: number; prevEmployerTds?: number; exemptions?: number };
  lwf?: { employee: number; employer: number };
  /** CR-13 / D25: month length for pay. 'calendar' = days in the month; a number = fixed 30 or 26. */
  payDivisor?: 'calendar' | number;
  /** CR-10 / D15: Labour Codes wage rule - Basic+DA+retaining at least minShare of total pay for PF. */
  wageRule?: { enabled: boolean; minShare: number };
  /** CR-10 / D16: statutory bonus paid monthly. */
  bonus?: { enabled: boolean; rate: number; eligibilityCeiling: number; calcCeiling: number };
}

/** Code wages for one month: PF-wage components, topped up to minShare of total remuneration (Labour Codes). */
export function codeWages(pfWage: number, totalRemuneration: number, rule?: { enabled: boolean; minShare: number }) {
  if (!rule?.enabled || totalRemuneration <= 0) return { wages: pfWage, addBack: 0 };
  const floor = totalRemuneration * rule.minShare;
  const addBack = pfWage < floor ? r2(Math.min(totalRemuneration, floor) - pfWage) : 0;
  return { wages: r2(pfWage + addBack), addBack };
}

export interface PayLine { code: string; name: string; kind: 'earning' | 'deduction' | 'employer'; amount: number; sortOrder: number }

export function calculate(i: PayInput) {
  const daysForSalary = Math.max(0, r2(i.payableDays - i.lopDays));
  // D25: calendar basis = paid days ÷ days in month; fixed basis (30/26) = (N - unpaid days) ÷ N.
  const divisor = typeof i.payDivisor === 'number' ? i.payDivisor : i.calendarDays;
  const unpaid = (i.calendarDays - i.payableDays) + i.lopDays;
  const factor = typeof i.payDivisor === 'number'
    ? (daysForSalary <= 0 ? 0 : Math.max(0, Math.min(1, (divisor - unpaid) / divisor)))
    : (i.calendarDays > 0 ? daysForSalary / i.calendarDays : 0);
  const lines: PayLine[] = [];

  // ---- earnings: master component × days for salary ÷ calendar days (workbook AQ:AU) ----
  let gross = 0, pfWage = 0, esiWage = 0, taxable = 0, structuralGross = 0;
  for (const c of [...i.structure.lines].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const amt = r2(c.monthly * factor);
    if (amt <= 0) continue;
    lines.push({ code: c.code, name: c.name, kind: 'earning', amount: amt, sortOrder: c.sortOrder });
    gross += amt; structuralGross += amt;
    if (c.isPfWage) pfWage += amt;
    if (c.isEsiWage) esiWage += amt;
    if (c.isTaxable) taxable += amt;
  }
  for (const [n, a] of i.adjustments.filter((x) => x.kind === 'earning').entries()) {
    lines.push({ code: a.code, name: a.label, kind: 'earning', amount: r2(a.amount), sortOrder: 500 + n });
    gross += a.amount;
    if (a.isTaxable) taxable += a.amount;
  }
  // D15: Labour Codes - if Basic+DA is below half of the structure's pay, the excess allowances count as wages.
  const cw = codeWages(r2(pfWage), r2(structuralGross), i.wageRule);
  pfWage = cw.wages;

  // D16: statutory bonus, monthly, on code wages up to the calculation ceiling, for eligible employees.
  const fixedCodeWages = codeWages(i.structure.lines.filter((c) => c.isPfWage).reduce((a, c) => a + c.monthly, 0), i.structure.lines.reduce((a, c) => a + c.monthly, 0), i.wageRule).wages;
  const bonus = i.bonus?.enabled && fixedCodeWages <= i.bonus.eligibilityCeiling && factor > 0
    ? r2(Math.min(fixedCodeWages, i.bonus.calcCeiling) * i.bonus.rate * factor) : 0;
  if (bonus > 0) { lines.push({ code: 'BONUS', name: 'Statutory bonus', kind: 'earning', amount: bonus, sortOrder: 490 }); gross += bonus; taxable += bonus; }

  gross = r2(gross); pfWage = r2(pfWage); esiWage = r2(esiWage); taxable = r2(taxable);

  const R = i.rates;
  // ---- EPF / EPS / EDLI ----
  const pfBase = i.structure.pfApplicable ? (R.pfOnActualWage ? pfWage : Math.min(pfWage, R.pfWageCeiling)) : 0;
  const epfEmployee = Math.round(pfBase * R.pfEmployeeRate);
  const epsBase = Math.min(pfWage, R.pfWageCeiling);
  const eps = i.structure.pfApplicable ? Math.min(Math.round(epsBase * R.epsRate), Math.round(R.pfWageCeiling * R.epsRate)) : 0;
  const epfEmployer = i.structure.pfApplicable ? Math.round(pfBase * R.pfEmployerRate) - eps : 0;
  const edli = i.structure.pfApplicable ? r2(Math.min(pfWage, R.pfWageCeiling) * R.edliRate) : 0;
  const pfAdmin = i.structure.pfApplicable ? r2(Math.min(pfWage, R.pfWageCeiling) * R.pfAdminRate) : 0;

  // ---- ESI: coverage decided on FIXED monthly gross, so LOP never changes eligibility (workbook AE) ----
  const fixedEsiGross = i.structure.lines.filter((c) => c.isEsiWage).reduce((s, c) => s + c.monthly, 0);
  const esiCovered = i.structure.esiApplicable && fixedEsiGross <= R.esiWageThreshold;
  const dailyAvg = daysForSalary > 0 ? esiWage / daysForSalary : 0;
  // ESIC rounds contributions up to the next rupee.
  const esiEmployee = esiCovered && esiWage > 0 && dailyAvg > R.esiDailyExemption ? Math.ceil(esiWage * R.esiEmployeeRate) : 0;
  const esiEmployer = esiCovered && esiWage > 0 ? Math.ceil(esiWage * R.esiEmployerRate) : 0;

  // ---- Professional tax ----
  const pt = i.structure.ptApplicable ? professionalTax(i.ptSlabs, gross, i.month, i.gender) : 0;

  // ---- TDS: YTD actual + this month + remaining months at the fixed rate ----
  const fixedTaxableMonthly = i.structure.lines.filter((c) => c.isTaxable).reduce((s, c) => s + c.monthly, 0);
  // D20: previous-employer salary joins the projection and its TDS counts as already deducted; HRA and other
  // exemptions reduce income (old regime only - annualTax ignores them under the new regime).
  const projected = (i.tax.prevEmployerIncome ?? 0) + i.tax.ytdTaxableIncome + taxable + fixedTaxableMonthly * Math.max(0, i.tax.monthsLeftInclThis - 1);
  const declared = i.structure.declaredDeductions + (i.tax.exemptions ?? 0);
  const tds = gross > 0 ? monthlyTds({ projectedAnnualIncome: projected, deductedSoFar: i.tax.ytdTds + (i.tax.prevEmployerTds ?? 0), monthsLeft: i.tax.monthsLeftInclThis, regime: i.tax.regime, declaredDeductions: declared }) : 0;

  const deductionLines: [string, string, number][] = [
    ['EPF', 'Provident Fund (Employee 12%)', epfEmployee], ['ESI', 'ESI (Employee 0.75%)', esiEmployee],
    ['PT', 'Professional Tax', pt], ['TDS', 'Income Tax (TDS)', tds], ['LWF', 'Labour Welfare Fund', gross > 0 ? (i.lwf?.employee ?? 0) : 0],
  ];
  deductionLines.forEach(([code, name, amount], n) => { if (amount > 0) lines.push({ code, name, kind: 'deduction', amount, sortOrder: 600 + n }); });
  for (const [n, a] of i.adjustments.filter((x) => x.kind === 'deduction').entries())
    lines.push({ code: a.code, name: a.label, kind: 'deduction', amount: r2(a.amount), sortOrder: 700 + n });

  const employerLines: [string, string, number][] = [
    ['ER_EPF', 'Employer EPF (3.67%)', epfEmployer], ['ER_EPS', 'Employer EPS (8.33%)', eps], ['ER_EDLI', 'EDLI (0.5%)', edli],
    ['ER_PFADMIN', 'EPF Admin Charges (0.5%)', pfAdmin], ['ER_ESI', 'Employer ESI (3.25%)', esiEmployer],
    ['ER_LWF', 'Employer LWF', gross > 0 ? (i.lwf?.employer ?? 0) : 0],
  ];
  employerLines.forEach(([code, name, amount], n) => { if (amount > 0) lines.push({ code, name, kind: 'employer', amount, sortOrder: 800 + n }); });

  const deductions = r2(lines.filter((l) => l.kind === 'deduction').reduce((s, l) => s + l.amount, 0));
  const employerContrib = r2(lines.filter((l) => l.kind === 'employer').reduce((s, l) => s + l.amount, 0));
  const net = r2(gross - deductions);
  if (net < 0) throw new Error('NEGATIVE_NET');

  return {
    daysForSalary, gross, deductions, net, employerCost: r2(gross + employerContrib), lines,
    statutory: {
      pfWage, epfWage: pfBase, epsWage: i.structure.pfApplicable ? epsBase : 0, edliWage: i.structure.pfApplicable ? Math.min(pfWage, R.pfWageCeiling) : 0,
      epfEmployee, epfEmployer, eps, edli, pfAdmin, esiCovered, esiWage: esiCovered ? esiWage : 0, esiEmployee, esiEmployer, pt, tds, lwfEmployee: gross > 0 ? (i.lwf?.employee ?? 0) : 0, lwfEmployer: gross > 0 ? (i.lwf?.employer ?? 0) : 0,
      taxableThisMonth: taxable, projectedAnnualIncome: r2(projected), projectedAnnualTax: annualTax(projected, i.tax.regime, declared), codeWagesAddBack: cw.addBack, bonus,
      ncpDays: i.lopDays, // "non-contributing period" days for the PF ECR
    },
  };
}
export type PayResult = ReturnType<typeof calculate>;
