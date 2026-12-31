import { beforeAll, describe, expect, it, vi } from 'vitest';
import { toDate, ymd, zonedInstant } from '../src/lib/dates';
import { recomputeDay } from '../src/modules/attendance/attendance.service';
import { employeeEntityId } from '../src/modules/org/entities';
import { prisma, withTx } from '../src/lib/prisma';
import { api, login, type Session } from './helpers';

const employeeCode = 'EMP00004';
const zone = 'Asia/Kolkata';
let employee: Session;
let hr: Session;
let employeeId: bigint;
let assignment: { id: bigint; shiftId: bigint; effectiveFrom: Date };

const dateAt = (offset: number) => ymd(new Date(assignment.effectiveFrom.getTime() + offset * 86_400_000));
const at = (date: string, time: string) => zonedInstant(date, time, zone);
const dayKey = (date: string) => ({ employeeId_date: { employeeId, date: toDate(date) } });

beforeAll(async () => {
  [employee, hr] = await Promise.all([login('employee@example.com'), login('hr@example.com')]);
  const row = await prisma.employee.findUniqueOrThrow({ where: { employeeCode } });
  employeeId = row.id;
  assignment = await prisma.employeeShift.findFirstOrThrow({ where: { employeeId }, orderBy: { effectiveFrom: 'asc' } });
});

describe('attendance punch dates', () => {
  it('marks an accepted early web check-in Present on the employee’s local date (FR-ATT-001, FR-ATT-006)', async () => {
    const date = dateAt(2);
    const punchedAt = at(date, '03:00');
    vi.setSystemTime(punchedAt);
    try {
      const result = await api(employee).post('/attendance/punches', { type: 'in' });
      expect(result.status).toBe(201);
      expect(result.body.day).toMatchObject({ date, status: 'present', firstIn: punchedAt.toISOString(), lateMinutes: 0 });
    } finally {
      vi.useRealTimers();
    }
    const calendar = await api(employee).get(`/attendance/days?from=${date}&to=${date}`);
    expect(calendar.body.items).toEqual([expect.objectContaining({ date, status: 'present', firstIn: punchedAt.toISOString() })]);
  });

  it('pairs the overnight checkout with its check-in without counting the next shift’s check-in (FR-ATT-002, FR-ATT-003)', async () => {
    const date = dateAt(4);
    const nextDate = dateAt(5);
    const night = await prisma.shift.create({ data: { name: 'Attendance regression night shift', startTime: '22:00', endTime: '06:00', crossesMidnight: true } });
    await prisma.employeeShift.update({ where: { id: assignment.id }, data: { shiftId: night.id } });
    const firstIn = at(date, '16:00');
    const lastOut = at(nextDate, '06:00');
    const nextIn = at(nextDate, '07:00');
    // FR-ATT-006: the next check-in is live at import time.
    vi.setSystemTime(nextIn);
    try {
      const result = await api(hr).post('/attendance/punch-import', {
        deviceId: 'attendance-test',
        punches: [
          { employeeCode, at: firstIn.toISOString(), type: 'in' },
          { employeeCode, at: lastOut.toISOString(), type: 'out' },
          { employeeCode, at: nextIn.toISOString(), type: 'in' },
        ],
      });
      expect(result.body).toMatchObject({ stored: 3, rejected: [] });
      expect(await prisma.attendanceDay.findUniqueOrThrow({ where: dayKey(date) })).toMatchObject({
        status: 'present', firstIn, lastOut, workedMinutes: 840,
      });
      expect(await prisma.attendanceDay.findUniqueOrThrow({ where: dayKey(nextDate) })).toMatchObject({
        status: 'present', firstIn: nextIn, lastOut: null, workedMinutes: 0,
      });
      vi.setSystemTime(at(dateAt(6), '02:00'));
      const rebuild = () => withTx((tx) => recomputeDay(tx, employeeId, nextDate));
      expect((await rebuild()).status).toBe('present');
      vi.setSystemTime(at(dateAt(6), '06:00'));
      expect((await rebuild()).status).not.toBe('present');
    } finally {
      vi.useRealTimers();
      await prisma.employeeShift.update({ where: { id: assignment.id }, data: { shiftId: assignment.shiftId } });
    }
  });

  it('keeps a payroll-locked day unchanged when an early punch arrives (FR-ATT-010)', async () => {
    const date = dateAt(7);
    await prisma.attendanceDay.create({ data: { employeeId, date: toDate(date), status: 'absent' } });
    const lock = await api(hr).post('/attendance/lock', { from: date, to: date });
    expect(lock.body).toMatchObject({ locked: 1 });
    const lockedDay = await prisma.attendanceDay.findUniqueOrThrow({ where: dayKey(date) });

    const punchedAt = at(date, '03:00');
    vi.setSystemTime(punchedAt);
    try {
      const result = await api(employee).post('/attendance/punches', { type: 'in' });
      expect(result.status).toBe(201);
      expect(result.body.day).toMatchObject({ date, status: 'absent', isLocked: true, firstIn: null });
    } finally {
      vi.useRealTimers();
    }
    expect(await prisma.attendanceDay.findUniqueOrThrow({ where: dayKey(date) })).toEqual(lockedDay);

    const device = await api(hr).post('/attendance/punch-import', {
      deviceId: 'attendance-test',
      punches: [{ employeeCode, at: at(date, '04:00').toISOString(), type: 'in' }],
    });
    expect(device.body).toMatchObject({ stored: 0, rejected: [{ employeeCode, reason: 'LOCKED' }] });
  });

  it('credits only completed pairs after a missed checkout (NK-7, FR-ATT-002/005/006)', async () => {
    const offset = [8, 9, 10].find((i) => ![0, 6].includes(toDate(dateAt(i)).getUTCDay()))!;
    const date = dateAt(offset);
    const rebuild = () => withTx((tx) => recomputeDay(tx, employeeId, date));
    const record = (type: 'in' | 'out', time: string) =>
      withTx((tx) => tx.attendanceEvent.create({ data: { employeeId, type, punchedAt: at(date, time) } }));
    try {
      await record('in', '09:30');
      vi.setSystemTime(at(date, '12:00'));
      expect((await rebuild()).status).toBe('present');
      vi.setSystemTime(at(dateAt(offset + 1), '02:00'));
      expect(await rebuild()).toMatchObject({ status: 'absent', workedMinutes: 0 });
      await record('out', '13:30');
      await record('in', '14:00');
      expect(await rebuild()).toMatchObject({ status: 'half_day', workedMinutes: 240 });
      await record('out', '18:30');
      expect(await rebuild()).toMatchObject({ status: 'present', workedMinutes: 450 });
    } finally {
      vi.useRealTimers();
    }
  });
});

// NK-12 / FR-ATT-003,008,010: a correction belongs to the shift start date.
describe('regularisation approval', () => {
  let manager: Session;
  beforeAll(async () => { manager = await login('manager@example.com'); });

  async function requestCorrection(date: string, times: { inTime?: string; outTime?: string }) {
    const result = await api(employee).post('/attendance/regularisations', { date, ...times, reason: 'Missed punch' }).expect(201);
    const row = await prisma.attendanceRegularisation.findUniqueOrThrow({ where: { publicId: result.body.id } });
    const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { regularisationId: row.id } });
    return { row, approval, approve: () => api(manager).post(`/approvals/${approval.publicId}/approve`, { comment: 'Checked' }) };
  }

  async function expectLocked(request: Awaited<ReturnType<typeof requestCorrection>>) {
    const response = await request.approve();
    expect(response.status).toBe(422);
    expect(response.body.code).toBe('LOCKED');
    expect(await prisma.attendanceEvent.count({ where: { deviceHash: `regularisation:${request.row.publicId}` } })).toBe(0);
    expect((await prisma.attendanceRegularisation.findUniqueOrThrow({ where: { id: request.row.id } })).status).toBe('pending');
    expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: request.approval.id } })).status).toBe('pending');
  }

  it('pairs overnight corrections, including out-only requests, and checks the next payroll month', async () => {
    const night = await withTx((tx) => tx.shift.create({ data: { name: 'NK12 overnight', startTime: '22:00', endTime: '06:00', crossesMidnight: true } }));
    const assign = (shiftId: bigint) => withTx((tx) => tx.employeeShift.update({ where: { id: assignment.id }, data: { shiftId } }));
    await assign(night.id);
    try {
      const pair = await requestCorrection(dateAt(11), { inTime: '22:00', outTime: '06:00' });
      expect(pair.row.requestedOut).toEqual(at(dateAt(12), '06:00'));
      await pair.approve().expect(200);
      expect(await prisma.attendanceDay.findUniqueOrThrow({ where: dayKey(dateAt(11)) })).toMatchObject({
        workedMinutes: 480, firstIn: at(dateAt(11), '22:00'), lastOut: at(dateAt(12), '06:00'),
      });
      await withTx((tx) => tx.attendanceEvent.create({ data: { employeeId, type: 'in', punchedAt: at(dateAt(14), '22:00') } }));
      const out = await requestCorrection(dateAt(14), { outTime: '05:30' });
      expect(out.row.requestedOut).toEqual(at(dateAt(15), '05:30'));
      await out.approve().expect(200);
      expect((await prisma.attendanceDay.findUniqueOrThrow({ where: dayKey(dateAt(14)) })).workedMinutes).toBe(450);

      const monthEnd = dateAt(29); // seed assignment starts on 1 April
      const crossing = await requestCorrection(monthEnd, { inTime: '22:00', outTime: '06:00' });
      const legalEntityId = await employeeEntityId(prisma, employeeId);
      await withTx((tx) => tx.payrollRun.create({ data: { period: toDate(dateAt(30)), legalEntityId, status: 'review' } }));
      await expectLocked(crossing);
      await api(employee).post('/attendance/regularisations', { date: monthEnd, outTime: '06:15', reason: 'Missed clock out' }).expect(422);
    } finally {
      await assign(assignment.shiftId);
    }
  });

  it('keeps daytime checkout on the same day and blocks an intervening attendance lock', async () => {
    const date = dateAt(18);
    const correction = await requestCorrection(date, { inTime: '09:30', outTime: '18:30' });
    expect(correction.row.requestedOut).toEqual(at(date, '18:30'));
    await withTx((tx) => tx.attendanceDay.create({ data: { employeeId, date: toDate(date), isLocked: true } }));
    await expectLocked(correction);
    const pending = await requestCorrection(dateAt(65), { inTime: '09:30', outTime: '18:30' });
    const legalEntityId = await employeeEntityId(prisma, employeeId);
    const period = toDate(dateAt(65).slice(0, 7) + '-01');
    await withTx((tx) => tx.payrollRun.create({ data: { period, legalEntityId, status: 'review' } }));
    await expectLocked(pending);
    await api(employee).post('/attendance/regularisations', {
      date: dateAt(19), inTime: '10:00', outTime: '09:00', reason: 'Invalid order',
    }).expect(422);
  });
});
