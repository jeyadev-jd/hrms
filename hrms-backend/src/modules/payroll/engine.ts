/**
 * v0.3 India payroll entry point, now an adapter over the core engine + India pack (review CR-03, R2).
 * Kept so existing callers and tests keep their shape. New code should call runPack() from src/packs/engine.ts.
 */
import { runEngine, r2 } from '../../packs/engine';
import { INDIA } from '../../packs/in';
import { codeWages } from '../../packs/in/calculators';
import type { StatutoryRates, PtSlabRow } from './statutory';
import type { TaxRegime } from './tds';

export { r2, codeWages };
export interface ComponentLine { kind?: 'earning' | 'deduction'; code: string; name: string; monthly: number; isTaxable: boolean; isPfWage: boolean; isEsiWage: boolean; sortOrder: number }
export type { Adjustment, PayLine } from '../../packs/types';
import type { Adjustment } from '../../packs/types';

export interface PayInput {
  month: number;
  calendarDays: number;
  payableDays: number;
  lopDays: number;
  structure: { lines: ComponentLine[]; pfApplicable: boolean; esiApplicable: boolean; ptApplicable: boolean; declaredDeductions: number };
  adjustments: Adjustment[];
  rates: StatutoryRates;
  ptSlabs: PtSlabRow[];
  gender?: string | null;
  tax: { regime: TaxRegime; ytdTaxableIncome: number; ytdTds: number; monthsLeftInclThis: number; prevEmployerIncome?: number; prevEmployerTds?: number; exemptions?: number };
  lwf?: { employee: number; employer: number };
  payDivisor?: 'calendar' | number;
  wageRule?: { enabled: boolean; minShare: number };
  bonus?: { enabled: boolean; rate: number; eligibilityCeiling: number; calcCeiling: number };
}

export function calculate(i: PayInput) {
  const res = runEngine({
    month: i.month, year: 2000, calendarDays: i.calendarDays, payableDays: i.payableDays, lopDays: i.lopDays, payDivisor: i.payDivisor,
    structure: {
      lines: i.structure.lines.map((c) => ({ code: c.code, kind: c.kind, name: c.name, monthly: c.monthly, isTaxable: c.isTaxable, sortOrder: c.sortOrder, classes: INDIA.componentClasses(c) })),
      flags: { pfApplicable: i.structure.pfApplicable, esiApplicable: i.structure.esiApplicable, ptApplicable: i.structure.ptApplicable, declaredDeductions: i.structure.declaredDeductions },
    },
    adjustments: i.adjustments,
    employee: { nationality: null, dateOfBirth: null, joiningDate: new Date(0), lastWorkingDate: null, employmentType: 'full_time', gender: i.gender ?? null, region: null, zone: null, leavesThisPeriod: false },
    params: { rates: i.rates, ptSlabs: i.ptSlabs, tax: i.tax, lwf: i.lwf, wageRule: i.wageRule, bonus: i.bonus },
  }, INDIA.calculators);
  return { ...res, statutory: res.statutory as unknown as IndiaStatutory };
}
export type IndiaStatutory = {
  pfWage: number; epfWage: number; epsWage: number; edliWage: number; epfEmployee: number; epfEmployer: number; eps: number; edli: number; pfAdmin: number;
  esiCovered: boolean; esiWage: number; esiEmployee: number; esiEmployer: number; pt: number; tds: number; lwfEmployee: number; lwfEmployer: number;
  taxableThisMonth: number; projectedAnnualIncome: number; projectedAnnualTax: number; codeWagesAddBack: number; bonus: number; ncpDays: number;
};
export type PayResult = ReturnType<typeof calculate>;
