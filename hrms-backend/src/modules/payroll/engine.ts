/**
 * Pure payroll calculation for one employee-month - no I/O, unit-testable.
 * Formulas follow the ASPCV payroll workbook (services/payroll/formulas.ts in the CRM) and Indian statute:
 *   proration over calendar days, EPF on Basic+DA capped at the wage ceiling, EPS 8.33% capped,
 *   EDLI/admin 0.5%, ESI 0.75%/3.25% when fixed gross ≤ threshold, state PT, TDS u/s 192.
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
  tax: { regime: TaxRegime; ytdTaxableIncome: number; ytdTds: number; monthsLeftInclThis: number };
  lwf?: { employee: number; employer: number };
}

export interface PayLine { code: string; name: string; kind: 'earning' | 'deduction' | 'employer'; amount: number; sortOrder: number }

export function calculate(i: PayInput) {
  const daysForSalary = Math.max(0, r2(i.payableDays - i.lopDays));
  const factor = i.calendarDays > 0 ? daysForSalary / i.calendarDays : 0;
  const lines: PayLine[] = [];

  // ---- earnings: master component × days for salary ÷ calendar days (workbook AQ:AU) ----
  let gross = 0, pfWage = 0, esiWage = 0, taxable = 0;
  for (const c of [...i.structure.lines].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const amt = r2(c.monthly * factor);
    if (amt <= 0) continue;
    lines.push({ code: c.code, name: c.name, kind: 'earning', amount: amt, sortOrder: c.sortOrder });
    gross += amt;
    if (c.isPfWage) pfWage += amt;
    if (c.isEsiWage) esiWage += amt;
    if (c.isTaxable) taxable += amt;
  }
  for (const [n, a] of i.adjustments.filter((x) => x.kind === 'earning').entries()) {
    lines.push({ code: a.code, name: a.label, kind: 'earning', amount: r2(a.amount), sortOrder: 500 + n });
    gross += a.amount;
    if (a.isTaxable) taxable += a.amount;
  }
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
  const projected = i.tax.ytdTaxableIncome + taxable + fixedTaxableMonthly * Math.max(0, i.tax.monthsLeftInclThis - 1);
  const tds = gross > 0 ? monthlyTds({ projectedAnnualIncome: projected, deductedSoFar: i.tax.ytdTds, monthsLeft: i.tax.monthsLeftInclThis, regime: i.tax.regime, declaredDeductions: i.structure.declaredDeductions }) : 0;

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
      taxableThisMonth: taxable, projectedAnnualIncome: r2(projected), projectedAnnualTax: annualTax(projected, i.tax.regime, i.structure.declaredDeductions),
      ncpDays: i.lopDays, // "non-contributing period" days for the PF ECR
    },
  };
}
export type PayResult = ReturnType<typeof calculate>;
