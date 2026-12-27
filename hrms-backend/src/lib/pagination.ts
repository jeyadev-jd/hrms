import { z } from 'zod';

// FR-DLD-001 / FR-VAL-004: page size validated and capped at 100.
export const pageQuery = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  order: z.enum(['asc', 'desc']).default('asc'),
};

/**
 * D-07 pagination rule: worklists and admin lists use pages ({ items, page, pageSize, total });
 * append-only logs (audit, notifications, punches) use cursors ({ items, nextCursor }). Default 50, max 100.
 */
export const listPageQuery = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
};

export function pageArgs(q: { page: number; pageSize: number }) {
  return { skip: (q.page - 1) * q.pageSize, take: q.pageSize };
}

export const pageResult = <T>(items: T[], total: number, q: { page: number; pageSize: number }) => ({
  items,
  page: q.page,
  pageSize: q.pageSize,
  total,
});

// FR-DLD-002: keyset (cursor) pagination for append-heavy tables.
// D-03: the cursor is opaque ("c1.<base64url>") so internal row ids do not leave the API. Bare digits from older
// clients are still accepted.
export const encodeCursor = (id: bigint) => `c1.${Buffer.from(id.toString()).toString('base64url')}`;
const decodeCursor = (c: string, ctx: z.RefinementCtx) => {
  const raw = c.startsWith('c1.') ? Buffer.from(c.slice(3), 'base64url').toString() : c;
  if (!/^\d{1,19}$/.test(raw)) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'invalid cursor' }); return z.NEVER; }
  return BigInt(raw);
};
export const cursorQuery = {
  cursor: z.string().max(40).transform(decodeCursor).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};
