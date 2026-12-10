import { Router } from 'express';
import { z } from 'zod';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, reqStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { enqueue } from '../../lib/jobs';
import { notFound } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import { permit } from '../../middleware/core';

/** FR-ANN-001..003: announcements, versioned policies, acknowledgements. */
export const commsRouter = Router();

// ---------- announcements ----------
commsRouter.get('/announcements', async (req, res) => {
  const me = req.auth!.employeeId
    ? await prisma.employee.findUnique({ where: { id: req.auth!.employeeId }, select: { departmentId: true } })
    : null;
  const today = toDate(ymd(new Date()));
  const rows = await prisma.announcement.findMany({
    where: {
      OR: [{ expiresAt: null }, { expiresAt: { gte: today } }],
      AND: [{ OR: [{ departmentIds: { isEmpty: true } }, ...(me?.departmentId ? [{ departmentIds: { has: me.departmentId } }] : [])] }],
    },
    orderBy: { createdAt: 'desc' }, take: 50,
  });
  res.json({ items: rows.map((a) => ({ id: a.publicId, title: a.title, body: a.body, expiresAt: a.expiresAt ? ymd(a.expiresAt) : null, createdAt: a.createdAt, targeted: a.departmentIds.length > 0 })) });
});

commsRouter.post('/announcements', permit('announcements:create'), async (req, res) => {
  const b = parse(z.object({ title: reqStr(200), body: reqStr(10000), departmentIds: z.array(z.string().uuid()).max(100).default([]), expiresAt: ymdStr.optional() }).strict(), req.body);
  const a = await withTx(async (tx) => {
    const depts = b.departmentIds.length ? await tx.department.findMany({ where: { publicId: { in: b.departmentIds } }, select: { id: true } }) : [];
    if (depts.length !== b.departmentIds.length) throw notFound('Department');
    const row = await tx.announcement.create({ data: { title: b.title, body: b.body, departmentIds: depts.map((d) => d.id), expiresAt: b.expiresAt ? toDate(b.expiresAt) : null, publishedBy: req.auth!.userId } });
    await enqueue(tx, 'announcement.fanout', { announcementId: row.id.toString() }); // notifications go out in the background
    await audit(tx, req.auth!, meta(req), { action: 'publish', module: 'announcements', entityId: row.publicId, newValue: { title: b.title, departments: b.departmentIds.length } });
    return row;
  });
  res.status(201).json({ id: a.publicId });
});

commsRouter.delete('/announcements/:id', permit('announcements:delete'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTx(async (tx) => {
    const a = await tx.announcement.findUnique({ where: { publicId: id } });
    if (!a) throw notFound('Announcement');
    await tx.announcement.delete({ where: { id: a.id } });
    await audit(tx, req.auth!, meta(req), { action: 'delete', module: 'announcements', entityId: id, oldValue: { title: a.title } });
  });
  res.status(204).end();
});

// ---------- policies ----------
/** Latest version of each policy, with my acknowledgement state. */
commsRouter.get('/policies', async (req, res) => {
  const rows = await prisma.$queryRaw<{ id: bigint }[]>`SELECT DISTINCT ON (code) id FROM policies ORDER BY code, version DESC`;
  const latest = await prisma.policy.findMany({
    where: { id: { in: rows.map((r) => r.id) } }, orderBy: { title: 'asc' },
    include: { acks: { where: { employeeId: req.auth!.employeeId ?? -1n }, select: { ackAt: true } }, _count: { select: { acks: true } } },
  });
  res.json({ items: latest.map((p) => ({ id: p.publicId, code: p.code, version: p.version, title: p.title, body: p.body, createdAt: p.createdAt, acknowledgedAt: p.acks[0]?.ackAt ?? null, ackCount: p._count.acks })) });
});

/** Publishing the same code again creates a new version; everyone must re-acknowledge. */
commsRouter.post('/policies', permit('announcements:create'), async (req, res) => {
  const b = parse(z.object({ code: z.string().regex(/^[a-z0-9_]{2,40}$/), title: reqStr(200), body: reqStr(50000) }).strict(), req.body);
  const p = await withTx(async (tx) => {
    const last = await tx.policy.findFirst({ where: { code: b.code }, orderBy: { version: 'desc' }, select: { version: true } });
    const row = await tx.policy.create({ data: { ...b, version: (last?.version ?? 0) + 1, publishedBy: req.auth!.userId } });
    await enqueue(tx, 'policy.fanout', { policyId: row.id.toString() });
    await audit(tx, req.auth!, meta(req), { action: 'publish', module: 'policies', entityId: row.publicId, newValue: { code: b.code, version: row.version } });
    return row;
  });
  res.status(201).json({ id: p.publicId, version: p.version });
});

commsRouter.post('/policies/:id/acknowledge', async (req, res) => {
  const { id } = parse(idParam, req.params);
  const employeeId = req.auth!.employeeId;
  if (!employeeId) throw notFound('Employee record');
  await withTx(async (tx) => {
    const p = await tx.policy.findUnique({ where: { publicId: id } });
    if (!p) throw notFound('Policy');
    const done = await tx.policyAck.findUnique({ where: { policyId_employeeId: { policyId: p.id, employeeId } } });
    if (done) return;
    await tx.policyAck.create({ data: { policyId: p.id, employeeId } });
    await audit(tx, req.auth!, meta(req), { action: 'acknowledge', module: 'policies', entityId: id, newValue: { code: p.code, version: p.version } });
  });
  res.status(204).end();
});

/** FR-ANN-003: who has / has not acknowledged a version. */
commsRouter.get('/policies/:id/acknowledgements', permit('announcements:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const p = await prisma.policy.findUnique({ where: { publicId: id } });
  if (!p) throw notFound('Policy');
  const emps = await prisma.employee.findMany({
    where: { deletedAt: null, status: { in: ['active', 'on_notice'] } },
    select: { publicId: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } }, policyAcks: { where: { policyId: p.id }, select: { ackAt: true } } },
    orderBy: { employeeCode: 'asc' },
  });
  const items = emps.map((e) => ({ id: e.publicId, code: e.employeeCode, name: [e.firstName, e.lastName].filter(Boolean).join(' '), department: e.department?.name ?? null, acknowledgedAt: e.policyAcks[0]?.ackAt ?? null }));
  res.json({ total: items.length, acknowledged: items.filter((i) => i.acknowledgedAt).length, items });
});
