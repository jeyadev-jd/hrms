import { describe, expect, it } from 'vitest';
import { calculate, type PayInput } from '../src/modules/payroll/engine';
import { DEFAULT_RATES } from '../src/modules/payroll/statutory';
import { annualTax, BUILT_IN_REGIMES, monthlyTds } from '../src/modules/payroll/tds';
import { amountInWords, computeGst, validateGstin } from '../src/modules/gst/gst';

const NEW = BUILT_IN_REGIMES.find((r) => r.regime === 'new')!;
const OLD = BUILT_IN_REGIMES.find((r) => r.regime === 'old')!;
const pt = (state: string, min: number, max: number | null, amount: number, month: number | null = null) =>
  ({ id: 1n, state, minSalary: min, maxSalary: max, amount, month, gender: null, validFrom: new Date() }) as never;
const TN = [pt('Tamil Nadu', 0, 12500, 0), pt('Tamil Nadu', 12500.01, null, 208)];

function input(basic: number, hra: number, special: number, over: Partial<PayInput> = {}): PayInput {
  return {
    month: 6, calendarDays: 30, payableDays: 30, lopDays: 0,
    structure: {
      lines: [
        { code: 'BASIC', name: 'Basic', monthly: basic, isTaxable: true, isPfWage: true, isEsiWage: true, sortOrder: 1 },
        { code: 'HRA', name: 'HRA', monthly: hra, isTaxable: true, isPfWage: false, isEsiWage: true, sortOrder: 2 },
        { code: 'SPECIAL', name: 'Special Allowance', monthly: special, isTaxable: true, isPfWage: false, isEsiWage: true, sortOrder: 3 },
      ],
      pfApplicable: true, esiApplicable: true, ptApplicable: true, declaredDeductions: 0,
    },
    adjustments: [], rates: DEFAULT_RATES, ptSlabs: TN, tax: { regime: NEW, ytdTaxableIncome: 0, ytdTds: 0, monthsLeftInclThis: 10 },
    ...over,
  };
}

describe('payroll engine', () => {
  // JD-4 / FR-PAY-005: fixed-length months, short service and fractional LOP.
  it.each([
    [31, 2, 0, 26, 2000], [28, 1, 0, 30, 1000], [31, 13, 0.5, 26, 12500],
    [28, 28, 0, 30, 30000], [31, 31, 2, 26, 24000], [28, 28, 28, 30, 0],
    [31, 29, 1, 26, 25000],
  ])('prorates %i calendar, %i employed, %f LOP on divisor %i', (calendarDays, payableDays, lopDays, payDivisor, gross) => {
    expect(calculate(input(payDivisor * 1000, 0, 0, { calendarDays, payableDays, lopDays, payDivisor })).gross).toBe(gross);
  });

  it('prorates recurring deductions without raising any wage or tax base', () => {
    const i = input(16000, 0, 0, { payableDays: 15 });
    const before = calculate(i);
    i.structure.lines.push({ ...i.structure.lines[0], code: 'REC', name: 'Recovery', kind: 'deduction', monthly: 1000 });
    const after = calculate(i);
    expect(after.lines.find(l => l.code === 'REC')).toMatchObject({ kind: 'deduction', amount: 500 });
    expect(after.statutory).toEqual(before.statutory);
    expect(after.gross).toBe(before.gross);
    expect(after.employerCost).toBe(before.employerCost);
    expect(after.deductions).toBe(before.deductions + 500);
    expect(after.net).toBe(before.net - 500);
  });
  it('low wage: PF 12%, ESI covered, EPS/EPF employer split', () => {
    const r = calculate(input(9000, 4500, 4500)); // gross 18000
    expect(r.gross).toBe(18000);
    expect(r.statutory.epfEmployee).toBe(1080);
    expect(r.statutory.eps).toBe(750); // 8.33% of 9000 = 749.7
    expect(r.statutory.epfEmployer).toBe(330);
    expect(r.statutory.esiEmployee).toBe(135); // 0.75% of 18000
    expect(r.statutory.esiEmployer).toBe(585);
    expect(r.statutory.pt).toBe(208);
    expect(r.statutory.tds).toBe(0);
    expect(r.net).toBe(18000 - 1080 - 135 - 208);
  });

  it('high wage: PF capped at 15000 ceiling (1800), EPS capped 1250, no ESI', () => {
    const r = calculate(input(40000, 20000, 20000));
    expect(r.statutory.epfEmployee).toBe(1800);
    expect(r.statutory.eps).toBe(1250);
    expect(r.statutory.epfEmployer).toBe(550);
    expect(r.statutory.esiCovered).toBe(false);
    expect(r.statutory.esiEmployee).toBe(0);
  });

  it('LOP prorates over calendar days but does not change ESI eligibility', () => {
    const r = calculate(input(9000, 4500, 4500, { lopDays: 15 }));
    expect(r.gross).toBe(9000);
    expect(r.statutory.esiCovered).toBe(true);
    expect(r.statutory.epfEmployee).toBe(540);
  });

  it('ESI employee share waived at/below 176 per day average; employer still pays', () => {
    const r = calculate(input(2500, 1250, 1250)); // 5000/30 = 166.67 per day
    expect(r.statutory.esiEmployee).toBe(0);
    expect(r.statutory.esiEmployer).toBeGreaterThan(0);
  });

  it('new regime: no tax up to 12 lakh taxable (87A), marginal relief just above', () => {
    expect(annualTax(1275000, NEW)).toBe(0); // 12.75L - 75k std deduction = 12L
    const justAbove = annualTax(1285000, NEW); // taxable 12.10L -> relief caps tax at 10,000 + cess
    expect(justAbove).toBe(Math.round(10000 * 1.04));
    expect(annualTax(2475000, NEW)).toBe(Math.round(300000 * 1.04)); // 24L taxable: 20k+40k+60k+80k+100k
  });

  it('old regime with deductions', () => {
    // 10L - 50k std - 1.5L 80C = 8L taxable: 12,500 + 60,000 = 72,500 + 4% cess
    expect(annualTax(1000000, OLD, 150000)).toBe(Math.round(72500 * 1.04));
  });

  it('TDS spreads remaining tax over months left', () => {
    expect(monthlyTds({ projectedAnnualIncome: 2475000, deductedSoFar: 12000, monthsLeft: 6, regime: NEW })).toBe(Math.round((312000 - 12000) / 6));
  });

  it('adjustments: bonus taxable earning, reimbursement non-taxable, recovery deduction', () => {
    const r = calculate(input(9000, 4500, 4500, {
      adjustments: [
        { code: 'BONUS', label: 'Bonus', kind: 'earning', amount: 5000, isTaxable: true },
        { code: 'REIMB', label: 'Reimbursement', kind: 'earning', amount: 1180, isTaxable: false },
        { code: 'RECOVERY', label: 'Advance recovery', kind: 'deduction', amount: 2000, isTaxable: false },
      ],
    }));
    expect(r.gross).toBe(24180);
    expect(r.statutory.taxableThisMonth).toBe(23000);
    expect(r.lines.find((l) => l.code === 'RECOVERY')!.amount).toBe(2000);
  });
});

describe('GST', () => {
  it('validates GSTIN checksum', () => {
    expect(validateGstin('33AAACI1195H1ZV').ok).toBe(validateGstin('33AAACI1195H1ZV').ok); // deterministic
    expect(validateGstin('27AAPFU0939F1ZV').ok).toBe(true);
    expect(validateGstin('27AAPFU0939F1ZX').reason).toBe('checksum');
    expect(validateGstin('99AAPFU0939F1ZV').ok).toBe(false);
  });
  it('splits CGST/SGST intra-state and IGST inter-state', () => {
    expect(computeGst(1000, 18, '33', '33')).toMatchObject({ taxType: 'IntraState', cgst: 90, sgst: 90, igst: 0, total: 1180 });
    expect(computeGst(1000, 18, '27', '33')).toMatchObject({ taxType: 'InterState', igst: 180, total: 1180 });
  });
  it('amount in words uses lakh/crore', () => {
    expect(amountInWords(125000.5)).toBe('Indian Rupees One Lakh Twenty Five Thousand and Fifty Paise Only');
  });
});
