import type { Prisma, Scope } from '@prisma/client';
import { prisma, type Tx } from '../../lib/prisma';
import type { AuthContext } from '../../lib/context';
import { forbidden } from '../../lib/errors';

export const SCOPE_RANK: Record<Scope, number> = { own: 1, team: 2, dept: 3, all: 4 };
const broader = (a: Scope | undefined, b: Scope) => (!a || SCOPE_RANK[b] > SCOPE_RANK[a] ? b : a);

// Short-lived per-user cache; cleared on any role/permission change (SRS 13.2 cache rule).
const cache = new Map<string, { at: number; roles: string[]; perms: Map<string, Scope> }>();
const TTL_MS = 30_000;
export const invalidatePermissions = (userId?: bigint) => (userId ? cache.delete(userId.toString()) : cache.clear());

/** FR-RBAC-004: union of role permissions, then per-user overrides (grant widens, deny removes). */
export async function effectivePermissions(userId: bigint) {
  const hit = cache.get(userId.toString());
  if (hit && Date.now() - hit.at < TTL_MS) return hit;

  const [userRoles, overrides] = await Promise.all([
    prisma.userRole.findMany({
      where: { userId },
      select: { role: { select: { name: true, permissions: { select: { scope: true, permission: { select: { resource: true, action: true } } } } } } },
    }),
    prisma.userPermissionOverride.findMany({
      where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      select: { effect: true, scope: true, permission: { select: { resource: true, action: true } } },
    }),
  ]);

  const perms = new Map<string, Scope>();
  for (const ur of userRoles)
    for (const rp of ur.role.permissions) {
      const k = `${rp.permission.resource}:${rp.permission.action}`;
      perms.set(k, broader(perms.get(k), rp.scope));
    }
  for (const o of overrides) {
    const k = `${o.permission.resource}:${o.permission.action}`;
    if (o.effect === 'deny') perms.delete(k);
    else perms.set(k, broader(perms.get(k), o.scope));
  }
  const entry = { at: Date.now(), roles: userRoles.map((r) => r.role.name), perms };
  cache.set(userId.toString(), entry);
  return entry;
}

export function scopeOf(ctx: AuthContext, perm: string): Scope {
  const s = ctx.perms.get(perm);
  if (!s) throw forbidden();
  return s;
}

export const can = (ctx: AuthContext, perm: string, min: Scope = 'own') => {
  const s = ctx.perms.get(perm);
  return !!s && SCOPE_RANK[s] >= SCOPE_RANK[min];
};

/** FR-RBAC-006: direct and indirect reports through the manager chain. */
export async function subordinateIds(employeeId: bigint, db: Tx | typeof prisma = prisma): Promise<bigint[]> {
  const rows = await db.$queryRaw<{ id: bigint }[]>`
    WITH RECURSIVE t AS (
      SELECT id FROM employees WHERE manager_id = ${employeeId} AND deleted_at IS NULL
      UNION
      SELECT e.id FROM employees e JOIN t ON e.manager_id = t.id WHERE e.deleted_at IS NULL
    ) SELECT id FROM t`;
  return rows.map((r) => r.id);
}

/** Prisma filter on employees for the caller's scope of a permission (FR-RBAC-005). */
export async function employeeScopeWhere(ctx: AuthContext, perm: string): Promise<Prisma.EmployeeWhereInput> {
  const scope = scopeOf(ctx, perm);
  const self = ctx.employeeId ?? -1n;
  switch (scope) {
    case 'all':
      return {};
    case 'dept':
      return ctx.departmentId ? { OR: [{ departmentId: ctx.departmentId }, { id: self }] } : { id: self };
    case 'team':
      return { id: { in: ctx.employeeId ? [self, ...(await subordinateIds(self))] : [] } };
    default:
      return { id: self };
  }
}

/** Throws 403 when the employee is outside the caller's scope for the permission. */
export async function assertEmployeeInScope(ctx: AuthContext, perm: string, employeeId: bigint): Promise<void> {
  const scope = scopeOf(ctx, perm);
  if (scope === 'all') return;
  if (employeeId === ctx.employeeId) return;
  if (scope === 'dept') {
    const e = await prisma.employee.findUnique({ where: { id: employeeId }, select: { departmentId: true } });
    if (e && ctx.departmentId && e.departmentId === ctx.departmentId) return;
  }
  if (scope === 'team' && ctx.employeeId) {
    const subs = await subordinateIds(ctx.employeeId);
    if (subs.includes(employeeId)) return;
  }
  throw forbidden('Record is outside your access scope');
}
