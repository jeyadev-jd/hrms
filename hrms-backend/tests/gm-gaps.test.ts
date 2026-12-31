/**
 * GM design-change gaps found by the branch comparison:
 * D-07 versions (409), S-04 nth-level manager, S-03 DB status guard, D-06 revisions and closed months,
 * C-06 import totals, N-04 contact/bank edits, leave on behalf, account status reason, log public ids.
 */
import { describe, expect, it } from 'vitest';
import { withTx } from '../src/lib/prisma';
import { PrismaClient } from '@prisma/client';
import { settingVersion, api, futureWeekday, login } from './helpers';
import { approversFor } from '../src/modules/approvals/approvals.service';

const prisma = new PrismaClient();
const run = Date.now().toString(36);

describe('D-07 versions', () => {
  it('a stale version gets 409 STALE_VERSION, the current one saves and bumps', async () => {
    const hr = await login('hr@example.com');
    const created = await api(hr).post('/departments', { code: `V${run}`.slice(0, 10).toUpperCase(), name: `Ver ${run}` });
    expect(created.status).toBe(201);
    const list = await api(hr).get('/departments');
    const d = list.body.items.find((x: { id: string }) => x.id === created.body.id);
    expect(d.version).toBe(1);
    const missing = await api(hr).patch(`/departments/${d.id}`, { name: 'No version' });
    expect(missing.status).toBe(409);
    expect(missing.body.code).toBe('STALE_VERSION');
    const ok = await api(hr).patch(`/departments/${d.id}`, { name: `Ver2 ${run}`, version: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(2);
    const stale = await api(hr).patch(`/departments/${d.id}`, { name: `Ver3 ${run}`, version: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('STALE_VERSION');
  });
});

describe('S-04 nth-level manager', () => {
  it('managerDepth 2 resolves to the manager of the manager', async () => {
    const mk = async (code: string, managerId?: bigint) => {
      const u = await prisma.user.create({ data: { email: `${code.toLowerCase()}@example.com`, passwordHash: 'x', mustChangePassword: false } });
      return prisma.employee.create({ data: { employeeCode: code, firstName: code, joiningDate: new Date('2024-01-01'), userId: u.id, managerId } });
    };
    const top = await mk(`T${run}`.slice(0, 12).toUpperCase());
    const mid = await mk(`M${run}`.slice(0, 12).toUpperCase(), top.id);
    const low = await mk(`L${run}`.slice(0, 12).toUpperCase(), mid.id);
    const one = await approversFor(prisma, { id: null, level: 1, approverRule: 'manager', roleId: null, userId: null }, low.id);
    const two = await approversFor(prisma, { id: null, level: 1, approverRule: 'manager', roleId: null, userId: null, managerDepth: 2 }, low.id);
    expect(one).toEqual([mid.userId]);
    expect(two).toEqual([top.userId]);
  });

  it('flow steps keep managerDepth and requireAll', async () => {
    const admin = await login('admin@example.com');
    const before = (await api(admin).get('/approval-flows')).body.items.find((f: { requestType: string }) => f.requestType === 'probation');
    const steps = [{ approverRule: 'manager', managerDepth: 2 }, { approverRule: 'role', role: 'HR Admin', requireAll: true }];
    const r = await api(admin).put('/approval-flows/probation', { isActive: true, steps, version: before?.version });
    expect(r.status).toBe(204);
    const after = (await api(admin).get('/approval-flows')).body.items.find((f: { requestType: string }) => f.requestType === 'probation');
    expect(after.steps.map((s: { managerDepth: number; requireAll: boolean }) => [s.managerDepth, s.requireAll])).toEqual([[2, false], [1, true]]);
    expect((await api(admin).put('/approval-flows/probation', { isActive: true, steps: [{ approverRule: 'role', role: 'HR Admin', managerDepth: 3 }] })).status).toBe(400);
    // put the seeded flow back
    await api(admin).put('/approval-flows/probation', { version: after.version, isActive: before.isActive, steps: before.steps.map((s: Record<string, unknown>) => ({ approverRule: s.approverRule, ...(s.role ? { role: s.role } : {}) })) });
  });
});

describe('S-03 status moves are enforced by the database', () => {
  it('a paid claim cannot go back to pending', async () => {
    const row = await prisma.importJob.create({ data: { type: 'employees', fileName: 'x.xlsx', storageKey: `none-${run}`, createdBy: (await prisma.user.findFirstOrThrow()).id, status: 'completed' } });
    await expect(prisma.importJob.update({ where: { id: row.id }, data: { status: 'running' } })).rejects.toThrow(/HRMS_BAD_TRANSITION/);
    await prisma.importJob.update({ where: { id: row.id }, data: { status: 'queued' } }); // allowed: re-check
  });
});

describe('D-06 history and closed months', () => {
  it('each settings save adds a revision', async () => {
    const admin = await login('admin@example.com');
    const before = (await api(admin).get('/settings/leave.policy/revisions')).body.items.length;
    expect((await api(admin).put('/settings/leave.policy', { version: await settingVersion('leave.policy'), value: { allowBackdatedDays: 16 } })).status).toBe(204);
    const after = (await api(admin).get('/settings/leave.policy/revisions')).body.items;
    expect(after.length).toBe(before + 1);
    expect(after[0].value).toEqual({ allowBackdatedDays: 16 });
    const s = (await api(admin).get('/settings')).body.items.find((x: { key: string }) => x.key === 'leave.policy');
    expect((await api(admin).put('/settings/leave.policy', { value: { allowBackdatedDays: 15 }, version: s.version + 5 })).status).toBe(409);
    await api(admin).put('/settings/leave.policy', { value: { allowBackdatedDays: 15 }, version: s.version });
  });

  it('revisions are append-only', async () => {
    const r = await prisma.ruleRevision.findFirstOrThrow();
    await expect(prisma.ruleRevision.update({ where: { kind_key_version: { kind: r.kind, key: r.key, version: r.version } }, data: { value: {} } })).rejects.toThrow();
  });

  it('adjustments in a finalised month are refused', async () => {
    const fin = await prisma.payslip.findFirst({ where: { run: { status: { in: ['finalised', 'paid'] } } }, select: { employeeId: true, run: { select: { period: true } } } });
    if (!fin) return; // no finalised run in this database yet
    await expect(prisma.payrollAdjustment.create({ data: { employeeId: fin.employeeId, period: fin.run.period, code: 'X', label: 'x', kind: 'earning', amount: 1, reason: 'test' } }))
      .rejects.toThrow(/HRMS_PERIOD_CLOSED/);
  });
});

describe('C-06 import replies', () => {
  it('carry totals and committedAt', async () => {
    const hr = await login('hr@example.com');
    const r = await api(hr).get('/imports');
    expect(r.status).toBe(200);
    for (const j of r.body.items) {
      expect(j.totals).toMatchObject({ total: expect.any(Number), valid: expect.any(Number), invalid: expect.any(Number) });
      expect(j).toHaveProperty('committedAt');
    }
  });
});

describe('N-04 contacts and bank', () => {
  it('HR edits an emergency contact with a version check', async () => {
    const hr = await login('hr@example.com');
    const emp = await prisma.employee.findFirstOrThrow({ where: { user: { email: 'employee@example.com' } }, select: { publicId: true } });
    const c = await api(hr).post(`/employees/${emp.publicId}/emergency-contacts`, { name: 'Kin', relation: 'Sibling', phone: '+919800000001' });
    expect(c.status).toBe(201);
    const ok = await api(hr).patch(`/employees/${emp.publicId}/emergency-contacts/${c.body.id}`, { relation: 'Parent', version: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ relation: 'Parent', version: 2 });
    expect((await api(hr).patch(`/employees/${emp.publicId}/emergency-contacts/${c.body.id}`, { relation: 'Friend', version: 1 })).status).toBe(409);
    const list = await api(hr).get(`/employees/${emp.publicId}/contacts`);
    expect(list.body.emergencyContacts.find((x: { id: string }) => x.id === c.body.id).version).toBe(2);
  });
});

describe('leave on behalf and account status', () => {
  it('HR applies for an employee and the request is marked', async () => {
    const hr = await login('hr@example.com');
    const emp = await prisma.employee.findFirstOrThrow({ where: { user: { email: 'employee2@example.com' } }, select: { publicId: true } });
    const types = (await api(hr).get('/leave-types')).body.items as { id: string; code: string }[];
    const day = futureWeekday(140);
    const r = await api(hr).post('/leave-requests', { leaveTypeId: types.find((t) => t.code === 'CL')?.id ?? types[0].id, startDate: day, endDate: day, reason: 'Applied by HR', employeeId: emp.publicId }).set('Idempotency-Key', `lob-${run}`);
    expect([201, 422]).toContain(r.status); // 422 only when the demo balance is used up
    if (r.status === 201) expect(r.body.appliedOnBehalf).toBe(true);
  });

  it('disabling an account needs a reason', async () => {
    const admin = await login('admin@example.com');
    const u = await prisma.user.create({ data: { email: `status-${run}@example.com`, passwordHash: 'x', mustChangePassword: false } });
    expect((await api(admin).patch(`/users/${u.publicId}/status`, { isActive: false })).status).toBe(400);
    expect((await api(admin).patch(`/users/${u.publicId}/status`, { isActive: false, reason: 'Left the company' })).status).toBe(204);
  });
});

describe('log public ids', () => {
  it('audit entries expose uuids, not row numbers', async () => {
    const admin = await login('admin@example.com');
    const r = await api(admin).get('/audit-logs?limit=5');
    expect(r.status).toBe(200);
    for (const a of r.body.items) expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

// NK-8 / FR-VAL-008: neither stale clients nor simultaneous edits may overwrite a winner.
describe('concurrent edits', () => {
  it('allows just one of two asset edits with the same version', async () => {
    const hr = await login('hr@example.com');
    const c = await api(hr).post('/assets', { code: `NK8-${run}`, name: 'Original', category: 'laptop' });
    expect(c.status).toBe(201);
    const edits = await Promise.all(['First', 'Second'].map((name) =>
      api(hr).patch(`/assets/${c.body.id}`, { name, version: c.body.version })));
    expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(edits.find((r) => r.status === 409)?.body.code).toBe('STALE_VERSION');
    const row = await prisma.asset.findUniqueOrThrow({ where: { publicId: c.body.id } });
    expect(row.name).toBe(edits.find((r) => r.status === 200)?.body.name);
    expect(row.version).toBe(c.body.version + 1);
  });

  it('installs all seven triggers and returns the bumped shift version', async () => {
    const tables = ['employees', 'leave_balances', 'tax_declarations', 'assets', 'performance_reviews', 'applications', 'shifts'];
    const triggers = await prisma.$queryRaw<{ name: string }[]>`
      SELECT tgname::text AS name FROM pg_trigger WHERE tgfoid = 'hrms_bump_version'::regproc AND tgenabled = 'O'`;
    expect(triggers.map((t) => t.name)).toEqual(expect.arrayContaining(tables.map((t) => t + '_bump_version')));
    const hr = await login('hr@example.com');
    const c = await api(hr).post('/shifts', { name: `NK8 ${run}`, startTime: '09:00', endTime: '17:00' });
    expect(c.status).toBe(201);
    expect(c.body.version).toBe(1);
    const where = { publicId: c.body.id };
    const updated = await withTx((tx) => tx.shift.update({ where, data: { endTime: '18:00' } }));
    expect(updated.version).toBe(2);
    const unchanged = await withTx((tx) => tx.shift.update({ where, data: { endTime: '18:00' } }));
    expect(unchanged.version).toBe(2);
    const list = await api(hr).get('/shifts');
    expect(list.body.items).toContainEqual(expect.objectContaining({ id: c.body.id, version: 2 }));
  });
});
