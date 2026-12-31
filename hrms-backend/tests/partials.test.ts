/**
 * Checklist "Partial" items finished in code: FR-DLD-006 background exports, FR-LTR-002 checklists, FR-ESS-003 my requests,
 * FR-ESS-006 celebrations, FR-ESS-001 tax statement, FR-SET-004 system health, CR-17 holiday recalc, FR-ORG-005,
 * FR-DLD-003 whitelisted filters, NFR-OBS-001 error alerts, NFR-OPS-003 security scan, NFR-SCL-001 shared rate limits.
 */
import { vi, afterAll, beforeAll, describe, expect, it } from 'vitest';
vi.hoisted(() => { process.env.EXPORT_SYNC_MAX = '2'; });
import { api, login, type Session } from './helpers';
import { prisma } from '../src/lib/prisma';
import { renderExport } from '../src/modules/platform/exports';
import { reportServerError, securityScan } from '../src/lib/monitor';
import { PgRateStore } from '../src/lib/rate-store';
import { audit } from '../src/lib/audit';
import { localDate } from '../src/lib/dates';

let hr: Session, emp: Session, mgr: Session, admin: Session;
const run = Date.now().toString(36);
const pid = async (code: string) => (await prisma.employee.findUniqueOrThrow({ where: { employeeCode: code } })).publicId;

beforeAll(async () => {
  [hr, emp, mgr, admin] = await Promise.all([login('hr@example.com'), login('employee@example.com'), login('manager@example.com'), login('admin@example.com')]);
});
afterAll(async () => { await prisma.$disconnect(); });

describe('FR-DLD-006 large exports go to the worker', () => {
  it('queues, renders, and only the requester can download', async () => {
    const r = await api(hr).get('/reports/attendance?from=2026-01-01&to=2026-01-31&format=xlsx');
    expect(r.status).toBe(202);
    expect(r.body.status).toBe('queued');
    const job = await prisma.job.findFirstOrThrow({ where: { name: 'export.render' }, orderBy: { id: 'desc' } });
    await renderExport(job.payload as Record<string, unknown>);
    const list = (await api(hr).get('/me/exports')).body.items;
    expect(list.find((x: { id: string }) => x.id === r.body.exportId)).toMatchObject({ status: 'ready', format: 'xlsx' });
    const link = await api(hr).post(`/me/exports/${r.body.exportId}/link`);
    expect(link.body.url).toMatch(/^\/api\/v1\/files\//);
    expect((await api(emp).post(`/me/exports/${r.body.exportId}/link`)).status).toBe(404);
    // JSON stays inline.
    expect((await api(hr).get('/reports/attendance?from=2026-01-01&to=2026-01-31')).status).toBe(200);
  });
});

describe('FR-LTR-002 onboarding and exit checklists', () => {
  it('a new joiner gets onboarding tasks; separation adds exit tasks; clearance needs all done', async () => {
    const c = await api(hr).post('/employees', { firstName: 'Check', lastName: run, joiningDate: '2026-12-01', managerId: await pid('EMP00003') }).set('Idempotency-Key', `ck-${run}`);
    expect(c.status).toBe(201);
    let l = (await api(hr).get(`/employees/${c.body.id}/checklists`)).body;
    expect(l.items.filter((t: { kind: string }) => t.kind === 'onboarding').length).toBe(7);
    // The manager may tick only manager tasks of their report; an unrelated employee nothing.
    const mt = l.items.find((t: { owner: string }) => t.owner === 'manager');
    const it2 = l.items.find((t: { owner: string }) => t.owner === 'it');
    expect((await api(mgr).post(`/checklist-tasks/${mt.id}`, { done: true })).status).toBe(200);
    expect((await api(mgr).post(`/checklist-tasks/${it2.id}`, { done: true })).status).toBe(403);
    expect((await api(emp).post(`/checklist-tasks/${it2.id}`, { done: true })).status).toBe(403);
    expect((await api(mgr).post(`/checklist-tasks/${mt.id}`, { done: true })).status).toBe(409);
    expect((await api(hr).post(`/employees/${c.body.id}/separation`, { status: 'on_notice', lastWorkingDate: '2027-01-31', reason: 'Test exit' })).status).toBe(204);
    l = (await api(hr).get(`/employees/${c.body.id}/checklists`)).body;
    const exit = l.items.filter((t: { kind: string }) => t.kind === 'exit');
    expect(exit.length).toBe(7);
    expect(l.clearance).toMatchObject({ total: 7, done: 0, cleared: false });
    for (const t of exit) expect((await api(hr).post(`/checklist-tasks/${t.id}`, { done: true, note: 'ok' })).status).toBe(200);
    expect((await api(hr).get(`/employees/${c.body.id}/checklists`)).body.clearance.cleared).toBe(true);
    expect((await api(hr).get('/checklist-tasks?kind=onboarding')).status).toBe(200);
    expect((await api(hr).get('/checklist-templates')).body.items.length).toBeGreaterThanOrEqual(14);
  });
});

describe('FR-ESS-003 / FR-ESS-006 / FR-ESS-001 self-service', () => {
  it('my requests lists every request I raised, paged', async () => {
    const me = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00004' } });
    const total = await prisma.approvalRequest.count({ where: { requesterId: me.id } });
    const r = await api(emp).get('/me/requests?pageSize=5');
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(total);
    expect(r.body.items.length).toBe(Math.min(5, total));
    expect(Array.isArray(r.body.other)).toBe(true);
  });
  it('dashboard shows opted-in birthdays (no year) and work anniversaries', async () => {
    const today = localDate(new Date(), 'Asia/Kolkata');
    const where = { employeeCode: 'EMP00005' };
    const { publicId, ...previous } = await prisma.employee.findUniqueOrThrow({
      where, select: { publicId: true, birthdayOptIn: true, dateOfBirth: true },
    });
    const birthday = { kind: 'birthday', employeeId: publicId, on: today };
    try {
      await prisma.employee.update({ where, data: { birthdayOptIn: true, dateOfBirth: new Date(`2000-${today.slice(5)}T00:00:00Z`) } });
      const response = await api(emp).get('/dashboard');
      expect(response.body.celebrations).toContainEqual(expect.objectContaining(birthday));
      expect(JSON.stringify(response.body.celebrations)).not.toContain('2000-');
      await prisma.employee.update({ where, data: { birthdayOptIn: false } });
      const afterOptOut = await api(emp).get('/dashboard');
      expect(afterOptOut.status).toBe(200);
      expect(afterOptOut.body.celebrations).not.toContainEqual(expect.objectContaining(birthday));
    } finally {
      await prisma.employee.update({ where, data: previous });
    }
  });
  it('tax statement downloads for the year (json and pdf), own scope only', async () => {
    const j = await api(emp).get('/tax-statement/2026');
    expect(j.status).toBe(200);
    expect(j.body).toMatchObject({ year: '2026-27', hasIncomeTax: true });
    const p = await api(emp).get('/tax-statement/2026?format=pdf');
    expect(p.headers['content-type']).toBe('application/pdf');
    expect((await api(emp).get(`/tax-statement/2026?employeeId=${await pid('EMP00005')}`)).status).toBe(403);
  });
});

describe('FR-SET-004 system health for Super Admin', () => {
  it('shows checks, backup status and jobs; employees cannot', async () => {
    const r = await api(admin).get('/system/health');
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty('backup');
    expect(r.body.checks.some((c: { name: string }) => c.name === 'database')).toBe(true);
    expect((await api(emp).get('/system/health')).status).toBe(403);
  });
});

describe('CR-17 late holiday change recalculates attendance', () => {
  it('adding a past holiday marks that day; removing it restores', async () => {
    const e = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00005' }, include: { location: true } });
    const date = '2026-09-16'; // a Wednesday with no punches in the test data
    const h = await api(hr).post(`/locations/${e.location!.publicId}/holidays`, { date, name: `Late ${run}` });
    expect(h.status).toBe(201);
    const day = await prisma.attendanceDay.findUnique({ where: { employeeId_date: { employeeId: e.id, date: new Date(`${date}T00:00:00Z`) } } });
    expect(day?.status).toBe('holiday');
    expect((await api(hr).delete(`/holidays/${h.body.id}`)).status).toBe(204);
    const after = await prisma.attendanceDay.findUnique({ where: { employeeId_date: { employeeId: e.id, date: new Date(`${date}T00:00:00Z`) } } });
    expect(after?.status).not.toBe('holiday');
  });
});

describe('FR-ORG-005 / FR-DLD-003', () => {
  it('departments, designations and locations are deactivated, never deleted', async () => {
    for (const kind of ['departments', 'designations', 'locations']) {
      const list = (await api(admin).get(`/${kind}`)).body;
      const row = (list.items ?? list)[0];
      expect((await api(admin).delete(`/${kind}/${row.id}`)).status).toBe(404);
      const off = await api(admin).patch(`/${kind}/${row.id}`, { version: row.version, isActive: false });
      expect(off.status).toBe(200);
      expect((await api(admin).patch(`/${kind}/${row.id}`, { version: off.body.version, isActive: true })).status).toBe(200);
    }
  });
  it('lists accept only declared filters (unknown or sort params are refused)', async () => {
    for (const u of ['/employees?sort=salary', '/leave-requests?orderBy=createdAt', '/audit-logs?sortBy=ip', '/assets?foo=1']) {
      expect((await api(admin).get(u)).status).toBe(400);
    }
  });
});

describe('NFR-OBS-001 / NFR-OPS-003 / NFR-SCL-001', () => {
  it('server errors alert once per kind per 15 min', () => {
    const e = new Error(`boom ${run}`);
    expect(reportServerError(e, 'req-1', '/x')).toBe(true);
    expect(reportServerError(e, 'req-2', '/x')).toBe(false);
  });
  it('security scan flags repeated failed sign-ins and refused requests are recorded', async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { email: 'employee2@example.com' } });
    for (let i = 0; i < 10; i++) await audit(prisma, null, { requestId: 't', ip: '198.51.100.7', userAgent: 'test' }, { actorId: u.id, action: 'login_failed', module: 'auth', entityId: u.publicId, result: 'failure' });
    const a = await securityScan(15);
    expect(a.some((x) => x.includes(`user #${u.id}`))).toBe(true);
    expect((await api(emp).get('/audit-logs')).status).toBe(403);
    await new Promise((r) => setTimeout(r, 300));
    const me = await prisma.user.findUniqueOrThrow({ where: { email: 'employee@example.com' } });
    expect(await prisma.auditLog.count({ where: { actorId: me.id, action: 'access_denied' } })).toBeGreaterThan(0);
  });
  it('Postgres rate-limit store counts across instances and resets after the window', async () => {
    const a = new PgRateStore(`t-${run}`), b = new PgRateStore(`t-${run}`);
    a.init({ windowMs: 1000 } as never); b.init({ windowMs: 1000 } as never);
    expect((await a.increment('ip1')).totalHits).toBe(1);
    expect((await b.increment('ip1')).totalHits).toBe(2); // second "instance" sees the first one's hit
    await new Promise((r) => setTimeout(r, 1100));
    expect((await a.increment('ip1')).totalHits).toBe(1);
    await a.resetKey('ip1');
  });
});
