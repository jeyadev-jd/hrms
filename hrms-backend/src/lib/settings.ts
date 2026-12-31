import { z } from 'zod';
import { prisma, type Tx } from './prisma';
import { PACK_SETTINGS } from '../packs/settings-index';

/**
 * CR-04 / CR-05 / FR-CFG-002: every setting the system reads is declared here, with its fields, types,
 * allowed values, default and owner. The Settings screen is generated from these declarations and the API
 * validates against them. Code must read settings through getSetting() so the default lives in one place.
 *
 * Owner: 'system' = Super Admin only; 'hr' = HR Admin or Super Admin.
 * Pack: the jurisdiction pack a setting belongs to ('core' = country-neutral).
 */
export type FieldType = 'number' | 'integer' | 'boolean' | 'enum' | 'string' | 'json';
export interface FieldDecl {
  name: string; label: string; type: FieldType; default: unknown;
  min?: number; max?: number; options?: readonly string[]; help?: string;
}
/** pack: 'core' or the code of the jurisdiction pack that declares it ('IN', 'AE', 'AE-DIFC'...). */
export interface SettingDecl { key: string; label: string; owner: 'system' | 'hr'; pack: string; help: string; fields: FieldDecl[]; schema?: z.ZodTypeAny }


const CORE_SETTINGS: SettingDecl[] = [
  {
    key: 'company.profile', label: 'Company profile', owner: 'system', pack: 'core', help: 'Name on payslips and letters; tax year start; time zone.',
    fields: [
      { name: 'name', label: 'Company name', type: 'string', default: 'Company', max: 200 },
      { name: 'logoUrl', label: 'Logo URL', type: 'string', default: '', max: 500 },
      { name: 'financialYearStartMonth', label: 'Tax year starts (month)', type: 'integer', default: 4, min: 1, max: 12 },
      { name: 'timeZone', label: 'Time zone', type: 'string', default: 'Asia/Kolkata', max: 60 },
    ],
  },
  {
    key: 'security.password', label: 'Passwords', owner: 'system', pack: 'core', help: 'Applies to new and changed passwords.',
    fields: [
      { name: 'minLength', label: 'Minimum length', type: 'integer', default: 10, min: 10, max: 64 },
      { name: 'breachCheck', label: 'Breached-password check', type: 'enum', default: 'hibp', options: ['hibp', 'off'], help: 'hibp: refuse passwords found in known breaches (Have I Been Pwned range API; only the first 5 characters of the SHA-1 hash leave the server)' },
    ],
  },
  {
    key: 'employee.codePattern', label: 'Employee code', owner: 'hr', pack: 'core', help: 'Format of new employee codes, e.g. EMP00042.',
    fields: [
      { name: 'prefix', label: 'Prefix', type: 'string', default: 'EMP', max: 6, help: '1-6 capital letters' },
      { name: 'width', label: 'Digits', type: 'integer', default: 5, min: 3, max: 8 },
    ],
    schema: z.object({ prefix: z.string().regex(/^[A-Z]{1,6}$/), width: z.number().int().min(3).max(8) }).strict(),
  },
  {
    key: 'attendance.policy', label: 'Day status', owner: 'hr', pack: 'core', help: 'Share of the shift worked for Present and Half day.',
    fields: [
      { name: 'presentRatio', label: 'Present at (share of shift)', type: 'number', default: 0.75, min: 0.1, max: 1 },
      { name: 'halfDayRatio', label: 'Half day at (share of shift)', type: 'number', default: 0.4, min: 0.1, max: 1 },
    ],
  },
  {
    key: 'attendance.overtime', label: 'Overtime pay', owner: 'hr', pack: 'core', help: 'Hourly rate = fixed monthly gross ÷ days ÷ hours × multiplier.',
    fields: [
      { name: 'rateMultiplier', label: 'Multiplier', type: 'number', default: 2, min: 1, max: 3 },
      { name: 'hoursPerDay', label: 'Hours per day', type: 'number', default: 8, min: 4, max: 12 },
      { name: 'daysPerMonth', label: 'Days per month', type: 'integer', default: 26, min: 20, max: 31 },
    ],
  },
  {
    key: 'attendance.compOff', label: 'Comp-off', owner: 'hr', pack: 'core', help: 'Claim window and lapse for comp-off days.',
    fields: [
      { name: 'claimWithinDays', label: 'Claim within (days)', type: 'integer', default: 30, min: 1, max: 365 },
      { name: 'expiryDays', label: 'Lapses after (days)', type: 'integer', default: 90, min: 7, max: 365 },
    ],
  },
  {
    key: 'leave.policy', label: 'Leave requests', owner: 'hr', pack: 'core', help: 'How far back an employee may apply.',
    fields: [
      { name: 'allowBackdatedDays', label: 'Back-dated up to (days)', type: 'integer', default: 7, min: 0, max: 90 },
      // CR-14 / D30: company leave options
      { name: 'sandwichRule', label: 'Sandwich rule', type: 'boolean', default: false, help: 'Holidays and weekly offs between two leave days count as leave' },
      { name: 'proRataOnJoin', label: 'Pro-rata credit for joiners', type: 'boolean', default: true, help: 'Off: joiners get the full yearly quota' },
      { name: 'negativeBalanceDays', label: 'Negative balance allowed (days)', type: 'number', default: 0, min: 0, max: 30, help: 'Paid leave may go below zero by this much' },
    ],
  },
  {
    key: 'payroll.policy', label: 'Payroll policy', owner: 'hr', pack: 'core', help: 'CR-13: company choices for pay days, loss of pay and sign-off.',
    fields: [
      { name: 'payableDaysBasis', label: 'Month length for pay', type: 'enum', default: 'calendar', options: ['calendar', 'fixed_30', 'fixed_26'], help: 'Salary per day = monthly ÷ this' },
      { name: 'missingAttendanceIsLop', label: 'No punch = loss of pay', type: 'boolean', default: false, help: 'Off by default: a missing punch is flagged, not deducted' },
      { name: 'encashmentDivisor', label: 'Leave encashment divisor', type: 'integer', default: 26, min: 20, max: 31 },
      { name: 'makerChecker', label: 'Finalising a run', type: 'enum', default: 'different_user', options: ['different_user', 'self_with_reason'], help: 'self_with_reason: one-person payroll teams; the reason is audited' },
      { name: 'attendanceCutoffDay', label: 'Attendance cut-off day', type: 'integer', default: 0, min: 0, max: 28, help: 'D28: 0 = calendar month. 20 = the run counts attendance from the 21st of last month to the 20th' },
    ],
  },
  {
    key: 'platform.modules', label: 'Modules', owner: 'system', pack: 'core', help: 'FR-MOD-001: switch optional modules off for this client.',
    fields: [
      { name: 'claims', label: 'Expense claims', type: 'boolean', default: true },
      { name: 'overtime', label: 'Overtime and comp-off', type: 'boolean', default: true },
      { name: 'documents', label: 'Documents and letters', type: 'boolean', default: true },
      { name: 'announcements', label: 'Announcements and policies', type: 'boolean', default: true },
      { name: 'imports', label: 'Excel imports', type: 'boolean', default: true },
      { name: 'reports', label: 'Reports', type: 'boolean', default: true },
      { name: 'assets', label: 'Assets', type: 'boolean', default: true },
      { name: 'training', label: 'Training', type: 'boolean', default: true },
      { name: 'performance', label: 'Performance reviews', type: 'boolean', default: true },
      { name: 'recruitment', label: 'Recruitment', type: 'boolean', default: true },
    ],
  },
  {
    key: 'privacy.retention', label: 'Retention', owner: 'system', pack: 'core', help: 'How long records are kept. Statutory minimums apply.',
    fields: [
      { name: 'employeeRecordYears', label: 'Employee records (years after exit, 0 = country minimum)', type: 'integer', default: 0, min: 0, max: 20, help: 'Can only lengthen the country pack minimum (S-08), never shorten it' },
      { name: 'geoDays', label: 'Punch locations (days)', type: 'integer', default: 90, min: 30, max: 3650 },
      { name: 'deletedDocumentDays', label: 'Deleted files (days)', type: 'integer', default: 30, min: 1, max: 365 },
      { name: 'auditYears', label: 'Audit log (years)', type: 'integer', default: 8, min: 1, max: 20 },
    ],
  },
];

/** Core settings plus every pack's declarations (src/packs/settings-index.ts). */
export const SETTINGS: SettingDecl[] = [...CORE_SETTINGS, ...PACK_SETTINGS];

// Never let an extension silently replace an existing setting's owner or validation.
export const SETTING_BY_KEY = new Map<string, SettingDecl>();
for (const declaration of SETTINGS) {
  if (SETTING_BY_KEY.has(declaration.key)) throw new Error(`Duplicate setting key: ${declaration.key}`);
  SETTING_BY_KEY.set(declaration.key, declaration);
}

function fieldSchema(f: FieldDecl): z.ZodTypeAny {
  switch (f.type) {
    case 'number': return z.number().min(f.min ?? -Infinity).max(f.max ?? Infinity);
    case 'integer': return z.number().int().min(f.min ?? -Infinity).max(f.max ?? Infinity);
    case 'boolean': return z.boolean();
    case 'enum': return z.enum(f.options as [string, ...string[]]);
    case 'string': return z.string().max(f.max ?? 500);
    case 'json': return z.unknown();
  }
}

/** Zod schema for a whole setting value; missing fields fall back to their defaults. */
export function settingSchema(d: SettingDecl): z.ZodTypeAny {
  if (d.schema) return d.schema;
  return z.object(Object.fromEntries(d.fields.map((f) => [f.name, fieldSchema(f).optional()]))).strict();
}

export function defaultsOf(d: SettingDecl): Record<string, unknown> {
  return Object.fromEntries(d.fields.map((f) => [f.name, f.default]));
}

/** Effective value: declared defaults overlaid with the saved value. */
export async function getSetting<T = Record<string, unknown>>(key: string, db: Tx | typeof prisma = prisma): Promise<T> {
  const d = SETTING_BY_KEY.get(key);
  if (!d) throw new Error(`Undeclared setting ${key}`);
  const row = await db.setting.findUnique({ where: { key } });
  const saved = (row?.value as Record<string, unknown> | undefined) ?? {};
  const merged: Record<string, unknown> = { ...defaultsOf(d) };
  for (const [k, v] of Object.entries(saved)) if (v !== undefined) merged[k] = v;
  return merged as T;
}
