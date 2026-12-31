import { Router, type Request } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { parse, idParam, optStr, reqStr, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notify, notifyOnce } from '../../lib/jobs';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import { listPageQuery, pageArgs, pageResult } from '../../lib/pagination';
import { permit } from '../../middleware/core';
import { assertEmployeeInScope, can, employeeScopeWhere } from '../rbac/rbac.service';
import { expectVersion, versionField } from '../../lib/version';

/**
 * FR-LTR-005 assets, FR-LTR-006 training, FR-LTR-003 performance, FR-LTR-001 recruitment.
 * Every write runs in one transaction with its audit row; side effects (notices) go through the outbox.
 */
export const talentRouter = Router();

const empId = async (tx: Tx | typeof prisma, publicId: string) => {
  const e = await tx.employee.findUnique({ where: { publicId }, select: { id: true, userId: true, status: true, firstName: true, lastName: true } });
  if (!e) throw notFound('Employee');
  return e;
};
const nameOf = (e: { firstName: string; lastName: string | null }) => `${e.firstName} ${e.lastName ?? ''}`.trim();
const self = (req: Request) => { if (!req.auth!.employeeId) throw notFound('Employee record'); return req.auth!.employeeId; };
const ver = z.number().int().min(1);

// =====================================================================================================
// FR-LTR-005: assets
// =====================================================================================================
// FR-DLD-005: only the columns the response needs.
const assetInclude = { assignments: { where: { returnedAt: null }, include: { employee: { select: { publicId: true, firstName: true, lastName: true } } } } } as const;
// FR-LTR-005: serialize edits, issues and returns before reading the current holder.
async function assetForUpdate(tx: Tx, publicId: string) {
  const [row] = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM assets WHERE public_id = ${publicId}::uuid FOR UPDATE`;
  if (!row) throw notFound('Asset');
  return tx.asset.findUniqueOrThrow({ where: { id: row.id }, include: assetInclude });
}

const assetOut = (a: Prisma.AssetGetPayload<{ include: typeof assetInclude }>) => {
  const open = a.assignments.find((x) => !x.returnedAt);
  return {
    id: a.publicId, code: a.code, name: a.name, category: a.category, serialNo: a.serialNo, status: a.status, notes: a.notes, version: a.version,
    holder: open ? { employeeId: open.employee.publicId, name: nameOf(open.employee), since: open.assignedAt } : null,
  };
};


talentRouter.get('/assets', permit('assets:read'), async (req, res) => {
  if (!can(req.auth!, 'assets:read', 'all')) throw forbidden();
  const q = parse(z.object({ ...listPageQuery, status: z.enum(['in_stock', 'assigned', 'repair', 'retired']).optional(), q: optStr(100) }).strict(), req.query);
  const where: Prisma.AssetWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.q ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { name: { contains: q.q, mode: 'insensitive' } }, { serialNo: { contains: q.q, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total] = await Promise.all([prisma.asset.findMany({ where, include: assetInclude, orderBy: { code: 'asc' }, ...pageArgs(q) }), prisma.asset.count({ where })]);
  res.json(pageResult(rows.map(assetOut), total, q));
});

const assetBody = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9_-]{1,40}$/), name: reqStr(200), category: reqStr(40), serialNo: optStr(100), notes: optStr(1000) }).strict();
talentRouter.post('/assets', permit('assets:create'), async (req, res) => {
  const b = parse(assetBody, req.body);
  const out = await withTx(async (tx) => {
    if (await tx.asset.findUnique({ where: { code: b.code } })) throw conflict('Asset code already used');
    const a = await tx.asset.create({ data: b, include: assetInclude });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'assets', entityId: a.publicId, newValue: b });
    return assetOut(a);
  });
  res.status(201).json(out);
});

talentRouter.patch('/assets/:id', permit('assets:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(assetBody.omit({ code: true }).partial().extend({ status: z.enum(['in_stock', 'repair', 'retired']).optional(), version: ver }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const a = await assetForUpdate(tx, id);
    await expectVersion(tx, 'assets', Prisma.sql`id = ${a.id}`, b.version);
    if (b.status && a.assignments.length) throw unprocessable('Take the asset back before changing its status', 'ASSIGNED');
    const { version, ...data } = b;
    const u = await tx.asset.update({ where: { id: a.id }, data: { ...data, version: version + 1 }, include: assetInclude });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'assets', entityId: id, oldValue: assetOut(a), newValue: data });
    return assetOut(u);
  });
  res.json(out);
});

talentRouter.post('/assets/:id/assign', permit('assets:update'), async (req, res) => {
  if (!can(req.auth!, 'assets:update', 'all')) throw forbidden();
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ employeeId: z.string().uuid() }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const a = await assetForUpdate(tx, id);
    if (a.status !== 'in_stock' || a.assignments.length) throw unprocessable(a.assignments.length ? 'Asset is assigned' : `Asset is ${a.status.replace('_', ' ')}`, 'NOT_IN_STOCK');
    const e = await empId(tx, b.employeeId);
    if (e.status === 'inactive' || e.status === 'terminated') throw unprocessable('Employee is not active');
    await tx.assetAssignment.create({ data: { assetId: a.id, employeeId: e.id, assignedBy: req.auth!.userId } });
    const u = await tx.asset.update({ where: { id: a.id }, data: { status: 'assigned', version: { increment: 1 } }, include: assetInclude });
    await notify(tx, e.userId, { type: 'asset', title: `${a.name} (${a.code}) is now issued to you`, link: '/profile', email: false });
    await audit(tx, req.auth!, meta(req), { action: 'assign', module: 'assets', entityId: id, newValue: { employeeId: b.employeeId } });
    return assetOut(u);
  });
  res.json(out);
});

talentRouter.post('/assets/:id/return', permit('assets:update'), async (req, res) => {
  if (!can(req.auth!, 'assets:update', 'all')) throw forbidden();
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ condition: reqStr(200), toRepair: z.boolean().default(false) }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const a = await assetForUpdate(tx, id);
    const open = a.assignments[0];
    if (!open) throw unprocessable('Asset is not issued to anyone', 'NOT_ASSIGNED');
    await tx.assetAssignment.update({ where: { id: open.id }, data: { returnedAt: new Date(), condition: b.condition } });
    const u = await tx.asset.update({ where: { id: a.id }, data: { status: b.toRepair ? 'repair' : 'in_stock', version: { increment: 1 } }, include: assetInclude });
    await audit(tx, req.auth!, meta(req), { action: 'return', module: 'assets', entityId: id, newValue: b });
    return assetOut(u);
  });
  res.json(out);
});

async function assetsOf(employeeId: bigint) {
  const rows = await prisma.assetAssignment.findMany({ where: { employeeId }, include: { asset: true }, orderBy: { assignedAt: 'desc' }, take: 200 });
  return { items: rows.map((r) => ({ id: r.publicId, asset: { id: r.asset.publicId, code: r.asset.code, name: r.asset.name, category: r.asset.category, serialNo: r.asset.serialNo }, assignedAt: r.assignedAt, returnedAt: r.returnedAt, condition: r.condition })) };
}
talentRouter.get('/me/assets', permit('assets:read'), async (req, res) => { res.json(await assetsOf(self(req))); });
talentRouter.get('/employees/:id/assets', permit('assets:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const e = await empId(prisma, id);
  await assertEmployeeInScope(req.auth!, 'assets:read', e.id);
  res.json(await assetsOf(e.id));
});

// =====================================================================================================
// FR-LTR-006: training
// =====================================================================================================
const progOut = (p: Prisma.TrainingProgramGetPayload<{ include: { _count: { select: { enrollments: true } } } }>) => ({
  id: p.publicId, title: p.title, provider: p.provider, startsOn: ymd(p.startsOn), endsOn: ymd(p.endsOn), mandatory: p.mandatory,
  certificateValidMonths: p.certificateValidMonths, enrolled: p._count.enrollments,
});
talentRouter.get('/training-programs', permit('training:read'), async (req, res) => {
  const q = parse(z.object(listPageQuery).strict(), req.query);
  const [rows, total] = await Promise.all([
    prisma.trainingProgram.findMany({ include: { _count: { select: { enrollments: { where: { status: { not: 'cancelled' } } } } } }, orderBy: { startsOn: 'desc' }, ...pageArgs(q) }),
    prisma.trainingProgram.count(),
  ]);
  res.json(pageResult(rows.map(progOut), total, q));
});
talentRouter.post('/training-programs', permit('training:create'), async (req, res) => {
  const b = parse(z.object({ title: reqStr(200), provider: optStr(200), startsOn: ymdStr, endsOn: ymdStr, mandatory: z.boolean().default(false), certificateValidMonths: z.number().int().min(1).max(120).optional() }).strict(), req.body);
  if (b.endsOn < b.startsOn) throw unprocessable('End date is before start date', 'BAD_RANGE');
  const out = await withTx(async (tx) => {
    const p = await tx.trainingProgram.create({ data: { ...b, startsOn: toDate(b.startsOn), endsOn: toDate(b.endsOn) }, include: { _count: { select: { enrollments: true } } } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'training', entityId: p.publicId, newValue: b });
    return progOut(p);
  });
  res.status(201).json(out);
});
talentRouter.post('/training-programs/:id/enroll', permit('training:update'), async (req, res) => {
  if (!can(req.auth!, 'training:update', 'all')) throw forbidden();
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ employeeIds: z.array(z.string().uuid()).min(1).max(500) }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const p = await tx.trainingProgram.findUnique({ where: { publicId: id } });
    if (!p) throw notFound('Programme');
    let added = 0, already = 0;
    for (const pid of [...new Set(b.employeeIds)]) {
      const e = await empId(tx, pid);
      const ex = await tx.trainingEnrollment.findUnique({ where: { programId_employeeId: { programId: p.id, employeeId: e.id } } });
      if (ex && ex.status !== 'cancelled') { already++; continue; }
      if (ex) await tx.trainingEnrollment.update({ where: { id: ex.id }, data: { status: 'enrolled', completedOn: null, certificateExpires: null } });
      else await tx.trainingEnrollment.create({ data: { programId: p.id, employeeId: e.id } });
      await notify(tx, e.userId, { type: 'training', title: `Enrolled: ${p.title} (${ymd(p.startsOn)})`, link: '/profile' });
      added++;
    }
    await audit(tx, req.auth!, meta(req), { action: 'enroll', module: 'training', entityId: id, newValue: { added, already } });
    return { added, already };
  });
  res.json(out);
});
talentRouter.get('/training-programs/:id/enrollments', permit('training:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const p = await prisma.trainingProgram.findUnique({ where: { publicId: id } });
  if (!p) throw notFound('Programme');
  const scope = await employeeScopeWhere(req.auth!, 'training:read');
  const q = parse(z.object(listPageQuery).strict(), req.query);
  const where = { programId: p.id, employee: scope };
  const [rows, total] = await Promise.all([
    prisma.trainingEnrollment.findMany({ where, include: { employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], ...pageArgs(q) }),
    prisma.trainingEnrollment.count({ where }),
  ]);
  res.json(pageResult(rows.map((r) => ({ id: r.publicId, employee: { id: r.employee.publicId, code: r.employee.employeeCode, name: nameOf(r.employee) }, status: r.status, completedOn: r.completedOn && ymd(r.completedOn), certificateExpires: r.certificateExpires && ymd(r.certificateExpires) })), total, q));
});
talentRouter.post('/training-enrollments/:id/:action', permit('training:update'), async (req, res) => {
  if (!can(req.auth!, 'training:update', 'all')) throw forbidden();
  const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(['complete', 'cancel']) }).strict(), req.params);
  const b = parse(z.object({ completedOn: ymdStr.optional() }).strict(), req.body ?? {});
  const out = await withTx(async (tx) => {
    const r = await tx.trainingEnrollment.findUnique({ where: { publicId: id }, include: { program: true } });
    if (!r) throw notFound('Enrolment');
    if (r.status !== 'enrolled') throw conflict(`Enrolment is already ${r.status}`);
    let data: Prisma.TrainingEnrollmentUpdateInput;
    if (action === 'cancel') data = { status: 'cancelled' };
    else {
      const done = b.completedOn ?? ymd(new Date());
      if (done < ymd(r.program.startsOn)) throw unprocessable('Completed before the programme started', 'BAD_DATE');
      const m = r.program.certificateValidMonths;
      const d = toDate(done);
      data = { status: 'completed', completedOn: d, certificateExpires: m ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, d.getUTCDate())) : null };
    }
    const u = await tx.trainingEnrollment.update({ where: { id: r.id }, data });
    await audit(tx, req.auth!, meta(req), { action, module: 'training', entityId: id, newValue: b });
    return { id: u.publicId, status: u.status, completedOn: u.completedOn && ymd(u.completedOn), certificateExpires: u.certificateExpires && ymd(u.certificateExpires) };
  });
  res.json(out);
});
talentRouter.get('/me/training', permit('training:read'), async (req, res) => {
  const rows = await prisma.trainingEnrollment.findMany({ where: { employeeId: self(req) }, include: { program: true }, orderBy: { createdAt: 'desc' }, take: 200 });
  const soon = ymd(new Date(Date.now() + 60 * 86_400_000)), today = ymd(new Date());
  res.json({ items: rows.map((r) => {
    const exp = r.certificateExpires && ymd(r.certificateExpires);
    return { id: r.publicId, program: { title: r.program.title, provider: r.program.provider, startsOn: ymd(r.program.startsOn), endsOn: ymd(r.program.endsOn), mandatory: r.program.mandatory }, status: r.status, completedOn: r.completedOn && ymd(r.completedOn), certificateExpires: exp, certificate: !exp ? null : exp < today ? 'expired' : exp <= soon ? 'expiring' : 'valid' };
  }) });
});

/** Daily: tell people whose certificate expires within 30 days (once, on day 30). */
export async function certificateReminders() {
  // A range, not one exact day, so a missed run catches up; notifyOnce keeps it to one reminder.
  const from = toDate(ymd(new Date())), to = toDate(ymd(new Date(Date.now() + 30 * 86_400_000)));
  const rows = await prisma.trainingEnrollment.findMany({ where: { status: 'completed', certificateExpires: { gte: from, lte: to } }, include: { program: true, employee: { select: { userId: true } } } });
  let reminded = 0;
  for (const r of rows) if (await withTx((tx) => notifyOnce(tx, r.employee.userId, { type: 'training', title: `Your ${r.program.title} certificate expires on ${ymd(r.certificateExpires!)}`, link: '/profile' }, 45 * 86_400_000))) reminded++;
  return { reminded };
}

// =====================================================================================================
// FR-LTR-003: performance
// =====================================================================================================
const cycleOut = (c: { publicId: string; name: string; startsOn: Date; endsOn: Date; status: string }, counts?: Record<string, number>) => ({ id: c.publicId, name: c.name, startsOn: ymd(c.startsOn), endsOn: ymd(c.endsOn), status: c.status, ...(counts ? { reviews: counts } : {}) });
talentRouter.get('/performance-cycles', permit('performance:read'), async (_req, res) => {
  const rows = await prisma.performanceCycle.findMany({ orderBy: { startsOn: 'desc' }, take: 100 });
  const counts = await prisma.performanceReview.groupBy({ by: ['cycleId', 'status'], _count: true });
  res.json({ items: rows.map((c) => cycleOut(c, Object.fromEntries(counts.filter((x) => x.cycleId === c.id).map((x) => [x.status, x._count])))) });
});
talentRouter.post('/performance-cycles', permit('performance:create'), async (req, res) => {
  if (!can(req.auth!, 'performance:create', 'all')) throw forbidden();
  const b = parse(z.object({ name: reqStr(100), startsOn: ymdStr, endsOn: ymdStr }).strict(), req.body);
  if (b.endsOn < b.startsOn) throw unprocessable('End date is before start date', 'BAD_RANGE');
  const out = await withTx(async (tx) => {
    const c = await tx.performanceCycle.create({ data: { name: b.name, startsOn: toDate(b.startsOn), endsOn: toDate(b.endsOn) } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'performance', entityId: c.publicId, newValue: b });
    return cycleOut(c);
  });
  res.status(201).json(out);
});
talentRouter.post('/performance-cycles/:id/:action', permit('performance:approve'), async (req, res) => {
  if (!can(req.auth!, 'performance:approve', 'all')) throw forbidden();
  const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(['open', 'close']) }).strict(), req.params);
  const out = await withTx(async (tx) => {
    const c = await tx.performanceCycle.findUnique({ where: { publicId: id } });
    if (!c) throw notFound('Cycle');
    if (action === 'open') {
      if (c.status !== 'draft') throw conflict('Cycle is already open or closed');
      // Everyone active who joined before the cycle ends gets a review.
      const emps = await tx.employee.findMany({ where: { deletedAt: null, status: { in: ['active', 'on_notice'] }, joiningDate: { lte: c.endsOn } }, select: { id: true, userId: true } });
      await tx.performanceReview.createMany({ data: emps.map((e) => ({ cycleId: c.id, employeeId: e.id })), skipDuplicates: true });
      for (const e of emps) await notify(tx, e.userId, { type: 'performance', title: `${c.name}: set your goals and self-review`, link: '/performance' });
      await tx.performanceCycle.update({ where: { id: c.id }, data: { status: 'open' } });
      await audit(tx, req.auth!, meta(req), { action: 'open', module: 'performance', entityId: id, newValue: { reviews: emps.length } });
      return { ...cycleOut({ ...c, status: 'open' }), created: emps.length };
    }
    if (c.status !== 'open') throw conflict('Only an open cycle can be closed');
    const pending = await tx.performanceReview.count({ where: { cycleId: c.id, status: { not: 'closed' } } });
    if (pending) throw unprocessable(`${pending} review(s) are not finalised`, 'REVIEWS_PENDING');
    await tx.performanceCycle.update({ where: { id: c.id }, data: { status: 'closed' } });
    await audit(tx, req.auth!, meta(req), { action: 'close', module: 'performance', entityId: id });
    return cycleOut({ ...c, status: 'closed' });
  });
  res.json(out);
});

const reviewInclude = { cycle: true, goals: { orderBy: { id: 'asc' } }, employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true, managerId: true } } } as const;
type ReviewRow = Prisma.PerformanceReviewGetPayload<{ include: typeof reviewInclude }>;
const reviewOut = (r: ReviewRow) => ({
  id: r.publicId, cycle: cycleOut(r.cycle), status: r.status, version: r.version,
  employee: { id: r.employee.publicId, code: r.employee.employeeCode, name: nameOf(r.employee) },
  selfComment: r.selfComment, selfRating: r.selfRating, managerComment: r.managerComment, managerRating: r.managerRating, finalRating: r.finalRating, outcome: r.outcome,
  goals: r.goals.map((g) => ({ id: g.publicId, title: g.title, kpi: g.kpi, weight: g.weight, selfScore: g.selfScore, managerScore: g.managerScore })),
});
talentRouter.get('/performance-reviews', permit('performance:read'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, cycleId: z.string().uuid().optional(), status: z.enum(['self', 'manager', 'hr', 'closed']).optional() }).strict(), req.query);
  const where: Prisma.PerformanceReviewWhereInput = { employee: await employeeScopeWhere(req.auth!, 'performance:read'), ...(q.cycleId ? { cycle: { publicId: q.cycleId } } : {}), ...(q.status ? { status: q.status } : {}) };
  const [rows, total] = await Promise.all([prisma.performanceReview.findMany({ where, include: reviewInclude, orderBy: [{ cycle: { startsOn: 'desc' } }, { employee: { employeeCode: 'asc' } }], ...pageArgs(q) }), prisma.performanceReview.count({ where })]);
  res.json(pageResult(rows.map(reviewOut), total, q));
});
async function loadReview(tx: Tx | typeof prisma, req: Request, id: string, perm = 'performance:read') {
  const r = await tx.performanceReview.findUnique({ where: { publicId: id }, include: reviewInclude });
  if (!r) throw notFound('Review');
  await assertEmployeeInScope(req.auth!, perm, r.employeeId);
  return r;
}
talentRouter.get('/performance-reviews/:id', permit('performance:read'), async (req, res) => {
  res.json(reviewOut(await loadReview(prisma, req, parse(idParam, req.params).id)));
});

// Goals are set by the employee while the review is at the self stage. Weights must add up to 100.
talentRouter.put('/performance-reviews/:id/goals', permit('performance:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ goals: z.array(z.object({ title: reqStr(300), kpi: optStr(300), weight: z.number().int().min(0).max(100) }).strict()).min(1).max(15), version: ver }).strict(), req.body);
  if (b.goals.reduce((a, g) => a + g.weight, 0) !== 100) throw unprocessable('Goal weights must add up to 100', 'WEIGHTS');
  const out = await withTx(async (tx) => {
    const r = await loadReview(tx, req, id, 'performance:update');
    if (r.employeeId !== req.auth!.employeeId) throw forbidden('Only the employee sets their goals');
    if (r.status !== 'self' || r.cycle.status !== 'open') throw unprocessable('Goals can be changed only before the self-review is sent', 'STAGE');
    await expectVersion(tx, 'performance_reviews', Prisma.sql`id = ${r.id}`, b.version);
    await tx.performanceGoal.deleteMany({ where: { reviewId: r.id } });
    await tx.performanceGoal.createMany({ data: b.goals.map((g) => ({ reviewId: r.id, ...g })) });
    await tx.performanceReview.update({ where: { id: r.id }, data: { version: { increment: 1 } } });
    await audit(tx, req.auth!, meta(req), { action: 'goals', module: 'performance', entityId: id, newValue: b.goals });
    return reviewOut(await loadReview(tx, req, id));
  });
  res.json(out);
});

const scored = z.object({ comment: reqStr(4000), rating: z.number().int().min(1).max(5), scores: z.record(z.string().uuid(), z.number().int().min(1).max(5)).default({}), version: ver }).strict();
async function saveScores(tx: Tx, r: ReviewRow, scores: Record<string, number>, field: 'selfScore' | 'managerScore') {
  for (const g of r.goals) {
    if (scores[g.publicId] === undefined) throw unprocessable(`Score every goal (${g.title})`, 'SCORES');
    await tx.performanceGoal.update({ where: { id: g.id }, data: { [field]: scores[g.publicId] } });
  }
}
talentRouter.post('/performance-reviews/:id/self', permit('performance:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(scored, req.body);
  const out = await withTx(async (tx) => {
    const r = await loadReview(tx, req, id, 'performance:update');
    if (r.employeeId !== req.auth!.employeeId) throw forbidden('Only the employee writes the self-review');
    if (r.status !== 'self' || r.cycle.status !== 'open') throw unprocessable('Self-review is already sent', 'STAGE');
    await expectVersion(tx, 'performance_reviews', Prisma.sql`id = ${r.id}`, b.version);
    if (!r.goals.length) throw unprocessable('Set your goals first', 'NO_GOALS');
    await saveScores(tx, r, b.scores, 'selfScore');
    await tx.performanceReview.update({ where: { id: r.id }, data: { selfComment: b.comment, selfRating: b.rating, status: 'manager', version: { increment: 1 } } });
    const mgr = r.employee.managerId ? await tx.employee.findUnique({ where: { id: r.employee.managerId }, select: { userId: true } }) : null;
    await notify(tx, mgr?.userId, { type: 'performance', title: `${nameOf(r.employee)} sent a self-review`, link: '/performance' });
    await audit(tx, req.auth!, meta(req), { action: 'self_review', module: 'performance', entityId: id, newValue: { rating: b.rating } });
    return reviewOut(await loadReview(tx, req, id));
  });
  res.json(out);
});
talentRouter.post('/performance-reviews/:id/manager', permit('performance:update'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(scored, req.body);
  const out = await withTx(async (tx) => {
    const r = await loadReview(tx, req, id, 'performance:update');
    const isManager = !!req.auth!.employeeId && r.employee.managerId === req.auth!.employeeId;
    if (!isManager && !can(req.auth!, 'performance:approve', 'all')) throw forbidden('Only the manager or HR reviews');
    if (r.employeeId === req.auth!.employeeId) throw forbidden('You cannot review yourself');
    if (r.status !== 'manager') throw unprocessable('The review is not waiting for the manager', 'STAGE');
    await expectVersion(tx, 'performance_reviews', Prisma.sql`id = ${r.id}`, b.version);
    await saveScores(tx, r, b.scores, 'managerScore');
    await tx.performanceReview.update({ where: { id: r.id }, data: { managerComment: b.comment, managerRating: b.rating, status: 'hr', version: { increment: 1 } } });
    await audit(tx, req.auth!, meta(req), { action: 'manager_review', module: 'performance', entityId: id, newValue: { rating: b.rating } });
    return reviewOut(await loadReview(tx, req, id));
  });
  res.json(out);
});
// HR finalises. A promotion or increment outcome is recorded here; the job or pay change itself goes through
// the employee record or a salary revision, which have their own approvals and history.
talentRouter.post('/performance-reviews/:id/finalise', permit('performance:approve'), async (req, res) => {
  if (!can(req.auth!, 'performance:approve', 'all')) throw forbidden();
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ finalRating: z.number().int().min(1).max(5), outcome: z.enum(['none', 'increment', 'promotion', 'improvement_plan']), version: ver }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const r = await loadReview(tx, req, id);
    if (r.status !== 'hr') throw unprocessable('The manager review is not done yet', 'STAGE');
    if (r.employeeId === req.auth!.employeeId) throw forbidden('You cannot finalise your own review');
    await expectVersion(tx, 'performance_reviews', Prisma.sql`id = ${r.id}`, b.version);
    await tx.performanceReview.update({ where: { id: r.id }, data: { finalRating: b.finalRating, outcome: b.outcome, status: 'closed', version: { increment: 1 } } });
    const u = await tx.employee.findUnique({ where: { publicId: r.employee.publicId }, select: { userId: true } });
    await notify(tx, u?.userId, { type: 'performance', title: `${r.cycle.name}: your review is final`, link: '/performance' });
    await audit(tx, req.auth!, meta(req), { action: 'finalise', module: 'performance', entityId: id, newValue: { finalRating: b.finalRating, outcome: b.outcome } });
    return reviewOut(await loadReview(tx, req, id));
  });
  res.json(out);
});

// =====================================================================================================
// FR-LTR-001: recruitment (candidate data is HR-only; interviewers see the name and opening only)
// =====================================================================================================
const openingOut = (o: Prisma.JobOpeningGetPayload<{ include: { department: true; location: true; _count: { select: { applications: true } } } }>) => ({
  id: o.publicId, version: o.version, title: o.title, openings: o.openings, description: o.description, status: o.status, createdAt: o.createdAt,
  department: o.department?.name ?? null, location: o.location?.name ?? null, applications: o._count.applications,
});
const openingInclude = { department: true, location: true, _count: { select: { applications: true } } } as const;
const hrOnly = (req: Request, action = 'read') => { if (!can(req.auth!, `recruitment:${action}`, 'all')) throw forbidden(); };

talentRouter.get('/job-openings', permit('recruitment:read'), async (req, res) => {
  hrOnly(req);
  const q = parse(z.object({ ...listPageQuery, status: z.enum(['open', 'on_hold', 'closed']).optional() }).strict(), req.query);
  const where = q.status ? { status: q.status } : {};
  const [rows, total] = await Promise.all([prisma.jobOpening.findMany({ where, include: openingInclude, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }), prisma.jobOpening.count({ where })]);
  res.json(pageResult(rows.map(openingOut), total, q));
});
const openingBody = z.object({ title: reqStr(200), openings: z.number().int().min(1).max(500).default(1), description: optStr(5000), departmentId: z.string().uuid().optional(), locationId: z.string().uuid().optional() }).strict();
talentRouter.post('/job-openings', permit('recruitment:create'), async (req, res) => {
  hrOnly(req, 'create');
  const b = parse(openingBody, req.body);
  const out = await withTx(async (tx) => {
    const dep = b.departmentId ? await tx.department.findUnique({ where: { publicId: b.departmentId } }) : null;
    if (b.departmentId && !dep) throw notFound('Department');
    const loc = b.locationId ? await tx.location.findUnique({ where: { publicId: b.locationId } }) : null;
    if (b.locationId && !loc) throw notFound('Location');
    const o = await tx.jobOpening.create({ data: { title: b.title, openings: b.openings, description: b.description, departmentId: dep?.id, locationId: loc?.id }, include: openingInclude });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'recruitment', entityId: o.publicId, newValue: b });
    return openingOut(o);
  });
  res.status(201).json(out);
});
talentRouter.patch('/job-openings/:id', permit('recruitment:update'), async (req, res) => {
  hrOnly(req, 'update');
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ title: reqStr(200).optional(), openings: z.number().int().min(1).max(500).optional(), description: optStr(5000), status: z.enum(['open', 'on_hold', 'closed']).optional(), ...versionField }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const o = await tx.jobOpening.findUnique({ where: { publicId: id } });
    if (!o) throw notFound('Opening');
    const { version, ...data } = b;
    await expectVersion(tx, 'job_openings', Prisma.sql`id = ${o.id}`, version);
    const u = await tx.jobOpening.update({ where: { id: o.id }, data, include: openingInclude });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'recruitment', entityId: id, oldValue: { status: o.status, openings: o.openings }, newValue: b });
    return openingOut(u);
  });
  res.json(out);
});

const appInclude = { candidate: true, opening: true, offer: true, interviews: { include: { interviewer: true }, orderBy: { scheduledAt: 'asc' } } } as const;
const appOut = (a: Prisma.ApplicationGetPayload<{ include: typeof appInclude }>) => ({
  id: a.publicId, stage: a.stage, version: a.version, createdAt: a.createdAt, opening: { id: a.opening.publicId, title: a.opening.title },
  candidate: { id: a.candidate.publicId, name: a.candidate.name, email: a.candidate.email, phone: a.candidate.phone, source: a.candidate.source },
  interviews: a.interviews.map((i) => ({ id: i.publicId, scheduledAt: i.scheduledAt, interviewer: nameOf(i.interviewer), result: i.result, feedback: i.feedback })),
  offer: a.offer ? { id: a.offer.publicId, annualCtc: Number(a.offer.annualCtc), currency: a.offer.currency, joiningDate: ymd(a.offer.joiningDate), status: a.offer.status } : null,
});
talentRouter.get('/job-openings/:id/applications', permit('recruitment:read'), async (req, res) => {
  hrOnly(req);
  const { id } = parse(idParam, req.params);
  const o = await prisma.jobOpening.findUnique({ where: { publicId: id } });
  if (!o) throw notFound('Opening');
  const q = parse(z.object(listPageQuery).strict(), req.query);
  const where = { openingId: o.id };
  const [rows, total] = await Promise.all([
    prisma.application.findMany({ where, include: appInclude, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], ...pageArgs(q) }),
    prisma.application.count({ where }),
  ]);
  res.json(pageResult(rows.map(appOut), total, q));
});
talentRouter.post('/job-openings/:id/applications', permit('recruitment:create'), async (req, res) => {
  hrOnly(req, 'create');
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ name: reqStr(200), email: z.string().trim().toLowerCase().email().max(200), phone: optStr(20), source: optStr(40) }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const o = await tx.jobOpening.findUnique({ where: { publicId: id } });
    if (!o) throw notFound('Opening');
    if (o.status !== 'open') throw unprocessable('The opening is not open', 'NOT_OPEN');
    const c = await tx.candidate.upsert({ where: { email: b.email }, create: b, update: { name: b.name, ...(b.phone ? { phone: b.phone } : {}), ...(b.source ? { source: b.source } : {}) } });
    if (await tx.application.findUnique({ where: { openingId_candidateId: { openingId: o.id, candidateId: c.id } } })) throw conflict('This candidate already applied for this opening');
    const a = await tx.application.create({ data: { openingId: o.id, candidateId: c.id }, include: appInclude });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'recruitment', entityId: a.publicId, newValue: { opening: id, candidate: c.publicId } });
    return appOut(a);
  });
  res.status(201).json(out);
});

// Stage moves: forward through the funnel, or out (rejected / withdrawn) from any open stage.
const NEXT: Record<string, string[]> = { applied: ['screening', 'rejected', 'withdrawn'], screening: ['interview', 'rejected', 'withdrawn'], interview: ['offer', 'rejected', 'withdrawn'], offer: ['rejected', 'withdrawn'] };
async function loadApp(tx: Tx | typeof prisma, id: string) {
  const a = await tx.application.findUnique({ where: { publicId: id }, include: appInclude });
  if (!a) throw notFound('Application');
  return a;
}
talentRouter.post('/applications/:id/stage', permit('recruitment:update'), async (req, res) => {
  hrOnly(req, 'update');
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ stage: z.enum(['screening', 'interview', 'rejected', 'withdrawn']), version: ver }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const a = await loadApp(tx, id);
    await expectVersion(tx, 'applications', Prisma.sql`id = ${a.id}`, b.version);
    if (!NEXT[a.stage]?.includes(b.stage)) throw unprocessable(`Cannot move from ${a.stage} to ${b.stage}`, 'STAGE');
    await tx.application.update({ where: { id: a.id }, data: { stage: b.stage, version: { increment: 1 } } });
    if (a.offer && a.offer.status === 'made' && ['rejected', 'withdrawn'].includes(b.stage)) await tx.offer.update({ where: { id: a.offer.id }, data: { status: 'withdrawn' } });
    await audit(tx, req.auth!, meta(req), { action: 'stage', module: 'recruitment', entityId: id, oldValue: { stage: a.stage }, newValue: { stage: b.stage } });
    return appOut(await loadApp(tx, id));
  });
  res.json(out);
});
talentRouter.post('/applications/:id/interviews', permit('recruitment:update'), async (req, res) => {
  hrOnly(req, 'update');
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ scheduledAt: z.string().datetime({ offset: true }), interviewerId: z.string().uuid() }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const a = await loadApp(tx, id);
    if (!['screening', 'interview'].includes(a.stage)) throw unprocessable('Interviews are scheduled at screening or interview stage', 'STAGE');
    const iv = await empId(tx, b.interviewerId);
    await tx.interview.create({ data: { applicationId: a.id, scheduledAt: new Date(b.scheduledAt), interviewerId: iv.id } });
    if (a.stage === 'screening') await tx.application.update({ where: { id: a.id }, data: { stage: 'interview', version: { increment: 1 } } });
    await notify(tx, iv.userId, { type: 'interview', title: `Interview: ${a.candidate.name} for ${a.opening.title}`, link: '/interviews' });
    await audit(tx, req.auth!, meta(req), { action: 'schedule', module: 'recruitment', entityId: id, newValue: b });
    return appOut(await loadApp(tx, id));
  });
  res.status(201).json(out);
});
talentRouter.get('/me/interviews', async (req, res) => {
  const rows = await prisma.interview.findMany({ where: { interviewerId: self(req) }, include: { application: { include: { candidate: true, opening: true } } }, orderBy: { scheduledAt: 'desc' }, take: 200 });
  // Interviewers see who and for what, never contact details.
  res.json({ items: rows.map((i) => ({ id: i.publicId, scheduledAt: i.scheduledAt, candidate: i.application.candidate.name, opening: i.application.opening.title, result: i.result, feedback: i.feedback })) });
});
talentRouter.post('/interviews/:id/feedback', async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ result: z.enum(['pass', 'fail', 'hold']), feedback: reqStr(4000) }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const i = await tx.interview.findUnique({ where: { publicId: id } });
    if (!i) throw notFound('Interview');
    if (i.interviewerId !== req.auth!.employeeId) throw forbidden('Only the interviewer gives feedback');
    if (i.result) throw conflict('Feedback already given');
    if (i.scheduledAt > new Date()) throw unprocessable('The interview has not happened yet', 'NOT_YET');
    await tx.interview.update({ where: { id: i.id }, data: b });
    await audit(tx, req.auth!, meta(req), { action: 'feedback', module: 'recruitment', entityId: id, newValue: { result: b.result } });
    return { id, ...b };
  });
  res.json(out);
});
talentRouter.post('/applications/:id/offer', permit('recruitment:approve'), async (req, res) => {
  hrOnly(req, 'approve');
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ annualCtc: z.number().positive().max(1e10), currency: z.string().regex(/^[A-Z]{3}$/).default('INR'), joiningDate: ymdStr, version: ver }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const a = await loadApp(tx, id);
    await expectVersion(tx, 'applications', Prisma.sql`id = ${a.id}`, b.version);
    if (a.stage !== 'interview') throw unprocessable('Make an offer after the interview stage', 'STAGE');
    if (!a.interviews.some((i) => i.result === 'pass')) throw unprocessable('At least one interview must be passed', 'NO_PASS');
    if (b.joiningDate < ymd(new Date())) throw unprocessable('Joining date is in the past', 'BAD_DATE');
    if (a.offer) await tx.offer.update({ where: { id: a.offer.id }, data: { annualCtc: b.annualCtc, currency: b.currency, joiningDate: toDate(b.joiningDate), status: 'made' } });
    else await tx.offer.create({ data: { applicationId: a.id, annualCtc: b.annualCtc, currency: b.currency, joiningDate: toDate(b.joiningDate) } });
    await tx.application.update({ where: { id: a.id }, data: { stage: 'offer', version: { increment: 1 } } });
    await audit(tx, req.auth!, meta(req), { action: 'offer', module: 'recruitment', entityId: id, newValue: b });
    return appOut(await loadApp(tx, id));
  });
  res.status(201).json(out);
});
talentRouter.post('/offers/:id/status', permit('recruitment:update'), async (req, res) => {
  hrOnly(req, 'update');
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ status: z.enum(['accepted', 'declined', 'withdrawn']) }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const o = await tx.offer.findUnique({ where: { publicId: id }, include: { application: { include: { opening: true } } } });
    if (!o) throw notFound('Offer');
    if (o.status !== 'made') throw conflict(`Offer is already ${o.status}`);
    await tx.offer.update({ where: { id: o.id }, data: { status: b.status } });
    await tx.application.update({ where: { id: o.applicationId }, data: { stage: b.status === 'accepted' ? 'hired' : b.status === 'declined' ? 'withdrawn' : 'rejected', version: { increment: 1 } } });
    if (b.status === 'accepted') {
      const hired = await tx.application.count({ where: { openingId: o.application.openingId, stage: 'hired' } });
      if (hired >= o.application.opening.openings) await tx.jobOpening.update({ where: { id: o.application.openingId }, data: { status: 'closed' } });
    }
    await audit(tx, req.auth!, meta(req), { action: `offer_${b.status}`, module: 'recruitment', entityId: id, newValue: b });
    return appOut(await loadApp(tx, (await tx.application.findUniqueOrThrow({ where: { id: o.applicationId } })).publicId));
  });
  res.json(out);
});
