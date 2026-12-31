import { Prisma } from '@prisma/client';
import { LONG_TX_MS, prisma, withTx, type Tx } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors';
import { eachDay, localDate, toDate, ymd } from '../../lib/dates';
import { mask, decrypt } from '../../lib/crypto';
import type { AuthContext, RequestMeta } from '../../lib/context';
import { nonWorkingDays } from '../attendance/calendar.service';
import { lockPeriod } from '../attendance/attendance.service';
import { r2 } from './engine';
import { runPack } from '../../packs/engine';
import type { Adjustment, JurisdictionPack } from '../../packs/types';
import { defaultEntity, entityIdOf, jurisdictionOf, packCodeFor, packOf, runEntityWhere } from '../org/entities';
import { getPack } from '../../packs/registry';
import { lockBalance, post } from '../leave/ledger';
import { getSetting } from '../../lib/settings';
import { addWorkingDays } from './settlement';

export function monthBounds(period: string) {
  const start = toDate(period);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return { start, end, startS: ymd(start), endS: ymd(end), days: end.getUTCDate(), month: start.getUTCMonth() + 1, year: start.getUTCFullYear() };
}

/**
 * D28 / CR-13: the attendance window a run counts and locks. Cut-off 0 = the calendar month. Cut-off N = from
 * day N+1 of the previous month to day N of this month; days after the cut-off fall into next month's run.
 */
export function attendanceWindow(period: string, cutoffDay: number) {
  const mb = monthBounds(period);
  if (!cutoffDay) return { startS: mb.startS, endS: mb.endS };
  const y = mb.year, m0 = mb.month - 1;
  return { startS: ymd(new Date(Date.UTC(y, m0 - 1, cutoffDay + 1))), endS: ymd(new Date(Date.UTC(y, m0, cutoffDay))) };
}

export { taxRegimes, gratuityAmount, type GratuityPolicy } from '../../packs/in';

/** LOP days in the employment window from attendance (FR-PAY-005): absent 1, half-day 0.5, unpaid leave, missing days. */
export async function lopDays(tx: Tx, employeeId: bigint, from: string, to: string, missingIsLop: boolean) {
  const today = localDate(new Date(), 'Asia/Kolkata');
  const last = to < today ? to : today;
  if (last < from) return 0;
  const [days, off, leaves] = await Promise.all([
    tx.attendanceDay.findMany({ where: { employeeId, date: { gte: toDate(from), lte: toDate(last) } }, select: { date: true, status: true, leaveRequestId: true } }),
    nonWorkingDays(tx, employeeId, from, last),
    tx.leaveRequest.findMany({ where: { employeeId, status: { in: ['approved', 'cancel_requested'] }, startDate: { lte: toDate(last) }, endDate: { gte: toDate(from) } }, select: { startDate: true, endDate: true, isHalfDay: true, leaveType: { select: { isPaid: true } } } }),
  ]);
  // A half-day leave row without punches only marks the leave. The other half was not worked, so it counts as missing.
  const byDate = new Map(days.filter((d) => !(d.leaveRequestId && d.status === 'half_day')).map((d) => [ymd(d.date), d.status]));
  let lop = 0;
  for (const d of eachDay(from, last)) {
    const leave = leaves.find((l) => ymd(l.startDate) <= d && ymd(l.endDate) >= d);
    const status = byDate.get(d);
    // NK-2 / FR-PAY-005: approved leave can post after attendance is locked.
    // Paid leave covers only the unworked fraction. Unpaid leave is a deduction even on a worked day, never below the time missed.
    const absent = !off.has(d) && (status === 'absent' || (!status && missingIsLop));
    const missed = status === 'half_day' ? 0.5 : absent ? 1 : 0;
    const paid = leave?.leaveType.isPaid ? (leave.isHalfDay ? 0.5 : 1) : 0;
    const unpaid = leave && !leave.leaveType.isPaid && !off.has(d) ? (leave.isHalfDay ? 0.5 : 1) : 0;
    lop += Math.max(unpaid, missed - paid, 0);
  }
  return lop;
}

export interface PayrollPolicy { payableDaysBasis: 'calendar' | 'fixed_30' | 'fixed_26'; missingAttendanceIsLop: boolean; encashmentDivisor: number; makerChecker: 'different_user' | 'self_with_reason'; attendanceCutoffDay: number }
interface RunContext {
  period: string; missingIsLop: boolean; lopOverrides: Record<string, number>; policy: PayrollPolicy;
  entity: Awaited<ReturnType<typeof defaultEntity>>; pack: JurisdictionPack; base: Record<string, unknown>;
}

/** Inputs for one run: company policy (core) + the entity's pack inputs for the period (FR-JUR-003). */
export async function runContext(period: string, inputs: unknown, entity?: Awaited<ReturnType<typeof defaultEntity>>, runPolicy?: PayrollPolicy): Promise<RunContext> {
  const policy = runPolicy ?? await getSetting<PayrollPolicy>('payroll.policy');
  const ent = entity ?? await defaultEntity();
  const pack = getPack(packCodeFor(ent, toDate(period))); // FR-JUR-003: the pack in force for this month
  const mb = monthBounds(period);
  return {
    period, missingIsLop: policy.missingAttendanceIsLop, policy, entity: ent, pack,
    lopOverrides: ((inputs as { lop?: Record<string, number> })?.lop) ?? {},
    base: await pack.prepare({ period, month: mb.month, year: mb.year }),
  };
}

/** FR-SEP-004: unused encashable leave in the month of the last working day (the pack prices it). */
async function leaveToEncash(tx: Tx, emp: { id: bigint; lastWorkingDate: Date | null }, mb: { start: Date; end: Date }) {
  if (!emp.lastWorkingDate || emp.lastWorkingDate < mb.start || emp.lastWorkingDate > mb.end) return 0;
  const bals = await tx.leaveBalance.findMany({ where: { employeeId: emp.id, year: emp.lastWorkingDate.getUTCFullYear(), leaveType: { encashable: true } } });
  return bals.reduce((a, b) => a + Math.max(0, Number(b.allocated) - Number(b.used) - Number(b.pending)), 0);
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
  // D28: loss of pay is counted over the attendance window, clipped to employment; a leaver is counted to the last day.
  const aw = attendanceWindow(rc.period, rc.policy.attendanceCutoffDay ?? 0);
  const aFrom = ymd(emp.joiningDate) > aw.startS ? ymd(emp.joiningDate) : aw.startS;
  const aTo = emp.lastWorkingDate && ymd(emp.lastWorkingDate) <= mb.endS ? ymd(emp.lastWorkingDate) : aw.endS;
  const lop = rc.lopOverrides[emp.publicId] ?? (aTo >= aFrom ? await lopDays(tx, emp.id, aFrom, aTo, rc.missingIsLop) : 0);
  const adjRows = await tx.payrollAdjustment.findMany({ where: { employeeId: emp.id, period: mb.start, OR: [{ runId: null }, { runId }] } });
  const adjustments: Adjustment[] = adjRows.map((a) => ({ code: a.code, label: a.label, kind: a.kind, amount: Number(a.amount), isTaxable: a.isTaxable }));

  const pack = rc.pack;
  const lines = structure.lines.map((l) => ({ code: l.component.code, name: l.component.name, monthly: Number(l.monthlyAmount), isTaxable: l.component.isTaxable, sortOrder: l.component.sortOrder, classes: pack.componentClasses(l.component) }));
  const juris = jurisdictionOf(emp);
  const leavesThisPeriod = !!emp.lastWorkingDate && emp.lastWorkingDate >= mb.start && emp.lastWorkingDate <= mb.end;
  const inputs = await pack.employeeInputs(tx, {
    employee: { id: emp.id, gender: emp.gender, dateOfBirth: emp.dateOfBirth, joiningDate: emp.joiningDate, lastWorkingDate: emp.lastWorkingDate, employmentType: emp.employmentType, region: juris.region },
    period: rc.period, month: mb.month, year: mb.year, start: mb.start, end: mb.end, base: rc.base,
    structure: { taxRegime: structure.taxRegime, declaredDeductions: Number(structure.declaredDeductions), lines },
    leaveToEncash: await leaveToEncash(tx, emp, mb), leavesThisPeriod,
  });
  adjustments.push(...inputs.adjustments);

  let res;
  try {
    res = runPack(pack, {
      month: mb.month, year: mb.year, calendarDays: mb.days, payableDays, lopDays: Math.min(lop, payableDays),
      payDivisor: rc.policy.payableDaysBasis === 'fixed_30' ? 30 : rc.policy.payableDaysBasis === 'fixed_26' ? 26 : 'calendar',
      structure: { lines, flags: { pfApplicable: structure.pfApplicable, esiApplicable: structure.esiApplicable, ptApplicable: structure.ptApplicable, declaredDeductions: Number(structure.declaredDeductions) } },
      adjustments,
      employee: { nationality: juris.nationality, dateOfBirth: emp.dateOfBirth, joiningDate: emp.joiningDate, lastWorkingDate: emp.lastWorkingDate, employmentType: emp.employmentType, gender: emp.gender, region: juris.region, zone: juris.zone, leavesThisPeriod },
      params: inputs.params,
    }, (rc.entity.calculatorChoices ?? {}) as Record<string, string>);
  } catch (e) {
    if ((e as Error).message === 'NEGATIVE_NET') return { skipped: 'deductions exceed earnings - review adjustments' };
    throw e;
  }

  const bank = emp.bankAccounts.find((b) => b.isPrimary) ?? emp.bankAccounts[0];
  const snapshot = {
    employee: {
      code: emp.employeeCode, name: [emp.firstName, emp.lastName].filter(Boolean).join(' '), designation: emp.designation?.name ?? null,
      department: emp.department?.name ?? null, location: emp.location?.name ?? null, state: emp.location?.state ?? null,
      joiningDate: ymd(emp.joiningDate), uan: emp.uan, esiNumber: emp.esiNumber, statutoryIds: emp.statutoryIds,
      pan: emp.panNumber ? mask(safe(emp.panNumber)) : null,
      bank: bank ? { last4: bank.last4, ifsc: bank.ifsc, accountEnc: bank.accountNo } : null,
    },
    pack: { code: pack.code, version: pack.version, entity: rc.entity.code }, currency: rc.entity.currency,
    ...inputs.snapshot, structureId: structure.publicId, ctcAnnual: Number(structure.ctcAnnual),
    days: { calendar: mb.days, payable: payableDays, lop, forSalary: res.daysForSalary },
    statutory: res.statutory, accruals: res.accruals,
  };
  const slip = await tx.payslip.create({
    data: {
      runId, employeeId: emp.id, calendarDays: mb.days, payableDays, lopDays: lop, gross: res.gross, deductions: res.deductions, net: res.net,
      employerCost: res.employerCost, currency: rc.entity.currency, snapshot: snapshot as unknown as Prisma.InputJsonValue,
      lines: { create: res.lines.map((l) => ({ componentCode: l.code, componentName: l.name, kind: l.kind, amount: l.amount, sortOrder: l.sortOrder })) },
    },
  });
  if (adjRows.length) await tx.payrollAdjustment.updateMany({ where: { id: { in: adjRows.map((a) => a.id) } }, data: { runId } });
  return { slip, res };
}
const safe = (v: string) => { try { return decrypt(v); } catch { return ''; } };
const empInclude = { location: true, department: true, designation: true, bankAccounts: true } as const;

async function entityByPublicId(tx: Tx, publicId?: string) {
  if (!publicId) return defaultEntity(tx);
  const e = await tx.legalEntity.findUnique({ where: { publicId } });
  if (!e || !e.isActive) throw notFound('Legal entity');
  return e;
}

export async function createRun(ctx: AuthContext, m: RequestMeta, period: string, legalEntityId?: string) {
  return withTx(async (tx) => {
    const ent = await entityByPublicId(tx, legalEntityId);
    const run = await tx.payrollRun.create({ data: { period: toDate(period), createdBy: ctx.userId, legalEntityId: ent.id, currency: ent.currency } });
    await audit(tx, ctx, m, { action: 'create', module: 'payroll.run', entityId: run.publicId, newValue: { period, entity: ent.code } });
    return run;
  });
}

/**
 * CR-06 / FR-PEN-004: off-cycle final settlement for separated employees of one legal entity. The period is the
 * month of the last working day; the due date comes from the entity's pack (India 2 working days, UAE 14 days).
 */
export async function createOffCycleRun(ctx: AuthContext, m: RequestMeta, employeePublicIds: string[], reason: 'final_settlement' | 'correction') {
  return withTx(async (tx) => {
    const emps = await tx.employee.findMany({ where: { publicId: { in: employeePublicIds }, deletedAt: null }, select: { id: true, publicId: true, lastWorkingDate: true, legalEntityId: true, location: { select: { legalEntityId: true } } } });
    if (emps.length !== employeePublicIds.length) throw notFound('Employee');
    if (reason === 'final_settlement' && emps.some((e) => !e.lastWorkingDate)) throw unprocessable('Record the separation (last working day) first', 'NO_SEPARATION');
    const months = new Set(emps.map((e) => ymd(e.lastWorkingDate ?? new Date()).slice(0, 7)));
    if (months.size > 1) throw unprocessable('All employees in one off-cycle run must leave in the same month');
    const fallback = (await defaultEntity(tx)).id;
    const entIds = new Set(emps.map((e) => entityIdOf(e, fallback)));
    if (entIds.size > 1) throw unprocessable('All employees in one off-cycle run must belong to the same legal entity');
    const ent = (await tx.legalEntity.findUnique({ where: { id: [...entIds][0] } }))!;
    const pack = packOf(ent);
    const period = `${[...months][0]}-01`;
    const regular = await tx.payrollRun.findFirst({ where: { period: toDate(period), kind: 'regular', status: { in: ['finalised', 'paid'] }, ...(await runEntityWhere(tx, ent.id)) } });
    if (regular) throw conflict('The regular run for that month is already finalised; settle through it or the next month');
    const lastDay = emps.map((e) => e.lastWorkingDate!).sort((a, b) => b.getTime() - a.getTime())[0] ?? new Date();
    // India keeps its company setting (payroll.settlement); other packs use their statutory deadline.
    const due = pack.code === 'IN' ? { days: (await getSetting<{ dueWorkingDays: number }>('payroll.settlement')).dueWorkingDays, workingDays: true } : pack.settlementDue;
    const dueDate = due.workingDays ? toDate(addWorkingDays(ymd(lastDay), due.days)) : new Date(lastDay.getTime() + due.days * 86_400_000);
    const run = await tx.payrollRun.create({ data: { period: toDate(period), kind: 'off_cycle', employeeIds: emps.map((e) => e.id), reason, dueDate, createdBy: ctx.userId, legalEntityId: ent.id, currency: ent.currency } });
    await audit(tx, ctx, m, { action: 'create', module: 'payroll.run', entityId: run.publicId, newValue: { period, kind: 'off_cycle', reason, employees: employeePublicIds, dueDate: ymd(dueDate), entity: ent.code } });
    return run;
  });
}

/** Workflow 8.4: lock attendance → calculate (components, LOP, adjustments, statutory) → Review. Re-runnable until finalised. */
export async function processRun(ctx: AuthContext, m: RequestMeta, publicId: string) {
  const run = await prisma.payrollRun.findUnique({ where: { publicId } });
  if (!run) throw notFound('Payroll run');
  if (!['draft', 'review'].includes(run.status)) throw conflict(`A ${run.status} run cannot be processed`);
  // NK-1 / FR-ATT-010: pin the cutoff as soon as this run starts blocking attendance.
  const policy = await getSetting<PayrollPolicy>('payroll.policy');
  const cutoff = run.kind === 'regular' ? { attendanceCutoffDay: policy.attendanceCutoffDay ?? 0 } : {};
  const claimed = await prisma.payrollRun.updateMany({ where: { id: run.id, status: run.status }, data: {
    status: 'processing',
    ...(run.kind === 'regular' ? { ratesSnapshot: { ...(run.ratesSnapshot as Prisma.JsonObject), ...cutoff } } : {}),
  } });
  if (!claimed.count) throw conflict('Run is being processed by someone else');

  try {
    const period = ymd(run.period);
    const mb = monthBounds(period);
    const entity = run.legalEntityId ? await prisma.legalEntity.findUnique({ where: { id: run.legalEntityId } }) : await defaultEntity();
    const rc = await runContext(period, run.inputs, entity ?? undefined, policy);
    const isDefault = rc.entity.id === (await defaultEntity()).id;
    // CR-06: employees already settled in an off-cycle run for this month are left out of the regular run.
    const settled = run.kind === 'regular'
      ? (await prisma.payrollRun.findMany({ where: { period: run.period, kind: 'off_cycle', status: { in: ['review', 'finalised', 'paid'] }, OR: [{ legalEntityId: rc.entity.id }, ...(isDefault ? [{ legalEntityId: null }] : [])] }, select: { employeeIds: true } })).flatMap((r) => r.employeeIds)
      : [];
    const employees = (await prisma.employee.findMany({
      where: {
        deletedAt: null, joiningDate: { lte: mb.end }, OR: [{ lastWorkingDate: null }, { lastWorkingDate: { gte: mb.start } }],
        ...(run.kind === 'off_cycle' ? { id: { in: run.employeeIds } } : settled.length ? { id: { notIn: settled } } : {}),
      },
      include: empInclude, orderBy: { employeeCode: 'asc' },
    })).filter((e) => entityIdOf(e, isDefault ? rc.entity.id : -1n) === rc.entity.id); // one run = one legal entity

    // FR-ATT-010: only a regular run locks its entity's attendance window.
    if (run.kind === 'regular') {
      const aw = attendanceWindow(period, rc.policy.attendanceCutoffDay ?? 0); // D28: lock follows the cut-off window
      await lockPeriod(ctx, m, aw.startS, aw.endS, employees.map((e) => e.id));
    }
    return await withTx(async (tx) => {
      await tx.payrollAdjustment.updateMany({ where: { runId: run.id }, data: { runId: null } });
      await tx.payslip.deleteMany({ where: { runId: run.id } });
      const skipped: { employee: string; reason: string }[] = [];
      const t: Record<string, number> = { employees: 0, gross: 0, deductions: 0, net: 0, employerCost: 0, ...Object.fromEntries(Object.keys(rc.pack.totals).map((k) => [k, 0])) };
      for (const e of employees) {
        const r = await payslipFor(tx, run.id, e, rc);
        if ('skipped' in r) { skipped.push({ employee: e.employeeCode, reason: r.skipped! }); continue; }
        const s = r.res!.statutory as Record<string, unknown>;
        t.employees++; t.gross += r.res!.gross; t.deductions += r.res!.deductions; t.net += r.res!.net; t.employerCost += r.res!.employerCost;
        for (const [k, keys] of Object.entries(rc.pack.totals)) t[k] += keys.reduce((a, key) => a + Number(s[key] ?? 0), 0); // pack-declared totals
      }
      const totals = { ...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, r2(v)])), currency: rc.entity.currency, pack: rc.pack.code, skipped };
      await tx.payrollRun.update({
        where: { id: run.id },
        data: { status: 'review', totals: totals as Prisma.InputJsonValue, ratesSnapshot: { pack: rc.pack.code, version: rc.pack.version, ...rc.base, ...cutoff } as unknown as Prisma.InputJsonValue, processedBy: ctx.userId, processedAt: new Date() },
      });
      await audit(tx, ctx, m, { action: 'process', module: 'payroll.run', entityId: publicId, newValue: totals });
      return totals;
    }, { timeoutMs: LONG_TX_MS }); // AS-8: hundreds of payslips do not fit in 10 s
  } catch (err) {
    await prisma.payrollRun.update({ where: { id: run.id }, data: {
      status: run.status === 'review' ? 'review' : 'draft',
      ...(run.kind === 'regular' ? { ratesSnapshot: run.ratesSnapshot ?? Prisma.DbNull } : {}),
    } }).catch(() => undefined);
    throw err;
  }
}

/** FR-PAY-007: a second person finalises; afterwards run and payslips are immutable (DB trigger). */
export async function finaliseRun(ctx: AuthContext, m: RequestMeta, publicId: string, selfReason?: string) {
  const policy = await getSetting<PayrollPolicy>('payroll.policy');
  return withTx(async (tx) => {
    const run = await tx.payrollRun.findUnique({ where: { publicId } });
    if (!run) throw notFound('Payroll run');
    if (run.status !== 'review') throw conflict('Only a run in review can be finalised');
    // D27: one-person payroll teams may self-finalise only when the policy allows it, and must give a reason.
    if (run.processedBy === ctx.userId) {
      if (policy.makerChecker !== 'self_with_reason') throw forbidden('A different person must finalise the run (maker-checker)');
      if (!selfReason || selfReason.trim().length < 10) throw unprocessable('Give a reason (10+ characters) to finalise a run you processed', 'REASON_REQUIRED');
      await audit(tx, ctx, m, { action: 'self_finalise', module: 'payroll.run', entityId: publicId, newValue: { reason: selfReason } });
    }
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
  }, { timeoutMs: LONG_TX_MS });
}

export async function markPaid(ctx: AuthContext, m: RequestMeta, publicId: string, paymentRef: string, paidOn?: string) {
  return withTx(async (tx) => {
    const run = await tx.payrollRun.findUnique({ where: { publicId } });
    if (!run) throw notFound('Payroll run');
    if (run.status !== 'finalised') throw unprocessable('Only a finalised run can be marked paid');
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'paid', paidAt: paidOn ? new Date(`${paidOn}T00:00:00Z`) : new Date(), paymentRef } });
    await audit(tx, ctx, m, { action: 'mark_paid', module: 'payroll.run', entityId: publicId, newValue: { paymentRef, paidOn: paidOn ?? null } });
  });
}
