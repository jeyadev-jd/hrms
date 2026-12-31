import type { Prisma } from '@prisma/client';
import { withTx, type Tx } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { encrypt, blindIndex } from '../../lib/crypto';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import type { AuthContext, RequestMeta } from '../../lib/context';
import { creditOnJoin } from '../leave/leave.service';

export const TRACKED = ['departmentId', 'designationId', 'managerId', 'locationId', 'legalEntityId', 'employmentType', 'status'] as const;

async function ref(tx: Tx, model: 'department' | 'designation' | 'location' | 'employee' | 'shift' | 'legalEntity', publicId: string | null | undefined) {
  if (publicId === undefined) return undefined;
  if (publicId === null) return null;
  // @ts-expect-error - dynamic delegate
  const row = await tx[model].findUnique({ where: { publicId }, select: { id: true } });
  if (!row) throw notFound(model);
  return row.id as bigint;
}

/** FR-EMP-004: code from a configurable pattern; advisory lock serialises generation. */
export async function nextEmployeeCode(tx: Tx) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(424242)`;
  const s = await tx.setting.findUnique({ where: { key: 'employee.codePattern' } });
  const { prefix, width } = (s?.value as { prefix?: string; width?: number }) ?? {};
  const p = prefix ?? 'EMP';
  const w = width ?? 5;
  const rows = await tx.$queryRaw<{ n: number | null }[]>`
    SELECT MAX(CAST(substring(employee_code FROM ${`^${p}(\\d+)$`}) AS INTEGER)) AS n FROM employees`;
  return `${p}${String((rows[0]?.n ?? 0) + 1).padStart(w, '0')}`;
}

export interface EmployeeInput {
  firstName: string; lastName?: string; workEmail?: string; phone?: string; dateOfBirth?: string; gender?: string;
  joiningDate: string; probationEndDate?: string; employmentType?: 'full_time' | 'part_time' | 'contract' | 'intern';
  departmentId?: string | null; designationId?: string | null; locationId?: string | null; managerId?: string | null;
  shiftId?: string; panNumber?: string; aadhaarNumber?: string; employeeCode?: string; uan?: string; esiNumber?: string;
  /** FR-JUR-002 */ legalEntityId?: string | null; nationality?: string | null; statutoryIds?: Record<string, string>;
}

import { createChecklist } from '../checklists/checklists';
export async function createEmployee(ctx: AuthContext, m: RequestMeta, b: EmployeeInput) {
  return withTx(async (tx) => {
    const e = await tx.employee.create({
      data: {
        employeeCode: b.employeeCode ?? (await nextEmployeeCode(tx)),
        firstName: b.firstName, lastName: b.lastName, workEmail: b.workEmail, phone: b.phone, gender: b.gender, uan: b.uan, esiNumber: b.esiNumber,
        dateOfBirth: b.dateOfBirth ? toDate(b.dateOfBirth) : undefined, joiningDate: toDate(b.joiningDate),
        probationEndDate: b.probationEndDate ? toDate(b.probationEndDate) : undefined, employmentType: b.employmentType,
        departmentId: await ref(tx, 'department', b.departmentId), designationId: await ref(tx, 'designation', b.designationId),
        locationId: await ref(tx, 'location', b.locationId), managerId: await ref(tx, 'employee', b.managerId),
        legalEntityId: await ref(tx, 'legalEntity', b.legalEntityId), nationality: b.nationality, statutoryIds: b.statutoryIds,
        panNumber: b.panNumber ? encrypt(b.panNumber) : undefined, aadhaarNumber: b.aadhaarNumber ? encrypt(b.aadhaarNumber) : undefined,
        panBidx: b.panNumber ? blindIndex('tax_id', b.panNumber) : undefined, aadhaarBidx: b.aadhaarNumber ? blindIndex('national_id', b.aadhaarNumber) : undefined,
      },
    });
    if (b.shiftId) await tx.employeeShift.create({ data: { employeeId: e.id, shiftId: (await ref(tx, 'shift', b.shiftId))!, effectiveFrom: toDate(b.joiningDate) } });
    await creditOnJoin(tx, e.id, b.joiningDate, ctx.userId);
    await createChecklist(tx, e.id, 'onboarding', e.joiningDate); // FR-LTR-002
    await audit(tx, ctx, m, { action: 'create', module: 'employees', entityId: e.publicId, newValue: b });
    return e;
  });
}

export async function updateEmployee(
  ctx: AuthContext, m: RequestMeta, publicId: string, version: number, b: Partial<EmployeeInput> & { effectiveFrom?: string },
) {
  return withTx(async (tx) => {
    const before = await tx.employee.findUnique({ where: { publicId } });
    if (!before || before.deletedAt) throw notFound('Employee');
    const data: Prisma.EmployeeUncheckedUpdateInput = {
      firstName: b.firstName, lastName: b.lastName, workEmail: b.workEmail, phone: b.phone, gender: b.gender, uan: b.uan, esiNumber: b.esiNumber,
      dateOfBirth: b.dateOfBirth ? toDate(b.dateOfBirth) : undefined,
      probationEndDate: b.probationEndDate ? toDate(b.probationEndDate) : undefined, employmentType: b.employmentType,
      departmentId: await ref(tx, 'department', b.departmentId), designationId: await ref(tx, 'designation', b.designationId),
      locationId: await ref(tx, 'location', b.locationId), managerId: await ref(tx, 'employee', b.managerId),
      legalEntityId: await ref(tx, 'legalEntity', b.legalEntityId), nationality: b.nationality, statutoryIds: b.statutoryIds,
      panNumber: b.panNumber ? encrypt(b.panNumber) : undefined, aadhaarNumber: b.aadhaarNumber ? encrypt(b.aadhaarNumber) : undefined,
        panBidx: b.panNumber ? blindIndex('tax_id', b.panNumber) : undefined, aadhaarBidx: b.aadhaarNumber ? blindIndex('national_id', b.aadhaarNumber) : undefined,
      version: { increment: 1 },
    };
    // FR-EMP-002: compare resolved keys, including differently cased UUIDs.
    if (data.managerId === before.id) throw badRequest('An employee cannot manage themselves.');
    // FR-VAL-008: optimistic lock - stale version -> 409.
    const r = await tx.employee.updateMany({ where: { id: before.id, version }, data });
    if (r.count !== 1) throw conflict('This record was changed by someone else. Reload and try again.', 'STALE_VERSION');

    // FR-EMP-005: employment history with effective date.
    const effectiveFrom = toDate(b.effectiveFrom ?? ymd(new Date()));
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const f of TRACKED) {
      const nv = (data as Record<string, unknown>)[f];
      if (nv !== undefined && String(nv ?? '') !== String(before[f] ?? '')) {
        changes[f] = { from: before[f], to: nv };
        await tx.employmentHistory.create({ data: { employeeId: before.id, field: f, oldValue: before[f]?.toString() ?? null, newValue: nv?.toString() ?? null, effectiveFrom, changedBy: ctx.userId } });
      }
    }
    const plain = Object.fromEntries(Object.entries(b).filter(([k]) => !['panNumber', 'aadhaarNumber'].includes(k)));
    await audit(tx, ctx, m, {
      action: 'update', module: 'employees', entityId: publicId,
      oldValue: Object.fromEntries(Object.keys(plain).map((k) => [k, (before as Record<string, unknown>)[k]])),
      newValue: { ...plain, ...(b.panNumber ? { panNumber: 'changed' } : {}), ...(b.aadhaarNumber ? { aadhaarNumber: 'changed' } : {}), historyFields: Object.keys(changes) },
    });
    return tx.employee.findUniqueOrThrow({ where: { id: before.id } });
  });
}

/** FR-SEP-003 / FR-EMP-001: separation without hard delete. Login disabled by the worker after the last working day. */
// FR-EMP-001: notice may precede an exit. Inactive and terminated are final here.
export async function recordExitStatus(
  tx: Tx, employee: Pick<import('@prisma/client').Employee, 'id' | 'status' | 'version'>,
  status: 'on_notice' | 'inactive' | 'terminated', lastWorkingDate: Date,
) {
  if (employee.status !== 'active' && !(employee.status === 'on_notice' && status !== 'on_notice')) {
    throw conflict(`Cannot change employee status from ${employee.status} to ${status}.`);
  }
  // A pending approval must not overwrite a more recent HR decision.
  const result = await tx.employee.updateMany({
    where: { id: employee.id, status: employee.status, version: employee.version, deletedAt: null },
    data: { status, lastWorkingDate, version: { increment: 1 } },
  });
  if (!result.count) throw conflict('Employee changed. Reload and try again.', 'STALE_VERSION');
}

export async function separate(ctx: AuthContext, m: RequestMeta, publicId: string, status: 'on_notice' | 'inactive' | 'terminated', lastWorkingDate: string, reason: string) {
  return withTx(async (tx) => {
    const e = await tx.employee.findUnique({ where: { publicId } });
    if (!e) throw notFound('Employee');
    await recordExitStatus(tx, e, status, toDate(lastWorkingDate));
    await tx.employmentHistory.create({ data: { employeeId: e.id, field: 'status', oldValue: e.status, newValue: status, effectiveFrom: toDate(lastWorkingDate), changedBy: ctx.userId } });
    await createChecklist(tx, e.id, 'exit', toDate(lastWorkingDate)); // FR-LTR-002
    await audit(tx, ctx, m, { action: 'separate', module: 'employees', entityId: publicId, oldValue: { status: e.status }, newValue: { status, lastWorkingDate, reason } });
  });
}
