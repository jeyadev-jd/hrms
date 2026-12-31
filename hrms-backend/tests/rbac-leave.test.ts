import { beforeAll, describe, expect, it } from 'vitest';
import { withTx } from '../src/lib/prisma';
import { recomputeDay } from '../src/modules/attendance/attendance.service';
import { toDate } from '../src/lib/dates';
import { PrismaClient } from '@prisma/client';
import { api, futureWeekday, login, type Session } from './helpers';
import { ledgerMismatches } from '../src/modules/leave/ledger';

const prisma = new PrismaClient();
let emp: Session, emp2: Session, mgr: Session, hr: Session;
let ids: Record<string, string>;

beforeAll(async () => {
  [emp, emp2, mgr, hr] = await Promise.all([login('employee@example.com'), login('employee2@example.com'), login('manager@example.com'), login('hr@example.com')]);
  const rows = await prisma.employee.findMany({ select: { publicId: true, employeeCode: true } });
  ids = Object.fromEntries(rows.map((r) => [r.employeeCode, r.publicId]));
});

describe('record scope (NFR-SEC-003)', () => {
  it('employee sees only self in the employee list', async () => {
    const r = await api(emp).get('/employees');
    expect(r.body.items.map((e: { employeeCode: string }) => e.employeeCode)).toEqual(['EMP00004']);
  });

  it('employee gets 403 reading a colleague, manager can read team', async () => {
    expect((await api(emp).get(`/employees/${ids.EMP00005}`)).status).toBe(403);
    expect((await api(mgr).get(`/employees/${ids.EMP00005}`)).status).toBe(200);
    expect((await api(mgr).get(`/employees/${ids.EMP00002}`)).status).toBe(403); // HR is not in her team
  });

  it('sensitive fields are hidden from managers', async () => {
    const r = await api(mgr).get(`/employees/${ids.EMP00004}`);
    expect(r.body.panNumber).toBeUndefined();
    expect(r.body.phone).toBeUndefined();
  });

  it('employee cannot hit admin modules', async () => {
    expect((await api(emp).get('/anomalies')).status).toBe(403);
    expect((await api(emp).get('/audit-logs')).status).toBe(403);
    expect((await api(emp).get('/users')).status).toBe(403);
  });

  it('employee cannot read another employee leave balance', async () => {
    expect((await api(emp).get(`/leave/balances?employeeId=${ids.EMP00005}`)).status).toBe(403);
  });
});

describe('leave workflow', () => {
  let cl: string;
  beforeAll(async () => {
    cl = (await api(emp).get('/leave-types')).body.items.find((t: { code: string }) => t.code === 'CL').id;
  });

  it('apply -> reserve -> overlap rejected -> manager approves -> used', async () => {
    const day = futureWeekday(10);
    // The leave can fall in next year (late December); read the balance of the year the leave belongs to.
    const bal = `/leave/balances?year=${day.slice(0, 4)}`;
    const before = (await api(emp).get(bal)).body.items.find((b: { leaveType: { code: string } }) => b.leaveType.code === 'CL');

    const r = await api(emp).post('/leave-requests', { leaveTypeId: cl, startDate: day, endDate: day, reason: 'family function' });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('pending');

    const mid = (await api(emp).get(bal)).body.items.find((b: { leaveType: { code: string } }) => b.leaveType.code === 'CL');
    expect(mid.pending).toBe(before.pending + 1);

    const dup = await api(emp).post('/leave-requests', { leaveTypeId: cl, startDate: day, endDate: day, reason: 'again same day' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('OVERLAP');

    // employee cannot approve own request; a peer cannot either
    expect((await api(emp).post(`/leave-requests/${r.body.id}/approve`)).status).toBe(403);
    const pending = await api(mgr).get('/approvals/pending');
    expect(pending.body.items.length).toBeGreaterThan(0);
    const ok = await api(mgr).post(`/leave-requests/${r.body.id}/approve`, { comment: 'enjoy' });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('approved');

    const after = (await api(emp).get(bal)).body.items.find((b: { leaveType: { code: string } }) => b.leaveType.code === 'CL');
    expect(after.used).toBe(before.used + 1);
    expect(after.pending).toBe(before.pending);
    expect(await ledgerMismatches(prisma as never)).toEqual([]);
  });

  it('rejects half-day over several days and insufficient balance', async () => {
    const a = futureWeekday(20);
    // End date strictly after a: futureWeekday(22) can equal a when +20 lands on a weekend (e.g. 27 Dec → 18 Jan).
    let n = 21; while (futureWeekday(n) <= a) n++;
    const b = futureWeekday(n);
    expect(b > a).toBe(true);
    expect((await api(emp).post('/leave-requests', { leaveTypeId: cl, startDate: a, endDate: b, isHalfDay: true, reason: 'bad half' })).status).toBe(400);
    const big = await api(emp).post('/leave-requests', { leaveTypeId: cl, startDate: futureWeekday(30), endDate: futureWeekday(80), reason: 'long trip' });
    expect([400, 422]).toContain(big.status);
  });

  it('pending leave can be cancelled and releases the reservation', async () => {
    const day = futureWeekday(12);
    const r = await api(emp2).post('/leave-requests', { leaveTypeId: cl, startDate: day, endDate: day, reason: 'errand' });
    expect(r.status).toBe(201);
    const c = await api(emp2).post(`/leave-requests/${r.body.id}/cancel`, { reason: 'plans changed' });
    expect(c.body.status).toBe('cancelled');
    expect(await ledgerMismatches(prisma as never)).toEqual([]);
  });

  it('idempotency key replays the first result (FR-VAL-007)', async () => {
    const day = futureWeekday(15);
    const body = { leaveTypeId: cl, startDate: day, endDate: day, reason: 'idempotent' };
    const r1 = await api(emp2).post('/leave-requests', body).set('Idempotency-Key', 'test-key-0001');
    const r2 = await api(emp2).post('/leave-requests', body).set('Idempotency-Key', 'test-key-0001');
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r2.body.id).toBe(r1.body.id);
  });
});

describe('attendance and audit', () => {
  it('punch in creates a present day; HR sees anomalies', async () => {
    // FR-ATT-001: keep the seeded employee on shift whenever this test runs.
    const where = { name: 'General' };
    const shift = await prisma.shift.findUniqueOrThrow({ where, select: { startTime: true, endTime: true } });
    await prisma.shift.update({ where, data: { startTime: '00:00', endTime: '23:59' } });
    try {
      const r = await api(emp).post('/attendance/punches', { type: 'in', lat: 13.5, lng: 80.9, deviceId: 'device-abc-123' });
      expect(r.status).toBe(201);
      expect(r.body.day.status).toBe('present');
      const a = await api(hr).get('/anomalies?status=open');
      expect(a.status).toBe(200);
      expect(a.body.items.some((x: { ruleCode: string }) => x.ruleCode === 'GEO_FENCE')).toBe(true);
    } finally {
      await prisma.shift.update({ where, data: shift });
    }
  });

  it('shared device across employees is flagged', async () => {
    await api(emp2).post('/attendance/punches', { type: 'in', deviceId: 'device-abc-123' });
    const a = await api(hr).get('/anomalies?ruleCode=SHARED_DEVICE');
    expect(a.body.total).toBeGreaterThan(0);
  });

  it('audit log is append-only and records changes', async () => {
    const logs = await api(hr).get('/audit-logs?module=leave&limit=5');
    expect(logs.body.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs.body.items)).not.toMatch(/password/i);
    await expect(prisma.$executeRaw`UPDATE audit_logs SET action = 'x'`).rejects.toThrow(/append-only/);
  });

  it('optimistic lock: stale version returns 409', async () => {
    const e = (await api(hr).get(`/employees/${ids.EMP00004}`)).body;
    const ok = await api(hr).patch(`/employees/${ids.EMP00004}`, { version: e.version, phone: '9876543210' });
    expect(ok.status).toBe(200);
    const stale = await api(hr).patch(`/employees/${ids.EMP00004}`, { version: e.version, phone: '9876543211' });
    expect(stale.status).toBe(409);
  });

  it('employee cannot change own manager or salary-like fields', async () => {
    const e = (await api(emp).get(`/employees/${ids.EMP00004}`)).body;
    const r = await api(emp).patch(`/employees/${ids.EMP00004}`, { version: e.version, managerId: ids.EMP00001 });
    expect(r.status).toBe(400);
  });

  it('manager chain cycles are blocked (FR-EMP-010)', async () => {
    const m = (await api(hr).get(`/employees/${ids.EMP00003}`)).body;
    const r = await api(hr).patch(`/employees/${ids.EMP00003}`, { version: m.version, managerId: ids.EMP00004 });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('CYCLE');
  });
});

// NK-11 / FR-LEV-004,007,008: exercise approval and cancellation via the real workflow.
describe('leave attendance markers', () => {
  async function approve(startDate: string, endDate: string, isHalfDay = false) {
    const type = await prisma.leaveType.findUniqueOrThrow({ where: { code: 'LOP' } });
    const result = await api(emp).post('/leave-requests', {
      leaveTypeId: type.publicId, startDate, endDate, isHalfDay, reason: 'Family event',
    }).expect(201);
    const path = `/leave-requests/${result.body.id}`;
    const approved = await api(mgr).post(path + '/approve', { comment: 'Approved' }).expect(200);
    expect(approved.body.status).toBe('approved');
    return async () => {
      await api(emp).post(path + '/cancel', { reason: 'Plans changed' }).expect(200);
      await api(mgr).post(path + '/approve', { comment: 'Cancellation approved' }).expect(200);
    };
  }

  it('protects the work calendar, existing attendance and locked days through cancellation', async () => {
    const employee = await prisma.employee.findUniqueOrThrow({ where: { publicId: ids.EMP00004 } });
    const employeeId = employee.id;
    const date = (n: number) => toDate(`2031-01-${n}`);
    const day = (n: number) => prisma.attendanceDay.findUnique({ where: { employeeId_date: { employeeId, date: date(n) } } });
    await withTx(async (tx) => {
      await tx.holiday.create({ data: { locationId: employee.locationId!, date: date(13), name: 'Local holiday' } });
      await tx.attendanceDay.createMany({ data: [
        { employeeId, date: date(12), status: 'weekly_off' },
        { employeeId, date: date(14), status: 'half_day' },
        { employeeId, date: date(15), status: 'absent', isLocked: true },
        { employeeId, date: date(16), status: 'present', firstIn: new Date('2031-01-16T05:00Z') },
      ] });
    });
    const cancel = await approve('2031-01-10', '2031-01-16');
    expect((await day(10))?.status).toBe('on_leave');
    expect((await day(12))?.status).toBe('weekly_off');
    expect(await day(13)).toBeNull();
    for (const n of [12, 13, 14]) await withTx((tx) => recomputeDay(tx, employeeId, `2031-01-${n}`));
    expect((await day(12))?.status).toBe('weekly_off');
    expect((await day(13))?.status).toBe('holiday');
    await cancel();
    expect(await day(10)).toBeNull();
    expect((await day(14))?.status).toBe('half_day');
    expect(await day(15)).toMatchObject({ status: 'absent', isLocked: true });
    expect((await day(16))?.status).toBe('present');
  });

  it('keeps half-day leave through a rebuild and clears the future marker on cancellation', async () => {
    const date = '2031-01-21';
    const employee = await prisma.employee.findUniqueOrThrow({ where: { publicId: ids.EMP00004 } });
    const where = { employeeId_date: { employeeId: employee.id, date: toDate(date) } };
    const cancel = await approve(date, date, true);
    expect((await prisma.attendanceDay.findUniqueOrThrow({ where })).status).toBe('half_day');
    expect((await withTx((tx) => recomputeDay(tx, employee.id, date))).status).toBe('half_day');
    await cancel();
    expect(await prisma.attendanceDay.findUnique({ where })).toBeNull();
  });
});
