/**
 * D-06: every change to a rule a payroll run reads is kept as a numbered revision (append-only, DB trigger).
 * Old runs can always be explained from the revision that was in force.
 */
import { Prisma } from '@prisma/client';
import type { Tx, prisma } from './prisma';

export type RuleKind = 'setting' | 'statutory_rates' | 'pt_slabs' | 'tax_slabs';

export async function recordRevision(tx: Tx, kind: RuleKind, key: string, value: unknown, validFrom: Date | null, userId: bigint | null) {
  // Serialise writers for one key so version numbers never collide.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${kind}:${key}`}))`;
  const last = await tx.ruleRevision.findFirst({ where: { kind, key }, orderBy: { version: 'desc' }, select: { version: true } });
  const version = (last?.version ?? 0) + 1;
  await tx.ruleRevision.create({ data: { kind, key, version, value: value as Prisma.InputJsonValue, validFrom, changedBy: userId } });
  return version;
}

export function revisionsOf(db: Tx | typeof prisma, kind: RuleKind, key: string) {
  return db.ruleRevision.findMany({ where: { kind, key }, orderBy: { version: 'desc' }, take: 50 });
}
