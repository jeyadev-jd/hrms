import { z } from 'zod';

// FR-DLD-001 / FR-VAL-004: page size validated and capped at 100.
export const pageQuery = {
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  order: z.enum(['asc', 'desc']).default('asc'),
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
export const cursorQuery = {
  cursor: z.string().regex(/^\d+$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};
