import { Router } from 'express';
import { z } from 'zod';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { parse, idParam, reqStr, optStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit, diff } from '../../lib/audit';
import { notFound, badRequest } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import { permit } from '../../middleware/core';
import { defaultEntity } from './entities';
import { recomputeDay } from '../attendance/attendance.service';
import { Prisma } from '@prisma/client';
import { expectVersion, versionField } from '../../lib/version';

export const orgRouter = Router();

async function entityIdFor(tx: Tx, publicId: string | null | undefined) {
  if (publicId === undefined || publicId === null) return publicId;
  const e = await tx.legalEntity.findUnique({ where: { publicId }, select: { id: true } });
  if (!e) throw notFound('Legal entity');
  return e.id;
}

async function idOf(tx: Tx, model: 'department' | 'employee' | 'location' | 'shift', publicId: string | null | undefined) {
  if (publicId === undefined) return undefined;
  if (publicId === null) return null;
  // @ts-expect-error - dynamic delegate with identical findUnique signature
  const row = await tx[model].findUnique({ where: { publicId }, select: { id: true } });
  if (!row) throw notFound(model);
  return row.id as bigint;
}

// ---------- departments (FR-ORG-001/004/005) ----------
const deptDto = (d: { publicId: string; code: string; name: string; isActive: boolean; version?: number; parent?: { publicId: string } | null; head?: { publicId: string; firstName: string; lastName: string | null } | null }) => ({
  id: d.publicId, code: d.code, name: d.name, isActive: d.isActive, version: d.version, parentId: d.parent?.publicId ?? null,
  head: d.head ? { id: d.head.publicId, name: [d.head.firstName, d.head.lastName].filter(Boolean).join(' ') } : null,
});
const deptInclude = { parent: { select: { publicId: true } }, head: { select: { publicId: true, firstName: true, lastName: true } } } as const;
const deptBody = z.object({
  code: reqStr(20).regex(/^[A-Z0-9_-]+$/i), name: reqStr(120),
  parentId: z.string().uuid().nullable().optional(), headEmployeeId: z.string().uuid().nullable().optional(),
}).strict();

orgRouter.get('/departments', permit('org:read'), async (req, res) => {
  const q = parse(z.object({ active: z.enum(['true', 'false']).optional() }).strict(), req.query);
  const rows = await prisma.department.findMany({ where: q.active ? { isActive: q.active === 'true' } : {}, include: deptInclude, orderBy: { name: 'asc' }, take: 1000 });
  res.json({ items: rows.map(deptDto) });
});

orgRouter.post('/departments', permit('org:create'), async (req, res) => {
  const b = parse(deptBody, req.body);
  const d = await withTx(async (tx) => {
    const row = await tx.department.create({
      data: { code: b.code.toUpperCase(), name: b.name, parentId: await idOf(tx, 'department', b.parentId), headEmployeeId: await idOf(tx, 'employee', b.headEmployeeId) },
      include: deptInclude,
    });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'org.department', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json(deptDto(d));
});

orgRouter.patch('/departments/:id', permit('org:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { version, ...b } = parse(deptBody.partial().extend({ isActive: z.boolean().optional(), ...versionField }).strict(), req.body);
  const d = await withTx(async (tx) => {
    const before = await tx.department.findUnique({ where: { publicId: id } });
    if (!before) throw notFound('Department');
    await expectVersion(tx, 'departments', Prisma.sql`id = ${before.id}`, version);
    const data = {
      code: b.code?.toUpperCase(), name: b.name, isActive: b.isActive,
      parentId: await idOf(tx, 'department', b.parentId), headEmployeeId: await idOf(tx, 'employee', b.headEmployeeId),
    };
    // FR-ORG-001: reject a direct loop before writing the hierarchy.
    if (data.parentId === before.id) throw badRequest('A department cannot be its own parent.');
    const row = await tx.department.update({ where: { id: before.id }, data, include: deptInclude });
    const d = diff(before, data);
    if (d.changed) await audit(tx, req.auth!, meta(req), { action: 'update', module: 'org.department', entityId: id, ...d });
    return row;
  });
  res.json(deptDto(d));
});

// ---------- designations (FR-ORG-002) ----------
const desigDto = (d: { publicId: string; code: string; name: string; grade: string | null; isActive: boolean; version?: number }) => ({ id: d.publicId, code: d.code, name: d.name, grade: d.grade, isActive: d.isActive, version: d.version });
const desigBody = z.object({ code: reqStr(20).regex(/^[A-Z0-9_-]+$/i), name: reqStr(120), grade: optStr(20) }).strict();

orgRouter.get('/designations', permit('org:read'), async (_req, res) => {
  res.json({ items: (await prisma.designation.findMany({ orderBy: { name: 'asc' }, take: 1000 })).map(desigDto) });
});
orgRouter.post('/designations', permit('org:create'), async (req, res) => {
  const b = parse(desigBody, req.body);
  const d = await withTx(async (tx) => {
    const row = await tx.designation.create({ data: { ...b, code: b.code.toUpperCase() } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'org.designation', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json(desigDto(d));
});
orgRouter.patch('/designations/:id', permit('org:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { version, ...b } = parse(desigBody.partial().extend({ isActive: z.boolean().optional(), ...versionField }).strict(), req.body);
  const d = await withTx(async (tx) => {
    const before = await tx.designation.findUnique({ where: { publicId: id } });
    if (!before) throw notFound('Designation');
    await expectVersion(tx, 'designations', Prisma.sql`id = ${before.id}`, version);
    const row = await tx.designation.update({ where: { id: before.id }, data: { ...b, code: b.code?.toUpperCase() } });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'org.designation', entityId: id, ...diff(before, b) });
    return row;
  });
  res.json(desigDto(d));
});

// ---------- locations (FR-ORG-003) ----------
type Loc = { publicId: string; version?: number; name: string; address: string | null; state: string | null; zone?: string | null; legalEntity?: { publicId: string; code: string } | null; timeZone: string; geoLat: unknown; geoLng: unknown; geoRadiusM: number | null; geoBlock: boolean; isActive: boolean };
const locDto = (l: Loc) => ({
  id: l.publicId, name: l.name, address: l.address, state: l.state, zone: l.zone ?? null, legalEntity: l.legalEntity ? { id: l.legalEntity.publicId, code: l.legalEntity.code } : null, timeZone: l.timeZone,
  geoFence: l.geoLat != null ? { lat: Number(l.geoLat), lng: Number(l.geoLng), radiusM: l.geoRadiusM, block: l.geoBlock } : null,
  isActive: l.isActive, version: l.version,
});
const tz = z.string().max(60).refine((t) => { try { new Intl.DateTimeFormat('en', { timeZone: t }); return true; } catch { return false; } }, 'unknown time zone');
const locBody = z.object({
  name: reqStr(120), address: optStr(500), state: optStr(60), zone: optStr(40), legalEntityId: z.string().uuid().nullable().optional(), timeZone: tz.default('Asia/Kolkata'),
  geoFence: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), radiusM: z.number().int().min(10).max(50_000), block: z.boolean().default(false) }).strict().nullable().optional(),
}).strict();
const geoData = (g: z.infer<typeof locBody>['geoFence']) =>
  g === undefined ? {} : g === null ? { geoLat: null, geoLng: null, geoRadiusM: null, geoBlock: false } : { geoLat: g.lat, geoLng: g.lng, geoRadiusM: g.radiusM, geoBlock: g.block };

orgRouter.get('/locations', permit('org:read'), async (_req, res) => {
  res.json({ items: (await prisma.location.findMany({ orderBy: { name: 'asc' }, take: 1000, include: { legalEntity: { select: { publicId: true, code: true } } } })).map(locDto) });
});
orgRouter.post('/locations', permit('org:create'), async (req, res) => {
  const { geoFence, legalEntityId, ...b } = parse(locBody, req.body);
  const l = await withTx(async (tx) => {
    const row = await tx.location.create({ data: { ...b, ...geoData(geoFence), legalEntityId: (await entityIdFor(tx, legalEntityId)) ?? (await defaultEntity(tx)).id }, include: { legalEntity: { select: { publicId: true, code: true } } } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'org.location', entityId: row.publicId, newValue: { ...b, geoFence } });
    return row;
  });
  res.status(201).json(locDto(l));
});
orgRouter.patch('/locations/:id', permit('org:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { geoFence, legalEntityId, version, ...b } = parse(locBody.partial().extend({ isActive: z.boolean().optional(), ...versionField }).strict(), req.body);
  const l = await withTx(async (tx) => {
    const before = await tx.location.findUnique({ where: { publicId: id } });
    if (!before) throw notFound('Location');
    await expectVersion(tx, 'locations', Prisma.sql`id = ${before.id}`, version);
    const entityId = await entityIdFor(tx, legalEntityId);
    const data = { ...b, ...geoData(geoFence), ...(entityId !== undefined ? { legalEntityId: entityId } : {}) };
    const row = await tx.location.update({ where: { id: before.id }, data, include: { legalEntity: { select: { publicId: true, code: true } } } });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'org.location', entityId: id, ...diff(before, data) });
    return row;
  });
  res.json(locDto(l));
});

// ---------- holidays & weekly offs (FR-ATT-007) ----------
orgRouter.get('/locations/:id/holidays', permit('holidays:read', 'org:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const q = parse(z.object({ year: z.coerce.number().int().min(2000).max(2100) }).strict(), req.query);
  const rows = await prisma.holiday.findMany({
    where: { location: { publicId: id }, date: { gte: toDate(`${q.year}-01-01`), lte: toDate(`${q.year}-12-31`) } },
    orderBy: { date: 'asc' },
  });
  res.json({ items: rows.map((h) => ({ id: h.publicId, date: ymd(h.date), name: h.name, isOptional: h.isOptional })) });
});

orgRouter.post('/locations/:id/holidays', permit('holidays:create'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ date: ymdStr, name: reqStr(120), isOptional: z.boolean().default(false) }).strict(), req.body);
  const h = await withTx(async (tx) => {
    const locationId = (await idOf(tx, 'location', id))!;
    const row = await tx.holiday.create({ data: { locationId, date: toDate(b.date), name: b.name, isOptional: b.isOptional } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'org.holiday', entityId: row.publicId, newValue: { location: id, ...b } });
    if (b.date <= ymd(new Date())) await recalcHoliday(tx, locationId, b.date); // CR-17
    return row;
  });
  res.status(201).json({ id: h.publicId, date: b.date, name: h.name, isOptional: h.isOptional });
});

orgRouter.delete('/holidays/:id', permit('holidays:delete'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTx(async (tx) => {
    const h = await tx.holiday.findUnique({ where: { publicId: id } });
    if (!h) throw notFound('Holiday');
    await tx.holiday.delete({ where: { id: h.id } });
    if (ymd(h.date) <= ymd(new Date())) await recalcHoliday(tx, h.locationId, ymd(h.date)); // CR-17
    await audit(tx, req.auth!, meta(req), { action: 'delete', module: 'org.holiday', entityId: id, oldValue: h });
  });
  res.status(204).end();
});

orgRouter.get('/weekly-offs', permit('weekly_offs:read', 'org:read'), async (_req, res) => {
  const rows = await prisma.weeklyOffRule.findMany({ include: { location: { select: { publicId: true } }, shift: { select: { publicId: true } } }, take: 500 });
  res.json({ items: rows.map((r) => ({ id: r.publicId, locationId: r.location?.publicId ?? null, shiftId: r.shift?.publicId ?? null, weekday: r.weekday, weekOfMonth: r.weekOfMonth })) });
});

orgRouter.post('/weekly-offs', permit('weekly_offs:create'), async (req, res) => {
  const b = parse(z.object({
    locationId: z.string().uuid().optional(), shiftId: z.string().uuid().optional(),
    weekday: z.number().int().min(0).max(6), weekOfMonth: z.number().int().min(1).max(5).nullable().default(null),
  }).strict(), req.body);
  if (!b.locationId && !b.shiftId) throw badRequest('locationId or shiftId is required');
  const r = await withTx(async (tx) => {
    const row = await tx.weeklyOffRule.create({
      data: { locationId: await idOf(tx, 'location', b.locationId), shiftId: await idOf(tx, 'shift', b.shiftId), weekday: b.weekday, weekOfMonth: b.weekOfMonth },
    });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'org.weekly_off', entityId: row.publicId, newValue: b });
    return row;
  });
  res.status(201).json({ id: r.publicId, ...b });
});

orgRouter.delete('/weekly-offs/:id', permit('weekly_offs:delete'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTx(async (tx) => {
    const r = await tx.weeklyOffRule.findUnique({ where: { publicId: id } });
    if (!r) throw notFound('Weekly off rule');
    await tx.weeklyOffRule.delete({ where: { id: r.id } });
    await audit(tx, req.auth!, meta(req), { action: 'delete', module: 'org.weekly_off', entityId: id, oldValue: r });
  });
  res.status(204).end();
});

/**
 * CR-17 / FR-CAL-001: a holiday added or removed for a day that has already passed changes attendance.
 * Recompute that day for everyone at the location, except locked days (payroll processed) — those stay as paid.
 */
async function recalcHoliday(tx: Tx, locationId: bigint, date: string) {
  const emps = await tx.employee.findMany({ where: { locationId, deletedAt: null, joiningDate: { lte: toDate(date) } }, select: { id: true } });
  for (const e of emps) await recomputeDay(tx, e.id, date);
  return emps.length;
}
