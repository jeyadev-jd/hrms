import { Router } from 'express';
import { z } from 'zod';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { parse, idParam, optStr, reqStr, ymdStr } from '../../lib/validate';
import { RequestType } from '@prisma/client';
import { notify } from '../../lib/jobs';
import { ymd, toDate } from '../../lib/dates';
import { idempotent } from '../../middleware/idempotency';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notFound, unprocessable } from '../../lib/errors';
import { permit } from '../../middleware/core';
import { canAct, decide, myRequests, pendingPage } from './approvals.service';
import { listPageQuery, pageResult } from '../../lib/pagination';
import { Prisma } from '@prisma/client';
import { expectVersion, versionField } from '../../lib/version';

export const approvalsRouter = Router();

approvalsRouter.get('/approvals/pending', async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, type: z.nativeEnum(RequestType).optional() }).strict(), req.query);
  const { items, total, types } = await pendingPage(req.auth!, q.page, q.pageSize, q.type);
  const rows = items.map((i) => ({ id: i.request.publicId, type: i.request.requestType, level: i.request.currentLevel, title: i.title, link: i.link, createdAt: i.request.createdAt }));
  const result = pageResult(rows, total, q);
  res.json({ ...result, types, hasMore: q.page * q.pageSize < total });
});

approvalsRouter.post('/approvals/:id/:decision', async (req, res) => {
  const p = parse(z.object({ id: z.string().uuid(), decision: z.enum(['approve', 'reject']) }).strict(), req.params);
  // C-02: a rejection must say why (activity flow "Reject with reason").
  const b = parse(z.object({ comment: optStr(1000) }).strict()
    .refine((x) => p.decision !== 'reject' || !!x.comment?.trim(), { message: 'comment is required when rejecting', path: ['comment'] }), req.body ?? {});
  res.json(await decide(req.auth!, meta(req), p.id, p.decision, b.comment));
});

// FR-APR-001/002: configure chains per request type.
approvalsRouter.get('/approval-flows', permit('approval_flows:read'), async (_req, res) => {
  const flows = await prisma.approvalFlow.findMany({ include: { steps: { orderBy: { level: 'asc' }, include: { role: { select: { name: true } } } } } });
  const ids = flows.flatMap((flow) => flow.steps.flatMap((step) => step.userId === null ? [] : [step.userId]));
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, publicId: true } }) : [];
  const publicId = new Map(users.map((user) => [user.id, user.publicId]));
  res.json({
    items: flows.map((f) => ({
      requestType: f.requestType, isActive: f.isActive, version: f.version,
      steps: f.steps.map((s) => ({ level: s.level, approverRule: s.approverRule, managerDepth: s.managerDepth, requireAll: s.requireAll, role: s.role?.name ?? null, userId: s.userId === null ? null : publicId.get(s.userId) ?? null, minDays: s.minDays ? Number(s.minDays) : null, escalateAfterH: s.escalateAfterH })),
    })),
  });
});

/** HP-4 / D-07: the audit entry names an approver by public id, in the same shape as the new value. */
async function flowForAudit(tx: Tx, f: { isActive: boolean; version: number; steps: { approverRule: string; managerDepth: number; requireAll: boolean; userId: bigint | null; minDays: Prisma.Decimal | null; escalateAfterH: number | null; role: { name: string } | null }[] }) {
  const users = await tx.user.findMany({ where: { id: { in: f.steps.flatMap((s) => (s.userId === null ? [] : [s.userId])) } }, select: { id: true, publicId: true } });
  const publicId = new Map(users.map((u) => [u.id, u.publicId]));
  return {
    isActive: f.isActive, version: f.version,
    steps: f.steps.map((s) => ({ approverRule: s.approverRule, managerDepth: s.managerDepth, requireAll: s.requireAll, role: s.role?.name ?? null, userId: s.userId === null ? null : publicId.get(s.userId) ?? null, minDays: s.minDays === null ? null : Number(s.minDays), escalateAfterH: s.escalateAfterH })),
  };
}

approvalsRouter.put('/approval-flows/:type', permit('approval_flows:update'), async (req, res) => {
  const { type } = parse(z.object({ type: z.enum(['leave', 'regularisation', 'profile_change', 'payroll', 'reimbursement', 'overtime', 'comp_off', 'probation', 'separation']) }).strict(), req.params);
  const b = parse(z.object({
    isActive: z.boolean().default(true),
    steps: z.array(z.object({
      approverRule: z.enum(['manager', 'dept_head', 'role', 'user']),
      role: z.string().max(60).optional(), userId: z.string().uuid().optional(),
      minDays: z.number().min(0.5).max(365).optional(), escalateAfterH: z.number().int().min(1).max(720).optional(),
      managerDepth: z.number().int().min(1).max(10).default(1), requireAll: z.boolean().default(false),
    }).strict().refine((x) => x.managerDepth === 1 || x.approverRule === 'manager', { message: 'managerDepth applies to the manager rule only', path: ['managerDepth'] })).min(1).max(5),
    ...versionField,
  }).strict(), req.body);

  await withTx(async (tx) => {
    const before = await tx.approvalFlow.findUnique({ where: { requestType: type }, include: { steps: { orderBy: { level: 'asc' }, include: { role: { select: { name: true } } } } } });
    await expectVersion(tx, 'approval_flows', Prisma.sql`request_type::text = ${type}`, b.version);
    // Steps live in their own table, so bump the flow's version explicitly (D-07).
    const flow = before
      ? await tx.approvalFlow.update({ where: { id: before.id }, data: { isActive: b.isActive, version: { increment: 1 } } })
      : await tx.approvalFlow.create({ data: { requestType: type, isActive: b.isActive } });
    // Past actions keep their level number; their step link is set to NULL (FK ON DELETE SET NULL).
    await tx.approvalStep.deleteMany({ where: { flowId: flow.id } });
    for (const [i, s] of b.steps.entries()) {
      const role = s.role ? await tx.role.findUnique({ where: { name: s.role } }) : null;
      if (s.role && !role) throw notFound('Role');
      const user = s.userId ? await tx.user.findUnique({ where: { publicId: s.userId } }) : null;
      if (s.userId && !user) throw notFound('User');
      await tx.approvalStep.create({ data: { flowId: flow.id, level: i + 1, approverRule: s.approverRule, roleId: role?.id, userId: user?.id, minDays: s.minDays, escalateAfterH: s.escalateAfterH, managerDepth: s.managerDepth, requireAll: s.requireAll } });
    }
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'approval_flows', entityId: type, oldValue: before && await flowForAudit(tx, before), newValue: b });
  });
  res.status(204).end();
});

// FR-ESS-003: one list of everything I raised that goes through approval, plus tax declarations and privacy requests.
approvalsRouter.get('/me/requests', async (req, res) => {
  const q = parse(z.object(listPageQuery).strict(), req.query);
  const me = req.auth!.employeeId;
  if (!me) return void res.json({ items: [], page: 1, pageSize: q.pageSize, total: 0, other: [] });
  const { page, pageSize } = q;
  const r = await myRequests(me, page, pageSize);
  const [tax, data] = await Promise.all([
    prisma.taxDeclaration.findMany({ where: { employeeId: me }, orderBy: { taxYear: 'desc' }, take: 5 }),
    prisma.dataRequest.findMany({ where: { employeeId: me }, orderBy: { createdAt: 'desc' }, take: 10 }),
  ]);
  const other = [
    ...tax.map((t) => ({ id: t.publicId, type: 'tax_declaration', title: `Tax declaration ${t.taxYear}-${String((t.taxYear + 1) % 100).padStart(2, '0')}`, status: t.status, createdAt: t.createdAt })),
    ...data.map((d) => ({ id: d.publicId, type: `privacy_${d.type}`, title: `Privacy request: ${d.type}`, status: d.status, createdAt: d.createdAt })),
  ];
  res.json({ ...pageResult(r.items, r.total, { page, pageSize }), other });
});

approvalsRouter.get('/approvals/:id', async (req, res) => {
  const { id } = parse(idParam, req.params);
  const r = await prisma.approvalRequest.findUnique({ where: { publicId: id }, include: { actions: { orderBy: { createdAt: 'asc' } } } });
  if (!r) throw notFound('Approval request');
  const requester = await prisma.employee.findUnique({ where: { id: r.requesterId }, select: { userId: true } });
  if (requester?.userId !== req.auth!.userId && !(await canAct(req.auth!, r)) && !req.auth!.perms.has('audit:read')) throw notFound('Approval request');
  res.json({
    id: r.publicId, type: r.requestType, status: r.status, currentLevel: r.currentLevel, createdAt: r.createdAt,
    actions: r.actions.map((a) => ({ level: a.level, decision: a.decision, comment: a.comment, at: a.createdAt })),
  });
});

// ---------- FR-APR-005: delegation ----------
const delegationOut = (d: { publicId: string; startsOn: Date; endsOn: Date; requestTypes: string[]; reason: string; revokedAt: Date | null; createdAt: Date;
  toUser: { email: string; employee: { publicId: string; firstName: string; lastName: string | null } | null } }) => ({
  id: d.publicId, startsOn: ymd(d.startsOn), endsOn: ymd(d.endsOn), requestTypes: d.requestTypes, reason: d.reason, revokedAt: d.revokedAt, createdAt: d.createdAt,
  to: { employeeId: d.toUser.employee?.publicId ?? null, name: d.toUser.employee ? [d.toUser.employee.firstName, d.toUser.employee.lastName].filter(Boolean).join(' ') : d.toUser.email },
});
const delegationInclude = { toUser: { select: { email: true, employee: { select: { publicId: true, firstName: true, lastName: true } } } } } as const;

approvalsRouter.get('/me/delegations', async (req, res) => {
  const rows = await prisma.approvalDelegation.findMany({ where: { fromUserId: req.auth!.userId }, orderBy: { id: 'desc' }, take: 50, include: delegationInclude });
  res.json({ items: rows.map(delegationOut) });
});

approvalsRouter.post('/me/delegations', idempotent, async (req, res) => {
  const b = parse(z.object({
    toEmployeeId: z.string().uuid(), startsOn: ymdStr, endsOn: ymdStr, reason: reqStr(500),
    requestTypes: z.array(z.enum(Object.values(RequestType) as [RequestType, ...RequestType[]])).max(12).default([]),
  }).strict().refine((x) => x.endsOn >= x.startsOn, { message: 'endsOn must not be before startsOn', path: ['endsOn'] }), req.body);
  if (b.endsOn < ymd(new Date())) throw unprocessable('The delegation has already ended');
  const to = await prisma.employee.findUnique({ where: { publicId: b.toEmployeeId }, select: { userId: true, user: { select: { isActive: true } } } });
  if (!to?.userId || !to.user?.isActive) throw unprocessable('That person has no active login');
  if (to.userId === req.auth!.userId) throw unprocessable('You cannot delegate to yourself');
  const d = await withTx(async (tx) => {
    const row = await tx.approvalDelegation.create({
      data: { fromUserId: req.auth!.userId, toUserId: to.userId!, startsOn: toDate(b.startsOn), endsOn: toDate(b.endsOn), requestTypes: b.requestTypes, reason: b.reason },
      include: delegationInclude,
    });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'approvals.delegation', entityId: row.publicId, newValue: { to: b.toEmployeeId, startsOn: b.startsOn, endsOn: b.endsOn, requestTypes: b.requestTypes, reason: b.reason } });
    await notify(tx, to.userId!, { type: 'delegation', title: `You approve on someone's behalf from ${b.startsOn} to ${b.endsOn}`, link: '/approvals' });
    return row;
  });
  res.status(201).json(delegationOut(d));
});

approvalsRouter.delete('/me/delegations/:id', async (req, res) => {
  const { id } = parse(idParam, req.params);
  await withTx(async (tx) => {
    const d = await tx.approvalDelegation.findUnique({ where: { publicId: id } });
    if (!d || d.fromUserId !== req.auth!.userId) throw notFound('Delegation');
    if (d.revokedAt) return;
    await tx.approvalDelegation.update({ where: { id: d.id }, data: { revokedAt: new Date() } }); // kept for the audit trail
    await audit(tx, req.auth!, meta(req), { action: 'revoke', module: 'approvals.delegation', entityId: id });
  });
  res.status(204).end();
});
