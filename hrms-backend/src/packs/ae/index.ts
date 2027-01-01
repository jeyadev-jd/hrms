/**
 * UAE mainland pack v0.1 (review §9, CR-22): Federal Decree-Law 33/2021. No personal income tax on salary.
 * All figures must be confirmed by a UAE payroll specialist before go-live.
 */
import type { Tx } from '../../lib/prisma';
import { getSetting } from '../../lib/settings';
import { r2 } from '../engine';
import type { Adjustment, ClaimTax, JurisdictionPack } from '../types';
import { amountWords } from '../words';
import { AE_SETTINGS } from './settings';
import { gratuity, pension, savingsScheme, uaeDailyBasic, type UaeParams } from './calculators';
import { WPS_SIF } from './wps';
import { AR } from './arabic';

/** UAE TRN: 15 digits starting with 100. */
export const VAT_CLAIM_TAX: ClaimTax = {
  kind: 'vat', label: 'VAT', rates: [0, 5],
  validateTaxId(id) { return /^100\d{12}$/.test(id) ? { ok: true, region: null } : { ok: false, reason: 'A TRN is 15 digits starting with 100' }; },
};

export const AE_DOCUMENT_TYPES = [
  { code: 'emirates_id', label: 'Emirates ID', sensitive: true, expiryRequired: true, numberPattern: '^784-?[0-9]{4}-?[0-9]{7}-?[0-9]$' },
  { code: 'passport', label: 'Passport', sensitive: true, expiryRequired: true },
  { code: 'residence_visa', label: 'Residence visa', sensitive: true, expiryRequired: true },
  { code: 'work_permit', label: 'Work permit / labour card', sensitive: false, expiryRequired: true },
];

/** FR-PEN-002: pension uses the contribution salary fixed in January (or at joining) for the calendar year. */
export async function pensionBase(tx: Tx, employeeId: bigint, year: number, components: string[]) {
  const s = await tx.salaryStructure.findFirst({
    where: { employeeId, effectiveFrom: { lte: new Date(Date.UTC(year, 0, 31)) } }, orderBy: { effectiveFrom: 'desc' }, include: { lines: { include: { component: true } } },
  }) ?? await tx.salaryStructure.findFirst({ where: { employeeId, effectiveFrom: { gte: new Date(Date.UTC(year, 0, 1)) } }, orderBy: { effectiveFrom: 'asc' }, include: { lines: { include: { component: true } } } });
  return s ? s.lines.filter((l) => l.component.kind === 'earning' && components.includes(l.component.code)).reduce((a, l) => a + Number(l.monthlyAmount), 0) : 0;
}

export const uaeBase = async () => ({ pension: await getSetting('ae.pension'), gratuity: await getSetting('ae.gratuity'), savings: await getSetting('ae.savings') });

export async function uaeEmployeeInputs(tx: Tx, a: Parameters<JurisdictionPack['employeeInputs']>[1]) {
  const b = a.base as unknown as UaeParams;
  const adjustments: Adjustment[] = [];
  // Final settlement: unused annual leave at basic per calendar day (Art. 29).
  const leave = a.leaveToEncash > 0 ? { days: a.leaveToEncash, amount: r2(uaeDailyBasic(a.structure.lines) * a.leaveToEncash) } : null;
  if (leave) adjustments.push({ code: 'LEAVE_PAY', label: `Unused leave (${leave.days} days)`, kind: 'earning', amount: leave.amount, isTaxable: false });
  return { adjustments, params: { ...a.base, pensionBase: await pensionBase(tx, a.employee.id, a.year, b.pension.components) }, snapshot: { leavePay: leave, encashment: leave } };
}

export const UAE: JurisdictionPack = {
  code: 'AE', name: 'UAE mainland', country: 'AE', currency: 'AED', locale: 'en-AE', version: '0.1.0', defaultWeekend: [0, 6],
  overtime: { setting: 'ae.overtime', wageClass: 'basic' },
  bankDetails(account, routing) {
    const accountNo = account.replace(/ /g, '').toUpperCase();
    if (routing || !/^AE\d{21}$/.test(accountNo)) return null;
    // IBAN mod 97: move AE and the check digits to the end (A=10, E=14).
    const digits = accountNo.slice(4) + '1014' + accountNo.slice(2, 4);
    return BigInt(digits) % 97n === 1n ? { accountNo, ifsc: '' } : null;
  },
  settings: AE_SETTINGS,
  defaultComponents: [
    { code: 'BASIC', name: 'Basic Salary', kind: 'earning', sortOrder: 1 },
    { code: 'HRA', name: 'Housing Allowance', kind: 'earning', sortOrder: 2 },
    { code: 'CONV', name: 'Transport Allowance', kind: 'earning', sortOrder: 3 },
    { code: 'SPECIAL', name: 'Other Allowance', kind: 'earning', calc: 'balance', sortOrder: 4 },
  ],
  componentClasses: (c) => (c.code === 'BASIC' ? ['basic'] : []),
  prepare: uaeBase,
  employeeInputs: uaeEmployeeInputs,
  calculators: [pension, gratuity, savingsScheme],
  retention: {
    employeeRecordYears: 2, payrollYears: 5, breachNotifyHours: null,
    sources: ['Federal Decree-Law 33 of 2021 (worker files: at least 2 years after end of service)', 'Federal Decree-Law 45 of 2021 (PDPL; executive regulations pending)', 'Federal Decree-Law 47 of 2022 / VAT records (claims)'],
    verified: false,
  },
  settlementDue: { days: 14, workingDays: false },
  documentTypes: AE_DOCUMENT_TYPES,
  files: [WPS_SIF],
  claimTax: VAT_CLAIM_TAX,
  totals: { pension: ['pensionEmployee', 'pensionEmployer'] },
  documentLanguages: ['ar'],
  translations: { ar: AR },
  amountInWords: (n) => amountWords(n, 'UAE Dirhams', 'Fils'),
};
