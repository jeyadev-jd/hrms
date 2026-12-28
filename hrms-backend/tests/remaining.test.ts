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

describe('N-05 arrears for a back-dated revision', () => {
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
    expect(adj.period.toISOString().slice(0, 7)).toBe('2026-12'); // next open month, never the locked one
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
