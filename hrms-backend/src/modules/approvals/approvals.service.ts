import type { ApprovalRequest, ApprovalStatus, ApprovalStep, Prisma, RequestType } from '@prisma/client';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { conflict, forbidden, notFound } from '../../lib/errors';
import type { AuthContext, RequestMeta } from '../../lib/context';
import { can } from '../rbac/rbac.service';

/** Modules register what happens when their request is decided (keeps modules decoupled, SRS 4.3). */
export interface ApprovalHandler {
  permission: string; // e.g. 'leave_requests:approve' - HR with scope 'all' may act at any level
  onApproved(tx: Tx, req: ApprovalRequest, ctx: AuthContext, m: RequestMeta): Promise<void>;
  onRejected(tx: Tx, req: ApprovalRequest, ctx: AuthContext, m: RequestMeta, comment?: string): Promise<void>;
  describe(req: ApprovalRequest): Promise<{ title: string; link: string }>;
}
const handlers = new Map<RequestType, ApprovalHandler>();
export const registerApprovalHandler = (t: RequestType, h: ApprovalHandler) => handlers.set(t, h);

type Target = Pick<Prisma.ApprovalRequestUncheckedCreateInput, 'leaveRequestId' | 'regularisationId' | 'profileChangeId' | 'payrollRunId' | 'reimbursementId' | 'overtimeId' | 'compOffId' | 'probationActionId' | 'separationRequestId'>;
type VirtualStep = Pick<ApprovalStep, 'level' | 'approverRule' | 'roleId' | 'userId'> & { id: bigint | null; requestType?: RequestType; managerDepth?: number; requireAll?: boolean };

/** S-04: steps are pinned on the request when it starts, so editing a flow never changes an in-flight request. */
type PinnedStep = { id: string | null; level: number; approverRule: ApprovalStep['approverRule']; roleId: string | null; userId: string | null; managerDepth?: number; requireAll?: boolean };
const pin = (st: VirtualStep[]): PinnedStep[] => st.map((x) => ({ id: x.id?.toString() ?? null, level: x.level, approverRule: x.approverRule, roleId: x.roleId?.toString() ?? null, userId: x.userId?.toString() ?? null, managerDepth: x.managerDepth ?? 1, requireAll: x.requireAll ?? false }));
const unpin = (st: PinnedStep[]): VirtualStep[] => st.map((x) => ({ id: x.id ? BigInt(x.id) : null, level: x.level, approverRule: x.approverRule, roleId: x.roleId ? BigInt(x.roleId) : null, userId: x.userId ? BigInt(x.userId) : null, managerDepth: x.managerDepth ?? 1, requireAll: x.requireAll ?? false }));

/** Steps that apply to this request; a step with minDays only applies to longer requests (e.g. HR for leave > 5 days). */
async function stepsFor(db: Tx, type: RequestType, days?: number): Promise<{ flowId: bigint | null; steps: VirtualStep[] }> {
  const flow = await db.approvalFlow.findUnique({ where: { requestType: type }, include: { steps: { orderBy: { level: 'asc' } } } });
  if (!flow || !flow.isActive || flow.steps.length === 0)
    return { flowId: null, steps: [{ id: null, level: 1, approverRule: 'manager', roleId: null, userId: null }] };
  const steps = flow.steps.filter((s) => s.minDays === null || (days ?? 0) >= Number(s.minDays));
  return { flowId: flow.id, steps: steps.length ? steps : [flow.steps[0]] };
}

/** S-04: the nth manager up the reporting line (1 = direct manager). Stops at the top; a loop is cut. */
async function nthManagerUser(db: Tx | typeof prisma, employeeId: bigint, depth: number): Promise<bigint | null> {
  let cur: bigint | null = employeeId; const seen = new Set<string>();
  let user: bigint | null = null;
  for (let i = 0; i < depth && cur; i++) {
    if (seen.has(cur.toString())) return null;
    seen.add(cur.toString());
    const e: { manager: { id: bigint; userId: bigint | null } | null } | null = await db.employee.findUnique({ where: { id: cur }, select: { manager: { select: { id: true, userId: true } } } });
    cur = e?.manager?.id ?? null; user = e?.manager?.userId ?? null;
    if (!cur) return null;
  }
  return user;
}

/** Approvers named by the step itself (no delegates). Falls back to HR Admins when nobody resolves. */
async function baseApprovers(db: Tx | typeof prisma, step: VirtualStep, requesterEmployeeId: bigint): Promise<{ ids: bigint[]; requesterUserId: bigint | null }> {
  const emp = await db.employee.findUniqueOrThrow({
    where: { id: requesterEmployeeId },
    select: { userId: true, manager: { select: { userId: true } }, department: { select: { head: { select: { userId: true } } } } },
  });
  let ids: (bigint | null | undefined)[] = [];
  if (step.approverRule === 'manager') ids = [(step.managerDepth ?? 1) > 1 ? await nthManagerUser(db, requesterEmployeeId, step.managerDepth!) : emp.manager?.userId];
  else if (step.approverRule === 'dept_head') ids = [emp.department?.head?.userId];
  else if (step.approverRule === 'user') ids = [step.userId];
  else if (step.approverRule === 'role' && step.roleId)
    ids = (await db.userRole.findMany({ where: { roleId: step.roleId, user: { isActive: true } }, select: { userId: true } })).map((u) => u.userId);

  let out = ids.filter((x): x is bigint => !!x && x !== emp.userId); // FR-APR-003
  if (!out.length) {
    out = (await db.userRole.findMany({ where: { role: { name: 'HR Admin' }, user: { isActive: true } }, select: { userId: true } }))
      .map((u) => u.userId).filter((x) => x !== emp.userId);
  }
  return { ids: [...new Set(out)], requesterUserId: emp.userId };
}

/** User ids allowed to decide a step for a requester: the step's approvers plus today's delegates. */
export async function approversFor(db: Tx | typeof prisma, step: VirtualStep, requesterEmployeeId: bigint): Promise<bigint[]> {
  const { ids, requesterUserId } = await baseApprovers(db, step, requesterEmployeeId);
  return [...new Set([...ids, ...(await delegatesFor(db, ids, step.requestType, requesterUserId))])];
}

/** S-04 parallel step: every base approver must have approved, in person or through one of today's delegates. */
async function allApproved(tx: Tx, req: ApprovalRequest, step: VirtualStep): Promise<boolean> {
  const { ids, requesterUserId } = await baseApprovers(tx, step, req.requesterId);
  const acted = new Set((await tx.approvalAction.findMany({ where: { approvalRequestId: req.id, level: req.currentLevel, decision: 'approve' }, select: { actorId: true } })).map((a) => a.actorId.toString()));
  for (const b of ids) {
    if (acted.has(b.toString())) continue;
    const subs = await delegatesFor(tx, [b], step.requestType, requesterUserId);
    if (!subs.some((d) => acted.has(d.toString()))) return false;
  }
  return true;
}

/** FR-APR-005: users who stand in for these approvers today (active, not revoked, type matches). */
async function delegatesFor(db: Tx | typeof prisma, approvers: bigint[], type: RequestType | undefined, requesterUserId: bigint | null) {
  if (!approvers.length) return [];
  const today = new Date(new Date().toISOString().slice(0, 10));
  const rows = await db.approvalDelegation.findMany({
    where: { fromUserId: { in: approvers }, revokedAt: null, startsOn: { lte: today }, endsOn: { gte: today }, toUser: { isActive: true } },
    select: { toUserId: true, requestTypes: true },
  });
  return rows.filter((r) => !type || r.requestTypes.length === 0 || r.requestTypes.includes(type))
    .map((r) => r.toUserId).filter((u) => u !== requesterUserId);
}

export async function startApproval(tx: Tx, type: RequestType, requesterEmployeeId: bigint, target: Target, days?: number) {
  const { flowId, steps } = await stepsFor(tx, type, days);
  const req = await tx.approvalRequest.create({
    data: { flowId, requestType: type, requesterId: requesterEmployeeId, currentLevel: steps[0].level, stepsSnapshot: pin(steps), ...target },
  });
  const h = handlers.get(type);
  const d = h ? await h.describe(req) : { title: `New ${type} request`, link: '/approvals' };
  for (const uid of await approversFor(tx, { ...steps[0], requestType: type }, requesterEmployeeId))
    await notify(tx, uid, { type: 'approval_pending', title: d.title, link: '/approvals' });
  return req;
}

export async function cancelApproval(tx: Tx, target: Target) {
  await tx.approvalRequest.updateMany({ where: { ...target, status: 'pending' }, data: { status: 'cancelled' } });
}

async function currentStep(tx: Tx | typeof prisma, req: ApprovalRequest, days?: number) {
  // Requests started before pinning existed fall back to the live flow.
  const pinned = Array.isArray(req.stepsSnapshot) && req.stepsSnapshot.length ? unpin(req.stepsSnapshot as unknown as PinnedStep[]) : null;
  const steps = (pinned ?? (await stepsFor(tx as Tx, req.requestType, days)).steps).map((x) => ({ ...x, requestType: req.requestType }));
  const idx = steps.findIndex((s) => s.level === req.currentLevel);
  return { step: steps[Math.max(idx, 0)], next: idx >= 0 ? steps[idx + 1] : undefined };
}

async function requestDays(tx: Tx | typeof prisma, req: ApprovalRequest) {
  if (!req.leaveRequestId) return undefined;
  const l = await tx.leaveRequest.findUnique({ where: { id: req.leaveRequestId }, select: { totalDays: true } });
  return l ? Number(l.totalDays) : undefined;
}

/** Approvers for the request's current level (pinned steps, delegates included). */
export async function approversNow(db: Tx | typeof prisma, req: ApprovalRequest) {
  const { step } = await currentStep(db, req, await requestDays(db, req));
  return approversFor(db, step, req.requesterId);
}

/** May this user act on the request at its current level? */
export async function canAct(ctx: AuthContext, req: ApprovalRequest, db: Tx | typeof prisma = prisma) {
  const h = handlers.get(req.requestType);
  if (!h) return false;
  const requester = await db.employee.findUnique({ where: { id: req.requesterId }, select: { userId: true } });
  if (requester?.userId === ctx.userId) return false; // never approve own request
  if (can(ctx, h.permission, 'all')) return true;
  const { step } = await currentStep(db, req, await requestDays(db, req));
  return (await approversFor(db, step, req.requesterId)).includes(ctx.userId);
}

export async function decide(ctx: AuthContext, m: RequestMeta, publicId: string, decision: 'approve' | 'reject', comment?: string) {
  return withTx(async (tx) => {
    // Row lock: two approvers acting at once are serialised.
    const locked = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM approval_requests WHERE public_id = ${publicId}::uuid FOR UPDATE`;
    if (!locked.length) throw notFound('Approval request');
    const req = await tx.approvalRequest.findUniqueOrThrow({ where: { id: locked[0].id } });
    if (req.status !== 'pending') throw conflict('This request has already been decided', 'ALREADY_DECIDED');
    if (!(await canAct(ctx, req, tx))) throw forbidden('You are not an approver for this request');

    const h = handlers.get(req.requestType)!;
    const { step, next } = await currentStep(tx, req, await requestDays(tx, req));
    if (decision === 'approve' && step.requireAll
      && await tx.approvalAction.count({ where: { approvalRequestId: req.id, level: req.currentLevel, actorId: ctx.userId } }))
      throw conflict('You have already approved this step', 'ALREADY_DECIDED');
    await tx.approvalAction.create({ data: { approvalRequestId: req.id, stepId: step.id, level: req.currentLevel, actorId: ctx.userId, decision, comment } });

    let status: ApprovalStatus = req.status;
    let level = req.currentLevel;
    if (decision === 'reject') {
      status = 'rejected';
      await tx.approvalRequest.update({ where: { id: req.id }, data: { status } });
      await h.onRejected(tx, { ...req, status }, ctx, m, comment);
    } else if (step.requireAll && !(await allApproved(tx, req, step))) {
      // S-04 parallel step: wait for the other approvers; the request stays at this level.
    } else if (next) {
      await tx.approvalRequest.update({ where: { id: req.id }, data: { currentLevel: next.level } });
      level = next.level;
      const d = await h.describe(req);
      for (const uid of await approversFor(tx, next, req.requesterId))
        await notify(tx, uid, { type: 'approval_pending', title: d.title, link: '/approvals' });
    } else {
      status = 'approved';
      await tx.approvalRequest.update({ where: { id: req.id }, data: { status } });
      await h.onApproved(tx, { ...req, status }, ctx, m);
    }
    await audit(tx, ctx, m, {
      action: decision, module: `approval.${req.requestType}`, entityId: req.publicId,
      oldValue: { status: req.status, level: req.currentLevel }, newValue: { status, level, comment },
    });
    return { id: req.publicId, status, currentLevel: level };
  });
}

/** FR-DSH-005 / FR-ESS-004: pending items the caller can act on now. */
export async function pendingFor(ctx: AuthContext, limit = 50) {
  const mine: { request: ApprovalRequest; title: string; link: string }[] = [];
  // Oldest first. Read on until the list is full: requests for other approvers must not hide the caller's own.
  for (let after = 0n; ;) {
    const rows = await prisma.approvalRequest.findMany({ where: { status: 'pending', id: { gt: after } }, orderBy: { id: 'asc' }, take: 200 });
    for (const r of rows) {
      if (mine.length >= limit) return mine;
      if (await canAct(ctx, r)) mine.push({ request: r, ...(await handlers.get(r.requestType)!.describe(r)) });
    }
    if (rows.length < 200) return mine;
    after = rows[rows.length - 1].id;
  }
}

/** FR-ESS-003: every request the employee raised, newest first, with its current status and step. */
export async function myRequests(employeeId: bigint, page: number, pageSize: number) {
  const where = { requesterId: employeeId };
  const [rows, total] = await Promise.all([
    prisma.approvalRequest.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.approvalRequest.count({ where }),
  ]);
  const items = [];
  for (const r of rows) {
    const d = await handlers.get(r.requestType)?.describe(r).catch(() => null);
    const steps = (r.stepsSnapshot as unknown as unknown[] | null)?.length ?? null;
    items.push({ id: r.publicId, type: r.requestType, title: d?.title ?? r.requestType, status: r.status, level: r.currentLevel, levels: steps, createdAt: r.createdAt, updatedAt: r.updatedAt });
  }
  return { items, total };
}
