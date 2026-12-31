/**
 * India pack v1.0 (review CR-03, CR-10, CR-11; v0.3 §4-§5). All states. Figures need the client's finance sign-off.
 */
import type { Tx } from '../../lib/prisma';
import { toDate } from '../../lib/dates';
import { getSetting } from '../../lib/settings';
import { r2 } from '../engine';
import type { Adjustment, ComponentLine, JurisdictionPack } from '../types';
import { INDIA_CALCULATORS, codeWages } from './calculators';
import { IN_SETTINGS } from './settings';
import { lwfFor, lwfRules, ratesFor, type LwfRule } from './statutory';
import { BUILT_IN_REGIMES, ageAdjusted, ageAtTaxYearEnd, cappedSections, financialYearOf, hraExemption, pickRegime, type TaxRegime } from './tds';
import { amountInWords } from './gst';
import { GST_CLAIM_TAX } from './claim-tax';
import { INDIA_FILES } from './files';
import { IN_COMPONENTS, setupIndia } from './setup';
import { prisma } from '../../lib/prisma';

export interface GratuityPolicy { enabled: boolean; minYears: number; fixedTermMinYears: number; daysPerYear: number; divisor: number; cap: number }

export async function taxRegimes(): Promise<TaxRegime[]> {
  const rows = await prisma.taxSlabConfig.findMany();
  const db = rows.map((r) => ({
    fyStartYear: r.fyStartYear, regime: r.regime, standardDeduction: Number(r.standardDeduction), rebateLimit: Number(r.rebateLimit),
    rebateMax: Number(r.rebateMax), cessRate: Number(r.cessRate), slabs: r.slabs as unknown as TaxRegime['slabs'],
  }));
  return [...BUILT_IN_REGIMES.filter((b) => !db.some((d) => d.fyStartYear === b.fyStartYear && d.regime === b.regime)), ...db];
}

/**
 * CR-10 / D16: gratuity = daysPerYear/divisor × last monthly code wages × completed years (a final part-year of
 * 6 months or more counts). Permanent staff after minYears; fixed-term (contract) after fixedTermMinYears. Capped.
 */
export function gratuityAmount(p: { joining: Date; lastDay: Date; monthlyWages: number; fixedTerm: boolean; policy: GratuityPolicy }) {
  if (!p.policy.enabled) return null;
  const months = (p.lastDay.getUTCFullYear() - p.joining.getUTCFullYear()) * 12 + (p.lastDay.getUTCMonth() - p.joining.getUTCMonth()) - (p.lastDay.getUTCDate() < p.joining.getUTCDate() ? 1 : 0);
  if (months / 12 < (p.fixedTerm ? p.policy.fixedTermMinYears : p.policy.minYears)) return null;
  const years = Math.floor(months / 12) + (months % 12 >= 6 ? 1 : 0);
  return { years, amount: r2(Math.min(p.policy.cap, (p.policy.daysPerYear / p.policy.divisor) * p.monthlyWages * years)) };
}

const monthlyWages = async (lines: ComponentLine[]) => {
  const pf = lines.filter((l) => l.classes.includes('pf')).reduce((a, l) => a + l.monthly, 0);
  const total = lines.reduce((a, l) => a + l.monthly, 0);
  return codeWages(pf, total, await getSetting('payroll.wageRule')).wages;
};

export const INDIA: JurisdictionPack = {
  code: 'IN', name: 'India', country: 'IN', currency: 'INR', locale: 'en-IN', version: '1.0.0', defaultWeekend: [0],
  overtime: { setting: 'attendance.overtime', wageClass: 'pf' },
  bankDetails(accountNo, routing) {
    const ifsc = routing.toUpperCase();
    return /^\d{9,18}$/.test(accountNo) && /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc) ? { accountNo, ifsc } : null;
  },
  settings: IN_SETTINGS,
  defaultComponents: [...IN_COMPONENTS],
  setup: setupIndia,
  componentClasses: (c) => [...(c.isPfWage ? ['pf'] : []), ...(c.isEsiWage ? ['esi'] : []), ...(['BASIC', 'DA'].includes(c.code) ? ['basic'] : [])],
  async prepare({ period }) {
    return { rates: await ratesFor(period), regimes: await taxRegimes(), lwfRules: await lwfRules(), wageRule: await getSetting('payroll.wageRule'), bonus: await getSetting('payroll.bonus'), gratuity: await getSetting('payroll.gratuity'), policy: await getSetting('payroll.policy') };
  },
  async employeeInputs(tx: Tx, a) {
    const b = a.base as { regimes: TaxRegime[]; lwfRules: LwfRule[]; gratuity: GratuityPolicy; policy: { encashmentDivisor: number } };
    const adjustments: Adjustment[] = [];
    const wages = await monthlyWages(a.structure.lines);
    const enc = a.leaveToEncash > 0 ? { days: a.leaveToEncash, amount: r2((wages / b.policy.encashmentDivisor) * a.leaveToEncash) } : null; // D26
    if (enc) adjustments.push({ code: 'LEAVE_ENC', label: `Leave encashment (${enc.days} days)`, kind: 'earning', amount: enc.amount, isTaxable: true });
    const grat = a.leavesThisPeriod && a.employee.lastWorkingDate
      ? gratuityAmount({ joining: a.employee.joiningDate, lastDay: a.employee.lastWorkingDate, monthlyWages: wages, fixedTerm: a.employee.employmentType === 'contract', policy: b.gratuity }) : null;
    if (grat) adjustments.push({ code: 'GRATUITY', label: `Gratuity (${grat.years} years)`, kind: 'earning', amount: grat.amount, isTaxable: false });

    // YTD for TDS: finalised payslips earlier in this tax year.
    const fy = financialYearOf(a.month, a.year);
    const ytd = a.preview ? [] : await tx.payslip.findMany({ where: { employeeId: a.employee.id, run: { status: { in: ['finalised', 'paid'] }, period: { gte: toDate(`${fy}-04-01`), lt: a.start } } }, select: { snapshot: true } });
    const st = (p: { snapshot: unknown }) => ((p.snapshot as { statutory?: Record<string, number> }).statutory ?? {});
    const ytdTaxable = ytd.reduce((s, p) => s + Number(st(p).taxableThisMonth ?? 0), 0);
    const ytdTds = ytd.reduce((s, p) => s + Number(st(p).tds ?? 0), 0);
    const monthsLeft = a.preview ? 12 : 12 - ((a.month - 4 + 12) % 12);

    // CR-11: an approved declaration decides regime and inputs; else the structure's.
    const decl = a.preview ? null : await tx.taxDeclaration.findUnique({ where: { employeeId_taxYear: { employeeId: a.employee.id, taxYear: fy } } });
    const approved = decl?.status === 'approved' ? decl : null;
    const regimeType = (approved?.regime ?? a.structure.taxRegime) as 'old' | 'new';
    const basic = a.structure.lines.filter((l) => l.code === 'BASIC' || l.code === 'DA').reduce((s, l) => s + l.monthly, 0);
    const hra = a.structure.lines.filter((l) => l.code === 'HRA').reduce((s, l) => s + l.monthly, 0);
    const exemptions = approved && regimeType === 'old'
      ? hraExemption({ hraReceived: hra * 12, basic: basic * 12, rentPaid: Number(approved.rentPaidAnnual), metro: approved.metroCity }) + cappedSections(approved.sections as Record<string, number>) : 0;
    const regime = ageAdjusted(pickRegime(b.regimes, fy, regimeType), ageAtTaxYearEnd(a.employee.dateOfBirth, fy));
    const ptSlabs = a.employee.region ? latestPtVersion(await tx.ptSlab.findMany({ where: { state: a.employee.region, validFrom: { lte: a.end } } })) : [];
    return {
      adjustments,
      params: {
        ...a.base, ptSlabs,
        tax: { regime, ytdTaxableIncome: ytdTaxable, ytdTds, monthsLeftInclThis: monthsLeft, prevEmployerIncome: Number(approved?.prevEmployerIncome ?? 0), prevEmployerTds: Number(approved?.prevEmployerTds ?? 0), exemptions },
        lwf: lwfFor(b.lwfRules, a.employee.region, a.month),
        declaredDeductionsOverride: approved ? 0 : undefined,
      },
      snapshot: { taxRegime: regimeType, encashment: enc, gratuity: grat, declaration: approved ? approved.publicId : null },
    };
  },
  calculators: INDIA_CALCULATORS,
  retention: {
    employeeRecordYears: 8, payrollYears: 8, breachNotifyHours: 72,
    sources: ['Income-tax Act 2025 (books and TDS records)', 'EPF Scheme 1952 / ESI Act 1948 registers', 'Code on Wages 2019 registers', 'DPDP Act 2023 + DPDP Rules 2025 (erase when purpose served, subject to law; breach report within 72 h)'],
    verified: false,
  },
  settlementDue: { days: 2, workingDays: true },
  encashmentDayRate: async (lines, divisor) => r2((await monthlyWages(lines)) / divisor), // N-03, same base as settlement (D26)
  documentTypes: [
    { code: 'pan', label: 'PAN card', sensitive: true, numberPattern: '^[A-Z]{5}[0-9]{4}[A-Z]$' },
    { code: 'aadhaar', label: 'Aadhaar', sensitive: true, numberPattern: '^[0-9]{12}$' },
    { code: 'uan', label: 'UAN', sensitive: false, numberPattern: '^[0-9]{12}$' },
    { code: 'passport', label: 'Passport', sensitive: true, expiryRequired: true },
  ],
  files: INDIA_FILES,
  // FR-ESS-001: taxable pay, TDS and professional tax per month for the tax statement.
  taxStatementRow(snap) {
    const st = (snap.statutory ?? {}) as { taxableThisMonth?: number; tds?: number; pt?: number };
    return { taxable: Number(st.taxableThisMonth ?? 0), taxDeducted: Number(st.tds ?? 0), otherTax: Number(st.pt ?? 0) };
  },
  claimTax: GST_CLAIM_TAX,
  totals: { epf: ['epfEmployee', 'epfEmployer'], eps: ['eps'], esi: ['esiEmployee', 'esiEmployer'], pt: ['pt'], tds: ['tds'] },
  amountInWords: (n) => amountInWords(n),
};

/** D-06: PT slabs are versioned by valid_from; only the newest version in force applies. */
export function latestPtVersion<T extends { validFrom: Date }>(rows: T[]): T[] {
  if (!rows.length) return rows;
  const top = Math.max(...rows.map((r) => r.validFrom.getTime()));
  return rows.filter((r) => r.validFrom.getTime() === top);
}
