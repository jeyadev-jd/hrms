import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, optStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { forbidden, notFound } from '../../lib/errors';
import { cursorQuery } from '../../lib/pagination';
import { toDate } from '../../lib/dates';
import { permit } from '../../middleware/core';
import { can } from '../rbac/rbac.service';

export const platformRouter = Router();

// GET /me - current user, roles, permissions (drives the sidebar: FR-RBAC-008).
platformRouter.get('/me', async (req, res) => {
  const ctx = req.auth!;
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: ctx.userId },
    select: { publicId: true, email: true, mfaEnabled: true, mustChangePassword: true, lastLoginAt: true,
      employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } }, designation: { select: { name: true } } } } },
  });
  res.json({
    id: u.publicId, email: u.email, mfaEnabled: u.mfaEnabled, mustChangePassword: u.mustChangePassword, lastLoginAt: u.lastLoginAt,
    employee: u.employee ? { id: u.employee.publicId, code: u.employee.employeeCode, name: [u.employee.firstName, u.employee.lastName].filter(Boolean).join(' '), department: u.employee.department?.name ?? null, designation: u.employee.designation?.name ?? null } : null,
    roles: ctx.roles,
    permissions: Object.fromEntries(ctx.perms),
  });
});

// ---------- notifications (FR-NOT-003) ----------
platformRouter.get('/notifications', async (req, res) => {
  const q = parse(z.object({ ...cursorQuery, unread: z.enum(['true', 'false']).optional() }).strict(), req.query);
  const rows = await prisma.notification.findMany({
    where: { userId: req.auth!.userId, ...(q.unread === 'true' ? { readAt: null } : {}), ...(q.cursor ? { id: { lt: BigInt(q.cursor) } } : {}) },
    orderBy: { id: 'desc' }, take: q.limit + 1,
  });
  const items = rows.slice(0, q.limit);
  const unread = await prisma.notification.count({ where: { userId: req.auth!.userId, readAt: null } });
  res.json({ unread, items: items.map((n) => ({ id: n.publicId, type: n.type, title: n.title, link: n.link, readAt: n.readAt, createdAt: n.createdAt })), nextCursor: rows.length > q.limit ? items.at(-1)!.id.toString() : null });
});
platformRouter.post('/notifications/:id/read', async (req, res) => {
  const { id } = parse(idParam, req.params);
  const r = await prisma.notification.updateMany({ where: { publicId: id, userId: req.auth!.userId, readAt: null }, data: { readAt: new Date() } });
  if (!r.count && !(await prisma.notification.findFirst({ where: { publicId: id, userId: req.auth!.userId } }))) throw notFound('Notification');
  res.status(204).end();
});
platformRouter.post('/notifications/read-all', async (req, res) => {
  await prisma.notification.updateMany({ where: { userId: req.auth!.userId, readAt: null }, data: { readAt: new Date() } });
  res.status(204).end();
});

// ---------- audit log (FR-AUD-005, keyset) ----------
platformRouter.get('/audit-logs', permit('audit:read'), async (req, res) => {
  const q = parse(z.object({
    ...cursorQuery, module: optStr(40), action: optStr(40), entityId: optStr(64), actorId: z.string().uuid().optional(),
    from: ymdStr.optional(), to: ymdStr.optional(),
  }).strict(), req.query);
  const actor = q.actorId ? await prisma.user.findUnique({ where: { publicId: q.actorId }, select: { id: true } }) : null;
  const where: Prisma.AuditLogWhereInput = {
    module: q.module, action: q.action, entityId: q.entityId, ...(q.actorId ? { actorId: actor?.id ?? -1n } : {}),
    createdAt: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lt: new Date(toDate(q.to).getTime() + 86_400_000) } : {}) },
    ...(q.cursor ? { id: { lt: BigInt(q.cursor) } } : {}),
  };
  const rows = await prisma.auditLog.findMany({ where, orderBy: { id: 'desc' }, take: q.limit + 1 });
  const items = rows.slice(0, q.limit);
  res.json({
    items: items.map((a) => ({ id: a.id.toString(), at: a.createdAt, actorId: a.actorId?.toString() ?? null, role: a.role, action: a.action, module: a.module, entityId: a.entityId, oldValue: a.oldValue, newValue: a.newValue, ip: a.ip, requestId: a.requestId, result: a.result })),
    nextCursor: rows.length > q.limit ? items.at(-1)!.id.toString() : null,
  });
});

// ---------- settings (FR-SET-001..003) ----------
const SETTING_KEYS: Record<string, { area: 'system' | 'hr'; schema: z.ZodTypeAny }> = {
  'company.profile': { area: 'system', schema: z.object({ name: z.string().max(200), logoUrl: z.string().url().optional(), financialYearStartMonth: z.number().int().min(1).max(12), timeZone: z.string().max(60) }).strict() },
  'security.password': { area: 'system', schema: z.object({ minLength: z.number().int().min(10).max(64) }).strict() },
  'employee.codePattern': { area: 'hr', schema: z.object({ prefix: z.string().regex(/^[A-Z]{1,6}$/), width: z.number().int().min(3).max(8) }).strict() },
  'attendance.policy': { area: 'hr', schema: z.object({ presentRatio: z.number().min(0.1).max(1), halfDayRatio: z.number().min(0.1).max(1) }).strict() },
  'attendance.overtime': { area: 'hr', schema: z.object({ rateMultiplier: z.number().min(1).max(3), hoursPerDay: z.number().min(4).max(12), daysPerMonth: z.number().int().min(20).max(31) }).strict() },
  'attendance.compOff': { area: 'hr', schema: z.object({ claimWithinDays: z.number().int().min(1).max(365), expiryDays: z.number().int().min(7).max(365) }).strict() },
  'payroll.lwf': { area: 'hr', schema: z.object({ rules: z.array(z.object({ state: z.string().max(60), months: z.array(z.number().int().min(1).max(12)).min(1), employee: z.number().min(0), employer: z.number().min(0) }).strict()).max(40) }).strict() },
  'privacy.retention': { area: 'system', schema: z.object({ employeeRecordYears: z.number().int().min(1).max(20), geoDays: z.number().int().min(30).max(3650), deletedDocumentDays: z.number().int().min(1).max(365), auditYears: z.number().int().min(1).max(20) }).strict() },
  'payroll.policy': { area: 'hr', schema: z.object({ missingAttendanceIsLop: z.boolean() }).strict() },
  'company.gst': { area: 'system', schema: z.object({ gstin: z.string().length(15), legalName: z.string().max(200) }).strict() },
  'leave.policy': { area: 'hr', schema: z.object({ allowBackdatedDays: z.number().int().min(0).max(90) }).strict() },
};

platformRouter.get('/settings', permit('settings:read'), async (_req, res) => {
  const rows = await prisma.setting.findMany();
  res.json({ items: rows.map((s) => ({ key: s.key, value: s.value, validFrom: s.validFrom, updatedAt: s.updatedAt })), keys: Object.keys(SETTING_KEYS) });
});

platformRouter.put('/settings/:key', permit('settings:update'), async (req, res) => {
  const { key } = parse(z.object({ key: z.enum(Object.keys(SETTING_KEYS) as [string, ...string[]]) }).strict(), req.params);
  const def = SETTING_KEYS[key];
  // HR Admin may change HR-area settings only ("P" in the matrix); system settings need roles:update (Super Admin).
  if (def.area === 'system' && !can(req.auth!, 'roles:update', 'all')) throw forbidden('Only Super Admin can change system settings');
  const b = parse(z.object({ value: def.schema, validFrom: ymdStr.optional() }).strict(), req.body);
  await withTx(async (tx) => {
    const before = await tx.setting.findUnique({ where: { key } });
    const data = { value: b.value as Prisma.InputJsonValue, validFrom: b.validFrom ? toDate(b.validFrom) : new Date(), updatedBy: req.auth!.userId };
    await tx.setting.upsert({ where: { key }, create: { key, ...data }, update: data });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'settings', entityId: key, oldValue: before?.value ?? null, newValue: b });
  });
  res.status(204).end();
});
