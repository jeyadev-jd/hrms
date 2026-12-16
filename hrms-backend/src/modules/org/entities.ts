/**
 * FR-JUR-001/002 (review CR-02, R1): legal entities and each employee's jurisdiction.
 * Entity = employee's own, else the work location's, else the default entity. Pack = the entity's pack.
 */
import { prisma, type Tx } from '../../lib/prisma';
import { getPack } from '../../packs/registry';
import type { JurisdictionPack } from '../../packs/types';

export type EntityRow = Awaited<ReturnType<typeof prisma.legalEntity.findFirst>> & {};

export async function defaultEntity(db: Tx | typeof prisma = prisma) {
  const e = await db.legalEntity.findFirst({ where: { isActive: true }, orderBy: { id: 'asc' } });
  if (!e) throw new Error('No legal entity configured');
  return e;
}

export function entityIdOf(emp: { legalEntityId: bigint | null; location?: { legalEntityId: bigint | null } | null }, fallback: bigint) {
  return emp.legalEntityId ?? emp.location?.legalEntityId ?? fallback;
}

export function packOf(entity: { packCode: string }): JurisdictionPack { return getPack(entity.packCode); }

/** Jurisdiction facts for one employee: region (state / emirate) and zone (free zone) from the work location. */
export function jurisdictionOf(emp: { nationality: string | null; location?: { state: string | null; zone: string | null } | null }) {
  return { region: emp.location?.state ?? null, zone: emp.location?.zone ?? null, nationality: emp.nationality };
}

/** Where-clause for runs of one legal entity; the default entity also owns runs created before entities existed. */
export async function runEntityWhere(db: Tx | typeof prisma, entityId: bigint) {
  const isDefault = (await defaultEntity(db)).id === entityId;
  return isDefault ? { OR: [{ legalEntityId: entityId }, { legalEntityId: null }] } : { legalEntityId: entityId };
}

/** The employee's legal entity id (own, else location's, else default). */
export async function employeeEntityId(db: Tx | typeof prisma, employeeId: bigint) {
  const e = await db.employee.findUnique({ where: { id: employeeId }, select: { legalEntityId: true, location: { select: { legalEntityId: true } } } });
  const fallback = (await defaultEntity(db)).id;
  return e ? entityIdOf(e, fallback) : fallback;
}

/** The regular run for one employee's entity and month, if any. */
export async function regularRunFor(db: Tx | typeof prisma, employeeId: bigint, period: Date) {
  const where = await runEntityWhere(db, await employeeEntityId(db, employeeId));
  return db.payrollRun.findFirst({ where: { period, kind: 'regular', ...where } });
}

/** FR-JUR-003: the pack an entity ran for a given month (current pack from packFrom, earlier ones from history). */
export function packCodeFor(entity: { packCode: string; packFrom: Date; packHistory: unknown }, period: Date) {
  if (period >= entity.packFrom) return entity.packCode;
  const hist = (entity.packHistory as { pack: string; from: string; to: string }[]) ?? [];
  const hit = hist.find((h) => period >= new Date(h.from) && period <= new Date(h.to));
  return hit?.pack ?? entity.packCode;
}
