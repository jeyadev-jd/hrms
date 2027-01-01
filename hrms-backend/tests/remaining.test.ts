/**
 * Remaining design-change items: FR-APR-005 delegation, S-04 pinned approval steps, N-02 resignation through
 * approvals, N-05 arrears for back-dated revisions, S-06 contract drift check.
 */
import request from 'supertest';
import argon2 from 'argon2';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { prisma as appDb } from '../src/lib/prisma';
import { api, app, futureWeekday, login, PASSWORD, type Session } from './helpers';

const prisma = new PrismaClient();
let emp: Session, emp2: Session, mgr: Session, hr: Session, pay1: Session, pay2: Session;
let cl: string;
const del = (s: Session, url: string) => request(app).delete(`/api/v1${url}`).set('Authorization', `Bearer ${s.token}`).set('X-CSRF-Token', s.csrf).set('Cookie', s.cookies);
const employeeOf = async (email: string) => (await prisma.employee.findFirstOrThrow({ where: { user: { email } }, select: { publicId: true, id: true } }));

beforeAll(async () => {
  [emp, emp2, mgr, hr, pay1, pay2] = await Promise.all([
    login('employee@example.com'), login('employee2@example.com'), login('manager@example.com'), login('hr@example.com'),
    login('payroll@example.com'), login('payroll2@example.com'),
  ]);
  cl = (await prisma.leaveType.findUniqueOrThrow({ where: { code: 'CL' } })).publicId;
});

const pendingIds = async (s: Session) => ((await api(s).get('/approvals/pending')).body.items as { id: string }[]).map((x) => x.id);

// JD-8 / FR-NOT-002: both notification channels must see the uncommitted target.
it('describes new leave and its cancellation in the same transaction as each change', async () => {
  const manager = await prisma.user.findUniqueOrThrow({ where: { email: 'manager@example.com' } });
  const day = futureWeekday(52);
  const request = await api(emp).post('/leave-requests', { leaveTypeId: cl, startDate: day, endDate: day, reason: 'Notification test' });
  expect(request.status).toBe(201);
  const leave = await prisma.leaveRequest.findUniqueOrThrow({
    where: { publicId: request.body.id }, include: { employee: { select: { firstName: true, lastName: true } } },
  });
  const name = [leave.employee.firstName, leave.employee.lastName].filter(Boolean).join(' ');
  const checkNotice = async (action: string) => {
    const title = `${name}: CL ${action} ${day} → ${day} (1 d)`;
    const notice = await prisma.notification.findFirstOrThrow({
      where: { userId: manager.id, type: 'approval_pending' }, orderBy: { id: 'desc' },
    });
    expect(notice).toMatchObject({ title, link: '/approvals' });
    const payload = { userId: manager.id.toString(), subject: title, link: '/approvals', type: 'approval_pending' };
    expect(await prisma.job.count({ where: { name: 'email.send', payload: { equals: payload } } })).toBe(1);
    const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { leaveRequestId: leave.id, status: 'pending' } });
    expect((await api(mgr).post(`/approvals/${approval.publicId}/approve`)).status).toBe(200);
  };
  await checkNotice('leave');
  expect((await api(emp).post(`/leave-requests/${leave.publicId}/cancel`, { reason: 'Plans changed' })).status).toBe(200);
  await checkNotice('cancellation');
});

describe('FR-APR-005 delegation and S-04 pinned steps', () => {
  it('a delegate can approve while the delegation is active; revoking ends it', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const to = await employeeOf('employee2@example.com');
    expect((await api(mgr).post('/me/delegations', { toEmployeeId: (await employeeOf('manager@example.com')).publicId, startsOn: today, endsOn: today, reason: 'x' })).status).toBe(422); // self
    const d = await api(mgr).post('/me/delegations', { toEmployeeId: to.publicId, startsOn: today, endsOn: today, reason: 'On leave this week', requestTypes: ['leave'] });
    expect(d.status).toBe(201);
    expect(d.body).toMatchObject({ startsOn: today, endsOn: today, requestTypes: ['leave'], to: { employeeId: to.publicId } });

    const day = futureWeekday(41);
    const lr = await api(emp).post('/leave-requests', { leaveTypeId: cl, startDate: day, endDate: day, reason: 'delegation test' });
    expect(lr.status).toBe(201);
    const ar = await prisma.approvalRequest.findFirstOrThrow({ where: { leaveRequest: { publicId: lr.body.id } } });
    expect(Array.isArray(ar.stepsSnapshot)).toBe(true); // pinned when it started
    expect(await pendingIds(emp2)).toContain(ar.publicId);
    expect(await pendingIds(mgr)).toContain(ar.publicId); // the manager keeps their own right

    expect((await del(mgr, `/me/delegations/${d.body.id}`)).status).toBe(204);
    expect(await pendingIds(emp2)).not.toContain(ar.publicId);
    const list = await api(mgr).get('/me/delegations');
    expect(list.body.items.find((x: { id: string }) => x.id === d.body.id).revokedAt).toBeTruthy(); // kept, not deleted

    // Pinned steps win over the live flow: point level 1 at employee2 on this request only.
    const u2 = await prisma.user.findUniqueOrThrow({ where: { email: 'employee2@example.com' } });
    await prisma.approvalRequest.update({ where: { id: ar.id }, data: { stepsSnapshot: [{ id: null, level: 1, approverRule: 'user', roleId: null, userId: u2.id.toString() }] } });
    expect(await pendingIds(emp2)).toContain(ar.publicId);
    expect(await pendingIds(mgr)).not.toContain(ar.publicId);
    expect((await api(emp2).post(`/approvals/${ar.publicId}/approve`, {})).status).toBe(200);
  });
});

describe('N-02 resignation through approvals', () => {
  // JD-11 / FR-ESS-004: unrelated requests must not starve a later worklist.
  it('pages eligible requests beyond 500, with stable ordering and filtered totals', async () => {
    const r = await api(emp).post('/me/resignation', { lastWorkingDate: futureWeekday(45), reason: 'Queue test' });
    expect(r.status).toBe(201);
    const target = await prisma.approvalRequest.findFirstOrThrow({ where: { separationRequest: { publicId: r.body.id } } });
    const other = await prisma.user.findUniqueOrThrow({ where: { email: 'employee2@example.com' } });
    const createdAt = new Date('2001-01-01');
    const where = { separationRequestId: target.separationRequestId, createdAt };
    try {
      await prisma.approvalRequest.createMany({ data: Array.from({ length: 503 }, (_, i) => ({
        ...where, requesterId: target.requesterId, requestType: 'separation' as const, currentLevel: 1,
        stepsSnapshot: [i < 500 ? { level: 1, approverRule: 'user', userId: String(other.id) } : { level: 1, approverRule: 'manager' }],
      })) });
      const expected = await prisma.approvalRequest.findMany({ where, orderBy: { id: 'asc' }, skip: 500 });
      const url = '/approvals/pending?type=separation&pageSize=2';
      let queries = 0;
      let measuring = true;
      appDb.$on('query', () => { if (measuring) queries++; });
      const first = await api(mgr).get(url);
      measuring = false;
      // Three batches plus auth and titles, independent of the 500 unrelated owners.
      expect(queries).toBeGreaterThan(0);
      expect(queries).toBeLessThan(50);
      expect(first.body).toMatchObject({ page: 1, pageSize: 2, total: 4, types: expect.arrayContaining(['separation']) });
      const second = await api(mgr).get(url + '&page=2');
      expect([...first.body.items, ...second.body.items].map(i => i.id)).toEqual([...expected, target].map(i => i.publicId));
      expect((await api(emp).get(url)).body.total).toBe(0);
      expect((await api(mgr).get('/approvals/pending?pageSize=101')).status).toBe(400);
    } finally {
      await prisma.approvalRequest.updateMany({ where, data: { status: 'cancelled' } });
      await api(hr).post(`/approvals/${target.publicId}/reject`, { comment: 'Queue test finished' });
    }
  });

  // JD-11 / S-04: an assigned vote waits, an outside HR override advances exactly one step.
  it('removes a completed vote from the queue and allows HR to advance a parallel step', async () => {
    const r = await api(emp).post('/me/resignation', { lastWorkingDate: futureWeekday(45), reason: 'Parallel review' });
    expect(r.status).toBe(201);
    const target = await prisma.approvalRequest.findFirstOrThrow({ where: { separationRequest: { publicId: r.body.id } } });
    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'Payroll Officer' } });
    await prisma.approvalRequest.update({ where: { id: target.id }, data: { stepsSnapshot: [
      { level: 1, approverRule: 'role', roleId: String(role.id), requireAll: true },
      { level: 3, approverRule: 'manager' },
    ] } });
    const url = `/approvals/${target.publicId}`;
    expect((await api(pay1).post(url + '/approve')).body).toMatchObject({ status: 'pending', currentLevel: 1 });
    expect(await pendingIds(pay1)).not.toContain(target.publicId);
    expect(await pendingIds(pay2)).toContain(target.publicId);
    expect((await api(pay1).post(url + '/approve')).status).toBe(409);
    expect((await api(hr).post(url + '/approve')).body).toMatchObject({ status: 'pending', currentLevel: 3 });
    expect(await pendingIds(mgr)).toContain(target.publicId);
    expect((await api(mgr).post(url + '/reject', { comment: 'Parallel test finished' })).body.status).toBe('rejected');
  });

  // JD-7 / S-04: edit the real flow, including deletion of the original step rows.
  it('keeps both original levels actionable after a flow edit and routes new requests to the replacement', async () => {
    const flow = () => prisma.approvalFlow.findUniqueOrThrow({ where: { requestType: 'separation' } });
    const submit = async () => {
      const r = await api(emp).post('/me/resignation', { lastWorkingDate: futureWeekday(45), reason: 'Testing a flow revision' });
      expect(r.status).toBe(201);
      return prisma.approvalRequest.findFirstOrThrow({ where: { separationRequest: { publicId: r.body.id } } });
    };
    const old = await submit();
    const replacement = await prisma.user.findUniqueOrThrow({ where: { email: 'employee2@example.com' } });
    const edit = await api(hr).put('/approval-flows/separation', {
      version: (await flow()).version, steps: [{ approverRule: 'user', userId: replacement.publicId }],
    });
    expect(edit.status).toBe(204);
    try {
      expect(await pendingIds(mgr)).toContain(old.publicId);
      expect(await pendingIds(emp2)).not.toContain(old.publicId);
      const url = `/approvals/${old.publicId}`;
      expect((await api(emp2).post(`${url}/approve`)).status).toBe(403);
      const first = await api(mgr).post(`${url}/approve`);
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ status: 'pending', currentLevel: 2 });
      expect((await api(hr).post(`${url}/reject`, { comment: 'Original chain completed' })).body.status).toBe('rejected');
      const saved = await prisma.approvalRequest.findUniqueOrThrow({
        where: { id: old.id }, include: { actions: { orderBy: { level: 'asc' } } },
      });
      expect(saved.stepsSnapshot).toEqual(old.stepsSnapshot);
      expect(saved.actions.map(a => [a.level, a.stepId, a.decision])).toEqual([[1, null, 'approve'], [2, null, 'reject']]);
      const history = await prisma.auditLog.findMany({
        where: { module: 'approval.separation', entityId: old.publicId }, orderBy: { id: 'asc' },
      });
      expect(history.map(a => a.oldValue)).toEqual((old.stepsSnapshot as { id: string; level: number }[]).map(s =>
        ({ status: 'pending', level: s.level, stepId: s.id })));
      const fresh = await submit();
      expect(await pendingIds(mgr)).not.toContain(fresh.publicId);
      expect(await pendingIds(emp2)).toContain(fresh.publicId);
      expect((await api(emp2).post(`/approvals/${fresh.publicId}/reject`, { comment: 'Replacement step' })).status).toBe(200);
    } finally {
      expect((await api(hr).put('/approval-flows/separation', {
        version: (await flow()).version,
        steps: [{ approverRule: 'manager', escalateAfterH: 48 }, { approverRule: 'role', role: 'HR Admin', escalateAfterH: 72 }],
      })).status).toBe(204);
    }
  });

  it('employee resigns, manager then HR approve, the employee goes on notice', async () => {
    const mgrEmp = await employeeOf('manager@example.com');
    const user = await prisma.user.create({ data: { email: 'resigner@example.com', passwordHash: await argon2.hash(PASSWORD, { type: argon2.argon2id }), mustChangePassword: false } });
    const e = await prisma.employee.create({ data: { employeeCode: 'RSG0001', firstName: 'Resi', joiningDate: new Date('2024-01-01'), userId: user.id, managerId: mgrEmp.id } });
    const role = await prisma.role.findUniqueOrThrow({ where: { name: 'Employee' } });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    const me = await login('resigner@example.com');

    const lwd = futureWeekday(30);
    expect((await api(me).post('/me/resignation', { lastWorkingDate: '2020-01-01', reason: 'x' })).status).toBe(400);
    const r = await api(me).post('/me/resignation', { lastWorkingDate: lwd, reason: 'Moving cities' });
    expect(r.status).toBe(201);
    expect((await api(me).post('/me/resignation', { lastWorkingDate: lwd, reason: 'again' })).status).toBe(409);
    const ar = await prisma.approvalRequest.findFirstOrThrow({ where: { separationRequest: { publicId: r.body.id } } });
    expect(ar.requestType).toBe('separation');

    expect((await api(mgr).post(`/approvals/${ar.publicId}/approve`, {})).status).toBe(200);
    // JD-8: the second level receives the same request details.
    expect(await prisma.notification.count({ where: {
      user: { email: 'hr@example.com' }, type: 'approval_pending', title: `Resignation: Resi (RSG0001), last day ${lwd}`,
    } })).toBe(1);
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: e.id } })).status).toBe('active'); // HR level still to come
    const hrList = await api(hr).get('/separation-requests?status=pending');
    expect(hrList.body.items.map((x: { id: string }) => x.id)).toContain(r.body.id);
    expect((await api(hr).post(`/approvals/${ar.publicId}/approve`, {})).status).toBe(200);

    const after = await prisma.employee.findUniqueOrThrow({ where: { id: e.id } });
    expect(after.status).toBe('on_notice');
    expect(after.lastWorkingDate!.toISOString().slice(0, 10)).toBe(lwd);
    expect((await api(me).get('/me/resignation')).body.items[0].status).toBe('approved');
    expect((await del(me, `/me/resignation/${r.body.id}`)).status).toBe(409); // decided
  });

  it('a pending resignation can be withdrawn', async () => {
    const r = await api(emp2).post('/me/resignation', { lastWorkingDate: futureWeekday(60), reason: 'Trying it out' });
    expect(r.status).toBe(201);
    expect((await del(emp2, `/me/resignation/${r.body.id}`)).status).toBe(204);
    expect((await prisma.approvalRequest.findFirstOrThrow({ where: { separationRequest: { publicId: r.body.id } } })).status).toBe('cancelled');
    expect((await api(emp).get('/separation-requests')).status).toBe(403);
  });
});

// JD-6 / FR-PAY-002: revisions in an open month affect only their own dates.
describe('effective-dated salary in a payroll run', () => {
  it('clips rates to employment and allocates full and half days of loss to the correct rate', async () => {
    const { prorateSalary } = await import('../src/modules/payroll/proration');
    const { revisionFactor } = await import('../src/modules/payroll/arrears');
    const { salaryFactor } = await import('../src/packs/engine');
    const rate = (start: string, end: string, monthly: number) => ({
      publicId: start, effectiveFrom: new Date(start), effectiveTo: new Date(end),
      lines: [{ code: 'BASIC', name: 'Basic', monthly, isTaxable: true, sortOrder: 1, classes: [] }],
    });
    const rates = [rate('2027-04-01', '2027-04-15', 30000), rate('2027-04-16', '2027-04-25', 45000), rate('2027-04-26', '2027-04-30', 60000)];
    const window = { from: '2027-04-11', to: '2027-04-20', unpaid: { '2027-04-12': 1, '2027-04-20': 0.5 } };
    const result = prorateSalary(window, rates);
    expect(result.segments.map(s => s.weight)).toEqual([4, 4.5]);
    for (const basis of ['calendar', 26, 30] as const) {
      const divisor = basis === 'calendar' ? 30 : basis;
      const factor = salaryFactor(30, 10, 1.5, basis);
      expect(result.lines[0].monthly * factor).toBeCloseTo((30000 * 4 + 45000 * 4.5) / divisor);
      const snapshot = { days: { calendar: 30, forSalary: 8.5 }, proration: { ...window, factor } };
      expect(revisionFactor(snapshot, new Date('2027-04-01'), new Date('2027-04-16'))).toBeCloseTo(4.5 / divisor);
    }
    // An undated override is already reflected in the monthly factor.
    expect(prorateSalary({ from: window.from, to: window.to }, rates).lines[0].monthly).toBe(37500);
    expect(prorateSalary({ from: '2027-04-16', to: '2027-04-16', unpaid: { '2027-04-16': 1 } }, rates).lines[0].monthly).toBe(0);
  });

  it('weights each component, rejects an outdated review and applies the bonus once', async () => {
    const ent = await api(hr).post('/legal-entities', { code: 'AE-JD6', name: 'Revision Test LLC', pack: 'AE', registrations: { molEstablishmentId: '1000000000006', bankRoutingCode: '803320101' } });
    expect(ent.status).toBe(201);
    const entity = await prisma.legalEntity.findUniqueOrThrow({ where: { publicId: ent.body.id } });
    const e = await prisma.employee.create({ data: {
      employeeCode: 'JD60001', firstName: 'Demo', nationality: 'IN', joiningDate: new Date('2027-04-01'), legalEntityId: entity.id,
    } });
    await prisma.salaryComponent.create({ data: { code: 'JD6REC', name: 'Monthly recovery', kind: 'deduction' } });
    const revise = async (day: string, basic: number, code: string, monthly: number) => {
      const r = await api(pay1).post(`/employees/${e.publicId}/salary-structures`, {
        effectiveFrom: `2027-04-${day}`, ctcAnnual: basic * 12, pfApplicable: false, esiApplicable: false, ptApplicable: false,
        lines: [{ code: 'BASIC', monthly: basic }, { code, monthly }],
      });
      expect(r.status).toBe(201);
      expect(r.body.arrears).toEqual([]);
      return r.body.id;
    };
    const first = await revise('01', 30000, 'HRA', 3000);
    const second = await revise('11', 36000, 'JD6REC', 600);
    const extra = await api(pay1).post('/payroll/adjustments', { employeeId: e.publicId, period: '2027-04', kind: 'earning', code: 'BONUS', label: 'Bonus', amount: 300, reason: 'One-time award' });
    expect(extra.status).toBe(201);
    const run = await api(pay1).post('/payroll-runs', { period: '2027-04', legalEntityId: ent.body.id });
    expect(run.status).toBe(201);
    const url = `/payroll-runs/${run.body.id}`;
    expect((await api(pay1).post(`${url}/process`)).body).toMatchObject({ gross: 35300, deductions: 400 });
    const third = await revise('21', 42000, 'JD6REC', 900);
    expect((await api(pay2).post(`${url}/finalise`)).body.code).toBe('PAYROLL_INPUTS_CHANGED');
    expect((await api(pay1).post(`${url}/process`)).body).toMatchObject({ gross: 37300, deductions: 500, net: 36800 });
    const slip = await prisma.payslip.findFirstOrThrow({ where: { employeeId: e.id }, include: { lines: true } });
    expect(slip.lines.map(l => [l.componentCode, Number(l.amount)])).toEqual(expect.arrayContaining([
      ['BASIC', 36000], ['HRA', 1000], ['JD6REC', 500], ['BONUS', 300],
    ]));
    expect(slip.snapshot).toMatchObject({ structureId: third, salarySegments: [
      { structureId: first, from: '2027-04-01', to: '2027-04-10' },
      { structureId: second, from: '2027-04-11', to: '2027-04-20' },
      { structureId: third, from: '2027-04-21', to: '2027-04-30' },
    ] });
    expect((await api(pay2).post(`${url}/finalise`)).status).toBe(204);
    const report = await api(hr).get(`/reports/payroll?period=2027-04&legalEntityId=${ent.body.id}`);
    expect(report.status).toBe(200);
    expect(report.body.items).toEqual([expect.objectContaining({ employees: 1, gross: 37300, deductions: 500, net: 36800 })]);
  });
});

describe('N-05 arrears for a back-dated revision', () => {
  it('JD-4: keeps the paid fixed fraction and clips revisions to employment', async () => {
    const { revisionFactor } = await import('../src/modules/payroll/arrears');
    const month = new Date('2026-11-01');
    const snap = { days: { calendar: 30, forSalary: 12 }, proration: { from: '2026-11-11', to: '2026-11-23', factor: 12 / 26 } };
    expect(revisionFactor(snap, month, month)).toBeCloseTo(12 / 26);
    expect(revisionFactor(snap, month, new Date('2026-11-18'))).toBeCloseTo(12 / 26 * 6 / 13);
    expect(revisionFactor(snap, month, new Date('2026-11-24'))).toBe(0);
    expect(revisionFactor({ days: snap.days }, month, month)).toBeCloseTo(12 / 30);
  });
  it('a revision dated inside a finalised month pays the difference in the next open month', async () => {
    const ent = await api(hr).post('/legal-entities', { code: 'AE-ARR', name: 'Arrears Test LLC', pack: 'AE', registrations: { molEstablishmentId: '1000000000002', bankRoutingCode: '803320101' } });
    expect(ent.status).toBe(201);
    const loc = await api(hr).post('/locations', { name: 'Arrears Office', state: 'Dubai', timeZone: 'Asia/Dubai', legalEntityId: ent.body.id });
    const e = await prisma.employee.create({ data: {
      employeeCode: 'ARR0001', firstName: 'Arun', joiningDate: new Date('2024-01-01'), nationality: 'IN',
      locationId: (await prisma.location.findUniqueOrThrow({ where: { publicId: loc.body.id } })).id,
      statutoryIds: { molPersonId: '10000000000002', agentRoutingCode: '803320101' },
    } });
    const comp = async (code: string) => (await prisma.salaryComponent.findUniqueOrThrow({ where: { code } })).id;
    await prisma.salaryStructure.create({ data: { employeeId: e.id, effectiveFrom: new Date('2024-01-01'), ctcAnnual: 180000, pfApplicable: false, esiApplicable: false, ptApplicable: false,
      lines: { create: [{ componentId: await comp('BASIC'), monthlyAmount: 10000 }, { componentId: await comp('HRA'), monthlyAmount: 5000 }] } } });

    const run = await api(pay1).post('/payroll-runs', { period: '2026-11', legalEntityId: ent.body.id });
    expect(run.status).toBe(201);
    expect((await api(pay1).post(`/payroll-runs/${run.body.id}/process`)).status).toBe(200);
    // No attendance in this test entity: the reviewer sets loss of pay to zero, then re-processes.
    expect((await api(pay1).put(`/payroll-runs/${run.body.id}/lop`, { employeeId: e.publicId, lopDays: 0, reason: 'full month worked' })).status).toBeLessThan(300);
    expect((await api(pay1).post(`/payroll-runs/${run.body.id}/process`)).status).toBe(200);
    expect((await api(pay2).post(`/payroll-runs/${run.body.id}/finalise`, {})).status).toBe(204);

    // Raise BASIC by 2000 from 16 Nov: half of November (15 of 30 days) is owed = 1000.
    const rev = await api(pay1).post(`/employees/${e.publicId}/salary-structures`, {
      effectiveFrom: '2026-11-16', ctcAnnual: 204000, pfApplicable: false, esiApplicable: false, ptApplicable: false,
      lines: [{ code: 'BASIC', monthly: 12000 }, { code: 'HRA', monthly: 5000 }],
    });
    expect(rev.status).toBe(201);
    expect(rev.body.arrears).toEqual([expect.objectContaining({ month: '2026-11', amount: 1000 })]);
    const adj = await prisma.payrollAdjustment.findFirstOrThrow({ where: { employeeId: e.id, code: 'ARREARS' } });
    expect(adj).toMatchObject({ kind: 'earning', isTaxable: true });
    expect(Number(adj.amount)).toBe(1000);
    // N-05: this entity has only November 2026 closed. Payout starts in the current UTC month.
    const currentMonth = new Date().toISOString().slice(0, 7);
    expect(adj.period.toISOString().slice(0, 7)).toBe(currentMonth === '2026-11' ? '2026-12' : currentMonth);

    // JD-4: a second revision adds a deduction for 10 days without repeating the raise.
    await prisma.salaryComponent.create({ data: { code: 'JD4REC', name: 'Salary recovery', kind: 'deduction' } });
    const recovery = await api(pay1).post(`/employees/${e.publicId}/salary-structures`, {
      effectiveFrom: '2026-11-21', ctcAnnual: 204000, pfApplicable: false, esiApplicable: false, ptApplicable: false,
      lines: [{ code: 'BASIC', monthly: 12000 }, { code: 'HRA', monthly: 5000 }, { code: 'JD4REC', monthly: 900 }],
    });
    expect(recovery.status).toBe(201);
    expect(recovery.body.arrears).toEqual([expect.objectContaining({ month: '2026-11', amount: -300 })]);
    const deduction = await prisma.payrollAdjustment.findUniqueOrThrow({ where: { publicId: recovery.body.arrears[0].id } });
    expect(deduction.kind).toBe('deduction');
    expect(Number(deduction.amount)).toBe(300);
    const preview = await api(pay1).get(`/salary-structures/${recovery.body.id}/preview`);
    expect(preview.body.gross).toBe(17000);
    expect(preview.body.lines).toContainEqual(expect.objectContaining({ code: 'JD4REC', kind: 'deduction', amount: 900 }));
  });
});

describe('S-06 contract drift check', () => {
  it('flags removed operations, lost response fields and new required inputs; allows additions', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'drift-'));
    const op = (fields: string[], required: string[] = []) => ({
      responses: { 200: { content: { 'application/json': { schema: { properties: Object.fromEntries(fields.map((f) => [f, {}])) } } } } },
      requestBody: { content: { 'application/json': { schema: { required } } } },
    });
    const base = { paths: { '/a': { get: op(['id', 'name']) }, '/b': { post: op(['id']) } } };
    const ok = { paths: { '/a': { get: op(['id', 'name', 'extra']) }, '/b': { post: op(['id']) }, '/c': { get: op(['x']) } } };
    const bad = { paths: { '/a': { get: op(['id']) }, '/b': { post: op(['id'], ['must']) } } };
    for (const [n, d] of Object.entries({ base, ok, bad })) writeFileSync(path.join(dir, `${n}.json`), JSON.stringify(d));
    const script = path.join(__dirname, '../../docs/source/contract_drift.py');
    const python = process.platform === 'win32' ? 'python' : 'python3';
    const run = (b: string) => { try { execFileSync(python, [script, path.join(dir, 'base.json'), path.join(dir, `${b}.json`)], { stdio: 'pipe' }); return 0; } catch (e) { return (e as { status: number }).status; } };
    expect(run('ok')).toBe(0);
    expect(run('bad')).toBe(1);
  });
});
