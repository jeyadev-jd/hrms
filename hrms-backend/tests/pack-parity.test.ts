/**
 * Review R2/R3, CR-03: the core engine + India pack must give exactly the v0.3 results.
 * 600 randomised employee-months compared field by field against the frozen v0.3 engine.
 */
import { describe, expect, it } from 'vitest';
import { calculate, type PayInput } from '../src/modules/payroll/engine';
import { calculate as reference } from '../src/packs/in/reference-engine';
import { DEFAULT_RATES } from '../src/modules/payroll/statutory';
import { BUILT_IN_REGIMES } from '../src/modules/payroll/tds';

let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];

function input(): PayInput {
  const basic = Math.round(5000 + rnd() * 150000);
  const lines = [
    { code: 'BASIC', name: 'Basic', monthly: basic, isTaxable: true, isPfWage: true, isEsiWage: true, sortOrder: 10 },
    { code: 'HRA', name: 'HRA', monthly: Math.round(basic * pick([0.2, 0.4, 0.5])), isTaxable: true, isPfWage: false, isEsiWage: true, sortOrder: 20 },
    { code: 'SPL', name: 'Special', monthly: Math.round(rnd() * basic * 1.5), isTaxable: true, isPfWage: false, isEsiWage: true, sortOrder: 30 },
  ];
  const cal = pick([28, 30, 31]);
  const payable = rnd() < 0.8 ? cal : Math.ceil(rnd() * cal);
  return {
    month: 1 + Math.floor(rnd() * 12), calendarDays: cal, payableDays: payable, lopDays: rnd() < 0.7 ? 0 : Math.floor(rnd() * Math.min(5, payable)),
    structure: { lines, pfApplicable: rnd() < 0.9, esiApplicable: rnd() < 0.9, ptApplicable: rnd() < 0.9, declaredDeductions: pick([0, 50000, 150000]) },
    adjustments: rnd() < 0.3 ? [{ code: 'ARR', label: 'Arrears', kind: 'earning', amount: Math.round(rnd() * 20000), isTaxable: true }, { code: 'REC', label: 'Recovery', kind: 'deduction', amount: Math.round(rnd() * 500), isTaxable: false }] : [],
    rates: DEFAULT_RATES,
    ptSlabs: [{ state: 'Tamil Nadu', minSalary: 0, maxSalary: 21000, amount: 0, month: null, gender: null }, { state: 'Tamil Nadu', minSalary: 21000.01, maxSalary: null, amount: 208, month: null, gender: null }] as never,
    gender: pick(['male', 'female', null]),
    tax: { regime: pick(BUILT_IN_REGIMES), ytdTaxableIncome: Math.round(rnd() * 800000), ytdTds: Math.round(rnd() * 30000), monthsLeftInclThis: 1 + Math.floor(rnd() * 12), prevEmployerIncome: pick([0, 0, 300000]), prevEmployerTds: pick([0, 5000]), exemptions: pick([0, 100000]) },
    lwf: pick([undefined, { employee: 20, employer: 40 }]),
    payDivisor: pick(['calendar', 30, 26] as const),
    wageRule: pick([undefined, { enabled: true, minShare: 0.5 }, { enabled: false, minShare: 0.5 }]),
    bonus: pick([undefined, { enabled: true, rate: 0.0833, eligibilityCeiling: 21000, calcCeiling: 7000 }]),
  };
}

describe('pack parity (India)', () => {
  it('core engine + India pack == v0.3 engine on 600 random cases', () => {
    let compared = 0;
    for (let n = 0; n < 600; n++) {
      const i = input();
      let want, got;
      // JD-4: the frozen reference subtracts non-employed calendar days from
      // the fixed divisor. Express partial service in divisor days for that
      // reference only. Keep all 600 comparisons, including actual paid days.
      const refInput = typeof i.payDivisor === 'number' && i.payableDays < i.calendarDays
        ? { ...i, calendarDays: Math.max(i.payableDays, i.payDivisor) } : i;
      try { want = reference(refInput as never); } catch (e) { expect(() => calculate(i)).toThrow((e as Error).message); continue; }
      got = calculate(i);
      const sort = (l: { sortOrder: number; code: string }[]) => [...l].sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
      expect(sort(got.lines)).toEqual(sort(want.lines));
      expect({ ...got, lines: undefined, accruals: undefined }).toEqual({ ...want, lines: undefined });
      compared++;
    }
    expect(compared).toBeGreaterThan(500);
  });
});
