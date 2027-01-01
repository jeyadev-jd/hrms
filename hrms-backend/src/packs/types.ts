/**
 * Jurisdiction pack contract (review CR-01/03, FR-JUR-003, FR-PEN-001..005, FR-CFG-002, FR-DOC-008, FR-CLM-001).
 *
 * The core (attendance, leave, payroll run lifecycle, approvals, RBAC, audit) knows no country. Everything that
 * depends on a country, state, emirate or free zone lives in a pack that implements this interface. To add a
 * country: create src/packs/<code>/index.ts exporting a JurisdictionPack and add it to src/packs/registry.ts.
 * Nothing else in the core changes; if it has to, that is a core defect (review R7, CR-22).
 */
import type { SettingDecl } from '../lib/settings';
import type { Tx } from '../lib/prisma';

export type LineKind = 'earning' | 'deduction' | 'employer';
export interface PayLine { code: string; name: string; kind: LineKind; amount: number; sortOrder: number }

/** A salary component as the core sees it. `classes` are pack-defined wage classes (e.g. 'basic', 'pf', 'pension'). */
export interface ComponentLine { kind?: 'earning' | 'deduction'; code: string; name: string; monthly: number; isTaxable: boolean; sortOrder: number; classes: string[] }
export interface Adjustment { code: string; label: string; kind: 'earning' | 'deduction'; amount: number; isTaxable: boolean }

/** Facts about the employee that packs may need (R1: jurisdiction per employee). */
export interface EmployeeFacts {
  nationality: string | null; dateOfBirth: Date | null; joiningDate: Date; lastWorkingDate: Date | null;
  employmentType: string; gender: string | null; region: string | null; zone: string | null;
  /** True when the last working day falls in this period (final settlement). */
  leavesThisPeriod: boolean;
}

export interface EmployeeInputArgs {
  /** NK-4: standalone full-month estimate, without earlier payslips or declarations. */
  preview?: boolean;
  employee: { id: bigint; gender: string | null; dateOfBirth: Date | null; joiningDate: Date; lastWorkingDate: Date | null; employmentType: string; region: string | null };
  period: string; month: number; year: number; start: Date; end: Date;
  base: Record<string, unknown>;
  structure: { taxRegime: string; declaredDeductions: number; lines: ComponentLine[] };
  /** Unused encashable leave in a settlement month (the core reads the leave ledger). */
  leaveToEncash: number;
  leavesThisPeriod: boolean;
}

/** Mutable working state for one employee-period. Calculators read it and append lines. */
export interface CalcContext {
  month: number; year: number; calendarDays: number; payableDays: number; lopDays: number; daysForSalary: number; factor: number;
  structure: { lines: ComponentLine[]; flags: Record<string, unknown> };
  employee: EmployeeFacts;
  /** Pack inputs gathered by the pack's prepare() step (rates, slabs, settings, history). */
  params: Record<string, unknown>;
  lines: PayLine[];
  sums: { gross: number; taxable: number; structural: number; byClass: Record<string, number> };
  /** Filing data for statutory files and the payslip snapshot. */
  statutory: Record<string, unknown>;
  /** Provisions that are not paid this period (e.g. end-of-service accrual). */
  accruals: { code: string; label: string; amount: number }[];
}

/** FR-PEN-001: one statutory obligation's calculation. `obligation` groups alternatives (FR-PEN-003). */
export interface Calculator {
  code: string;
  label: string;
  obligation?: string;
  /** Marks the default among alternatives for the same obligation. */
  isDefault?: boolean;
  run(ctx: CalcContext): void;
}

/** FR-DOC-008: document types the pack registers, with validation and expiry rules. */
export interface DocumentTypeDecl { code: string; label: string; sensitive: boolean; expiryRequired?: boolean; numberPattern?: string }

/** Statutory or bank file produced from a finalised run (R5). */
export interface PackFile {
  code: string; label: string;
  build(input: { run: { publicId: string; period: Date; paidAt: Date | null; currency: string }; slips: { snapshot: Record<string, unknown>; gross: number; net: number; lines: { code: string; kind: string; amount: number }[] }[]; entity: { registrations: Record<string, unknown>; name: string } }): { name: string; mime: string; body: string };
}

/** FR-CLM-001: tax on expense claims (GST, VAT...). */
export interface ClaimTax {
  kind: string; // 'gst' | 'vat' | ...
  label: string;
  validateTaxId(id: string): { ok: boolean; reason?: string; region?: string | null };
  rates: readonly number[];
}

export interface PackRetention {
  /** Employee file after exit (years). */
  employeeRecordYears: number;
  /** Payroll, tax and statutory filings (years after the end of the tax year). */
  payrollYears: number;
  /** Personal-data breach: hours to notify the regulator (FR-PRV-007), null if the law sets no fixed limit. */
  breachNotifyHours: number | null;
  /** Laws the figures come from. */
  sources: string[];
  /** True only after counsel sign-off for this pack version. */
  verified: boolean;
}

export interface JurisdictionPack {
  code: string;            // 'IN', 'AE', 'AE-DIFC'
  name: string;
  country: string;         // ISO 3166-1 alpha-2
  currency: string;        // default currency for new entities
  locale: string;
  version: string;         // pack version (FR-JUR-003)
  defaultWeekend: number[];
  /** Settings this pack declares (FR-CFG-002); merged into the settings registry. */
  settings: SettingDecl[];
  /** Salary components a new client starts with. */
  defaultComponents: { code: string; name: string; kind: 'earning' | 'deduction'; calc?: 'fixed' | 'balance'; isPfWage?: boolean; sortOrder: number }[];
  /** Statutory tables kept as data (rates, slabs). Adds what is missing; must not change existing rows. */
  setup?(tx: Tx): Promise<void>;
  /** Map a salary component to wage classes the calculators use. */
  componentClasses(c: { code: string; isPfWage: boolean; isEsiWage: boolean }): string[];
  /** NK-3: bank identifiers and overtime basis belong to the employee's pack. */
  bankDetails(account: string, routing: string): { accountNo: string; ifsc: string } | null;
  overtime: { setting: string; wageClass: string };
  /** Gather inputs for a period (rates, slabs, settings). Runs once per run, not per employee. */
  prepare(p: { period: string; month: number; year: number }): Promise<Record<string, unknown>>;
  /**
   * FR-PEN-002: per-employee inputs on top of prepare(): year-to-date values, declarations, contribution bases,
   * and settlement items (gratuity, leave pay) as adjustments. May read the database through tx.
   */
  employeeInputs(tx: Tx, p: EmployeeInputArgs): Promise<{
    params: Record<string, unknown>;
    adjustments: Adjustment[];
    /** FR-SEP-004: the pack prices unused leave, the core records its ledger items. */
    snapshot: Record<string, unknown> & { encashment: { days: number; amount: number } | null };
  }>;
  calculators: Calculator[];
  /**
   * N-03: value of one encashed leave day for these salary lines (local law decides the wage base).
   * Optional; without it the core uses (lines with class 'basic') / payroll.policy.encashmentDivisor.
   */
  encashmentDayRate?(lines: ComponentLine[], divisor: number): Promise<number>;
  /**
   * S-08: statutory minimum retention for this jurisdiction. The company setting privacy.retention can keep records
   * longer, never shorter. `verified` stays false until counsel signs the figures off (S-08 open item).
   */
  retention: PackRetention;
  /**
   * FR-ESS-001: one row of the employee's in-year tax statement from a finalised payslip snapshot. Optional;
   * without it (no personal income tax, e.g. UAE) the statement shows pay only.
   */
  taxStatementRow?(snapshot: Record<string, unknown>): { taxable: number; taxDeducted: number; otherTax: number };
  /** FR-PEN-004: final dues deadline after the last working day. */
  settlementDue: { days: number; workingDays: boolean };
  documentTypes: DocumentTypeDecl[];
  files: PackFile[];
  claimTax?: ClaimTax;
  /** Snapshot keys that make up run totals, e.g. { epf: ['epfEmployee','epfEmployer'] }. */
  totals: Record<string, string[]>;
  /** FR-LOC-001 / CR-15: extra languages for documents (payslips, letters), e.g. ['ar'], and their labels by key. */
  documentLanguages?: string[];
  translations?: Record<string, Record<string, string>>;
  /** Amount in words for payslips in this pack's language and currency. */
  amountInWords(n: number, currency: string): string;
}
