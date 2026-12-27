import { Router } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, optStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { conflict, notFound } from '../../lib/errors';
import { pageArgs, pageQuery, pageResult } from '../../lib/pagination';
import { permit } from '../../middleware/core';
import { RULES } from './anomaly.service';
import { expectVersion, versionField } from '../../lib/version';

/** FR-ANO-004..006: review queue, HR Admin / Super Admin / Auditor only (via anomalies:* permissions). */
export const anomalyRouter = Router();

anomalyRouter.get('/anomalies', permit('anomalies:read'), async (req, res) => {
  const q = parse(z.object({ ...pageQuery, status: z.enum(['open', 'under_review', 'dismissed', 'confirmed']).optional(), ruleCode: z.string().max(40).optional() }).strict(), req.query);
  const where: Prisma.AttendanceAnomalyWhereInput = { status: q.status, ruleCode: q.ruleCode };
  const [rows, total] = await Promise.all([
    prisma.attendanceAnomaly.findMany({ where, include: { employee: { select: { publicId: true, firstName: true, lastName: true, employeeCode: true } }, event: { select: { punchedAt: true, type: true } } }, orderBy: { createdAt: q.order }, ...pageArgs(q) }),
    prisma.attendanceAnomaly.count({ where }),
  ]);
  res.json(pageResult(rows.map((a) => ({
    id: a.publicId, ruleCode: a.ruleCode, score: Number(a.score), details: a.details, status: a.status, outcome: a.outcome, notes: a.notes, version: a.version, createdAt: a.createdAt,
    employee: { id: a.employee.publicId, code: a.employee.employeeCode, name: [a.employee.firstName, a.employee.lastName].filter(Boolean).join(' ') },
    event: a.event ? { type: a.event.type, punchedAt: a.event.punchedAt } : null,
  })), total, q));
});

anomalyRouter.patch('/anomalies/:id', permit('anomalies:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { version, ...b } = parse(z.object({ status: z.enum(['under_review', 'dismissed', 'confirmed']), outcome: optStr(200), notes: optStr(2000), ...versionField }).strict()
    .refine((x) => x.status === 'under_review' || x.outcome, { message: 'outcome is required to close a flag', path: ['outcome'] }), req.body);
  const a = await withTx(async (tx) => {
    const before = await tx.attendanceAnomaly.findUnique({ where: { publicId: id } });
    if (!before) throw notFound('Anomaly');
    await expectVersion(tx, 'attendance_anomalies', Prisma.sql`id = ${before.id}`, version);
    if (before.status === 'dismissed' || before.status === 'confirmed') throw conflict('This flag is already closed');
    const row = await tx.attendanceAnomaly.update({ where: { id: before.id }, data: { ...b, reviewerId: req.auth!.userId, reviewedAt: b.status === 'under_review' ? null : new Date() } });
    await audit(tx, req.auth!, meta(req), { action: 'review', module: 'anomalies', entityId: id, oldValue: { status: before.status }, newValue: b });
    return row;
  });
  res.json({ id: a.publicId, status: a.status, outcome: a.outcome, notes: a.notes, version: a.version });
});

anomalyRouter.get('/anomaly-rules', permit('anomalies:read'), async (_req, res) => {
  const rows = await prisma.anomalyRule.findMany({ include: { location: { select: { publicId: true, name: true } } } });
  res.json({ defaults: RULES, items: rows.map((r) => ({ code: r.code, params: r.params, isEnabled: r.isEnabled, version: r.version, location: r.location ? { id: r.location.publicId, name: r.location.name } : null })) });
});

anomalyRouter.put('/anomaly-rules/:code', permit('anomalies:update'), async (req, res) => {
  const { code } = parse(z.object({ code: z.enum(Object.keys(RULES) as [keyof typeof RULES]) }).strict(), req.params);
  const b = parse(z.object({ locationId: z.string().uuid().nullable().default(null), isEnabled: z.boolean(), params: z.record(z.number().min(0).max(100_000)).default({}), ...versionField }).strict(), req.body);
  await withTx(async (tx) => {
    const loc = b.locationId ? await tx.location.findUnique({ where: { publicId: b.locationId } }) : null;
    if (b.locationId && !loc) throw notFound('Location');
    const existing = await tx.anomalyRule.findFirst({ where: { code, locationId: loc?.id ?? null } });
    if (existing) await expectVersion(tx, 'anomaly_rules', Prisma.sql`id = ${existing.id}`, b.version);
    const data = { isEnabled: b.isEnabled, params: b.params };
    if (existing) await tx.anomalyRule.update({ where: { id: existing.id }, data });
    else await tx.anomalyRule.create({ data: { code, locationId: loc?.id ?? null, ...data } });
    await audit(tx, req.auth!, meta(req), { action: 'configure', module: 'anomalies', entityId: code, oldValue: existing, newValue: b });
  });
  res.status(204).end();
});
