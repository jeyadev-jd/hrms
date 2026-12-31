import argon2 from 'argon2';
import { beforeAll, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { api, futureWeekday, login, PASSWORD, type Session } from './helpers';

let hr: Session;
beforeAll(async () => { hr = await login('hr@example.com'); });

async function employee() {
  const r = await api(hr).post('/employees', { firstName: 'Exit', lastName: 'Fixture', joiningDate: '2024-01-01' })
    .set('Idempotency-Key', crypto.randomUUID());
  expect(r.status).toBe(201);
  return prisma.employee.findUniqueOrThrow({ where: { publicId: r.body.id } });
}

const exit = (id: string, status: string) => api(hr).post(`/employees/${id}/separation`, {
  status, lastWorkingDate: futureWeekday(20), reason: 'Test exit',
});

// FR-EMP-002, FR-ORG-001
it('rejects self references and allows a different manager and parent with the same version', async () => {
  const e = await employee();
  const manager = await employee();
  const url = `/employees/${e.publicId}`;
  expect((await api(hr).patch(url, { managerId: e.publicId.toUpperCase(), version: e.version })).status).toBe(400);
  expect((await api(hr).patch(url, { managerId: manager.publicId, version: e.version })).status).toBe(200);
  const d = (await api(hr).post('/departments', { code: 'NK13A', name: 'Child' })).body;
  const parent = (await api(hr).post('/departments', { code: 'NK13B', name: 'Parent' })).body;
  const path = `/departments/${d.id}`;
  expect((await api(hr).patch(path, { parentId: d.id.toUpperCase(), version: d.version })).status).toBe(400);
  expect((await api(hr).patch(path, { parentId: parent.id, version: d.version })).status).toBe(200);
});

// FR-EMP-001, FR-EMP-005
it.each(['terminated', 'inactive'])('keeps %s final and avoids duplicate history', async (status) => {
  const e = await employee();
  expect((await exit(e.publicId, 'on_notice')).status).toBe(204);
  expect((await exit(e.publicId, 'on_notice')).status).toBe(409);
  expect((await exit(e.publicId, status)).status).toBe(204);
  for (const target of ['on_notice', 'inactive', 'terminated']) {
    expect((await exit(e.publicId, target)).status).toBe(409);
  }
  expect(await prisma.employee.findUniqueOrThrow({ where: { id: e.id } })).toMatchObject({ status, version: e.version + 2 });
  expect(await prisma.employmentHistory.count({ where: { employeeId: e.id, field: 'status' } })).toBe(2);
});

// N-02: a delayed HR approval must roll back if the employee has already left.
it('keeps the resignation pending after a conflicting termination', async () => {
  const manager = await prisma.employee.findFirstOrThrow({ where: { user: { email: 'manager@example.com' } } });
  const email = 'exit-conflict@example.com';
  const user = await prisma.user.create({ data: { email, passwordHash: await argon2.hash(PASSWORD), mustChangePassword: false } });
  const role = await prisma.role.findUniqueOrThrow({ where: { name: 'Employee' } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  const e = await prisma.employee.create({ data: { employeeCode: 'NK13001', firstName: 'Exit', joiningDate: new Date('2024-01-01'), userId: user.id, managerId: manager.id } });
  const r = await api(await login(email)).post('/me/resignation', { lastWorkingDate: futureWeekday(30), reason: 'Moving' });
  expect(r.status).toBe(201);
  const ar = await prisma.approvalRequest.findFirstOrThrow({ where: { separationRequest: { publicId: r.body.id } } });
  const path = `/approvals/${ar.publicId}/approve`;
  expect((await api(await login('manager@example.com')).post(path, {})).status).toBe(200);
  expect((await exit(e.publicId, 'terminated')).status).toBe(204);
  expect((await api(hr).post(path, {})).status).toBe(409);
  expect((await prisma.separationRequest.findUniqueOrThrow({ where: { publicId: r.body.id } })).status).toBe('pending');
  expect((await prisma.employee.findUniqueOrThrow({ where: { id: e.id } })).status).toBe('terminated');
});
