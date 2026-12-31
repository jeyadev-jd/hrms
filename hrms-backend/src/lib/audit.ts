import type { Prisma } from '@prisma/client';
import type { Tx } from './prisma';
import type { AuthContext, RequestMeta } from './context';
import { IDENTITY_KEYS } from '../packs/identity';

const SECRET_KEYS = /pass(word)?|token|secret|hash|accountno|pannumber|aadhaar|mfa/i;

/** HP-4: personal details. The entry keeps that the field changed, not its value, because audit rows can never be erased. */
const PERSONAL_KEYS = /^(phone|dateOfBirth|gender|nationality|firstName|lastName|line1|line2|postalCode|geoLat|geoLng|last4|ifsc)$/i;
const PAY_KEYS = /^(ctc|ctcAnnual|annualCtc|monthlyAmount|amount|arrears|lines|gross|net|deductions|employerCost|dayRate|totals?|tax|taxableValue|declaredDeductions|rentPaidAnnual|prevEmployerIncome|prevEmployerTds|sections)$/i;
const maskEmail = (v: string) => v.replace(/^(.).*@/, '$1***@');

/** For readers without the right to see pay: hides amounts at any depth. */
export function hidePay(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hidePay);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, PAY_KEYS.test(k) && v !== null ? '[hidden]' : hidePay(v)]));
}

/** FR-AUD-004: strip secrets, personal details and ID numbers; convert bigint/Decimal/Date to JSON-safe values. */
export function sanitize(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && 'toFixed' in (value as object) && 'd' in (value as object)) return String(value); // Prisma.Decimal
  if (Array.isArray(value)) return value.map(sanitize);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const hide = SECRET_KEYS.test(k) || PERSONAL_KEYS.test(k) || IDENTITY_KEYS.test(k);
      out[k] = v == null ? null : hide ? '[redacted]' : /email$/i.test(k) && typeof v === 'string' ? maskEmail(v) : sanitize(v);
    }
    return out;
  }
  return value;
}

export interface AuditEntry {
  action: string;
  module: string;
  entityId?: string | bigint | null;
  oldValue?: unknown;
  newValue?: unknown;
  result?: 'success' | 'failure';
  actorId?: bigint | null;
}

/** FR-AUD-001/002: write in the caller's transaction so the audit row commits with the change. */
export async function audit(db: Tx, ctx: AuthContext | null, m: RequestMeta | null, e: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: e.actorId ?? ctx?.userId ?? null,
      role: ctx?.roles.join(',') ?? null,
      action: e.action,
      module: e.module,
      entityId: e.entityId == null ? null : String(e.entityId),
      oldValue: e.oldValue === undefined ? undefined : (sanitize(e.oldValue) as Prisma.InputJsonValue),
      newValue: e.newValue === undefined ? undefined : (sanitize(e.newValue) as Prisma.InputJsonValue),
      ip: m?.ip ?? null,
      userAgent: m?.userAgent ?? null,
      requestId: m?.requestId ?? null,
      result: e.result ?? 'success',
    },
  });
}

/** Keep only changed keys, for compact before/after diffs. */
export function diff(before: object, after: object) {
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const oldValue: Record<string, unknown> = {};
  const newValue: Record<string, unknown> = {};
  for (const k of Object.keys(a)) {
    if (a[k] === undefined) continue;
    if (String(b[k] ?? '') !== String(a[k] ?? '')) {
      oldValue[k] = b[k];
      newValue[k] = a[k];
    }
  }
  return { oldValue, newValue, changed: Object.keys(newValue).length > 0 };
}
