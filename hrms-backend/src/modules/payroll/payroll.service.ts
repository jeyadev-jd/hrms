import { isDeepStrictEqual } from 'node:util';
import { type PayrollRun, Prisma } from '@prisma/client';
import { LONG_TX_MS, prisma, withTx, type Tx } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { notify } from '../../lib/jobs';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors';
import { eachDay, localDate, toDate, ymd } from '../../lib/dates';
import { mask, decrypt, sha256 } from '../../lib/crypto';
import type { AuthContext, RequestMeta } from '../../lib/context';
import { nonWorkingDays } from '../attendance/calendar.service';
import { lockRunDays, releaseRunDays } from '../attendance/attendance.service';
import { r2 } from './engine';
import { prorateSalary } from './proration';
import { runPack, salaryFactor } from '../../packs/engine';
import type { Adjustment, JurisdictionPack } from '../../packs/types';
import { defaultEntity, entityIdOf, jurisdictionOf, packCodeFor, packOf, runEntityWhere } from '../org/entities';
import { getPack } from '../../packs/registry';
import { lockBalance, post } from '../leave/ledger';
import { getSetting } from '../../lib/settings';
import { addWorkingDays, assertSettlementAvailable } from './settlement';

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
  const unpaid = await unpaidDates(tx, employeeId, from, to, missingIsLop);
  return Object.values(unpaid).reduce((sum, loss) => sum + loss, 0);
}

async function unpaidDates(tx: Tx, employeeId: bigint, from: string, to: string, missingIsLop: boolean) {
  const losses: Record<string, number> = {};
  const today = localDate(new Date(), 'Asia/Kolkata');
  const last = to < today ? to : today;
  if (last < from) return losses;
  const [days, off, leaves] = await Promise.all([
    tx.attendanceDay.findMany({ where: { employeeId, date: { gte: toDate(from), lte: toDate(last) } }, select: { date: true, status: true, leaveRequestId: true } }),
    nonWorkingDays(tx, employeeId, from, last),
    tx.leaveRequest.findMany({ where: { employeeId, status: { in: ['approved', 'cancel_requested'] }, startDate: { lte: toDate(last) }, endDate: { gte: toDate(from) } }, select: { startDate: true, endDate: true, isHalfDay: true, leaveType: { select: { isPaid: true } } } }),
  ]);
  // A half-day leave row without punches only marks the leave. The other half was not worked, so it counts as missing.
  const byDate = new Map(days.filter((d) => !(d.leaveRequestId && d.status === 'half_day')).map((d) => [ymd(d.date), d.status]));
  for (const d of eachDay(from, last)) {
    const leave = leaves.find((l) => ymd(l.startDate) <= d && ymd(l.endDate) >= d);
    const status = byDate.get(d);
    // NK-2 / FR-PAY-005: approved leave can post after attendance is locked.
    // Paid leave covers only the unworked fraction. Unpaid leave is a deduction even on a worked day, never below the time missed.
    const absent = !off.has(d) && (status === 'absent' || (!status && missingIsLop));
    const missed = status === 'half_day' ? 0.5 : absent ? 1 : 0;
    const paid = leave?.leaveType.isPaid ? (leave.isHalfDay ? 0.5 : 1) : 0;
    const unpaid = leave && !leave.leaveType.isPaid && !off.has(d) ? (leave.isHalfDay ? 0.5 : 1) : 0;
    losses[d] = Math.max(unpaid, missed - paid, 0);
  }
  return losses;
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

const inputsChanged = () => conflict('Payroll inputs changed. Re-process the run and review the totals before finalising.', 'PAYROLL_INPUTS_CHANGED');

// JD-2 / FR-SEP-004: JSON snapshots store bigint leave type IDs as decimal strings.
type EncashmentItem = { leaveTypeId: string; year: number; days: number };

/** JD-1 / FR-PAY-006: fingerprint the rows actually used, including their identities.
 * A timestamp or a sum cannot detect a removed adjustment or two offsetting edits. */
async function reviewInputs(tx: Tx, run: PayrollRun, employees: { id: bigint; joiningDate: Date; lastWorkingDate: Date | null }[], preparing = false) {
  const mb = monthBounds(ymd(run.period));
  const scope = { period: run.period, employeeId: { in: employees.map(e => e.id) } };
  // JD-6: calculate from the same dated structures fingerprinted for review.
  // Ignore future revisions that only close an open rate after this month.
  const salaries = await tx.salaryStructure.findMany({
    where: { employeeId: scope.employeeId, effectiveFrom: { lte: mb.end }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: mb.start } }] },
    select: {
      employeeId: true, publicId: true, effectiveFrom: true, effectiveTo: true, ctcAnnual: true,
      taxRegime: true, declaredDeductions: true, pfApplicable: true, esiApplicable: true, ptApplicable: true,
      lines: { orderBy: { componentId: 'asc' }, select: {
        monthlyAmount: true, component: { select: {
          code: true, kind: true, name: true, isTaxable: true, sortOrder: true, isPfWage: true, isEsiWage: true,
        } },
      } },
    },
    orderBy: [{ employeeId: 'asc' }, { effectiveFrom: 'asc' }],
  });
  const rates = new Map<bigint, typeof salaries>();
  for (const salary of salaries) {
    const history = rates.get(salary.employeeId) ?? [];
    history.push(salary);
    rates.set(salary.employeeId, history);
  }
  const rows = await tx.payrollAdjustment.findMany({
    // JD-5: model the pending detachment without disturbing the previous review.
    // At publication and finalisation still check every attached row.
    where: { OR: [{ runId: run.id, ...(preparing ? scope : {}) }, { runId: null, ...scope }] },
    select: {
      id: true, employeeId: true, period: true, runId: true, componentId: true, code: true,
      label: true, kind: true, amount: true, isTaxable: true, reimbursementId: true,
      reimbursement: { select: { status: true, total: true } },
    },
    orderBy: { id: 'asc' },
  });
  const byEmployee = new Map<bigint, typeof rows>();
  for (const row of rows) {
    const group = byEmployee.get(row.employeeId) ?? [];
    group.push(row);
    byEmployee.set(row.employeeId, group);
  }
  // FR-SEP-004: automatic settlement leave is priced by the pack, without an adjustment row.
  const leavers = employees.filter(e => e.lastWorkingDate && e.lastWorkingDate >= mb.start && e.lastWorkingDate <= mb.end);
  const balances = leavers.length ? await tx.leaveBalance.findMany({
    where: { employeeId: { in: leavers.map(e => e.id) }, year: mb.year, leaveType: { encashable: true } },
    select: { employeeId: true, leaveTypeId: true, allocated: true, used: true, pending: true },
    orderBy: [{ employeeId: 'asc' }, { leaveTypeId: 'asc' }],
  }) : [];
  const leaveItems = new Map<bigint, EncashmentItem[]>();
  for (const b of balances) {
    const days = b.allocated.minus(b.used).minus(b.pending).toNumber();
    if (days <= 0) continue;
    const items = leaveItems.get(b.employeeId) ?? [];
    items.push({ leaveTypeId: String(b.leaveTypeId), year: mb.year, days });
    leaveItems.set(b.employeeId, items);
  }
  // runId changes on attachment. Check ownership separately at finalisation.
  const digest = sha256(JSON.stringify({
    inputs: run.inputs, balances, employees: employees.map(e => [e.id, e.joiningDate, e.lastWorkingDate]),
    salaries: salaries.map(s => ({ ...s, effectiveTo: s.effectiveTo && s.effectiveTo < mb.end ? s.effectiveTo : mb.end })),
    adjustments: rows.map(({ runId, ...fields }) => fields),
  }, (_, v) => typeof v === 'bigint' ? String(v) : v));
  return { digest, byEmployee, leaveItems, rows, rates };
}

async function payslipFor(tx: Tx, runId: bigint, emp: Prisma.EmployeeGetPayload<{ include: typeof empInclude }>, rc: RunContext, review: Awaited<ReturnType<typeof reviewInputs>>) {
  const mb = monthBounds(rc.period);
  const from = ymd(emp.joiningDate) > mb.startS ? ymd(emp.joiningDate) : mb.startS;
  const to = emp.lastWorkingDate && ymd(emp.lastWorkingDate) < mb.endS ? ymd(emp.lastWorkingDate) : mb.endS;
  if (to < from) return { skipped: 'not employed in period' };

  const history = (review.rates.get(emp.id) ?? []).filter(s =>
    ymd(s.effectiveFrom) <= to && (!s.effectiveTo || ymd(s.effectiveTo) >= from));
  const structure = history.at(-1);
  if (!structure) return { skipped: 'no salary structure' };

  const payableDays = [...eachDay(from, to)].length;
  // D28: loss of pay is counted over the attendance window, clipped to employment; a leaver is counted to the last day.
  const aw = attendanceWindow(rc.period, rc.policy.attendanceCutoffDay ?? 0);
  const aFrom = ymd(emp.joiningDate) > aw.startS ? ymd(emp.joiningDate) : aw.startS;
  const aTo = emp.lastWorkingDate && ymd(emp.lastWorkingDate) <= mb.endS ? ymd(emp.lastWorkingDate) : aw.endS;
  const override = rc.lopOverrides[emp.publicId];
  const unpaid = override === undefined && aTo >= aFrom ? await unpaidDates(tx, emp.id, aFrom, aTo, rc.missingIsLop) : {};
  const lop = override ?? Object.values(unpaid).reduce((sum, loss) => sum + loss, 0);
  const adjRows = review.byEmployee.get(emp.id) ?? [];
  const adjustments: Adjustment[] = adjRows.map((a) => ({ code: a.code, label: a.label, kind: a.kind, amount: Number(a.amount), isTaxable: a.isTaxable }));

  const pack = rc.pack;
  const rates = history.map(salary => ({
    publicId: salary.publicId, effectiveFrom: salary.effectiveFrom, effectiveTo: salary.effectiveTo,
    lines: salary.lines.map((l) => ({ code: l.component.code, kind: l.component.kind, name: l.component.name, monthly: Number(l.monthlyAmount), isTaxable: l.component.isTaxable, sortOrder: l.component.sortOrder, classes: pack.componentClasses(l.component) })),
  }));
  const { lines, segments } = prorateSalary({ from, to, unpaid }, rates);
  // Pack inputs such as exit benefits still use the last contractual rate.
  const closingLines = rates[rates.length - 1].lines;
  const juris = jurisdictionOf(emp);
  const leavesThisPeriod = !!emp.lastWorkingDate && emp.lastWorkingDate >= mb.start && emp.lastWorkingDate <= mb.end;
  const items = review.leaveItems.get(emp.id) ?? [];
  const leaveToEncash = r2(items.reduce((total, item) => total + item.days, 0));
  const inputs = await pack.employeeInputs(tx, {
    employee: { id: emp.id, gender: emp.gender, dateOfBirth: emp.dateOfBirth, joiningDate: emp.joiningDate, lastWorkingDate: emp.lastWorkingDate, employmentType: emp.employmentType, region: juris.region },
    period: rc.period, month: mb.month, year: mb.year, start: mb.start, end: mb.end, base: rc.base,
    structure: { taxRegime: structure.taxRegime, declaredDeductions: Number(structure.declaredDeductions), lines: closingLines.filter(l => l.kind === 'earning') },
    leaveToEncash, leavesThisPeriod,
  });
  const priced = inputs.snapshot.encashment;
  if (leaveToEncash > 0 && (!priced || priced.days !== leaveToEncash || priced.amount <= 0)) {
    throw unprocessable('Check the leave encashment rate before processing final settlement', 'INVALID_ENCASHMENT');
  }
  adjustments.push(...inputs.adjustments);
  const payDivisor = rc.policy.payableDaysBasis === 'fixed_30' ? 30 : rc.policy.payableDaysBasis === 'fixed_26' ? 26 : 'calendar';

  let res;
  try {
    res = runPack(pack, {
      month: mb.month, year: mb.year, calendarDays: mb.days, payableDays, lopDays: Math.min(lop, payableDays),
      payDivisor,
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
    // JD-3: retain the exit on the slip even if the employee's date is later corrected.
    settlementDate: leavesThisPeriod ? ymd(emp.lastWorkingDate!) : null,
    salarySegments: segments,
    proration: { from, to, unpaid, payDivisor, factor: salaryFactor(mb.days, payableDays, lop, payDivisor) },
    encashment: priced ? { ...priced, items } : null,
    days: { calendar: mb.days, payable: payableDays, lop, forSalary: res.daysForSalary },
    statutory: res.statutory, accruals: res.accruals,
  };
  const slip = {
    runId, employeeId: emp.id, calendarDays: mb.days, payableDays, lopDays: lop, gross: res.gross, deductions: res.deductions, net: res.net,
    employerCost: res.employerCost, currency: rc.entity.currency, snapshot: snapshot as unknown as Prisma.InputJsonValue,
  };
  return {
    slip, res, adjustmentIds: adjRows.map(a => a.id),
    lines: res.lines.map(l => ({ componentCode: l.code, componentName: l.name, kind: l.kind, amount: l.amount, sortOrder: l.sortOrder })),
  };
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
    await assertSettlementAvailable(tx, toDate(period), emps.map(e => e.id));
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

/** JD-1: use the same scope at processing and finalisation, including skipped employees. */
async function runScope(db: Tx, run: PayrollRun) {
  const mb = monthBounds(ymd(run.period));
  const fallback = (await defaultEntity(db)).id;
  const entity = run.legalEntityId ?? fallback;
  // CR-06 / JD-3: only an actual off-cycle slip covers the employee. A skipped
  // employee must not disappear from regular payroll. IDs survive entity moves.
  const settled = run.kind === 'regular'
    ? (await db.payslip.findMany({
      where: { run: { period: run.period, kind: 'off_cycle', status: { in: ['processing', 'review', 'finalised', 'paid'] } } },
      select: { employeeId: true },
    })).map(s => s.employeeId)
    : [];
  const where: Prisma.EmployeeWhereInput = {
    deletedAt: null, joiningDate: { lte: mb.end }, OR: [{ lastWorkingDate: null }, { lastWorkingDate: { gte: mb.start } }],
    ...(run.kind === 'off_cycle' ? { id: { in: run.employeeIds } } : settled.length ? { id: { notIn: settled } } : {}),
  };
  const belongs = (e: Parameters<typeof entityIdOf>[0]) => entityIdOf(e, fallback) === entity;
  return { where, belongs };
}

// Regular payroll settles only employees leaving this month. Off-cycle payroll
// explicitly names its employees and must not silently settle a changed departure.
function settlementIds(run: PayrollRun, employees: { id: bigint; lastWorkingDate: Date | null }[]) {
  const { start, end } = monthBounds(ymd(run.period));
  const leaving = employees.filter(e => e.lastWorkingDate && e.lastWorkingDate >= start && e.lastWorkingDate <= end);
  if (run.kind === 'regular') return leaving.map(e => e.id);
  if (run.reason === 'final_settlement' && leaving.length !== run.employeeIds.length) throw inputsChanged();
  return run.employeeIds;
}

// JD-5 / FR-PAY-005: calculate independently, then replace the review atomically.
// A retry of the publication transaction never repeats the employee calculations.
type PreparedSlip = Extract<Awaited<ReturnType<typeof payslipFor>>, { slip: unknown }>;

async function publishSlips(tx: Tx, runId: bigint, prepared: PreparedSlip[]) {
  await tx.payrollAdjustment.updateMany({ where: { runId }, data: { runId: null } });
  await tx.payslip.deleteMany({ where: { runId } });
  for (let start = 0; start < prepared.length; start += 100) {
    const batch = prepared.slice(start, start + 100);
    const saved = await tx.payslip.createManyAndReturn({
      data: batch.map(p => p.slip), select: { id: true, employeeId: true },
    });
    const ids = new Map(saved.map(s => [s.employeeId, s.id]));
    const lines = batch.flatMap(p => p.lines.map(l => ({ ...l, payslipId: ids.get(p.slip.employeeId)! })));
    if (lines.length) await tx.payslipLine.createMany({ data: lines });
    const adjustmentIds = batch.flatMap(p => p.adjustmentIds);
    if (adjustmentIds.length) {
      const attached = await tx.payrollAdjustment.updateMany({ where: { id: { in: adjustmentIds }, runId: null }, data: { runId } });
      if (attached.count !== adjustmentIds.length) throw inputsChanged();
    }
  }
}

export async function processRun(ctx: AuthContext, m: RequestMeta, publicId: string) {
  const run = await prisma.payrollRun.findUnique({ where: { publicId } });
  if (!run) throw notFound('Payroll run');
  if (!['draft', 'review'].includes(run.status)) throw conflict(`A ${run.status} run cannot be processed`);
  const period = ymd(run.period);
  const entity = run.legalEntityId ? await prisma.legalEntity.findUnique({ where: { id: run.legalEntityId } }) : await defaultEntity();
  const rc = await runContext(period, run.inputs, entity ?? undefined);
  const scope = await runScope(prisma, run);
  const employees = (await prisma.employee.findMany({
    where: scope.where, include: empInclude, orderBy: { employeeCode: 'asc' },
  })).filter(scope.belongs);
  const settling = settlementIds(run, employees);
  // NK-1: pin the same cutoff used to acquire this run's attendance locks.
  const cutoff = run.kind === 'regular' ? { attendanceCutoffDay: rc.policy.attendanceCutoffDay ?? 0 } : {};
  const acquired = await withTx(async tx => {
    const claimed = await tx.payrollRun.updateMany({
      where: { id: run.id, status: run.status, processedAt: run.processedAt, inputs: { equals: run.inputs as Prisma.InputJsonValue } },
      data: {
        status: 'processing',
        ...(run.kind === 'regular' ? { ratesSnapshot: { ...(run.ratesSnapshot as Prisma.JsonObject), ...cutoff } } : {}),
      },
    });
    if (!claimed.count) throw conflict('Payroll run changed. Refresh and try again.');
    await assertSettlementAvailable(tx, run.period, settling, { id: run.id, stage: 'process' });
    await audit(tx, ctx, m, { action: 'start_processing', module: 'payroll.run', entityId: publicId, oldValue: { status: run.status } });
    if (run.kind !== 'regular') return [];
    const aw = attendanceWindow(period, rc.policy.attendanceCutoffDay ?? 0);
    return lockRunDays(tx, ctx, m, run.id, aw.startS, aw.endS, employees.map(e => e.id));
  });

  try {
    const review = await reviewInputs(prisma, run, employees, true);
    const prepared: PreparedSlip[] = [];
    const skipped: { employee: string; reason: string }[] = [];
    const t: Record<string, number> = { employees: 0, gross: 0, deductions: 0, net: 0, employerCost: 0, ...Object.fromEntries(Object.keys(rc.pack.totals).map(k => [k, 0])) };
    for (const e of employees) {
      const result = await withTx(tx => payslipFor(tx, run.id, e, rc, review));
      if (!result.slip) { skipped.push({ employee: e.employeeCode, reason: result.skipped }); continue; }
      prepared.push(result);
      const { res } = result;
      const statutory = res.statutory as Record<string, unknown>;
      t.employees++;
      t.gross += res.gross; t.deductions += res.deductions; t.net += res.net; t.employerCost += res.employerCost;
      for (const [k, keys] of Object.entries(rc.pack.totals)) t[k] += keys.reduce((a, key) => a + Number(statutory[key] ?? 0), 0);
    }
    const totals = { ...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, r2(v)])), currency: rc.entity.currency, pack: rc.pack.code, skipped };
    return await withTx(async tx => {
      await assertSettlementAvailable(tx, run.period, settling, { id: run.id, stage: 'process' });
      await publishSlips(tx, run.id, prepared);
      // Detached employees and edits made while computing must not enter the review.
      const current = await reviewInputs(tx, run, employees);
      if (current.digest !== review.digest) throw inputsChanged();
      await tx.payrollRun.update({
        where: { id: run.id, status: 'processing' },
        data: { status: 'review', totals: totals as Prisma.InputJsonValue, ratesSnapshot: { pack: rc.pack.code, version: rc.pack.version, ...rc.base, ...cutoff, reviewDigest: review.digest } as unknown as Prisma.InputJsonValue, processedBy: ctx.userId, processedAt: new Date() },
      });
      await audit(tx, ctx, m, { action: 'process', module: 'payroll.run', entityId: publicId, newValue: totals });
      return totals;
    }, { timeoutMs: LONG_TX_MS });
  } catch (err) {
    await withTx(async tx => {
      const restored = await tx.payrollRun.updateMany({ where: { id: run.id, status: 'processing' }, data: {
        status: run.status,
        ...(run.kind === 'regular' ? { ratesSnapshot: run.ratesSnapshot ?? Prisma.DbNull } : {}),
      } });
      if (!restored.count) return;
      const unlocked = acquired.length ? await releaseRunDays(tx, run.id, acquired) : 0;
      await audit(tx, ctx, m, { action: 'process_failed', module: 'payroll.run', entityId: publicId, newValue: { status: run.status, unlocked } });
    });
    throw err;
  }
}

// JD-5 / FR-ATT-010: serialise with finalisation, and invalidate the entire review.
export async function unlockAttendance(ctx: AuthContext, m: RequestMeta, publicId: string, processedAt: string, reason: string) {
  return withTx(async tx => {
    await tx.$queryRaw`SELECT id FROM payroll_runs WHERE public_id = ${publicId}::uuid FOR NO KEY UPDATE`;
    const run = await tx.payrollRun.findUnique({ where: { publicId } });
    if (!run) throw notFound('Payroll run');
    if (run.kind !== 'regular' || run.status !== 'review') throw conflict('Only regular runs in review can be reopened', 'LOCKED');
    if (run.processedAt?.toISOString() !== processedAt) throw conflict('Payroll review changed. Refresh and try again.', 'STALE_VERSION');
    const unlocked = await releaseRunDays(tx, run.id);
    await tx.payrollAdjustment.updateMany({ where: { runId: run.id }, data: { runId: null } });
    await tx.payslip.deleteMany({ where: { runId: run.id } });
    await tx.payrollRun.update({ where: { id: run.id }, data: {
      status: 'draft', totals: Prisma.DbNull, ratesSnapshot: Prisma.DbNull, processedAt: null, processedBy: null,
    } });
    await audit(tx, ctx, m, { action: 'unlock', module: 'attendance', entityId: publicId,
      oldValue: { status: run.status, processedAt }, newValue: { status: 'draft', reason, unlocked } });
    return { unlocked };
  });
}

/** FR-PAY-007: a second person finalises; afterwards run and payslips are immutable (DB trigger). */
export async function finaliseRun(ctx: AuthContext, m: RequestMeta, publicId: string, selfReason?: string) {
  const policy = await getSetting<PayrollPolicy>('payroll.policy');
  return withTx(async (tx) => {
    await tx.$queryRaw`SELECT id FROM payroll_runs WHERE public_id = ${publicId}::uuid FOR NO KEY UPDATE`;
    const run = await tx.payrollRun.findUnique({ where: { publicId } });
    if (!run) throw notFound('Payroll run');
    if (run.status !== 'review') throw conflict('Only a run in review can be finalised');
    // D27: one-person payroll teams may self-finalise only when the policy allows it, and must give a reason.
    if (run.processedBy === ctx.userId) {
      if (policy.makerChecker !== 'self_with_reason') throw forbidden('A different person must finalise the run (maker-checker)');
      if (!selfReason || selfReason.trim().length < 10) throw unprocessable('Give a reason (10+ characters) to finalise a run you processed', 'REASON_REQUIRED');
      await audit(tx, ctx, m, { action: 'self_finalise', module: 'payroll.run', entityId: publicId, newValue: { reason: selfReason } });
    }
    const scope = await runScope(tx, run);
    const employees = (await tx.employee.findMany({
      where: scope.where, orderBy: { employeeCode: 'asc' },
      select: { id: true, joiningDate: true, lastWorkingDate: true, legalEntityId: true, location: { select: { legalEntityId: true } } },
    })).filter(scope.belongs);
    await assertSettlementAvailable(tx, run.period, settlementIds(run, employees), { id: run.id, stage: 'finalise' });
    // Row locks alone miss concurrent inserts. Hold writers until the closed-period trigger takes over.
    await tx.$executeRaw`LOCK TABLE salary_structures, salary_structure_lines, payroll_adjustments IN SHARE MODE`;
    const review = await reviewInputs(tx, run, employees);
    const expected = (run.ratesSnapshot as { reviewDigest?: string } | null)?.reviewDigest;
    if (expected !== review.digest || review.rows.some(row => row.runId === null)) throw inputsChanged();
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: 'finalised', finalisedBy: ctx.userId, finalisedAt: new Date() } });
    const claims = review.rows.flatMap(row => row.reimbursementId === null ? [] : [row.reimbursementId]);
    if (claims.length) await tx.reimbursementClaim.updateMany({ where: { id: { in: claims } }, data: { status: 'paid' } });
    const slips = await tx.payslip.findMany({ where: { runId: run.id }, select: { publicId: true, employeeId: true, snapshot: true, employee: { select: { userId: true } } } });
    // JD-2 / FR-LEV-002: manual encashments already debited leave. Only settle the
    // automatic items saved with the payslip, rejecting incomplete legacy reviews.
    for (const s of slips) {
      const enc = (s.snapshot as { encashment?: { items?: EncashmentItem[] } | null }).encashment;
      const expectedItems = review.leaveItems.get(s.employeeId) ?? [];
      if (!isDeepStrictEqual(enc?.items ?? [], expectedItems)) throw inputsChanged();
      for (const it of enc?.items ?? []) {
        const k = { employeeId: s.employeeId, leaveTypeId: BigInt(it.leaveTypeId), year: it.year };
        const balance = await lockBalance(tx, k);
        if (r2(balance.available) !== it.days) throw inputsChanged();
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
