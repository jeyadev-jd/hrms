import { Router } from 'express';
import { z } from 'zod';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, reqStr, optStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { conflict, forbidden, notFound } from '../../lib/errors';
import { enqueue } from '../../lib/jobs';
import { randomToken, sha256 } from '../../lib/crypto';
import { pageArgs, pageQuery, pageResult } from '../../lib/pagination';
import { permit } from '../../middleware/core';
import { hashPassword } from '../auth/passwords';
import { appUrl, revokeAllSessions } from '../auth/sessions';
import { invalidatePermissions } from './rbac.service';
import { ACTIONS, RESOURCES } from './catalog';
import { expectVersion, versionField } from '../../lib/version';
import { Prisma } from '@prisma/client';

export const rbacRouter = Router();
const scope = z.enum(['own', 'team', 'dept', 'all']);

const roleDto = (r: { publicId: string; name: string; description: string | null; isSystem: boolean; requiresMfa: boolean; version?: number }) =>
  ({ id: r.publicId, name: r.name, description: r.description, isSystem: r.isSystem, requiresMfa: r.requiresMfa, version: r.version });

rbacRouter.get('/permissions', permit('roles:read'), async (_req, res) => {
  res.json({ resources: RESOURCES, actions: ACTIONS, scopes: scope.options });
});

rbacRouter.get('/roles', permit('roles:read'), async (_req, res) => {
  const roles = await prisma.role.findMany({
    orderBy: { name: 'asc' },
    include: { permissions: { select: { scope: true, permission: { select: { resource: true, action: true } } } } },
  });
  res.json({ items: roles.map((r) => ({ ...roleDto(r), permissions: r.permissions.map((p) => ({ ...p.permission, scope: p.scope })) })) });
});

// FR-RBAC-003: custom roles without code changes.
rbacRouter.post('/roles', permit('roles:create'), async (req, res) => {
  const b = parse(z.object({ name: reqStr(60), description: optStr(300), requiresMfa: z.boolean().default(false) }).strict(), req.body);
  const role = await withTx(async (tx) => {
    const r = await tx.role.create({ data: b });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'rbac', entityId: r.publicId, newValue: b });
    return r;
  });
  res.status(201).json(roleDto(role));
});

rbacRouter.put('/roles/:id/permissions', permit('roles:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  // D-07: body is { permissions: [...], version } (a bare array is still accepted from older clients).
  const grant = z.array(z.object({ resource: z.enum(RESOURCES), action: z.enum(ACTIONS), scope }).strict()).max(200);
  const parsed = parse(z.union([grant, z.object({ permissions: grant, ...versionField }).strict()]), req.body);
  const items = Array.isArray(parsed) ? parsed : parsed.permissions;
  const version = Array.isArray(parsed) ? undefined : parsed.version;
  const role = await prisma.role.findUnique({ where: { publicId: id }, include: { users: { select: { userId: true } } } });
  if (!role) throw notFound('Role');
  // Elevation guard: nobody edits the permissions of a role they hold themselves.
  if (role.users.some((u) => u.userId === req.auth!.userId)) throw forbidden('You cannot change a role you hold');

  await withTx(async (tx) => {
    await expectVersion(tx, 'roles', Prisma.sql`id = ${role.id}`, version);
    // Grants live in role_permissions, so bump the role's version explicitly.
    await tx.role.update({ where: { id: role.id }, data: { version: { increment: 1 } } });
    const before = await tx.rolePermission.findMany({ where: { roleId: role.id }, select: { scope: true, permission: { select: { resource: true, action: true } } } });
    await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
    for (const it of items) {
      const p = await tx.permission.upsert({ where: { resource_action: { resource: it.resource, action: it.action } }, create: { resource: it.resource, action: it.action }, update: {} });
      await tx.rolePermission.create({ data: { roleId: role.id, permissionId: p.id, scope: it.scope } });
    }
    await audit(tx, req.auth!, meta(req), {
      action: 'update_permissions', module: 'rbac', entityId: role.publicId,
      oldValue: before.map((b) => ({ ...b.permission, scope: b.scope })), newValue: items,
    });
  });
  invalidatePermissions();
  res.status(204).end();
});

// ---- users (logins) ----
const userDto = (u: { publicId: string; email: string; isActive: boolean; mfaEnabled: boolean; lastLoginAt: Date | null; roles: { role: { name: string } }[]; employee?: { publicId: string } | null }) => ({
  id: u.publicId, email: u.email, isActive: u.isActive, mfaEnabled: u.mfaEnabled, lastLoginAt: u.lastLoginAt,
  roles: u.roles.map((r) => r.role.name), employeeId: u.employee?.publicId ?? null,
});
const userSelect = { publicId: true, email: true, isActive: true, mfaEnabled: true, lastLoginAt: true, roles: { select: { role: { select: { name: true } } } }, employee: { select: { publicId: true } } } as const;

rbacRouter.get('/users', permit('users:read'), async (req, res) => {
  const q = parse(z.object({ ...pageQuery, q: optStr(100) }).strict(), req.query);
  const where = q.q ? { email: { contains: q.q, mode: 'insensitive' as const } } : {};
  const [items, total] = await Promise.all([
    prisma.user.findMany({ where, select: userSelect, orderBy: { email: q.order }, ...pageArgs(q) }),
    prisma.user.count({ where }),
  ]);
  res.json(pageResult(items.map(userDto), total, q));
});

/** HR creates a login (no self-registration); the user receives an invite link and must set a password (FR-AUTH-010). */
rbacRouter.post('/users', permit('users:create'), async (req, res) => {
  const b = parse(z.object({
    email: z.string().trim().toLowerCase().email().max(254),
    roles: z.array(reqStr(60)).min(1).max(10),
    employeeId: z.string().uuid().optional(),
  }).strict(), req.body);
  // Only holders of roles:update may hand out roles other than Employee/Manager.
  if (!req.auth!.perms.has('roles:update') && b.roles.some((r) => !['Employee', 'Manager'].includes(r)))
    throw forbidden('You may only assign Employee or Manager roles');

  const user = await withTx(async (tx) => {
    const roles = await tx.role.findMany({ where: { name: { in: b.roles } } });
    if (roles.length !== b.roles.length) throw notFound('Role');
    const u = await tx.user.create({ data: { email: b.email, passwordHash: await hashPassword(randomToken()), mustChangePassword: true } });
    await tx.userRole.createMany({ data: roles.map((r) => ({ userId: u.id, roleId: r.id })) });
    if (b.employeeId) {
      const e = await tx.employee.findUnique({ where: { publicId: b.employeeId } });
      if (!e) throw notFound('Employee');
      if (e.userId) throw conflict('Employee already has a login');
      await tx.employee.update({ where: { id: e.id }, data: { userId: u.id } });
    }
    const token = randomToken();
    await tx.passwordResetToken.create({ data: { userId: u.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 72 * 3_600_000) } });
    await enqueue(tx, 'email.send', { userId: u.id.toString(), subject: 'Your HRMS account', link: `${appUrl}/reset-password?token=${token}`, sensitive: true });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'users', entityId: u.publicId, newValue: { email: b.email, roles: b.roles, employeeId: b.employeeId } });
    return tx.user.findUniqueOrThrow({ where: { id: u.id }, select: userSelect });
  });
  res.status(201).json(userDto(user));
});

rbacRouter.put('/users/:id/roles', permit('roles:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const names = parse(z.array(reqStr(60)).min(1).max(10), req.body);
  const user = await prisma.user.findUnique({ where: { publicId: id }, include: { roles: { include: { role: true } } } });
  if (!user) throw notFound('User');
  if (user.id === req.auth!.userId) throw forbidden('You cannot change your own roles'); // STRIDE: self-grant blocked
  await withTx(async (tx) => {
    const roles = await tx.role.findMany({ where: { name: { in: names } } });
    if (roles.length !== names.length) throw notFound('Role');
    await tx.userRole.deleteMany({ where: { userId: user.id } });
    await tx.userRole.createMany({ data: roles.map((r) => ({ userId: user.id, roleId: r.id })) });
    await revokeAllSessions(tx, user.id); // FR-AUTH-008
    await audit(tx, req.auth!, meta(req), { action: 'update_roles', module: 'users', entityId: user.publicId, oldValue: user.roles.map((r) => r.role.name), newValue: names });
  });
  invalidatePermissions(user.id);
  res.status(204).end();
});

rbacRouter.patch('/users/:id/status', permit('users:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  // Disabling or re-enabling an account needs a written reason; it goes into the audit log.
  const { isActive, reason } = parse(z.object({ isActive: z.boolean(), reason: z.string().trim().min(5).max(500) }).strict(), req.body);
  const user = await prisma.user.findUnique({ where: { publicId: id } });
  if (!user) throw notFound('User');
  if (user.id === req.auth!.userId) throw forbidden('You cannot deactivate yourself');
  await withTx(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { isActive } });
    if (!isActive) await revokeAllSessions(tx, user.id);
    await audit(tx, req.auth!, meta(req), { action: isActive ? 'activate' : 'deactivate', module: 'users', entityId: user.publicId, oldValue: { isActive: user.isActive }, newValue: { isActive, reason } });
  });
  invalidatePermissions(user.id);
  res.status(204).end();
});

// ---------- N-10: per-user permission overrides ----------
const overrideItem = z.object({
  resource: z.enum(RESOURCES), action: z.enum(ACTIONS), effect: z.enum(['grant', 'deny']), scope, expiresAt: z.string().datetime().optional(),
}).strict();

rbacRouter.get('/users/:id/permission-overrides', permit('roles:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const user = await prisma.user.findUnique({ where: { publicId: id }, select: { id: true } });
  if (!user) throw notFound('User');
  const rows = await prisma.userPermissionOverride.findMany({ where: { userId: user.id }, include: { permission: true }, orderBy: { id: 'asc' } });
  res.json({ items: rows.map((o) => ({ resource: o.permission.resource, action: o.permission.action, effect: o.effect, scope: o.scope, expiresAt: o.expiresAt })) });
});

/** Replaces the user's overrides. Ends their sessions (FR-AUTH-008) and cannot be used on yourself. */
rbacRouter.put('/users/:id/permission-overrides', permit('roles:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const items = parse(z.object({ overrides: z.array(overrideItem).max(50) }).strict(), req.body).overrides;
  const user = await prisma.user.findUnique({ where: { publicId: id }, select: { id: true, publicId: true } });
  if (!user) throw notFound('User');
  if (user.id === req.auth!.userId) throw forbidden('You cannot change your own permissions');
  await withTx(async (tx) => {
    const before = await tx.userPermissionOverride.findMany({ where: { userId: user.id }, include: { permission: true } });
    await tx.userPermissionOverride.deleteMany({ where: { userId: user.id } });
    for (const o of items) {
      const p = await tx.permission.upsert({ where: { resource_action: { resource: o.resource, action: o.action } }, create: { resource: o.resource, action: o.action }, update: {} });
      await tx.userPermissionOverride.create({ data: { userId: user.id, permissionId: p.id, effect: o.effect, scope: o.scope, expiresAt: o.expiresAt ? new Date(o.expiresAt) : null } });
    }
    await revokeAllSessions(tx, user.id);
    await audit(tx, req.auth!, meta(req), { action: 'update_overrides', module: 'users', entityId: user.publicId,
      oldValue: before.map((o) => `${o.effect}:${o.permission.resource}:${o.permission.action}:${o.scope}`), newValue: items.map((o) => `${o.effect}:${o.resource}:${o.action}:${o.scope}`) });
  });
  invalidatePermissions(user.id);
  res.status(204).end();
});

// ---------- N-10: admin view of a user's sessions ----------
rbacRouter.get('/users/:id/sessions', permit('users:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const user = await prisma.user.findUnique({ where: { publicId: id }, select: { id: true } });
  if (!user) throw notFound('User');
  const rows = await prisma.session.findMany({
    where: { userId: user.id, revokedAt: null, absoluteExpiresAt: { gt: new Date() } },
    select: { id: true, ip: true, userAgent: true, createdAt: true, lastSeenAt: true }, orderBy: { lastSeenAt: 'desc' }, take: 50,
  });
  res.json({ items: rows.map(({ id: _id, ...r }) => r) }); // D-03: no internal ids
});

/** Sign a user out everywhere (lost device, suspected compromise). */
rbacRouter.delete('/users/:id/sessions', permit('users:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const user = await prisma.user.findUnique({ where: { publicId: id }, select: { id: true, publicId: true } });
  if (!user) throw notFound('User');
  await withTx(async (tx) => {
    await revokeAllSessions(tx, user.id);
    await audit(tx, req.auth!, meta(req), { action: 'session_revoke_all', module: 'users', entityId: user.publicId });
  });
  res.status(204).end();
});
