import { Router } from 'express';
import { listPageQuery, pageArgs, pageResult } from '../../lib/pagination';
import { z } from 'zod';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { meta } from '../../lib/context';
import { notifyOnce } from '../../lib/jobs';
import { parse, idParam, optStr, reqStr } from '../../lib/validate';
import { conflict, forbidden, notFound } from '../../lib/errors';
import { ymd } from '../../lib/dates';
import { permit } from '../../middleware/core';
import { assertEmployeeInScope, can, employeeScopeWhere } from '../rbac/rbac.service';
import { expectVersion, versionField } from '../../lib/version';
import { Prisma } from '@prisma/client';

/**
 * FR-LTR-002: onboarding and exit checklists. Templates are data (checklist_templates); tasks are made per
 * employee when they join (onboarding) and when a separation is recorded or approved (exit). Exit clearance
 * = every exit task done; final settlement reports it (see clearanceFor).
 */
export const checklistsRouter = Router();
type Kind = 'onboarding' | 'exit';
const OWNER_LABEL: Record<string, string> = { hr: 'HR', it: 'IT', manager: 'Manager', finance: 'Finance', employee: 'Employee' };

/** Create the tasks for one employee from the active templates (idempotent per kind). */
export async function createChecklist(tx: Tx, employeeId: bigint, kind: Kind, anchor: Date) {
  if (await tx.checklistTask.count({ where: { employeeId, kind } })) return 0;
  const tpl = await tx.checklistTemplate.findMany({ where: { kind, isActive: true }, orderBy: { sortOrder: 'asc' } });
  await tx.checklistTask.createMany({ data: tpl.map((t) => ({ employeeId, kind, title: t.title, ownerRole: t.ownerRole, sortOrder: t.sortOrder, dueOn: new Date(anchor.getTime() + t.dueDays * 86_400_000) })) });
  return tpl.length;
}

/** Exit clearance status for final settlement. */
export async function clearanceFor(db: Tx | typeof prisma, employeeId: bigint) {
  const t = await db.checklistTask.findMany({ where: { employeeId, kind: 'exit' }, select: { title: true, doneAt: true } });
  return { total: t.length, done: t.filter((x) => x.doneAt).length, pending: t.filter((x) => !x.doneAt).map((x) => x.title), cleared: t.length > 0 && t.every((x) => x.doneAt) };
}

const taskOut = (t: { publicId: string; kind: string; title: string; ownerRole: string; dueOn: Date | null; doneAt: Date | null; note: string | null }) =>
  ({ id: t.publicId, kind: t.kind, title: t.title, owner: t.ownerRole, ownerLabel: OWNER_LABEL[t.ownerRole], dueOn: t.dueOn && ymd(t.dueOn), doneAt: t.doneAt, note: t.note });

checklistsRouter.get('/employees/:id/checklists', permit('employees:read'), async (req, res) => {
  const { id } = parse(idParam, req.params);
  const e = await prisma.employee.findUnique({ where: { publicId: id }, select: { id: true } });
  if (!e) throw notFound('Employee');
  await assertEmployeeInScope(req.auth!, 'employees:read', e.id);
  const tasks = await prisma.checklistTask.findMany({ where: { employeeId: e.id }, orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }] });
  res.json({ items: tasks.map(taskOut), clearance: await clearanceFor(prisma, e.id) });
});

// HR worklist: open tasks across the people in scope.
checklistsRouter.get('/checklist-tasks', permit('employees:update'), async (req, res) => {
  const q = parse(z.object({ ...listPageQuery, kind: z.enum(['onboarding', 'exit']).optional(), owner: z.enum(['hr', 'it', 'manager', 'finance', 'employee']).optional() }).strict(), req.query);
  const where = { doneAt: null, employee: await employeeScopeWhere(req.auth!, 'employees:update'), ...(q.kind ? { kind: q.kind } : {}), ...(q.owner ? { ownerRole: q.owner } : {}) };
  const [tasks, total] = await Promise.all([
    prisma.checklistTask.findMany({ where, include: { employee: { select: { publicId: true, employeeCode: true, firstName: true, lastName: true } } }, orderBy: [{ dueOn: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }], ...pageArgs(q) }),
    prisma.checklistTask.count({ where }),
  ]);
  res.json(pageResult(tasks.map((t) => ({ ...taskOut(t), employee: { id: t.employee.publicId, code: t.employee.employeeCode, name: `${t.employee.firstName} ${t.employee.lastName ?? ''}`.trim() } })), total, q));
});

// Mark a task done (or reopen). HR / dept-scope editors can tick any task; a manager their reports' manager tasks; the employee their own.
checklistsRouter.post('/checklist-tasks/:id', async (req, res) => {
  const { id } = parse(idParam, req.params);
  const b = parse(z.object({ done: z.boolean(), note: optStr(500) }).strict(), req.body);
  const out = await withTx(async (tx) => {
    const t = await tx.checklistTask.findUnique({ where: { publicId: id }, include: { employee: { select: { id: true, managerId: true, publicId: true } } } });
    if (!t) throw notFound('Task');
    const me = req.auth!.employeeId;
    const allowed = can(req.auth!, 'employees:update', 'dept')
      || (t.ownerRole === 'manager' && me && t.employee.managerId === me)
      || (t.ownerRole === 'employee' && me && t.employeeId === me);
    if (!allowed) throw forbidden();
    if (can(req.auth!, 'employees:update', 'dept')) await assertEmployeeInScope(req.auth!, 'employees:update', t.employeeId);
    if (!!t.doneAt === b.done) throw conflict(b.done ? 'Already done' : 'Not done yet');
    const u = await tx.checklistTask.update({ where: { id: t.id }, data: b.done ? { doneAt: new Date(), doneBy: req.auth!.userId, note: b.note } : { doneAt: null, doneBy: null, note: b.note } });
    await audit(tx, req.auth!, meta(req), { action: b.done ? 'checklist_done' : 'checklist_reopen', module: 'employees', entityId: t.employee.publicId, newValue: { task: t.title, note: b.note } });
    return taskOut(u);
  });
  res.json(out);
});

// Templates (HR configuration).
checklistsRouter.get('/checklist-templates', permit('employees:update'), async (_req, res) => {
  const rows = await prisma.checklistTemplate.findMany({ orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }] });
  res.json({ items: rows.map((t) => ({ id: t.publicId, kind: t.kind, title: t.title, owner: t.ownerRole, dueDays: t.dueDays, sortOrder: t.sortOrder, isActive: t.isActive, version: t.version })) });
});
const tplBody = z.object({ kind: z.enum(['onboarding', 'exit']), title: reqStr(200), owner: z.enum(['hr', 'it', 'manager', 'finance', 'employee']), dueDays: z.number().int().min(-60).max(180), sortOrder: z.number().int().min(0).max(999).default(0) }).strict();
checklistsRouter.post('/checklist-templates', permit('employees:update'), async (req, res) => {
  if (!can(req.auth!, 'employees:update', 'all')) throw forbidden();
  const b = parse(tplBody, req.body);
  const t = await withTx(async (tx) => {
    const t = await tx.checklistTemplate.create({ data: { kind: b.kind, title: b.title, ownerRole: b.owner, dueDays: b.dueDays, sortOrder: b.sortOrder } });
    await audit(tx, req.auth!, meta(req), { action: 'create', module: 'checklists', entityId: t.publicId, newValue: b });
    return t;
  });
  res.status(201).json({ id: t.publicId });
});
// Templates are never deleted (tasks were made from them); they are switched off.
checklistsRouter.patch('/checklist-templates/:id', permit('employees:update'), async (req, res) => {
  if (!can(req.auth!, 'employees:update', 'all')) throw forbidden();
  const { id } = parse(idParam, req.params);
  const { version, ...b } = parse(tplBody.partial().extend({ isActive: z.boolean().optional(), ...versionField }).strict(), req.body);
  await withTx(async (tx) => {
    const t = await tx.checklistTemplate.findUnique({ where: { publicId: id } });
    if (!t) throw notFound('Template');
    await expectVersion(tx, 'checklist_templates', Prisma.sql`id = ${t.id}`, version);
    const { owner, ...rest } = b;
    await tx.checklistTemplate.update({ where: { id: t.id }, data: { ...rest, ...(owner ? { ownerRole: owner } : {}) } });
    await audit(tx, req.auth!, meta(req), { action: 'update', module: 'checklists', entityId: id, newValue: b });
  });
  res.json({ ok: true });
});

/** Daily: remind task owners about tasks due today (HR gets the HR/IT/finance ones). */
export async function checklistReminders() {
  const today = new Date(ymd(new Date()));
  const due = await prisma.checklistTask.findMany({ where: { doneAt: null, dueOn: today }, include: { employee: { select: { userId: true, managerId: true, firstName: true } } } });
  if (!due.length) return { reminded: 0 };
  const hr = await prisma.user.findMany({ where: { isActive: true, roles: { some: { role: { name: 'HR Admin' } } } }, select: { id: true } });
  for (const t of due) {
    await withTx(async (tx) => {
      const title = `Due today: ${t.title} (${t.employee.firstName})`;
      if (t.ownerRole === 'employee') await notifyOnce(tx, t.employee.userId, { type: 'checklist', title, link: '/profile', email: false }, 2 * 86_400_000);
      else if (t.ownerRole === 'manager' && t.employee.managerId) {
        const m = await tx.employee.findUnique({ where: { id: t.employee.managerId }, select: { userId: true } });
        await notifyOnce(tx, m?.userId, { type: 'checklist', title, link: '/hr-requests', email: false }, 2 * 86_400_000);
      } else for (const u of hr) await notifyOnce(tx, u.id, { type: 'checklist', title, link: '/hr-requests', email: false }, 2 * 86_400_000);
    });
  }
  return { reminded: due.length };
}
