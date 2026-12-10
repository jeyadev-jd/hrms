import type { Prisma } from '@prisma/client';
import type { Tx } from './prisma';
import type { AuthContext, RequestMeta } from './context';

const SECRET_KEYS = /pass(word)?|token|secret|hash|accountno|pannumber|aadhaar|mfa/i;

/** FR-AUD-004: strip secrets and full ID numbers; convert bigint/Decimal/Date to JSON-safe values. */
export function sanitize(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object' && 'toFixed' in (value as object) && 'd' in (value as object)) return String(value); // Prisma.Decimal
  if (Array.isArray(value)) return value.map(sanitize);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? (v == null ? null : '[redacted]') : sanitize(v);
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
