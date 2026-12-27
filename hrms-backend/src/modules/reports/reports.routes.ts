import { defaultEntity, runEntityWhere } from '../org/entities';
import { Router } from 'express';
import { z } from 'zod';
import { prisma, reportsDb } from '../../lib/prisma';
import { parse, ymdStr } from '../../lib/validate';
import { meta } from '../../lib/context';
import { audit } from '../../lib/audit';
import { badRequest } from '../../lib/errors';
import { toDate, ymd } from '../../lib/dates';
import { sendReport } from '../platform/exports';
import { permit } from '../../middleware/core';
import { employeeScopeWhere } from '../rbac/rbac.service';

/** FR-RPT-001..004. All reports are filtered to the caller's scope (FR-RPT-002). */
export const reportsRouter = Router();

const fmt = z.enum(['json', 'xlsx', 'pdf']).default('json');
const name = (e: { firstName: string; lastName: string | null }) => [e.firstName, e.lastName].filter(Boolean).join(' ');
const range = z.object({ from: ymdStr, to: ymdStr, format: fmt, departmentId: z.string().uuid().optional() }).strict()
  .refine((x) => x.to >= x.from, { message: 'to must not be before from', path: ['to'] })
  .refine((x) => (Date.parse(x.to) - Date.parse(x.from)) / 86_400_000 <= 366, { message: 'range is limited to one year', path: ['to'] });

async function exported(req: Parameters<Parameters<typeof reportsRouter.get>[1]>[0], report: string, format: string, rows: number) {
  if (format !== 'json') await audit(prisma, req.auth!, meta(req), { action: 'export', module: 'reports', entityId: report, newValue: { format, rows, query: req.query } });
}

reportsRouter.get('/reports/headcount', permit('reports:read'), async (req, res) => {
  const q = parse(range, req.query);
  const scope = await employeeScopeWhere(req.auth!, 'reports:read');
  const from = toDate(q.from), to = toDate(q.to);
  const emps = await reportsDb.employee.findMany({
    where: { AND: [scope, { deletedAt: null }, q.departmentId ? { department: { publicId: q.departmentId } } : {}] },
    select: { joiningDate: true, lastWorkingDate: true, gender: true, department: { select: { name: true } }, location: { select: { name: true } } },
  });
  const groups = new Map<string, { department: string; opening: number; joiners: number; leavers: number; closing: number; female: number }>();
  for (const e of emps) {
    const k = e.department?.name ?? 'Unassigned';
    const g = groups.get(k) ?? { department: k, opening: 0, joiners: 0, leavers: 0, closing: 0, female: 0 };
    const activeOn = (d: Date) => e.joiningDate <= d && (!e.lastWorkingDate || e.lastWorkingDate >= d);
    if (activeOn(new Date(from.getTime() - 86_400_000))) g.opening++;
    if (e.joiningDate >= from && e.joiningDate <= to) g.joiners++;
    if (e.lastWorkingDate && e.lastWorkingDate >= from && e.lastWorkingDate <= to) g.leavers++;
    if (activeOn(to)) { g.closing++; if (e.gender?.toLowerCase().startsWith('f')) g.female++; }
    groups.set(k, g);
  }
  const rows = [...groups.values()].sort((a, b) => a.department.localeCompare(b.department));
  const total = rows.reduce((t, r) => ({ department: 'Total', opening: t.opening + r.opening, joiners: t.joiners + r.joiners, leavers: t.leavers + r.leavers, closing: t.closing + r.closing, female: t.female + r.female }), { department: 'Total', opening: 0, joiners: 0, leavers: 0, closing: 0, female: 0 });
  if (rows.length) rows.push(total);
  await exported(req, 'headcount', q.format, rows.length);
  await sendReport(req, res, q.format, 'headcount', `Headcount ${q.from} to ${q.to}`, [
    { key: 'department', label: 'Department', width: 24 }, { key: 'opening', label: 'Opening', num: true }, { key: 'joiners', label: 'Joiners', num: true },
    { key: 'leavers', label: 'Leavers', num: true }, { key: 'closing', label: 'Closing', num: true }, { key: 'female', label: 'Women (closing)', num: true },
  ], rows);
});

reportsRouter.get('/reports/attendance', permit('reports:read'), async (req, res) => {
  const q = parse(range, req.query);
  const scope = await employeeScopeWhere(req.auth!, 'reports:read');
  const emps = await reportsDb.employee.findMany({
    where: { AND: [scope, { deletedAt: null }, q.departmentId ? { department: { publicId: q.departmentId } } : {}] },
    select: { id: true, employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } }, orderBy: { employeeCode: 'asc' },
  });
  const days = await reportsDb.attendanceDay.groupBy({
    by: ['employeeId', 'status'], where: { employeeId: { in: emps.map((e) => e.id) }, date: { gte: toDate(q.from), lte: toDate(q.to) } },
    _count: true, _sum: { workedMinutes: true, overtimeMinutes: true },
  });
  const late = await reportsDb.attendanceDay.groupBy({ by: ['employeeId'], where: { employeeId: { in: emps.map((e) => e.id) }, date: { gte: toDate(q.from), lte: toDate(q.to) }, lateMinutes: { gt: 0 } }, _count: true });
  const rows = emps.map((e) => {
    const mine = days.filter((d) => d.employeeId === e.id);
    const c = (s: string) => mine.find((d) => d.status === s)?._count ?? 0;
    const worked = mine.reduce((a, d) => a + (d._sum.workedMinutes ?? 0), 0);
    const ot = mine.reduce((a, d) => a + (d._sum.overtimeMinutes ?? 0), 0);
    return { code: e.employeeCode, name: name(e), department: e.department?.name ?? '', present: c('present'), halfDay: c('half_day'), absent: c('absent'), onLeave: c('on_leave'), late: late.find((l) => l.employeeId === e.id)?._count ?? 0, workedHours: Math.round(worked / 6) / 10, overtimeHours: Math.round(ot / 6) / 10 };
  });
  await exported(req, 'attendance', q.format, rows.length);
  await sendReport(req, res, q.format, 'attendance', `Attendance ${q.from} to ${q.to}`, [
    { key: 'code', label: 'Code' }, { key: 'name', label: 'Name', width: 22 }, { key: 'department', label: 'Department', width: 18 },
    { key: 'present', label: 'Present', num: true }, { key: 'halfDay', label: 'Half day', num: true }, { key: 'absent', label: 'Absent', num: true },
    { key: 'onLeave', label: 'Leave', num: true }, { key: 'late', label: 'Late', num: true }, { key: 'workedHours', label: 'Hours', num: true }, { key: 'overtimeHours', label: 'OT hours', num: true },
  ], rows);
});

reportsRouter.get('/reports/leave', permit('reports:read'), async (req, res) => {
  const q = parse(z.object({ year: z.coerce.number().int().min(2000).max(2100).default(new Date().getFullYear()), format: fmt, departmentId: z.string().uuid().optional() }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'reports:read');
  const rows = (await reportsDb.leaveBalance.findMany({
    where: { year: q.year, employee: { AND: [scope, { deletedAt: null }, q.departmentId ? { department: { publicId: q.departmentId } } : {}] } },
    include: { leaveType: true, employee: { select: { employeeCode: true, firstName: true, lastName: true, department: { select: { name: true } } } } },
    orderBy: [{ employee: { employeeCode: 'asc' } }, { leaveType: { code: 'asc' } }],
  })).map((b) => ({
    code: b.employee.employeeCode, name: name(b.employee), department: b.employee.department?.name ?? '', leaveType: b.leaveType.code,
    allocated: Number(b.allocated), used: Number(b.used), pending: Number(b.pending), available: Number(b.allocated) - Number(b.used) - Number(b.pending),
  }));
  await exported(req, 'leave', q.format, rows.length);
  await sendReport(req, res, q.format, 'leave', `Leave balances ${q.year}`, [
    { key: 'code', label: 'Code' }, { key: 'name', label: 'Name', width: 22 }, { key: 'department', label: 'Department', width: 18 }, { key: 'leaveType', label: 'Type' },
    { key: 'allocated', label: 'Allocated', num: true }, { key: 'used', label: 'Used', num: true }, { key: 'pending', label: 'Pending', num: true }, { key: 'available', label: 'Available', num: true },
  ], rows);
});

reportsRouter.get('/reports/payroll', permit('payroll_runs:read'), async (req, res) => {
  const q = parse(z.object({ period: z.string().regex(/^\d{4}-\d{2}$/), format: fmt, legalEntityId: z.string().uuid().optional() }).strict(), req.query);
  const ent = q.legalEntityId ? await reportsDb.legalEntity.findUnique({ where: { publicId: q.legalEntityId } }) : await defaultEntity();
  if (!ent) throw badRequest('Unknown legal entity');
  const run = await reportsDb.payrollRun.findFirst({ where: { period: toDate(`${q.period}-01`), kind: 'regular', ...(await runEntityWhere(prisma, ent.id)) } });
  if (!run) throw badRequest('No payroll run for that month');
  const slips = await reportsDb.payslip.findMany({ where: { runId: run.id }, include: { employee: { select: { department: { select: { name: true } } } } } });
  const g = new Map<string, { department: string; employees: number; gross: number; deductions: number; net: number; employerCost: number }>();
  for (const s of slips) {
    const k = s.employee.department?.name ?? 'Unassigned';
    const x = g.get(k) ?? { department: k, employees: 0, gross: 0, deductions: 0, net: 0, employerCost: 0 };
    x.employees++; x.gross += Number(s.gross); x.deductions += Number(s.deductions); x.net += Number(s.net); x.employerCost += Number(s.employerCost);
    g.set(k, x);
  }
  const rows = [...g.values()].map((r) => ({ ...r, gross: Math.round(r.gross), deductions: Math.round(r.deductions), net: Math.round(r.net), employerCost: Math.round(r.employerCost) }));
  await exported(req, 'payroll', q.format, rows.length);
  await sendReport(req, res, q.format, 'payroll-summary', `Payroll ${q.period} (${run.status})`, [
    { key: 'department', label: 'Department', width: 22 }, { key: 'employees', label: 'Employees', num: true }, { key: 'gross', label: 'Gross', num: true },
    { key: 'deductions', label: 'Deductions', num: true }, { key: 'net', label: 'Net', num: true }, { key: 'employerCost', label: 'Employer cost', num: true },
  ], rows);
});

/** FR-RPT-004: monthly turnover % and absenteeism % for charts. */
reportsRouter.get('/reports/trends', permit('reports:read'), async (req, res) => {
  const q = parse(z.object({ months: z.coerce.number().int().min(3).max(24).default(12) }).strict(), req.query);
  const scope = await employeeScopeWhere(req.auth!, 'reports:read');
  const emps = await reportsDb.employee.findMany({ where: { AND: [scope, { deletedAt: null }] }, select: { id: true, joiningDate: true, lastWorkingDate: true } });
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - q.months + 1, 1));
  const att = await reportsDb.$queryRaw<{ m: Date; absent: number; total: number }[]>`
    SELECT date_trunc('month', date)::date AS m,
           SUM(CASE WHEN status = 'absent' THEN 1 WHEN status = 'half_day' THEN 0.5 ELSE 0 END)::float AS absent,
           COUNT(*) FILTER (WHERE status IN ('present','half_day','absent','on_leave'))::float AS total
    FROM attendance_days WHERE date >= ${start} AND employee_id = ANY(${emps.map((e) => e.id)}::bigint[])
    GROUP BY 1`;
  const items = [];
  for (let i = 0; i < q.months; i++) {
    const ms = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    const me = new Date(Date.UTC(ms.getUTCFullYear(), ms.getUTCMonth() + 1, 0));
    const active = (d: Date) => emps.filter((e) => e.joiningDate <= d && (!e.lastWorkingDate || e.lastWorkingDate >= d)).length;
    const avg = (active(ms) + active(me)) / 2;
    const leavers = emps.filter((e) => e.lastWorkingDate && e.lastWorkingDate >= ms && e.lastWorkingDate <= me).length;
    const joiners = emps.filter((e) => e.joiningDate >= ms && e.joiningDate <= me).length;
    const a = att.find((r) => ymd(r.m) === ymd(ms));
    items.push({ month: ymd(ms).slice(0, 7), headcount: active(me), joiners, leavers, turnoverPct: avg ? Math.round((leavers / avg) * 1000) / 10 : 0, absenteeismPct: a?.total ? Math.round((a.absent / a.total) * 1000) / 10 : 0 });
  }
  res.json({ items });
});
