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
  // JD-8 / FR-NOT-002: notification titles must see writes in the caller's transaction.
  describe(db: Tx, req: ApprovalRequest): Promise<{ title: string; link: string }>;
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

// JD-11 / FR-APR-003: resolve a batch using the same rules as a locked decision.
type Assignment = { step: VirtualStep; requesterId: bigint };
async function resolveBases(db: Tx, assignments: Assignment[]) {
  const requesterIds = [...new Set(assignments.map(a => a.requesterId))];
  const roleIds = [...new Set(assignments.flatMap(a => a.step.roleId ? [a.step.roleId] : []))];
  const employees = await db.employee.findMany({
    where: { id: { in: requesterIds } },
    select: { id: true, userId: true, managerId: true, department: { select: { head: { select: { userId: true } } } } },
  });
  const owners = new Map(employees.map(e => [e.id, e]));
  const roles = new Map<bigint, bigint[]>();
  if (roleIds.length) {
    const members = await db.userRole.findMany({
      where: { roleId: { in: roleIds }, user: { isActive: true } }, select: { roleId: true, userId: true },
    });
    for (const m of members) {
      if (!roles.has(m.roleId)) roles.set(m.roleId, []);
      roles.get(m.roleId)!.push(m.userId);
    }
  }

  // S-04: fetch one reporting level at a time, stopping at a missing manager or cycle.
  const chains = assignments.map(({ requesterId, step }) => ({
    id: owners.get(requesterId)?.managerId, seen: new Set([requesterId]),
    depth: step.approverRule === 'manager' ? step.managerDepth ?? 1 : 0, user: null as bigint | null,
  }));
  for (let level = 1; ; level++) {
    const active = chains.filter(c => c.depth >= level && c.id && !c.seen.has(c.id));
    if (!active.length) break;
    const managers = await db.employee.findMany({
      where: { id: { in: [...new Set(active.map(c => c.id!))] } }, select: { id: true, userId: true, managerId: true },
    });
    const byId = new Map(managers.map(m => [m.id, m]));
    for (const c of active) {
      const manager = byId.get(c.id!);
      c.seen.add(c.id!);
      if (level === c.depth) c.user = manager?.userId ?? null;
      c.id = manager?.managerId;
    }
  }
  const bases = assignments.map(({ requesterId, step }, i) => {
    const owner = owners.get(requesterId);
    if (!owner) throw notFound('Employee');
    const candidates = step.approverRule === 'manager' ? [chains[i].user]
      : step.approverRule === 'dept_head' ? [owner.department?.head?.userId]
      : step.approverRule === 'user' ? [step.userId]
      : step.roleId ? roles.get(step.roleId) ?? [] : [];
    const ids = candidates.filter((id): id is bigint => !!id && id !== owner.userId);
    return { ids, requesterUserId: owner.userId };
  });
  if (bases.some(b => !b.ids.length)) {
    const admins = await db.userRole.findMany({
      where: { role: { name: 'HR Admin' }, user: { isActive: true } }, select: { userId: true },
    });
    for (const b of bases) if (!b.ids.length) b.ids = admins.map(a => a.userId).filter(id => id !== b.requesterUserId);
  }
  return bases;
}

async function baseApprovers(db: Tx, step: VirtualStep, requesterId: bigint) {
  return (await resolveBases(db, [{ step, requesterId }]))[0];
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
async function activeDelegations(db: Tx, where: Prisma.ApprovalDelegationWhereInput) {
  const today = new Date(new Date().toISOString().slice(0, 10));
  return db.approvalDelegation.findMany({
    where: { ...where, revokedAt: null, startsOn: { lte: today }, endsOn: { gte: today }, toUser: { isActive: true } },
    select: { fromUserId: true, toUserId: true, requestTypes: true },
  });
}

async function delegatesFor(db: Tx, approvers: bigint[], type: RequestType | undefined, requesterUserId: bigint | null) {
  if (!approvers.length) return [];
  const rows = await activeDelegations(db, { fromUserId: { in: approvers } });
  return rows.filter((r) => !type || r.requestTypes.length === 0 || r.requestTypes.includes(type))
    .map((r) => r.toUserId).filter((u) => u !== requesterUserId);
}

export async function startApproval(tx: Tx, type: RequestType, requesterEmployeeId: bigint, target: Target, days?: number) {
  const { flowId, steps } = await stepsFor(tx, type, days);
  const req = await tx.approvalRequest.create({
    data: { flowId, requestType: type, requesterId: requesterEmployeeId, currentLevel: steps[0].level, stepsSnapshot: pin(steps), ...target },
  });
  const h = handlers.get(type);
  const d = h ? await h.describe(tx, req) : { title: `New ${type} request`, link: '/approvals' };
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
  if (Array.isArray(req.stepsSnapshot) && req.stepsSnapshot.length) return undefined;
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
    // JD-11: only an outside, all-scope approval overrides a parallel quorum.
    // Assigned users and delegates still vote normally, even if privileged.
    const override = decision === 'approve' && !!step.requireAll && can(ctx, h.permission, 'all')
      && !(await approversFor(tx, step, req.requesterId)).includes(ctx.userId);
    // JD-7 / S-04: a flow edit replaces its step rows, even during a decision.
    // The request and level identify the pinned rule. Its original ID is
    // historical data, never a foreign key to the editable flow.
    await tx.approvalAction.create({ data: {
      approvalRequestId: req.id, stepId: null, level: req.currentLevel, actorId: ctx.userId, decision, comment,
    } });

    let status: ApprovalStatus = req.status;
    let level = req.currentLevel;
    if (decision === 'reject') {
      status = 'rejected';
      await tx.approvalRequest.update({ where: { id: req.id }, data: { status } });
      await h.onRejected(tx, { ...req, status }, ctx, m, comment);
    } else if (step.requireAll && !override && !(await allApproved(tx, req, step))) {
      // S-04 parallel step: wait for the other approvers; the request stays at this level.
    } else if (next) {
      const advanced = await tx.approvalRequest.update({ where: { id: req.id }, data: { currentLevel: next.level } });
      level = next.level;
      const d = await h.describe(tx, advanced);
      for (const uid of await approversFor(tx, next, req.requesterId))
        await notify(tx, uid, { type: 'approval_pending', title: d.title, link: '/approvals' });
    } else {
      status = 'approved';
      await tx.approvalRequest.update({ where: { id: req.id }, data: { status } });
      await h.onApproved(tx, { ...req, status }, ctx, m);
    }
    await audit(tx, ctx, m, {
      action: decision, module: `approval.${req.requestType}`, entityId: req.publicId,
      oldValue: { status: req.status, level: req.currentLevel, stepId: step.id?.toString() ?? null }, newValue: { status, level, comment, ...(override ? { override: true } : {}) },
    });
    return { id: req.publicId, status, currentLevel: level };
  });
}

/** JD-11 / FR-DSH-005 / FR-ESS-004: page after determining eligibility, never before. */
export async function pendingPage(ctx: AuthContext, page: number, pageSize: number, type?: RequestType, preview = false) {
  const selected: ApprovalRequest[] = [];
  const types = new Set<RequestType>();
  const delegations = await activeDelegations(prisma, { toUserId: ctx.userId });
  const offset = (page - 1) * pageSize;
  const batchSize = 250;
  let total = 0;
  let cursor: bigint | undefined;
  do {
    const rows: (ApprovalRequest & { actions: { level: number }[] })[] = await prisma.approvalRequest.findMany({
      where: { status: 'pending' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: batchSize, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: { actions: { where: { actorId: ctx.userId, decision: 'approve' }, select: { level: true } } },
    });
    cursor = rows.length === batchSize ? rows[rows.length - 1].id : undefined;
    const candidates = rows.filter(r => handlers.has(r.requestType) && !r.actions.some(a => a.level === r.currentLevel));
    if (!candidates.length) continue;
    const assignments = await Promise.all(candidates.map(async r => ({
      requesterId: r.requesterId, step: (await currentStep(prisma, r, await requestDays(prisma, r))).step,
    })));
    const bases = await resolveBases(prisma, assignments);
    for (const [i, r] of candidates.entries()) {
      const { ids, requesterUserId } = bases[i];
      if (requesterUserId === ctx.userId) continue;
      if (!can(ctx, handlers.get(r.requestType)!.permission, 'all') && !ids.includes(ctx.userId)
        && !delegations.some(d => ids.includes(d.fromUserId) && (!d.requestTypes.length || d.requestTypes.includes(r.requestType)))) continue;
      types.add(r.requestType);
      if (type && type !== r.requestType) continue;
      if (total++ >= offset && selected.length < pageSize) selected.push(r);
      if (preview && selected.length === pageSize) break;
    }
  } while (cursor && !(preview && selected.length === pageSize));

  // Same-tick findUnique calls let Prisma batch titles by target model.
  const items = await Promise.all(selected.map(async request => ({
    request, ...await handlers.get(request.requestType)!.describe(prisma, request),
  })));
  return { items, total, types: [...types] };
}

/** Dashboard preview stops after the first matching page. */
export async function pendingFor(ctx: AuthContext, limit = 50) {
  return (await pendingPage(ctx, 1, limit, undefined, true)).items;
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
    const d = await handlers.get(r.requestType)?.describe(prisma, r).catch(() => null);
    const steps = (r.stepsSnapshot as unknown as unknown[] | null)?.length ?? null;
    items.push({ id: r.publicId, type: r.requestType, title: d?.title ?? r.requestType, status: r.status, level: r.currentLevel, levels: steps, createdAt: r.createdAt, updatedAt: r.updatedAt });
  }
  return { items, total };
}
