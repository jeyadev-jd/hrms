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

// Budget 2026 kept the slabs, so tax year 2026-27 (Income-tax Act 2025) uses the same figures (D18).
const NEW_2025 = { standardDeduction: 75000, rebateLimit: 1200000, rebateMax: 60000, cessRate: 0.04, slabs: [{ upTo: 400000, rate: 0 }, { upTo: 800000, rate: 0.05 }, { upTo: 1200000, rate: 0.1 }, { upTo: 1600000, rate: 0.15 }, { upTo: 2000000, rate: 0.2 }, { upTo: 2400000, rate: 0.25 }, { upTo: null, rate: 0.3 }] };
const OLD_2025 = { standardDeduction: 50000, rebateLimit: 500000, rebateMax: 12500, cessRate: 0.04, slabs: [{ upTo: 250000, rate: 0 }, { upTo: 500000, rate: 0.05 }, { upTo: 1000000, rate: 0.2 }, { upTo: null, rate: 0.3 }] };

export const BUILT_IN_REGIMES: TaxRegime[] = [
  { fyStartYear: 2026, regime: 'new', ...NEW_2025 },
  { fyStartYear: 2026, regime: 'old', ...OLD_2025 },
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
  // D19: rebate marginal relief (new regime) - tax just above the rebate limit never exceeds the income above it.
  // ₹12.1 lakh taxable: slab tax ₹61,500 → ₹10,000 (before cess).
  else if (r.regime === 'new') tax = Math.min(tax, taxable - r.rebateLimit);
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
    cess: Math.round(cess), totalTax: annualTax(grossIncome, r, deductions),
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

/**
 * D20: old regime basic exemption by age - 60-79: ₹3 lakh, 80+: ₹5 lakh (first slab widened). New regime has
 * no age-based slabs. Age is taken on the last day of the tax year.
 */
export function ageAdjusted(r: TaxRegime, age: number | null | undefined): TaxRegime {
  if (r.regime !== 'old' || age == null || age < 60) return r;
  const exempt = age >= 80 ? 500000 : 300000;
  const slabs = r.slabs.map((s) => ({ ...s }));
  if (slabs[0].upTo != null && slabs[0].upTo < exempt) {
    slabs[0].upTo = exempt;
    // drop slabs fully covered by the wider exemption
    while (slabs.length > 2 && slabs[1].upTo != null && slabs[1].upTo <= exempt) slabs.splice(1, 1);
  }
  return { ...r, slabs };
}

/** Age on 31 March at the end of the tax year starting in fyStartYear. */
export function ageAtTaxYearEnd(dob: Date | null | undefined, fyStartYear: number): number | null {
  if (!dob) return null;
  const end = new Date(Date.UTC(fyStartYear + 1, 2, 31));
  let age = end.getUTCFullYear() - dob.getUTCFullYear();
  if (end.getUTCMonth() < dob.getUTCMonth() || (end.getUTCMonth() === dob.getUTCMonth() && end.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

/**
 * D20: HRA exemption (old regime) - least of: HRA received; rent paid − 10% of basic; 50% (metro) or 40% of basic.
 * All annual figures.
 */
export function hraExemption(p: { hraReceived: number; basic: number; rentPaid: number; metro: boolean }): number {
  if (p.rentPaid <= 0 || p.hraReceived <= 0) return 0;
  return Math.max(0, Math.round(Math.min(p.hraReceived, p.rentPaid - 0.1 * p.basic, (p.metro ? 0.5 : 0.4) * p.basic)));
}

/** Old-regime section limits (annual). Unknown sections are refused when the declaration is saved. */
export const SECTION_LIMITS: Record<string, number> = { '80C': 150000, '80CCD(1B)': 50000, '80D': 100000, '80E': Number.MAX_SAFE_INTEGER, '80G': Number.MAX_SAFE_INTEGER, '80TTA': 10000, '24(b)': 200000 };
export function cappedSections(sections: Record<string, number>): number {
  return Object.entries(sections).reduce((a, [k, v]) => a + Math.min(Math.max(0, Number(v) || 0), SECTION_LIMITS[k] ?? 0), 0);
}

/** JD-9 / FR-PAY-011: freeze the approved inputs and age-adjusted rates used
 * for this payroll. A resubmission edits the same declaration record. */
export function taxBasis(regimes: TaxRegime[], fy: number, dob: Date | null, fallback: { taxRegime: string; declaredDeductions: number },
  declaration: import('@prisma/client').TaxDeclaration | null) {
  const approved = declaration?.status === 'approved' && declaration.taxYear === fy ? declaration : null;
  const choice = approved?.regime ?? (fallback.taxRegime === 'old' ? 'old' : 'new');
  const regime = ageAdjusted(pickRegime(regimes, fy, choice), ageAtTaxYearEnd(dob, fy));
  const old = choice === 'old';
  return {
    regime, submissionNo: approved?.submissionNo ?? null,
    prevEmployerIncome: Number(approved?.prevEmployerIncome ?? 0), prevEmployerTds: Number(approved?.prevEmployerTds ?? 0),
    rentPaid: old ? Number(approved?.rentPaidAnnual ?? 0) : 0, metro: approved?.metroCity ?? false,
    deductions: !old ? 0 : approved ? cappedSections(approved.sections as Record<string, number>) : fallback.declaredDeductions,
  };
}

export type TaxBasis = ReturnType<typeof taxBasis>;

/** JD-9: count actual basic pay and rent allowance at exit and on the annual statement. */
export function housingPay(lines: { code: string; amount: number }[]) {
  let basic = 0, hraReceived = 0;
  for (const line of lines) {
    if (line.code === 'BASIC' || line.code === 'DA') basic += line.amount;
    if (line.code === 'HRA') hraReceived += line.amount;
  }
  return { basic, hraReceived };
}

/**
 * D18: Income-tax Act 2025 from 1 Apr 2026 - "tax year" replaces FY/AY; Form 16 becomes Form 130 and Form 24Q
 * becomes Form 138. Earlier periods keep the old names.
 */
export function taxForms(fyStartYear: number) {
  const newAct = fyStartYear >= 2026;
  return {
    yearLabel: `${newAct ? 'Tax year' : 'FY'} ${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, '0')}`,
    annualCertificate: newAct ? 'Form 130' : 'Form 16',
    quarterlyReturn: newAct ? 'Form 138' : 'Form 24Q',
    act: newAct ? 'Income-tax Act, 2025' : 'Income-tax Act, 1961',
  };
}
