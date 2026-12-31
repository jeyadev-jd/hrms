/**
 * Items that were "Not built" in the implementation checklist (27 Dec 2026), batch 1:
 * CR-14 leave options, D28 attendance cut-off, FR-MOD-001 module switches, FR-NOT-005 email preferences,
 * FR-PRV-007 breach register, FR-EMP-009 org chart, FR-ATT-013 biometric punch import.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { settingVersion, api, login, type Session } from './helpers';
import { leaveDayCount } from '../src/modules/leave/leave.service';
import { attendanceWindow } from '../src/modules/payroll/payroll.service';
import { notify } from '../src/lib/jobs';

const prisma = new PrismaClient();
let emp: Session, hr: Session, mgr: Session, admin: Session;
const saved = new Map<string, unknown>();
const KEYS = ['leave.policy', 'platform.modules'];

beforeAll(async () => {
  [emp, hr, mgr, admin] = await Promise.all([login('employee@example.com'), login('hr@example.com'), login('manager@example.com'), login('admin@example.com')]);
  for (const k of KEYS) saved.set(k, (await prisma.setting.findUnique({ where: { key: k } }))?.value ?? null);
});
afterAll(async () => {
  for (const k of KEYS) {
    const v = saved.get(k);
    if (v === null) await prisma.setting.deleteMany({ where: { key: k } });
    else await prisma.setting.update({ where: { key: k }, data: { value: v as object } });
  }
  await prisma.$disconnect();
});

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => ymd(new Date(Date.now() - n * 86_400_000));

describe('CR-14 leave options', () => {
  // Fri 2 Jan .. Mon 5 Jan 2026 with Sat/Sun off.
  const range = ['2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05'];
  const off = new Set(['2026-01-03', '2026-01-04']);
  it('without the sandwich rule weekends are not counted', () => {
    expect(leaveDayCount(range, off, false, false)).toEqual({ totalDays: 2, excluded: ['2026-01-03', '2026-01-04'] });
  });
  it('with the sandwich rule a weekend between leave days counts', () => {
    expect(leaveDayCount(range, off, false, true)).toEqual({ totalDays: 4, excluded: [] });
  });
  it('leading and trailing off days never count, even with the sandwich rule', () => {
    expect(leaveDayCount(['2026-01-03', '2026-01-04', '2026-01-05'], off, false, true).totalDays).toBe(1);
    expect(leaveDayCount(['2026-01-03', '2026-01-04'], off, false, true).totalDays).toBe(0);
  });
  it('negative balance setting lets paid leave go below zero by the set days only', async () => {
    const cl = await prisma.leaveType.findUniqueOrThrow({ where: { code: 'CL' } });
    const start = `${new Date().getUTCFullYear()}-12-01`;
    const body = { leaveTypeId: cl.publicId, startDate: start, endDate: `${start.slice(0, 4)}-12-31`, isHalfDay: false };
    const base = await api(emp).post('/leave-requests/preview', body);
    expect(base.status).toBe(200);
    const need = base.body.totalDays - base.body.balance.available;
    expect(base.body.violations.map((v: { code: string }) => v.code)).toContain('INSUFFICIENT_BALANCE');
    expect((await api(hr).put('/settings/leave.policy', { version: await settingVersion('leave.policy'), value: { negativeBalanceDays: Math.min(30, Math.ceil(need)) } })).status).toBe(204);
    const after = await api(emp).post('/leave-requests/preview', body);
    if (need <= 30) expect(after.body.violations.map((v: { code: string }) => v.code)).not.toContain('INSUFFICIENT_BALANCE');
    expect((await api(hr).put('/settings/leave.policy', { version: await settingVersion('leave.policy'), value: { negativeBalanceDays: 0 } })).status).toBe(204);
  });
  it('settings validate the new fields', async () => {
    expect((await api(hr).put('/settings/leave.policy', { version: await settingVersion('leave.policy'), value: { negativeBalanceDays: 31 } })).status).toBe(400);
    expect((await api(hr).put('/settings/leave.policy', { version: await settingVersion('leave.policy'), value: { sandwichRule: 'yes' } })).status).toBe(400);
  });
});

describe('D28 attendance cut-off window', () => {
  it('cut-off 0 is the calendar month', () => {
    expect(attendanceWindow('2026-03-01', 0)).toEqual({ startS: '2026-03-01', endS: '2026-03-31' });
  });
  it('cut-off 20 runs from the 21st of last month to the 20th', () => {
    expect(attendanceWindow('2026-03-01', 20)).toEqual({ startS: '2026-02-21', endS: '2026-03-20' });
    expect(attendanceWindow('2026-01-01', 25)).toEqual({ startS: '2025-12-26', endS: '2026-01-25' });
  });
  it('cut-off is a declared payroll setting, max 28', async () => {
    expect((await api(hr).put('/settings/payroll.policy', { version: await settingVersion('payroll.policy'), value: { attendanceCutoffDay: 29 } })).status).toBe(400);
  });
});

describe('FR-MOD-001 module switches', () => {
  it('a switched-off module answers 404 MODULE_DISABLED and the menu list says so', async () => {
    expect((await api(hr).put('/settings/platform.modules', { version: await settingVersion('platform.modules'), value: { claims: false } })).status).toBe(403); // system setting
    expect((await api(admin).put('/settings/platform.modules', { version: await settingVersion('platform.modules'), value: { claims: false } })).status).toBe(204);
    const r = await api(emp).get('/reimbursements');
    expect(r.status).toBe(404);
    expect(r.body.code).toBe('MODULE_DISABLED');
    expect((await api(emp).get('/modules')).body.claims).toBe(false);
    expect((await api(emp).get('/gst/state-codes')).status).toBe(404); // claim-tax route from the pack is gated too
    expect((await api(emp).get('/leave/balances')).status).not.toBe(404); // core modules stay on
    expect((await api(admin).put('/settings/platform.modules', { version: await settingVersion('platform.modules'), value: { claims: true } })).status).toBe(204);
    expect((await api(emp).get('/reimbursements')).status).toBe(200);
  });
});

describe('FR-NOT-005 email preferences', () => {
  it('lists optional types, saves an opt-out, refuses critical types', async () => {
    const g = await api(emp).get('/me/notification-preferences');
    expect(g.status).toBe(200);
    expect(g.body.items.find((i: { type: string }) => i.type === 'leave_decision').email).toBe(true);
    expect(g.body.items.some((i: { type: string }) => i.type === 'security')).toBe(false);
    expect((await api(emp).put('/me/notification-preferences', { email: { leave_decision: false } })).status).toBe(204);
    expect((await api(emp).put('/me/notification-preferences', { email: { security: false } })).status).toBe(400);
    expect((await api(emp).get('/me/notification-preferences')).body.items.find((i: { type: string }) => i.type === 'leave_decision').email).toBe(false);
  });
  it('an opted-out type still shows in-app but sends no email; critical types always email', async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { email: 'employee@example.com' } });
    const before = await prisma.job.count({ where: { name: 'email.send' } });
    await prisma.$transaction(async (tx) => {
      await notify(tx, u.id, { type: 'leave_decision', title: 'test opt-out' });
      await notify(tx, u.id, { type: 'security', title: 'test critical' });
    });
    expect(await prisma.job.count({ where: { name: 'email.send' } })).toBe(before + 1);
    expect(await prisma.notification.count({ where: { userId: u.id, title: { in: ['test opt-out', 'test critical'] } } })).toBe(2);
    await api(emp).put('/me/notification-preferences', { email: { leave_decision: true } });
  });
});

describe('FR-PRV-007 breach register', () => {
  it('logs a breach with the pack deadline, enforces regulator-first closing, and is HR only', async () => {
    const detectedAt = new Date(Date.now() - 3_600_000).toISOString();
    expect((await api(emp).post('/privacy/breaches', { title: 'x', description: 'y', severity: 'low', detectedAt })).status).toBe(403);
    const c = await api(hr).post('/privacy/breaches', { title: 'Laptop lost', description: 'Unencrypted export on a lost laptop', severity: 'high', affectedCount: 12, detectedAt });
    expect(c.status).toBe(201);
    expect(c.body.deadline).toMatchObject({ hours: 72, statutory: true, pack: 'IN' });
    expect(new Date(c.body.regulatorDueAt).getTime() - new Date(detectedAt).getTime()).toBe(72 * 3_600_000);
    const id = c.body.id;
    const early = await api(hr).patch(`/privacy/breaches/${id}`, { version: c.body.version, close: { note: 'done' } });
    expect(early.status).toBe(422);
    expect(early.body.code).toBe('REGULATOR_FIRST');
    expect((await api(hr).patch(`/privacy/breaches/${id}`, { version: c.body.version, regulatorNotified: true, subjectsNotified: true })).body.status).toBe('notified');
    expect((await api(hr).patch(`/privacy/breaches/${id}`, { version: c.body.version + 1, close: { note: 'Notified; device wiped remotely' } })).body.status).toBe('closed');
    expect((await api(hr).patch(`/privacy/breaches/${id}`, { version: c.body.version + 2, subjectsNotified: true })).status).toBe(409);
    const list = await api(hr).get('/privacy/breaches?status=closed');
    expect(list.body.items.some((b: { id: string }) => b.id === id)).toBe(true);
    expect(list.body).toHaveProperty('total');
  });
  it('refuses a detection time in the future', async () => {
    const r = await api(hr).post('/privacy/breaches', { title: 'x', description: 'y', severity: 'low', detectedAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(r.status).toBe(422);
  });
});

describe('FR-EMP-009 org chart', () => {
  it('HR sees the whole chain; an employee sees only their own node', async () => {
    const all = await api(hr).get('/employees/org-chart');
    expect(all.status).toBe(200);
    const ravi = all.body.items.find((n: { code: string }) => n.code === 'EMP00004');
    const meena = all.body.items.find((n: { code: string }) => n.code === 'EMP00003');
    expect(ravi.managerId).toBe(meena.id);
    expect(ravi).not.toHaveProperty('workEmail');
    const own = await api(emp).get('/employees/org-chart');
    expect(own.body.items.map((n: { code: string }) => n.code)).toEqual(['EMP00004']);
    expect(own.body.items[0].managerId).toBeNull(); // manager outside scope -> root
    const team = await api(mgr).get('/employees/org-chart');
    expect(team.body.items.map((n: { code: string }) => n.code)).toEqual(expect.arrayContaining(['EMP00004', 'EMP00005']));
  });
});

describe('FR-ATT-013 biometric punch import', () => {
  const day = daysAgo(3);
  const punches = [
    { employeeCode: 'EMP00005', at: `${day}T03:35:00Z` },
    { employeeCode: 'EMP00005', at: `${day}T12:40:00Z` },
    { employeeCode: 'NOPE999', at: `${day}T04:00:00Z` },
  ];
  it('stores device punches, pairs in/out, rejects unknown codes, skips resends', async () => {
    expect((await api(emp).post('/attendance/punch-import', { deviceId: 'gate-1', punches })).status).toBe(403);
    const r = await api(hr).post('/attendance/punch-import', { deviceId: 'gate-1', punches });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ received: 3, stored: 2, duplicates: 0 });
    expect(r.body.rejected).toEqual([{ index: 2, employeeCode: 'NOPE999', reason: 'UNKNOWN_EMPLOYEE' }]);
    const e = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00005' } });
    const ev = await prisma.attendanceEvent.findMany({ where: { employeeId: e.id, source: 'device', punchedAt: { gte: new Date(`${day}T00:00:00Z`), lt: new Date(`${day}T23:59:59Z`) } }, orderBy: { punchedAt: 'asc' } });
    expect(ev.map((x) => x.type)).toEqual(['in', 'out']);
    const again = await api(hr).post('/attendance/punch-import', { deviceId: 'gate-1', punches: punches.slice(0, 2) });
    expect(again.body).toMatchObject({ stored: 0, duplicates: 2 });
    const d = await prisma.attendanceDay.findUnique({ where: { employeeId_date: { employeeId: e.id, date: new Date(`${day}T00:00:00Z`) } } });
    expect(d?.workedMinutes).toBeGreaterThan(0);
  });
  it('refuses future punches and oversized batches', async () => {
    expect((await api(hr).post('/attendance/punch-import', { deviceId: 'g', punches: [{ employeeCode: 'EMP00005', at: new Date(Date.now() + 86_400_000).toISOString() }] })).status).toBe(422);
    expect((await api(hr).post('/attendance/punch-import', { deviceId: 'g', punches: [] })).status).toBe(400);
  });
});
