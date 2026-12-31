import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { conflict } from './errors';
import type { Tx } from './prisma';

/** FR-VAL-008: create-or-edit routes may omit version only when creating a record. */
export const versionField = { version: z.number().int().positive().optional() };

/** Tables whose rows carry a version (migration 20261231000300). Allow-list: the name goes into SQL. */
const TABLES = new Set(['anomaly_rules', 'attendance_anomalies', 'approval_flows', 'attendance_days', 'checklist_templates', 'letter_templates',
  'leave_types', 'legal_entities', 'departments', 'designations', 'locations', 'salary_components', 'notification_templates', 'settings',
  'breach_incidents', 'job_openings', 'employee_addresses', 'emergency_contacts', 'bank_accounts', 'roles', 'assets', 'employees', 'applications', 'performance_reviews', 'tax_declarations', 'shifts', 'leave_balances']);

/**
 * Lock the row (FOR UPDATE) and compare its version with the one the client saw.
 * Call inside the same transaction as the update, before writing. Returns the current version.
 */
export async function expectVersion(tx: Tx, table: string, where: Prisma.Sql, given: number | undefined): Promise<number | null> {
  if (!TABLES.has(table)) throw new Error(`expectVersion: ${table} is not versioned`);
  const rows = await tx.$queryRaw<{ version: number }[]>(Prisma.sql`SELECT version FROM ${Prisma.raw(`"${table}"`)} WHERE ${where} FOR UPDATE`);
  const current = rows[0]?.version ?? null;
  if (current !== (given ?? null))
    throw conflict('This record was changed by someone else. Reload and try again.', 'STALE_VERSION');
  return current;
}
