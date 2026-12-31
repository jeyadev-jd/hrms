import { Router } from 'express';
import { OPTIONAL_TYPES } from '../../lib/jobs';
import { enabledModules, resetModuleCache } from '../../middleware/modules';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, optStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit, hidePay } from '../../lib/audit';
import { forbidden, notFound } from '../../lib/errors';
import { cursorQuery, encodeCursor } from '../../lib/pagination';
import { toDate } from '../../lib/dates';
import { permit } from '../../middleware/core';
import { can } from '../rbac/rbac.service';
import { SETTINGS, SETTING_BY_KEY, getSetting, settingSchema } from '../../lib/settings';
import { expectVersion, versionField } from '../../lib/version';
import { recordRevision, revisionsOf } from '../../lib/revisions';

export const platformRouter = Router();

// GET /me - current user, roles, permissions (drives the sidebar: FR-RBAC-008).
platformRouter.get('/me', async (req, res) => {
  const ctx = req.auth!;
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: ctx.userId },
    select: { publicId: true, email: true, mfaEnabled: true, lastLoginAt: true,
      employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } }, designation: { select: { name: true } } } } },
  });
  res.json({
    id: u.publicId, email: u.email, mfaEnabled: u.mfaEnabled, mustChangePassword: ctx.mustChangePassword, lastLoginAt: u.lastLoginAt,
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
  res.json({ unread, items: items.map((n) => ({ id: n.publicId, type: n.type, title: n.title, link: n.link, readAt: n.readAt, createdAt: n.createdAt })), nextCursor: rows.length > q.limit ? encodeCursor(items.at(-1)!.id) : null });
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
  // D-07: public ids only; the cursor is opaque.
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(items.map((a) => a.actorId).filter((x): x is bigint => x !== null))] } }, select: { id: true, publicId: true } })).map((u) => [u.id.toString(), u.publicId]));
  // HP-4 / D12: the audit trail must not show pay to someone without the right to see pay (e.g. the Auditor).
  const show = req.auth!.perms.has('salary_structures:read') && req.auth!.perms.get('salary_structures:read') === 'all' ? (v: unknown) => v : hidePay;
  res.json({
    items: items.map((a) => ({ id: a.publicId, at: a.createdAt, actorId: a.actorId ? actors.get(a.actorId.toString()) ?? null : null, role: a.role, action: a.action, module: a.module, entityId: a.entityId, oldValue: show(a.oldValue), newValue: show(a.newValue), ip: a.ip, requestId: a.requestId, result: a.result })),
    nextCursor: rows.length > q.limit ? encodeCursor(items.at(-1)!.id) : null,
  });
});

// ---------- settings (FR-SET-001..003) ----------
// CR-04/05: declarations live in lib/settings.ts; GET returns them with the effective value of each key.
platformRouter.get('/settings', permit('settings:read'), async (_req, res) => {
  const rows = new Map((await prisma.setting.findMany()).map((s) => [s.key, s]));
  const items = await Promise.all(SETTINGS.map(async (d) => {
    const row = rows.get(d.key);
    return { key: d.key, label: d.label, owner: d.owner, pack: d.pack, help: d.help, fields: d.fields, value: await getSetting(d.key), saved: row?.value ?? null, isDefault: !row, version: row?.version ?? null, validFrom: row?.validFrom ?? null, updatedAt: row?.updatedAt ?? null };
  }));
  res.json({ items, keys: SETTINGS.map((d) => d.key) });
});

// FR-SET-001: each supplied field replaces that field, including arrays and explicit nulls.
function mergeSetting(saved: Prisma.JsonValue | undefined, patch: Record<string, unknown>) {
  const previous = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  return { ...previous, ...patch };
}

platformRouter.put('/settings/:key', permit('settings:update'), async (req, res) => {
  const { key } = parse(z.object({ key: z.enum(SETTINGS.map((d) => d.key) as [string, ...string[]]) }).strict(), req.params);
  const def = SETTING_BY_KEY.get(key)!;
  // HR Admin may change HR-area settings only ("P" in the matrix); system settings need roles:update (Super Admin).
  if (def.owner === 'system' && !can(req.auth!, 'roles:update', 'all')) throw forbidden('Only Super Admin can change system settings');
  const schema = settingSchema(def);
  // Outer optional wrappers keep Zod defaults from filling omitted fields in the patch.
  const patch = schema instanceof z.ZodObject ? schema.partial() : schema;
  const b = parse(z.object({ value: patch, validFrom: ymdStr.optional(), ...versionField }).strict(), req.body);
  await withTx(async (tx) => {
    // Use the revision lock even on first save, when no setting row exists to lock.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'setting:' + key}))`;
    await expectVersion(tx, 'settings', Prisma.sql`key = ${key}`, b.version);
    const before = await tx.setting.findUnique({ where: { key } });
    const value = parse(schema, mergeSetting(before?.value, b.value)) as Prisma.InputJsonValue;
    const data = { value, validFrom: b.validFrom ? toDate(b.validFrom) : new Date(), updatedBy: req.auth!.userId };
    await tx.setting.upsert({ where: { key }, create: { key, ...data }, update: data });
    await recordRevision(tx, 'setting', key, value, data.validFrom, req.auth!.userId); // D-06
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'settings', entityId: key, oldValue: before?.value ?? null, newValue: { ...b, value } });
  });
  if (key === 'platform.modules') resetModuleCache();
  res.status(204).end();
});

// D-06: change history of one setting (newest first).
platformRouter.get('/settings/:key/revisions', permit('settings:read'), async (req, res) => {
  const { key } = parse(z.object({ key: z.enum(SETTINGS.map((d) => d.key) as [string, ...string[]]) }).strict(), req.params);
  const rows = await revisionsOf(prisma, 'setting', key);
  res.json({ items: rows.map((r) => ({ version: r.version, value: r.value, validFrom: r.validFrom, createdAt: r.createdAt })) });
});

// ---------- N-10: email templates ----------
// A template overrides the default email for one notification type. Placeholders: {{title}}, {{link}}.
// Templates are plain text; the mailer escapes them into its HTML wrapper.
const tplCode = z.object({ code: z.string().regex(/^[a-z0-9_.]{2,60}$/) }).strict();

platformRouter.get('/notification-templates', permit('settings:read'), async (_req, res) => {
  const rows = await prisma.notificationTemplate.findMany({ orderBy: { code: 'asc' } });
  const types = await prisma.notification.groupBy({ by: ['type'] });
  res.json({ items: rows.map((t) => ({ code: t.code, channel: t.channel, subject: t.subject, body: t.body, version: t.version })), knownTypes: types.map((t) => t.type).sort() });
});

platformRouter.put('/notification-templates/:code', permit('settings:update'), async (req, res) => {
  const { code } = parse(tplCode, req.params);
  const { version, ...b } = parse(z.object({ subject: z.string().trim().min(1).max(200).regex(/^[^\r\n]*$/, 'one line only'), body: z.string().trim().min(1).max(5000), ...versionField }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const before = await tx.notificationTemplate.findUnique({ where: { code } });
    await expectVersion(tx, 'notification_templates', Prisma.sql`code = ${code}`, version);
    const t = before
      ? await tx.notificationTemplate.update({ where: { code }, data: b })
      : await tx.notificationTemplate.create({ data: { code, channel: 'email', ...b } });
    await audit(tx, req.auth!, meta(req), { action: before ? 'update' : 'create', module: 'notification_template', entityId: code, oldValue: before ? { subject: before.subject } : undefined, newValue: { subject: b.subject } });
    return t;
  });
  res.json({ code: out.code, channel: out.channel, subject: out.subject, body: out.body, version: out.version });
});

/** Remove a template: that notification type goes back to the built-in email. */
platformRouter.delete('/notification-templates/:code', permit('settings:update'), async (req, res) => {
  const { code } = parse(tplCode, req.params);
  await withTx(async (tx) => {
    const t = await tx.notificationTemplate.findUnique({ where: { code } });
    if (!t) throw notFound('Template');
    await tx.notificationTemplate.delete({ where: { code } });
    await audit(tx, req.auth!, meta(req), { action: 'delete', module: 'notification_template', entityId: code, oldValue: { subject: t.subject } });
  });
  res.status(204).end();
});

/** FR-MOD-001: which optional modules are on, so the menu can hide the rest. */
platformRouter.get('/modules', async (_req, res) => { res.json(await enabledModules()); });

/** FR-NOT-005: email preferences for non-critical notifications. In-app notices are always kept. */
platformRouter.get('/me/notification-preferences', async (req, res) => {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId }, select: { notificationPrefs: true } });
  const saved = (u.notificationPrefs ?? {}) as Record<string, boolean>;
  res.json({ items: Object.entries(OPTIONAL_TYPES).map(([type, label]) => ({ type, label, email: saved[type] !== false })) });
});
platformRouter.put('/me/notification-preferences', async (req, res) => {
  const b = parse(z.object({ email: z.record(z.enum(Object.keys(OPTIONAL_TYPES) as [string, ...string[]]), z.boolean()) }).strict(), req.body);
  await withTx(async (tx) => {
    const u = await tx.user.findUniqueOrThrow({ where: { id: req.auth!.userId }, select: { notificationPrefs: true } });
    const next = { ...((u.notificationPrefs ?? {}) as Record<string, boolean>), ...b.email };
    await tx.user.update({ where: { id: req.auth!.userId }, data: { notificationPrefs: next } });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'notifications', entityId: 'email-preferences', oldValue: u.notificationPrefs, newValue: next });
  });
  res.status(204).end();
});
