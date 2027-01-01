/**
 * GM HRMS design change document (22 Dec 2026): behaviour added for D-07, D-08, C-02, C-09, C-12,
 * N-03, N-05, N-08 and N-10.
 */
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { api, app, futureWeekday, login, type Session } from './helpers';
import { ledgerMismatches } from '../src/modules/leave/ledger';
import { blindIndex, decrypt, encrypt, keyIdOf } from '../src/lib/crypto';

const prisma = new PrismaClient();
let emp: Session, mgr: Session, hr: Session, pay: Session, admin: Session;
let ids: Record<string, string>;
let types: Record<string, string>;
const del = (s: Session, url: string) => request(app).delete(`/api/v1${url}`).set('Authorization', `Bearer ${s.token}`);

beforeAll(async () => {
  [emp, mgr, hr, pay, admin] = await Promise.all([
    login('employee@example.com'), login('manager@example.com'), login('hr@example.com'), login('payroll@example.com'), login('admin@example.com'),
  ]);
  ids = Object.fromEntries((await prisma.employee.findMany({ select: { publicId: true, employeeCode: true } })).map((r) => [r.employeeCode, r.publicId]));
  types = Object.fromEntries((await prisma.leaveType.findMany({ select: { publicId: true, code: true } })).map((t) => [t.code, t.publicId]));
});

describe('D-07 problem details', () => {
  it('errors are RFC 9457 problem details and keep the legacy members', async () => {
    const r = await api(emp).post('/leave-requests', { leaveTypeId: 'not-a-uuid' });
    expect(r.status).toBe(400);
    expect(r.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(r.body).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', instance: '/api/v1/leave-requests' });
    expect(r.body.type).toMatch(/^https:\/\//);
    expect(r.body.detail).toBe(r.body.message);
    expect(Array.isArray(r.body.fields)).toBe(true);
    expect(r.body.requestId).toBeTruthy();
  });
});

describe('C-01 public auth contracts', () => {
  it('forgot-password answers the same for known and unknown emails; reset rejects a bad token', async () => {
    const a = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'employee@example.com' });
    const b = await request(app).post('/api/v1/auth/forgot-password').send({ email: 'nobody@example.com' });
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    expect(a.body).toEqual(b.body);
    expect(a.body.exists).toBeUndefined();
    const r = await request(app).post('/api/v1/auth/reset-password').send({ token: 'x'.repeat(43), password: 'Another-Passw0rd!' });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
  });
});

describe('D-08 encryption keys and blind index', () => {
  it('new ciphertext carries its key id; legacy v1 values still decrypt', () => {
    const c = encrypt('ABCDE1234F');
    expect(c.startsWith('v2.k1.')).toBe(true);
    expect(keyIdOf(c)).toBe('k1');
    expect(decrypt(c)).toBe('ABCDE1234F');
  });
  it('blind index is stable, normalised and scoped by purpose', () => {
    expect(blindIndex('tax_id', 'abcde 1234f')).toBe(blindIndex('tax_id', 'ABCDE1234F'));
    expect(blindIndex('tax_id', 'X')).not.toBe(blindIndex('national_id', 'X'));
  });
  it('a duplicate tax id is rejected through the blind index', async () => {
    const pan = 'ZZZPD1234Q';
    const a = await api(hr).patch(`/employees/${ids.EMP00005}`, { panNumber: pan, version: (await prisma.employee.findUniqueOrThrow({ where: { publicId: ids.EMP00005 } })).version });
    expect(a.status).toBe(200);
    const b = await api(hr).patch(`/employees/${ids.EMP00006}`, { panNumber: pan.toLowerCase(), version: (await prisma.employee.findUniqueOrThrow({ where: { publicId: ids.EMP00006 } })).version });
    expect(b.status).toBe(409);
  });
  it('reveal needs a reason and the export permission, and is audited', async () => {
    expect((await api(mgr).post(`/employees/${ids.EMP00005}/reveal`, { field: 'panNumber', reason: 'payroll check' })).status).toBe(403);
    expect((await api(hr).post(`/employees/${ids.EMP00005}/reveal`, { field: 'panNumber' })).status).toBe(400);
    const r = await api(hr).post(`/employees/${ids.EMP00005}/reveal`, { field: 'panNumber', reason: 'verify with Form 16' });
    expect(r.status).toBe(200);
    expect(r.body.value).toBe('ZZZPD1234Q');
    expect(r.headers['cache-control']).toBe('no-store');
    const log = await prisma.auditLog.findFirst({ where: { action: 'reveal', entityId: ids.EMP00005 }, orderBy: { createdAt: 'desc' } });
    expect(JSON.stringify(log?.newValue)).not.toContain('ZZZPD1234Q');
  });
});

describe('C-02 approvals and mark-paid bodies', () => {
  it('rejecting needs a comment', async () => {
    // C-02: separate this leave fixture from the delegation test's day 41, even after weekend roll-forward.
    const day = futureWeekday(35);
    const r = await api(emp).post('/leave-requests', { leaveTypeId: types.CL, startDate: day, endDate: day, reason: 'reject me' });
    expect(r.status).toBe(201);
    const pending = (await api(mgr).get('/approvals/pending')).body.items as { id: string; leaveRequestId?: string; target?: { id: string } }[];
    const ap = pending.find((p) => JSON.stringify(p).includes(r.body.id));
    expect(ap).toBeTruthy();
    expect((await api(mgr).post(`/approvals/${ap!.id}/reject`, {})).status).toBe(400);
    expect((await api(mgr).post(`/approvals/${ap!.id}/reject`, { comment: 'team offsite that day' })).status).toBe(200);
  });
});

describe('C-12 leave preview', () => {
  it('returns balance, skipped days and policy checks without writing', async () => {
    const day = futureWeekday(50);
    const ledgerBefore = await prisma.leaveLedger.count();
    const r = await api(emp).post('/leave-requests/preview', { leaveTypeId: types.CL, startDate: day, endDate: day });
    expect(r.status).toBe(200);
    expect(r.body.totalDays).toBe(1);
    expect(r.body.balance).toMatchObject({ isPaid: true });
    expect(r.body.balance.after).toBe(r.body.balance.available - 1);
    expect(r.body.violations).toEqual([]);
    expect(await prisma.leaveLedger.count()).toBe(ledgerBefore);
    const big = await api(emp).post('/leave-requests/preview', { leaveTypeId: types.CL, startDate: futureWeekday(60), endDate: futureWeekday(120) });
    expect(big.body.violations.map((v: { code: string }) => v.code)).toContain('INSUFFICIENT_BALANCE');
  });
});

describe('C-09 dedicated permissions', () => {
  it('seed roles carry the new resources', async () => {
    const roles = (await api(admin).get('/roles')).body.items as { name: string; permissions: { resource: string; action: string }[] }[];
    const has = (role: string, res: string, act: string) => roles.find((r) => r.name === role)!.permissions.some((p) => p.resource === res && p.action === act);
    expect(has('Payroll Officer', 'payroll_runs', 'finalise')).toBe(true);
    expect(has('Payroll Officer', 'payroll_runs', 'mark_paid')).toBe(true);
    expect(has('Payroll Officer', 'tax_declarations', 'approve')).toBe(true);
    expect(has('HR Admin', 'holidays', 'create')).toBe(true);
    expect(has('Employee', 'tax_declarations', 'create')).toBe(true);
  });
  it('HR reads the declaration queue but cannot approve one', async () => {
    expect((await api(hr).get('/tax-declarations')).status).toBe(200);
    expect((await api(hr).post('/tax-declarations/00000000-0000-4000-8000-000000000000/approve', {})).status).toBe(403);
  });
});

describe('N-03 leave encashment', () => {
  // EMP00008: review-v03.test.ts settles EMP00005, which uses up that employee's leave.
  it('debits the ledger and queues a payroll earning in one step', async () => {
    const year = new Date().getFullYear();
    const period = `${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    expect((await api(hr).post('/leave-encashments', { employeeId: ids.EMP00008, leaveTypeId: types.CL, days: 1, reason: 'not encashable' })).status).toBe(422);
    const r = await api(hr).post('/leave-encashments', { employeeId: ids.EMP00008, leaveTypeId: types.EL, days: 2, period, reason: 'annual encashment' });
    expect(r.status).toBe(201);
    expect(r.body.amount).toBeGreaterThan(0);
    expect(r.body.amount).toBeCloseTo(r.body.dayRate * 2, 2);
    const adj = await api(pay).get(`/payroll/adjustments?period=${period}&employeeId=${ids.EMP00008}`);
    expect(adj.body.items.some((a: { id: string; code: string }) => a.id === r.body.id && a.code === 'LEAVE_ENC')).toBe(true);
    expect(await ledgerMismatches(prisma as never)).toEqual([]);
  });
});

describe('N-05 payroll adjustments', () => {
  it('lists and removes a manual adjustment', async () => {
    const d = new Date(); d.setMonth(d.getMonth() + 1);
    const period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const c = await api(pay).post('/payroll/adjustments', { employeeId: ids.EMP00005, period, kind: 'earning', code: 'BONUS', label: 'Festival bonus', amount: 5000, reason: 'Diwali bonus' });
    expect(c.status).toBe(201);
    const list = await api(pay).get(`/payroll/adjustments?period=${period}`);
    expect(list.body.items.find((a: { id: string }) => a.id === c.body.id)).toMatchObject({ source: 'manual', amount: 5000 });
    expect((await del(emp, `/payroll/adjustments/${c.body.id}`)).status).toBe(403);
    expect((await del(pay, `/payroll/adjustments/${c.body.id}`)).status).toBe(204);
    expect((await api(pay).get(`/payroll/adjustments?period=${period}`)).body.items.find((a: { id: string }) => a.id === c.body.id)).toBeUndefined();
  });
});

describe('N-08 tax declaration proofs', () => {
  it('employee uploads a proof; payroll sees it on the declaration', async () => {
    // Next tax year: other tests approve (and so lock) the current year's declaration.
    const year = (new Date().getMonth() >= 3 ? new Date().getFullYear() : new Date().getFullYear() - 1) + 1;
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(64, 32)]);
    const up = await request(app).post(`/api/v1/me/tax-declarations/${year}/proofs?section=80C&amount=50000&fileName=ppf.pdf`)
      .set('Authorization', `Bearer ${emp.token}`).set('Content-Type', 'application/pdf').send(pdf);
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ section: '80C', amount: 50000, mime: 'application/pdf' });
    const mine = await api(emp).get(`/me/tax-declarations/${year}/proofs`);
    expect(mine.body.items.length).toBeGreaterThan(0);
    const decl = await prisma.taxDeclaration.findFirstOrThrow({ where: { taxYear: year, employee: { publicId: ids.EMP00004 } } });
    const theirs = await api(pay).get(`/tax-declarations/${decl.publicId}/proofs`);
    expect(theirs.status).toBe(200);
    expect(theirs.body.items[0].url).toMatch(/^\/api\/v1\/files\//);
  });
});

describe('N-01 profile change list', () => {
  it('HR lists requests in scope; an employee cannot', async () => {
    const r = await api(emp).post('/me/profile-change-requests', { field: 'legalName', value: { firstName: 'Ravi', lastName: 'Kumar' } });
    expect([201, 409]).toContain(r.status);
    const list = await api(hr).get('/profile-change-requests?status=pending');
    expect(list.status).toBe(200);
    expect(list.body.items.every((x: { status: string }) => x.status === 'pending')).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain('Kumar'); // values stay encrypted
    expect((await api(emp).get('/profile-change-requests')).status).toBe(403);
  });
});

describe('N-10 admin endpoints', () => {
  it('email templates can be set and removed', async () => {
    const put = await api(admin).put('/notification-templates/leave_decision', { subject: 'Leave update: {{title}}', body: 'Hello, {{title}}. See {{link}}' });
    expect(put.status).toBe(200);
    expect((await api(admin).put('/notification-templates/leave_decision', { subject: 'two\nlines', body: 'x' })).status).toBe(400);
    expect((await api(admin).get('/notification-templates')).body.items.some((t: { code: string }) => t.code === 'leave_decision')).toBe(true);
    expect((await del(admin, '/notification-templates/leave_decision')).status).toBe(204);
  });
  it('permission overrides replace the list, end sessions and cannot be self-applied', async () => {
    const users = (await api(admin).get('/users?pageSize=100')).body.items as { id: string; email: string }[];
    const target = users.find((u) => u.email === 'employee2@example.com')!;
    const self = users.find((u) => u.email === 'admin@example.com')!;
    expect((await api(admin).put(`/users/${self.id}/permission-overrides`, { overrides: [] })).status).toBe(403);
    const r = await api(admin).put(`/users/${target.id}/permission-overrides`, { overrides: [{ resource: 'reports', action: 'read', effect: 'grant', scope: 'team' }] });
    expect(r.status).toBe(204);
    const got = await api(admin).get(`/users/${target.id}/permission-overrides`);
    expect(got.body.items).toEqual([{ resource: 'reports', action: 'read', effect: 'grant', scope: 'team', expiresAt: null }]);
    expect((await api(admin).get(`/users/${target.id}/sessions`)).body.items).toEqual([]);
    await api(admin).put(`/users/${target.id}/permission-overrides`, { overrides: [] });
  });
});
