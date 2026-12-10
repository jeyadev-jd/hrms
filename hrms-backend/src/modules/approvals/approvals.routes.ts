import { Router } from 'express';
import { z } from 'zod';
import { prisma, withTx } from '../../lib/prisma';
import { parse, idParam, optStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { notFound } from '../../lib/errors';
import { permit } from '../../middleware/core';
import { canAct, decide, pendingFor } from './approvals.service';

export const approvalsRouter = Router();

approvalsRouter.get('/approvals/pending', async (req, res) => {
  const items = await pendingFor(req.auth!);
  res.json({
    items: items.map((i) => ({ id: i.request.publicId, type: i.request.requestType, level: i.request.currentLevel, title: i.title, link: i.link, createdAt: i.request.createdAt })),
  });
});

approvalsRouter.post('/approvals/:id/:decision', async (req, res) => {
  const p = parse(z.object({ id: z.string().uuid(), decision: z.enum(['approve', 'reject']) }).strict(), req.params);
  const b = parse(z.object({ comment: optStr(1000) }).strict(), req.body ?? {});
  res.json(await decide(req.auth!, meta(req), p.id, p.decision, b.comment));
});

// FR-APR-001/002: configure chains per request type.
approvalsRouter.get('/approval-flows', permit('approval_flows:read'), async (_req, res) => {
  const flows = await prisma.approvalFlow.findMany({ include: { steps: { orderBy: { level: 'asc' }, include: { role: { select: { name: true } } } } } });
  res.json({
    items: flows.map((f) => ({
      requestType: f.requestType, isActive: f.isActive,
      steps: f.steps.map((s) => ({ level: s.level, approverRule: s.approverRule, role: s.role?.name ?? null, userId: s.userId?.toString() ?? null, minDays: s.minDays ? Number(s.minDays) : null, escalateAfterH: s.escalateAfterH })),
    })),
  });
});

approvalsRouter.put('/approval-flows/:type', permit('approval_flows:update'), async (req, res) => {
  const { type } = parse(z.object({ type: z.enum(['leave', 'regularisation', 'profile_change', 'payroll', 'reimbursement', 'overtime', 'comp_off', 'probation']) }).strict(), req.params);
  const b = parse(z.object({
    isActive: z.boolean().default(true),
    steps: z.array(z.object({
      approverRule: z.enum(['manager', 'dept_head', 'role', 'user']),
      role: z.string().max(60).optional(), userId: z.string().uuid().optional(),
      minDays: z.number().min(0.5).max(365).optional(), escalateAfterH: z.number().int().min(1).max(720).optional(),
    }).strict()).min(1).max(5),
  }).strict(), req.body);

  await withTx(async (tx) => {
    const before = await tx.approvalFlow.findUnique({ where: { requestType: type }, include: { steps: true } });
    const flow = await tx.approvalFlow.upsert({ where: { requestType: type }, create: { requestType: type, isActive: b.isActive }, update: { isActive: b.isActive } });
    // Past actions keep their level number; their step link is set to NULL (FK ON DELETE SET NULL).
    await tx.approvalStep.deleteMany({ where: { flowId: flow.id } });
    for (const [i, s] of b.steps.entries()) {
      const role = s.role ? await tx.role.findUnique({ where: { name: s.role } }) : null;
      if (s.role && !role) throw notFound('Role');
      const user = s.userId ? await tx.user.findUnique({ where: { publicId: s.userId } }) : null;
      if (s.userId && !user) throw notFound('User');
      await tx.approvalStep.create({ data: { flowId: flow.id, level: i + 1, approverRule: s.approverRule, roleId: role?.id, userId: user?.id, minDays: s.minDays, escalateAfterH: s.escalateAfterH } });
    }
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'approval_flows', entityId: type, oldValue: before, newValue: b });
  });
  res.status(204).end();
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
