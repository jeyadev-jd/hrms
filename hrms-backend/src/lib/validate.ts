import { z, type ZodTypeAny } from 'zod';
import { contractCapture, recordSchema } from './contract';
import { badRequest } from './errors';

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  if (contractCapture) recordSchema(schema, data); // S-06, test runs only
  const r = schema.safeParse(data);
  if (!r.success) {
    throw badRequest(
      'Validation failed',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return r.data;
}

// FR-VAL-005: empty strings normalised to undefined for optional fields.
const emptyToUndef = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
export const optStr = (max: number) => z.preprocess(emptyToUndef, z.string().trim().max(max).optional());
export const reqStr = (max: number, min = 1) => z.string().trim().min(min).max(max);
// FR-VAL-001: reject rollover dates that JavaScript would normalize into the next month.
export const ymdStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD').refine((s) => {
  const date = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.getUTCFullYear() > 0 && date.toISOString().slice(0, 10) === s;
}, 'invalid date');
export const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM');
export const uuid = z.string().uuid();
export const money = z.coerce.number().min(0).max(99_99_99_999.99).multipleOf(0.01);
export const phone = z.string().regex(/^\+?[0-9]{7,15}$/, 'invalid phone');
export const idParam = z.object({ id: uuid }).strict();
