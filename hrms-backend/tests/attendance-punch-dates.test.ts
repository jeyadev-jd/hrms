import { beforeAll, describe, expect, it, vi } from 'vitest';
import { toDate, ymd, zonedInstant } from '../src/lib/dates';
import { prisma } from '../src/lib/prisma';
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
    } finally {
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
});
