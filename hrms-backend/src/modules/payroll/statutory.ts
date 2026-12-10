import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { toDate } from '../../lib/dates';

/**
 * Indian statutory contribution rates (FR-PAY-003). Stored as data in statutory_configs, versioned by date;
 * these defaults apply when no row exists. Values per EPF & MP Act 1952 and ESI Act 1948 as of 2026.
 */
export interface StatutoryRates {
  pfWageCeiling: number;      // 15000 - statutory wage ceiling for EPF/EPS/EDLI
  pfEmployeeRate: number;     // 0.12
  pfEmployerRate: number;     // 0.12 total employer share (EPS + EPF)
  epsRate: number;            // 0.0833 of wages up to the ceiling -> pension fund
  pfOnActualWage: boolean;    // false: contributions restricted to the ceiling
  edliRate: number;           // 0.005
  edliAdminRate: number;      // 0 (waived since 2017)
  pfAdminRate: number;        // 0.005 (EPF admin charges, A/c 2)
  esiWageThreshold: number;   // 21000 (25000 for persons with disability)
  esiEmployeeRate: number;    // 0.0075
  esiEmployerRate: number;    // 0.0325
  esiDailyExemption: number;  // 176 - average daily wage at/below which the employee share is waived
}

export const DEFAULT_RATES: StatutoryRates = {
  pfWageCeiling: 15000, pfEmployeeRate: 0.12, pfEmployerRate: 0.12, epsRate: 0.0833, pfOnActualWage: false,
  edliRate: 0.005, edliAdminRate: 0, pfAdminRate: 0.005,
  esiWageThreshold: 21000, esiEmployeeRate: 0.0075, esiEmployerRate: 0.0325, esiDailyExemption: 176,
};

export async function ratesFor(period: string): Promise<StatutoryRates & { validFrom: string | null }> {
  const row = await prisma.statutoryConfig.findFirst({ where: { validFrom: { lte: toDate(period) } }, orderBy: { validFrom: 'desc' } });
  return { ...DEFAULT_RATES, ...((row?.rates as Partial<StatutoryRates>) ?? {}), validFrom: row ? row.validFrom.toISOString().slice(0, 10) : null };
}

export type PtSlabRow = Prisma.PtSlabGetPayload<object>;

/** Monthly professional tax for a state, gross and month (state slabs, month-specific rows win). */
export function professionalTax(slabs: PtSlabRow[], monthlyGross: number, month: number, gender?: string | null): number {
  if (monthlyGross <= 0) return 0;
  const fits = (s: PtSlabRow) =>
    monthlyGross >= Number(s.minSalary) && (s.maxSalary === null || monthlyGross <= Number(s.maxSalary)) &&
    (!s.gender || s.gender.toLowerCase() === (gender ?? '').toLowerCase());
  const specific = slabs.filter((s) => s.month === month && fits(s));
  const general = slabs.filter((s) => s.month === null && fits(s));
  // Prefer gender-specific rows over generic ones.
  const pick = (rows: PtSlabRow[]) => rows.sort((a, b) => Number(!!b.gender) - Number(!!a.gender))[0];
  const s = pick(specific) ?? pick(general);
  return s ? Number(s.amount) : 0;
}

/** Default slabs (monthly view). Tamil Nadu levies half-yearly; shown here as its monthly equivalent. */
export const DEFAULT_PT_SLABS: { state: string; min: number; max: number | null; amount: number; month?: number; gender?: string }[] = [
  // Tamil Nadu: half-yearly slabs (G.O. 2024: 180/425/930/1025/1250 on half-yearly income) shown per month.
  // The top band rounds to 208 as in the ASPCV payroll workbook. Confirm with the client's finance team.
  { state: 'Tamil Nadu', min: 0, max: 3500, amount: 0 }, { state: 'Tamil Nadu', min: 3500.01, max: 5000, amount: 30 },
  { state: 'Tamil Nadu', min: 5000.01, max: 7500, amount: 70.83 }, { state: 'Tamil Nadu', min: 7500.01, max: 10000, amount: 155 },
  { state: 'Tamil Nadu', min: 10000.01, max: 12500, amount: 170.83 }, { state: 'Tamil Nadu', min: 12500.01, max: null, amount: 208 },
  // Karnataka (300 in February)
  { state: 'Karnataka', min: 0, max: 24999.99, amount: 0 }, { state: 'Karnataka', min: 25000, max: null, amount: 200 },
  { state: 'Karnataka', min: 25000, max: null, amount: 300, month: 2 },
  // Maharashtra (300 in February)
  { state: 'Maharashtra', min: 0, max: 7500, amount: 0 }, { state: 'Maharashtra', min: 7500.01, max: 10000, amount: 175 },
  { state: 'Maharashtra', min: 10000.01, max: null, amount: 200 }, { state: 'Maharashtra', min: 10000.01, max: null, amount: 300, month: 2 },
  { state: 'Maharashtra', min: 0, max: 25000, amount: 0, gender: 'female' },
  // Telangana
  { state: 'Telangana', min: 0, max: 15000, amount: 0 }, { state: 'Telangana', min: 15000.01, max: 20000, amount: 150 },
  { state: 'Telangana', min: 20000.01, max: null, amount: 200 },
  // West Bengal
  { state: 'West Bengal', min: 0, max: 10000, amount: 0 }, { state: 'West Bengal', min: 10000.01, max: 15000, amount: 110 },
  { state: 'West Bengal', min: 15000.01, max: 25000, amount: 130 }, { state: 'West Bengal', min: 25000.01, max: 40000, amount: 150 },
  { state: 'West Bengal', min: 40000.01, max: null, amount: 200 },
];

/**
 * Labour Welfare Fund (state Acts). Deducted only in the listed months. Amounts are the commonly
 * notified flat rates; the client's finance team must confirm them before go-live.
 */
export interface LwfRule { state: string; months: number[]; employee: number; employer: number }
export const DEFAULT_LWF: LwfRule[] = [
  { state: 'Tamil Nadu', months: [12], employee: 20, employer: 40 },
  { state: 'Karnataka', months: [12], employee: 50, employer: 100 },
  { state: 'Maharashtra', months: [6, 12], employee: 25, employer: 75 },
  { state: 'Telangana', months: [12], employee: 2, employer: 5 },
  { state: 'West Bengal', months: [6, 12], employee: 3, employer: 15 },
];
export function lwfFor(rules: LwfRule[], state: string | null | undefined, month: number) {
  const r = rules.find((x) => x.state.toLowerCase() === (state ?? '').toLowerCase());
  return r && r.months.includes(month) ? { employee: r.employee, employer: r.employer } : { employee: 0, employer: 0 };
}
export async function lwfRules(): Promise<LwfRule[]> {
  const row = await prisma.setting.findUnique({ where: { key: 'payroll.lwf' } });
  return ((row?.value as { rules?: LwfRule[] } | undefined)?.rules) ?? DEFAULT_LWF;
}
