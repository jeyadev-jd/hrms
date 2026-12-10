/**
 * Income-tax (TDS on salary, section 192). Slabs per financial year and regime are data (tax_slabs);
 * these built-ins are the fallback. New regime per section 115BAC as amended by Finance Act 2025.
 * Ported from the ASPCV CRM tds.ts, extended with the old regime and a year-to-date method.
 */
export interface TaxSlab { upTo: number | null; rate: number }
export interface SurchargeBand { above: number; rate: number }
export interface TaxRegime { fyStartYear: number; regime: 'old' | 'new'; standardDeduction: number; rebateLimit: number; rebateMax: number; cessRate: number; slabs: TaxSlab[]; surcharge?: SurchargeBand[] }

/** Surcharge on income tax (Finance Act 2025). New regime is capped at 25%. */
export const DEFAULT_SURCHARGE: Record<'old' | 'new', SurchargeBand[]> = {
  new: [{ above: 5000000, rate: 0.1 }, { above: 10000000, rate: 0.15 }, { above: 20000000, rate: 0.25 }],
  old: [{ above: 5000000, rate: 0.1 }, { above: 10000000, rate: 0.15 }, { above: 20000000, rate: 0.25 }, { above: 50000000, rate: 0.37 }],
};

export const BUILT_IN_REGIMES: TaxRegime[] = [
  {
    fyStartYear: 2025, regime: 'new', standardDeduction: 75000, rebateLimit: 1200000, rebateMax: 60000, cessRate: 0.04,
    slabs: [{ upTo: 400000, rate: 0 }, { upTo: 800000, rate: 0.05 }, { upTo: 1200000, rate: 0.1 }, { upTo: 1600000, rate: 0.15 }, { upTo: 2000000, rate: 0.2 }, { upTo: 2400000, rate: 0.25 }, { upTo: null, rate: 0.3 }],
  },
  {
    fyStartYear: 2025, regime: 'old', standardDeduction: 50000, rebateLimit: 500000, rebateMax: 12500, cessRate: 0.04,
    slabs: [{ upTo: 250000, rate: 0 }, { upTo: 500000, rate: 0.05 }, { upTo: 1000000, rate: 0.2 }, { upTo: null, rate: 0.3 }],
  },
];

/** Financial year (April-March) a month falls in, as its starting calendar year. */
export const financialYearOf = (month: number, year: number) => (month >= 4 ? year : year - 1);

export function slabError(slabs: unknown): string | null {
  if (!Array.isArray(slabs) || slabs.length === 0) return 'At least one slab is required';
  let prev = 0;
  for (let i = 0; i < slabs.length; i++) {
    const s = slabs[i] as Partial<TaxSlab>;
    const last = i === slabs.length - 1;
    if (typeof s?.rate !== 'number' || s.rate < 0 || s.rate > 1) return `Slab ${i + 1}: rate must be between 0 and 1`;
    if (last) { if (s.upTo != null) return 'The last slab must have no upper limit'; }
    else if (typeof s.upTo !== 'number' || s.upTo <= prev) return `Slab ${i + 1}: upper limits must increase`;
    else prev = s.upTo;
  }
  return null;
}

/** Slab tax on taxable income, after the 87A rebate / marginal relief; before surcharge and cess. */
function slabTax(taxable: number, r: TaxRegime) {
  let tax = 0;
  let lower = 0;
  for (const s of r.slabs) {
    const upper = s.upTo ?? Infinity;
    if (taxable > lower) tax += (Math.min(taxable, upper) - lower) * s.rate;
    lower = upper;
  }
  if (taxable <= r.rebateLimit) tax = Math.max(0, tax - Math.min(r.rebateMax, tax));
  else if (r.regime === 'new') tax = Math.min(tax, taxable - r.rebateLimit); // marginal relief over the 87A limit
  return tax;
}

/**
 * Surcharge with marginal relief: tax + surcharge may not exceed the tax + surcharge payable at the
 * band threshold by more than the income above that threshold.
 */
function withSurcharge(taxable: number, r: TaxRegime) {
  const bands = [...(r.surcharge ?? DEFAULT_SURCHARGE[r.regime])].sort((a, b) => a.above - b.above);
  const band = bands.filter((b) => taxable > b.above).at(-1);
  const base = slabTax(taxable, r);
  if (!band) return base;
  const full = base * (1 + band.rate);
  const idx = bands.indexOf(band);
  const atThreshold = slabTax(band.above, r) * (1 + (idx > 0 ? bands[idx - 1].rate : 0));
  return Math.min(full, atThreshold + (taxable - band.above));
}

/** Annual tax incl. 87A rebate, marginal relief, surcharge and health & education cess. */
export function annualTax(grossIncome: number, r: TaxRegime, otherDeductions = 0): number {
  const taxable = Math.max(0, grossIncome - r.standardDeduction - (r.regime === 'old' ? otherDeductions : 0));
  return Math.round(withSurcharge(taxable, r) * (1 + r.cessRate));
}

/** Breakdown for Form 16 Part B. */
export function taxBreakdown(grossIncome: number, r: TaxRegime, otherDeductions = 0) {
  const deductions = r.regime === 'old' ? otherDeductions : 0;
  const taxable = Math.max(0, grossIncome - r.standardDeduction - deductions);
  const beforeRebate = (() => { let t = 0, lower = 0; for (const s of r.slabs) { const u = s.upTo ?? Infinity; if (taxable > lower) t += (Math.min(taxable, u) - lower) * s.rate; lower = u; } return t; })();
  const afterRebate = slabTax(taxable, r);
  const withSur = withSurcharge(taxable, r);
  const cess = withSur * r.cessRate;
  return {
    grossIncome, standardDeduction: r.standardDeduction, chapterVIA: deductions, taxable,
    taxOnIncome: Math.round(beforeRebate), rebate87A: Math.round(beforeRebate - afterRebate), surcharge: Math.round(withSur - afterRebate),
    cess: Math.round(cess), totalTax: Math.round(withSur + cess),
  };
}

/**
 * This month's TDS: (projected annual tax − TDS already deducted this FY) ÷ months left including this one.
 * Spreads under/over-deduction across the remaining months instead of a flat annual/12.
 */
export function monthlyTds(p: { projectedAnnualIncome: number; deductedSoFar: number; monthsLeft: number; regime: TaxRegime; declaredDeductions?: number }): number {
  if (p.projectedAnnualIncome <= 0 || p.monthsLeft <= 0) return 0;
  const remaining = annualTax(p.projectedAnnualIncome, p.regime, p.declaredDeductions ?? 0) - p.deductedSoFar;
  return Math.max(0, Math.round(remaining / p.monthsLeft));
}

export function pickRegime(rows: TaxRegime[], fy: number, regime: 'old' | 'new'): TaxRegime {
  const own = rows.filter((r) => r.regime === regime && r.fyStartYear <= fy).sort((a, b) => b.fyStartYear - a.fyStartYear)[0];
  return own ?? BUILT_IN_REGIMES.find((r) => r.regime === regime)!;
}
