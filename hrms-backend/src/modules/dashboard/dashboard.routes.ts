import { Router } from 'express';
import { prisma } from '../../lib/prisma';
import { localDate, toDate } from '../../lib/dates';
import { can, employeeScopeWhere } from '../rbac/rbac.service';
import { pendingFor } from '../approvals/approvals.service';

/** FR-DSH-001..004: one endpoint, sections depend on the caller's permissions. */
export const dashboardRouter = Router();

dashboardRouter.get('/dashboard', async (req, res) => {
  const ctx = req.auth!;
  const today = localDate(new Date(), 'Asia/Kolkata');
  const out: Record<string, unknown> = { date: today };

  if (ctx.employeeId) {
    const year = Number(today.slice(0, 4));
    const [day, balances, notifications] = await Promise.all([
      prisma.attendanceDay.findUnique({ where: { employeeId_date: { employeeId: ctx.employeeId, date: toDate(today) } } }),
      prisma.leaveBalance.findMany({ where: { employeeId: ctx.employeeId, year }, include: { leaveType: { select: { code: true, name: true } } } }),
      prisma.notification.findMany({ where: { userId: ctx.userId, readAt: null }, orderBy: { id: 'desc' }, take: 5 }),
    ]);
    const shift = await prisma.employeeShift.findFirst({ where: { employeeId: ctx.employeeId, effectiveFrom: { lte: toDate(today) }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(today) } }] }, include: { shift: true } });
    out.me = {
      today: day ? { status: day.status, firstIn: day.firstIn, lastOut: day.lastOut, workedMinutes: day.workedMinutes } : null,
      shift: shift ? { name: shift.shift.name, startTime: shift.shift.startTime, endTime: shift.shift.endTime } : null,
      leaveBalances: balances.map((b) => ({ code: b.leaveType.code, name: b.leaveType.name, available: Number(b.allocated) - Number(b.used) - Number(b.pending) })),
      notifications: notifications.map((n) => ({ id: n.publicId, title: n.title, link: n.link, createdAt: n.createdAt })),
    };
  }

  // FR-ESS-006: birthdays (only people who opted in; day and month only, never the year) and work anniversaries, next 7 days.
  if (ctx.employeeId) out.celebrations = await celebrations(today);

  const pending = await pendingFor(ctx, 10);
  out.pendingApprovals = pending.map((p) => ({ id: p.request.publicId, type: p.request.requestType, title: p.title }));

  if (can(ctx, 'attendance:read', 'team')) {
    const scope = await employeeScopeWhere(ctx, 'attendance:read');
    const [total, byStatus, onLeaveWeek] = await Promise.all([
      prisma.employee.count({ where: { AND: [scope, { status: { in: ['active', 'on_notice'] }, deletedAt: null }] } }),
      prisma.attendanceDay.groupBy({ by: ['status'], where: { date: toDate(today), employee: scope }, _count: true }),
      prisma.leaveRequest.count({ where: { employee: scope, status: 'approved', startDate: { lte: new Date(toDate(today).getTime() + 6 * 86_400_000) }, endDate: { gte: toDate(today) } } }),
    ]);
    const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;
    const present = count('present') + count('half_day') + count('on_duty');
    out.team = { totalEmployees: total, present, onLeave: count('on_leave'), absent: Math.max(0, total - present - count('on_leave') - count('holiday') - count('weekly_off')), onLeaveThisWeek: onLeaveWeek };
  }

  if (can(ctx, 'anomalies:read', 'all')) out.openAnomalies = await prisma.attendanceAnomaly.count({ where: { status: { in: ['open', 'under_review'] } } });
  if (can(ctx, 'audit:read', 'all')) {
    const recent = await prisma.auditLog.findMany({ where: { createdAt: { gte: new Date(Date.now() - 86_400_000) } }, orderBy: { id: 'desc' }, take: 10, select: { action: true, module: true, createdAt: true, entityId: true } });
    out.recentActivity = recent;
  }
  res.json(out);
});


// Same list for everyone on a given day; cached 10 min so the dashboard does not rescan employees per request (NFR-PER-001).
const celebCache = new Map<string, { at: number; v: Awaited<ReturnType<typeof celebrationsUncached>> }>();
async function celebrations(today: string) {
  const hit = celebCache.get(today);
  if (hit && Date.now() - hit.at < 600_000) return hit.v;
  const v = await celebrationsUncached(today);
  celebCache.clear(); celebCache.set(today, { at: Date.now(), v });
  return v;
}

async function celebrationsUncached(today: string) {
  const t = toDate(today);
  const days = Array.from({ length: 7 }, (_, i) => new Date(t.getTime() + i * 86_400_000));
  const md = new Set(days.map((d) => d.toISOString().slice(5, 10)));
  // Filter by month-day in SQL: only people with a birthday or joining anniversary this week are loaded.
  const ids = await prisma.$queryRaw<{ id: bigint }[]>`
    SELECT id FROM employees WHERE deleted_at IS NULL AND status IN ('active','on_notice')
      AND ((birthday_opt_in AND to_char(date_of_birth, 'MM-DD') = ANY(${[...md]}::text[])) OR to_char(joining_date, 'MM-DD') = ANY(${[...md]}::text[]))`;
  const emps = await prisma.employee.findMany({
    where: { id: { in: ids.map((r) => r.id) } },
    select: { publicId: true, firstName: true, lastName: true, birthdayOptIn: true, dateOfBirth: true, joiningDate: true, department: { select: { name: true } } },
  });
  const out: { employeeId: string; name: string; department: string | null; kind: 'birthday' | 'anniversary'; on: string; years?: number }[] = [];
  for (const e of emps) {
    const name = [e.firstName, e.lastName].filter(Boolean).join(' ');
    const at = (d: Date) => days.find((x) => x.toISOString().slice(5, 10) === d.toISOString().slice(5, 10))!;
    if (e.birthdayOptIn && e.dateOfBirth && md.has(e.dateOfBirth.toISOString().slice(5, 10)))
      out.push({ employeeId: e.publicId, name, department: e.department?.name ?? null, kind: 'birthday', on: at(e.dateOfBirth).toISOString().slice(0, 10) });
    const yrs = Number(today.slice(0, 4)) - e.joiningDate.getUTCFullYear();
    if (yrs >= 1 && md.has(e.joiningDate.toISOString().slice(5, 10))) {
      const on = at(e.joiningDate);
      out.push({ employeeId: e.publicId, name, department: e.department?.name ?? null, kind: 'anniversary', on: on.toISOString().slice(0, 10), years: on.getUTCFullYear() - e.joiningDate.getUTCFullYear() });
    }
  }
  return out.sort((a, b) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name)).slice(0, 20);
}
