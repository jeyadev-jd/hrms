import type { Prisma } from '@prisma/client';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors';
import { eachDay, localDate, toDate, ymd } from '../../lib/dates';
import { mask, decrypt } from '../../lib/crypto';
import type { AuthContext, RequestMeta } from '../../lib/context';
import { nonWorkingDays } from '../attendance/calendar.service';
import { lockPeriod } from '../attendance/attendance.service';
import { calculate, r2, type Adjustment } from './engine';
import { lwfFor, lwfRules, ratesFor, type LwfRule, type StatutoryRates } from './statutory';
import { lockBalance, post } from '../leave/ledger';
import { BUILT_IN_REGIMES, financialYearOf, pickRegime, type TaxRegime } from './tds';

export function monthBounds(period: string) {
  const start = toDate(period);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return { start, end, startS: ymd(start), endS: ymd(end), days: end.getUTCDate(), month: start.getUTCMonth() + 1, year: start.getUTCFullYear() };
}

export async function taxRegimes(): Promise<TaxRegime[]> {
  const rows = await prisma.taxSlabConfig.findMany();
  const db = rows.map((r) => ({
    fyStartYear: r.fyStartYear, regime: r.regime, standardDeduction: Number(r.standardDeduction), rebateLimit: Number(r.rebateLimit),
    rebateMax: Number(r.rebateMax), cessRate: Number(r.cessRate), slabs: r.slabs as unknown as TaxRegime['slabs'],
  }));
  return [...BUILT_IN_REGIMES.filter((b) => !db.some((d) => d.fyStartYear === b.fyStartYear && d.regime === b.regime)), ...db];
}

/** LOP days in the employment window from attendance (FR-PAY-005): absent 1, half-day 0.5, unpaid leave, missing days. */
export async function lopDays(tx: Tx, employeeId: bigint, from: string, to: string, missingIsLop: boolean) {
  const today = localDate(new Date(), 'Asia/Kolkata');
  const last = to < today ? to : today;
  if (last < from) return 0;
  const [days, off, unpaid] = await Promise.all([
    tx.attendanceDay.findMany({ where: { employeeId, date: { gte: toDate(from), lte: toDate(last) } }, select: { date: true, status: true } }),
    nonWorkingDays(tx, employeeId, from, last),
    tx.leaveRequest.findMany({ where: { employeeId, status: { in: ['approved', 'cancel_requested'] }, leaveType: { isPaid: false }, startDate: { lte: toDate(last) }, endDate: { gte: toDate(from) } }, select: { startDate: true, endDate: true, isHalfDay: true } }),
  ]);
  const byDate = new Map(days.map((d) => [ymd(d.date), d.status]));
  let lop = 0;
  for (const d of eachDay(from, last)) {
    const unpaidLeave = unpaid.find((l) => ymd(l.startDate) <= d && ymd(l.endDate) >= d);
    const status = byDate.get(d);
    if (unpaidLeave && !off.has(d)) lop += unpaidLeave.isHalfDay ? 0.5 : 1;
    else if (status === 'absent') lop += off.has(d) ? 0 : 1;
    else if (status === 'half_day') lop += 0.5;
    else if (!status && !off.has(d) && missingIsLop) lop += 1;
  }
  return lop;
}

interface RunContext { period: string; rates: StatutoryRates; regimes: TaxRegime[]; missingIsLop: boolean; lopOverrides: Record<string, number>; lwf: LwfRule[] }

/**
 * FR-SEP-004: in the month of the last working day, encash the available balance of encashable leave types
 * at (Basic + DA) / 26 per day. Taxable here; the s.10(10AA) exemption is claimed by the employee in their return.
 */
async function encashment(tx: Tx, emp: { id: bigint; lastWorkingDate: Date | null }, mb: { start: Date; end: Date; year: number }, pfWageMonthly: number) {
  if (!emp.lastWorkingDate || emp.lastWorkingDate < mb.start || emp.lastWorkingDate > mb.end) return null;
  const year = emp.lastWorkingDate.getUTCFullYear();
  const bals = await tx.leaveBalance.findMany({ where: { employeeId: emp.id, year, leaveType: { encashable: true } }, include: { leaveType: true } });
  const items = bals.map((b) => ({ leaveTypeId: b.leaveTypeId.toString(), code: b.leaveType.code, days: Number(b.allocated) - Number(b.used) - Number(b.pending), year })).filter((b) => b.days > 0);
  const days = items.reduce((a, b) => a + b.days, 0);
  if (!days) return null;
  return { items, days, amount: r2((pfWageMonthly / 26) * days) };
}

async function payslipFor(tx: Tx, runId: bigint, emp: Prisma.EmployeeGetPayload<{ include: typeof empInclude }>, rc: RunContext) {
  const mb = monthBounds(rc.period);
  const from = ymd(emp.joiningDate) > mb.startS ? ymd(emp.joiningDate) : mb.startS;
  const to = emp.lastWorkingDate && ymd(emp.lastWorkingDate) < mb.endS ? ymd(emp.lastWorkingDate) : mb.endS;
  if (to < from) return { skipped: 'not employed in period' };

  const structure = await tx.salaryStructure.findFirst({
    where: { employeeId: emp.id, effectiveFrom: { lte: mb.end }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: mb.start } }] },
    orderBy: { effectiveFrom: 'desc' }, include: { lines: { include: { component: true } } },
  });
  if (!structure) return { skipped: 'no salary structure' };

  const payableDays = [...eachDay(from, to)].length;
  const lop = rc.lopOverrides[emp.publicId] ?? (await lopDays(tx, emp.id, from, to, rc.missingIsLop));

  const adjRows = await tx.payrollAdjustment.findMany({ where: { employeeId: emp.id, period: mb.start, OR: [{ runId: null }, { runId }] } });
  const adjustments: Adjustment[] = adjRows.map((a) => ({ code: a.code, label: a.label, kind: a.kind, amount: Number(a.amount), isTaxable: a.isTaxable }));
  const pfWageMonthly = structure.lines.filter((l) => l.component.isPfWage).reduce((a, l) => a + Number(l.monthlyAmount), 0);
  const enc = await encashment(tx, emp, mb, pfWageMonthly);
  if (enc) adjustments.push({ code: 'LEAVE_ENC', label: `Leave encashment (${enc.days} days)`, kind: 'earning', amount: enc.amount, isTaxable: true });

  // YTD for TDS: finalised payslips earlier in this financial year.
  const fy = financialYearOf(mb.month, mb.year);
  const ytd = await tx.payslip.findMany({
    where: { employeeId: emp.id, run: { status: { in: ['finalised', 'paid'] }, period: { gte: toDate(`${fy}-04-01`), lt: mb.start } } },
    select: { snapshot: true },
  });
  const ytdTaxable = ytd.reduce((s, p) => s + Number((p.snapshot as { statutory?: { taxableThisMonth?: number } }).statutory?.taxableThisMonth ?? 0), 0);
  const ytdTds = ytd.reduce((s, p) => s + Number((p.snapshot as { statutory?: { tds?: number } }).statutory?.tds ?? 0), 0);
  const monthsLeft = 12 - ((mb.month - 4 + 12) % 12);

  const ptSlabs = emp.location?.state ? await tx.ptSlab.findMany({ where: { state: emp.location.state, validFrom: { lte: mb.end } } }) : [];
  let res;
  try {
    res = calculate({
      month: mb.month, calendarDays: mb.days, payableDays, lopDays: Math.min(lop, payableDays),
      structure: {
        lines: structure.lines.map((l) => ({ code: l.component.code, name: l.component.name, monthly: Number(l.monthlyAmount), isTaxable: l.component.isTaxable, isPfWage: l.component.isPfWage, isEsiWage: l.component.isEsiWage, sortOrder: l.component.sortOrder })),
        pfApplicable: structure.pfApplicable, esiApplicable: structure.esiApplicable, ptApplicable: structure.ptApplicable, declaredDeductions: Number(structure.declaredDeductions),
      },
      adjustments, rates: rc.rates, ptSlabs, gender: emp.gender,
      tax: { regime: pickRegime(rc.regimes, fy, structure.taxRegime), ytdTaxableIncome: ytdTaxable, ytdTds, monthsLeftInclThis: monthsLeft },
      lwf: lwfFor(rc.lwf, emp.location?.state, mb.month),
    });
  } catch (e) {
    if ((e as Error).message === 'NEGATIVE_NET') return { skipped: 'deductions exceed earnings - review adjustments' };
    throw e;
  }

  const bank = emp.bankAccounts.find((b) => b.isPrimary) ?? emp.bankAccounts[0];
  const snapshot = {
    employee: {
      code: emp.employeeCode, name: [emp.firstName, emp.lastName].filter(Boolean).join(' '), designation: emp.designation?.name ?? null,
      department: emp.department?.name ?? null, location: emp.location?.name ?? null, state: emp.location?.state ?? null,
      joiningDate: ymd(emp.joiningDate), uan: emp.uan, esiNumber: emp.esiNumber,
      pan: emp.panNumber ? mask(safe(emp.panNumber)) : null,
      bank: bank ? { last4: bank.last4, ifsc: bank.ifsc, accountEnc: bank.accountNo } : null,
    },
    taxRegime: structure.taxRegime, encashment: enc, structureId: structure.publicId, ctcAnnual: Number(structure.ctcAnnual),
    days: { calendar: mb.days, payable: payableDays, lop, forSalary: res.daysForSalary },
    statutory: res.statutory,
  };
  const slip = await tx.payslip.create({
    data: {
      runId, employeeId: emp.id, calendarDays: mb.days, payableDays, lopDays: lop, gross: res.gross, deductions: res.deductions, net: res.net,
      employerCost: res.employerCost, snapshot: snapshot as Prisma.InputJsonValue,
      lines: { create: res.lines.map((l) => ({ componentCode: l.code, componentName: l.name, kind: l.kind, amount: l.amount, sortOrder: l.sortOrder })) },
    },
  });
  if (adjRows.length) await tx.payrollAdjustment.updateMany({ where: { id: { in: adjRows.map((a) => a.id) } }, data: { runId } });
  return { slip, res };
}
const safe = (v: string) => { try { return decrypt(v); } catch { return ''; } };
const empInclude = { location: true, department: true, designation: true, bankAccounts: true } as const;

export async function createRun(ctx: AuthContext, m: RequestMeta, period: string) {
  return withTx(async (tx) => {
    const run = await tx.payrollRun.create({ data: { period: toDate(period), createdBy: ctx.userId } });
    await audit(tx, ctx, m, { action: 'create', module: 'payroll.run', entityId: run.publicId, newValue: { period } });
    return run;
  });
}

/** Workflow 8.4: lock attendance → calculate (components, LOP, adjustments, statutory) → Review. Re-runnable until finalised. */
export async function processRun(ctx: AuthContext, m: RequestMeta, publicId: string) {
  const run = await prisma.payrollRun.findUnique({ where: { publicId } });
  if (!run) throw notFound('Payroll run');
  if (!['draft', 'review'].includes(run.status)) throw conflict(`A ${run.status} run cannot be processed`);
  const claimed = await prisma.payrollRun.updateMany({ where: { id: run.id, status: run.status }, data: { status: 'processing' } });
  if (!claimed.count) throw conflict('Run is being processed by someone else');

  try {
    const period = ymd(run.period);
    const mb = monthBounds(period);
    await lockPeriod(ctx, m, mb.startS, mb.endS); // FR-ATT-010
    const policy = (await prisma.setting.findUnique({ where: { key: 'payroll.policy' } }))?.value as { missingAttendanceIsLop?: boolean } | undefined;
    const rates = await ratesFor(period);
    const rc: RunContext = {
      period, rates, regimes: await taxRegimes(), missingIsLop: policy?.missingAttendanceIsLop ?? true,
      lopOverrides: ((run.inputs as { lop?: Record<string, number> })?.lop) ?? {}, lwf: await lwfRules(),
    };
    const employees = await prisma.employee.findMany({
      where: { deletedAt: null, joiningDate: { lte: mb.end }, OR: [{ lastWorkingDate: null }, { lastWorkingDate: { gte: mb.start } }] },
      include: empInclude, orderBy: { employeeCode: 'asc' },
    });

    return await withTx(async (tx) => {
      await tx.payrollAdjustment.updateMany({ where: { runId: run.id }, data: { runId: null } });
      await tx.payslip.deleteMany({ where: { runId: run.id } });
      const skipped: { employee: string; reason: string }[] = [];
      const t = { employees: 0, gross: 0, deductions: 0, net: 0, employerCost: 0, epf: 0, eps: 0, esi: 0, pt: 0, tds: 0 };
      for (const e of employees) {
        const r = await payslipFor(tx, run.id, e, rc);
        if ('skipped' in r) { skipped.push({ employee: e.employeeCode, reason: r.skipped! }); continue; }
        const s = r.res!.statutory;
        t.employees++; t.gross += r.res!.gross; t.deductions += r.res!.deductions; t.net += r.res!.net; t.employerCost += r.res!.employerCost;
        t.epf += s.epfEmployee + s.epfEmployer; t.eps += s.eps; t.esi += s.esiEmployee + s.esiEmployer; t.pt += s.pt; t.tds += s.tds;
      }
      const totals = { ...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, r2(v)])), skipped };
      await tx.payrollRun.update({
        where: { id: run.id },
        data: { status: 'review', totals: totals as Prisma.InputJsonValue, ratesSnapshot: rates as unknown as Prisma.InputJsonValue, processedBy: ctx.userId, processedAt: new Date() },
      });
      await audit(tx, ctx, m, { action: 'process', module: 'payroll.run', entityId: publicId, newValue: totals });
      return totals;
    }, { serializable: false });
  } catch (err) {
    await prisma.payrollRun.update({ where: { id: run.id }, data: { status: run.status === 'review' ? 'review' : 'draft' } }).catch(() => undefined);
    throw err;
  }
}

/** FR-PAY-007: a second person finalises; afterwards run and payslips are immutable (DB trigger). */
export async function finaliseRun(ctx: AuthContext, m: RequestMeta, publicId: string) {
  return withTx(async (tx) => {
    const run = await tx.payrollRun.findUnique({ where: { publicId } });
    if (!run) throw notFound('Payroll run');
    if (run.status !== 'review') throw conflict('Only a run in review can be finalised');
    if (run.processedBy === ctx.userId) throw forbidden('A different person must finalise the run (maker-checker)');
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'finalised', finalisedBy: ctx.userId, finalisedAt: new Date() } });
    const claims = await tx.payrollAdjustment.findMany({ where: { runId: run.id, reimbursementId: { not: null } }, select: { reimbursementId: true } });
    if (claims.length) await tx.reimbursementClaim.updateMany({ where: { id: { in: claims.map((c) => c.reimbursementId!) } }, data: { status: 'paid' } });
    const slips = await tx.payslip.findMany({ where: { runId: run.id }, select: { publicId: true, employeeId: true, snapshot: true, employee: { select: { userId: true } } } });
    // Encashed leave leaves the ledger when the final payslip is locked.
    for (const s of slips) {
      const enc = (s.snapshot as { encashment?: { items: { leaveTypeId: string; days: number; year: number }[] } }).encashment;
      for (const it of enc?.items ?? []) {
        const k = { employeeId: s.employeeId, leaveTypeId: BigInt(it.leaveTypeId), year: it.year };
        await lockBalance(tx, k);
        await post(tx, k, 'debit', it.days, { note: `Encashed in final settlement ${ymd(run.period).slice(0, 7)}`, createdBy: ctx.userId });
      }
    }
    for (const s of slips) await notify(tx, s.employee.userId, { type: 'payslip', title: `Your payslip for ${ymd(run.period).slice(0, 7)} is ready`, link: `/payslips/${s.publicId}` });
    await audit(tx, ctx, m, { action: 'finalise', module: 'payroll.run', entityId: publicId, oldValue: { status: 'review' }, newValue: { status: 'finalised', payslips: slips.length } });
  });
}

export async function markPaid(ctx: AuthContext, m: RequestMeta, publicId: string, paymentRef: string) {
  return withTx(async (tx) => {
    const run = await tx.payrollRun.findUnique({ where: { publicId } });
    if (!run) throw notFound('Payroll run');
    if (run.status !== 'finalised') throw unprocessable('Only a finalised run can be marked paid');
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'paid', paidAt: new Date(), paymentRef } });
    await audit(tx, ctx, m, { action: 'mark_paid', module: 'payroll.run', entityId: publicId, newValue: { paymentRef } });
  });
}
