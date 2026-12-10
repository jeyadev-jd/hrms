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

