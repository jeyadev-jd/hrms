import { expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { lopDays } from '../src/modules/payroll/payroll.service';

// NK-2 / FR-PAY-005: a locked attendance summary can predate leave approval.
it.each([
  ['half_day', true, true, 'approved', 0],
  ['absent', true, false, 'approved', 0],
  ['absent', true, true, 'approved', 0.5],
  ['missing', true, false, 'approved', 0],
  ['half_day', true, true, 'cancel_requested', 0],
  ['absent', true, false, 'cancelled', 1],
  ['absent', true, false, 'pending', 1],
  ['half_day', false, true, 'approved', 0.5],
  ['absent', false, false, 'approved', 1],
] as const)('NK-2 %s, paid=%s, half=%s, %s => %s LOP days', async (status, isPaid, isHalfDay, leaveStatus, expected) => {
  const rollback = new Error('roll back NK-2 fixtures');
  await prisma.$transaction(async tx => {
    const { id: employeeId } = await tx.employee.findFirstOrThrow({ where: { deletedAt: null } });
    const type = await tx.leaveType.findFirstOrThrow({ where: { isPaid } });
    const date = '2024-03-13'; // Wednesday, outside the seeded attendance range
    const day = new Date(date);
    if (status !== 'missing') {
      await tx.attendanceDay.create({ data: { employeeId, date: day, status, isLocked: true } });
    }
    await tx.leaveRequest.create({ data: {
      employeeId, leaveTypeId: type.id, startDate: day, endDate: day, status: leaveStatus,
      isHalfDay, totalDays: isHalfDay ? 0.5 : 1, reason: 'NK-2 payroll check',
    } });
    expect(await lopDays(tx, employeeId, date, date, true)).toBe(expected);
    if (status !== 'missing') {
      const row = await tx.attendanceDay.findUniqueOrThrow({ where: { employeeId_date: { employeeId, date: day } } });
      expect(row).toMatchObject({ status, isLocked: true });
    }
    throw rollback;
  }).catch(error => { if (error !== rollback) throw error; });
});
