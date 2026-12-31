import { expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { periodLocked, recomputeDay } from '../src/modules/attendance/attendance.service';
import { defaultEntity, entityIdOf } from '../src/modules/org/entities';

// NK-1 / FR-ATT-010. Check missing days too: existing rows have their own lock.
it.each([25, 0])('matches payroll at cutoff %i in both the service and database', async cutoff => {
  const rollback = new Error('roll back NK-1 fixtures');
  await prisma.$transaction(async tx => {
    const employee = await tx.employee.findFirstOrThrow({ where: { deletedAt: null }, include: { location: true } });
    const employeeId = employee.id;
    const legalEntityId = entityIdOf(employee, (await defaultEntity(tx)).id);
    const policy = await tx.setting.findUniqueOrThrow({ where: { key: 'payroll.policy' } });
    await tx.setting.update({ where: { key: policy.key },
      data: { value: { ...(policy.value as object), attendanceCutoffDay: cutoff } } });
    const run = await tx.payrollRun.create({ data: {
      period: new Date('2092-01-01'), legalEntityId, kind: 'regular', status: 'review',
    } });
    // Existing runs lack a snapshot. New runs keep their cutoff after a policy edit.
    expect(await periodLocked(tx, '2092-01-26', employeeId)).toBe(cutoff === 0);
    await tx.payrollRun.update({ where: { id: run.id }, data: { ratesSnapshot: { attendanceCutoffDay: cutoff } } });
    await tx.setting.update({ where: { key: policy.key },
      data: { value: { ...(policy.value as object), attendanceCutoffDay: cutoff ? 0 : 25 } } });
    const dates = ['2091-12-25', '2091-12-26', '2092-01-01', '2092-01-25', '2092-01-26', '2092-02-01'];
    for (const date of dates) {
      const locked = cutoff ? date >= '2091-12-26' && date <= '2092-01-25' : date.startsWith('2092-01');
      expect.soft(await periodLocked(tx, date, employeeId), 'service ' + date).toBe(locked);
      const inserted = await tx.attendanceDay.createMany({ data: [{ employeeId, date: new Date(date) }] });
      expect.soft(inserted.count, 'DB inserts ' + date).toBe(locked ? 0 : 1);
    }
    if (cutoff) {
      const punchedAt = new Date('2092-01-27T06:00:00Z');
      await tx.attendanceEvent.create({ data: { employeeId, punchedAt, type: 'in' } });
      await recomputeDay(tx, employeeId, '2092-01-27');
      const day = await tx.attendanceDay.findUniqueOrThrow({
        where: { employeeId_date: { employeeId, date: new Date('2092-01-27') } },
      });
      expect(day.firstIn).toEqual(punchedAt);
    }
    throw rollback;
  }).catch(error => { if (error !== rollback) throw error; });
});
