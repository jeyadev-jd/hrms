import { beforeAll, describe, expect, it } from 'vitest';
import { settingVersion, api, login, type Session } from './helpers';

/** Mirrors the requests the frontend Configuration screens send (hrms-frontend/src/pages/admin/*). */
let admin: Session, hr: Session, pay: Session, emp: Session;
beforeAll(async () => {
  [admin, hr, pay, emp] = await Promise.all([login('admin@example.com'), login('hr@example.com'), login('payroll@example.com'), login('employee@example.com')]);
});

describe('configuration screens', () => {
  // FR-SET-001 / D-06: omitted fields survive partial saves and revision snapshots.
  // FR-VAL-008 (NK-8): every save sends the version it read, so of two concurrent saves the later one must reload.
  it('combines comp-off edits, refuses a stale concurrent one, and rejects invalid patches without a revision', async () => {
    const url = '/settings/attendance.compOff';
    const put = async (value: object) => api(admin).put(url, { version: await settingVersion('attendance.compOff'), value });
    const version = await settingVersion('attendance.compOff');
    const patches = [{ claimWithinDays: 24 }, { expiryDays: 81 }];
    const edits = await Promise.all(patches.map((value) => api(admin).put(url, { version, value })));
    expect(edits.map(r => r.status).sort()).toEqual([204, 409]);
    const refused = edits.findIndex(r => r.status === 409);
    expect(edits[refused].body.code).toBe('STALE_VERSION');
    expect((await put(patches[refused])).status).toBe(204);
    const revisions = async () => (await api(admin).get(`${url}/revisions`)).body.items;
    const saved = await revisions();
    expect(saved[0].value).toEqual({ claimWithinDays: 24, expiryDays: 81 });
    expect((await put({ expiryDays: 0 })).status).toBe(400);
    expect((await put({ typo: 12 })).status).toBe(400);
    expect(await revisions()).toEqual(saved);
    const current = (await api(admin).get('/settings')).body.items.find((s: { key: string }) => s.key === 'attendance.compOff');
    expect(current.saved).toEqual(saved[0].value);
    expect(current.value).toEqual(saved[0].value);
    expect((await put({ claimWithinDays: 30, expiryDays: 90 })).status).toBe(204);
  });

  it('validates a partial employee code pattern with its saved required fields', async () => {
    const url = '/settings/employee.codePattern';
    const put = async (value: object) => api(admin).put(url, { version: await settingVersion('employee.codePattern'), value });
    expect((await put({ width: 6 })).status).toBe(204);
    const history = await api(admin).get(`${url}/revisions`);
    expect(history.body.items[0].value).toEqual({ prefix: 'EMP', width: 6 });
    expect((await put({ prefix: '123' })).status).toBe(400);
    expect((await put({ width: 5 })).status).toBe(204);
  });

  it('leave types: create and edit', async () => {
    const c = await api(hr).post('/leave-types', { code: 'stl', name: 'Study leave', isPaid: false, annualQuota: 5, accrual: 'yearly', carryForwardLimit: 0, encashable: false, eligibility: { allowDuringProbation: false } });
    expect(c.status).toBe(201);
    expect(c.body.code).toBe('STL');
    const u = await api(hr).patch(`/leave-types/${c.body.id}`, { version: c.body.version, name: 'Study leave', annualQuota: 6, isActive: false });
    expect(u.status).toBe(200);
    expect((await api(emp).post('/leave-types', { code: 'X', name: 'x' })).status).toBe(403);
  });

  it('shifts, weekly offs, holidays', async () => {
    expect((await api(hr).post('/shifts', { name: 'Late', startTime: '13:00', endTime: '22:00', breakMinutes: 60, graceMinutes: 10, otThresholdMin: 30 })).status).toBe(201);
    const locs = (await api(hr).get('/locations')).body.items;
    const w = await api(hr).post('/weekly-offs', { locationId: locs[0].id, weekday: 6, weekOfMonth: 2 });
    expect(w.status).toBe(201);
    const h = await api(hr).post(`/locations/${locs[0].id}/holidays`, { date: '2026-01-15', name: 'Pongal', isOptional: false });
    expect(h.status).toBe(201);
    expect((await api(hr).get(`/locations/${locs[0].id}/holidays?year=2026`)).body.items.some((x: { name: string }) => x.name === 'Pongal')).toBe(true);
  });

  it('approval flow edit', async () => {
    const current = (await api(admin).get('/approval-flows')).body.items.find((x: { requestType: string }) => x.requestType === 'comp_off');
    const r = await api(admin).put('/approval-flows/comp_off', { version: current?.version, isActive: true, steps: [{ approverRule: 'manager', escalateAfterH: 48 }, { approverRule: 'role', role: 'HR Admin', minDays: 2 }] });
    expect(r.status).toBe(204);
    const f = (await api(admin).get('/approval-flows')).body.items.find((x: { requestType: string }) => x.requestType === 'comp_off');
    expect(f.steps).toHaveLength(2);
  });

  // FR-APR-001/002: the flow editor can read and resubmit the public account ID and version.
  it('round-trips advanced approval flow fields', async () => {
    const accounts = (await api(admin).get('/users?q=manager%40example.com')).body.items;
    expect(accounts).toHaveLength(1);
    const userId = accounts[0].id;
    const steps = [{ approverRule: 'manager', managerDepth: 2 }, { approverRule: 'user', userId, requireAll: true }];
    const read = async () => (await api(admin).get('/approval-flows')).body.items.find((flow: { requestType: string }) => flow.requestType === 'payroll');
    const before = await read();
    expect((await api(admin).put('/approval-flows/payroll', { steps, version: before?.version })).status).toBe(204);
    const flow = await read();
    expect(flow.steps).toEqual(steps.map((step) => expect.objectContaining(step)));
    expect((await api(admin).put('/approval-flows/payroll', { steps, version: flow.version })).status).toBe(204);
    expect((await api(admin).put('/approval-flows/payroll', { steps, version: flow.version })).status).toBe(409);
  });

  // JD-10 / FR-PAY-003: each state has its own effective date and a complete set of bands.
  it('returns only the effective slab version per state, including monthly and gender overrides', async () => {
    const now = new Date();
    const date = (offset: number, day: number) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, day)).toISOString().slice(0, 10);
    const band = (amount: number) => ({ minSalary: 0, maxSalary: null, amount });
    const current = [
      { minSalary: 0, maxSalary: 9999, amount: 0 },
      { minSalary: 10000, maxSalary: null, amount: 120 },
      { minSalary: 10000, maxSalary: null, amount: 175, month: 2, gender: 'female' },
    ];
    const save = async (state: string, from: string, rows: typeof current) => {
      expect((await api(pay).put(`/payroll/statutory/pt/${state}?validFrom=${from}`, rows)).status).toBe(204);
    };
    await save('JD10-A', date(-3, 1), [band(50)]);
    await save('JD10-B', date(-2, 1), [band(80)]);
    await save('JD10-A', date(-1, 15), [band(90)]);
    await save('JD10-A', now.toISOString().slice(0, 10), current);
    await save('JD10-A', date(1, 1), [band(200)]);
    await save('JD10-C', date(1, 1), [band(300)]);
    const read = async (offset?: number) => {
      const query = offset === undefined ? '' : `?period=${date(offset, 1).slice(0, 7)}`;
      const r = await api(pay).get('/payroll/statutory' + query);
      expect(r.status).toBe(200);
      return r.body.ptSlabs.filter((s: { state: string }) => s.state.startsWith('JD10-'));
    };
    const row = (state: string, amount: number) => ({ state, ...band(amount), gender: null, month: null });
    expect(await read()).toEqual([
      ...current.map(s => ({ state: 'JD10-A', gender: null, month: null, ...s })), row('JD10-B', 80),
    ]);
    expect(await read(-1)).toEqual([row('JD10-A', 90), row('JD10-B', 80)]);
    expect(await read(-3)).toEqual([row('JD10-A', 50)]);
    expect(await read(1)).toEqual([row('JD10-A', 200), row('JD10-B', 80), row('JD10-C', 300)]);
  });

  it('statutory: rates, PT and tax slabs', async () => {
    const s = await api(pay).get('/payroll/statutory');
    expect(s.status).toBe(200);
    expect((await api(pay).put('/payroll/statutory/rates', { validFrom: '2027-04-01', rates: (({ validFrom: _v, ...r }) => r)(s.body.rates) })).status).toBe(204);
    // A seeded state: the JD10-* ones already have a version dated today, which a finalised payroll may have frozen.
    const st = s.body.ptSlabs.find((x: { state: string }) => !x.state.startsWith('JD10-')).state;
    const slabs = s.body.ptSlabs.filter((x: { state: string }) => x.state === st).map(({ state: _s, gender, ...r }: Record<string, unknown>) => ({ ...r, ...(gender ? { gender } : {}) }));
    expect((await api(pay).put(`/payroll/statutory/pt/${encodeURIComponent(st)}`, slabs)).status).toBe(204);
    const t = s.body.taxSlabs[0];
    expect((await api(pay).put(`/payroll/statutory/tax/${t.fyStartYear}/${t.regime}`, { standardDeduction: t.standardDeduction, rebateLimit: t.rebateLimit, rebateMax: t.rebateMax, cessRate: t.cessRate, slabs: t.slabs })).status).toBe(204);
  });

  it('roles grid, users, settings', async () => {
    const roles = (await api(admin).get('/roles')).body.items;
    const r = await api(admin).post('/roles', { name: `Auditor ${Date.now()}`, requiresMfa: true });
    expect(r.status).toBe(201);
    expect((await api(admin).put(`/roles/${r.body.id}/permissions`, { version: r.body.version, permissions: [{ resource: 'audit', action: 'read', scope: 'all' }] })).status).toBe(204);
    const users = (await api(admin).get('/users?q=employee2')).body.items;
    expect((await api(admin).put(`/users/${users[0].id}/roles`, ['Employee', r.body.name])).status).toBe(204);
    expect(roles.length).toBeGreaterThan(3);
    const set = await api(admin).get('/settings');
    expect(set.body.keys).toContain('company.profile');
    expect((await api(admin).put('/settings/leave.policy', { version: await settingVersion('leave.policy'), value: { allowBackdatedDays: 15 } })).status).toBe(204);
    expect((await api(admin).put('/settings/leave.policy', { version: await settingVersion('leave.policy'), value: { allowBackdatedDays: 'x' } })).status).toBe(400);
  });

  it('salary revision with standard split', async () => {
    const e = (await api(hr).get('/employees?q=employee2')).body.items[0] ?? (await api(hr).get('/employees')).body.items[0];
    const r = await api(pay).post(`/employees/${e.id}/salary-structures`, { effectiveFrom: '2027-01-01', ctcAnnual: 720000, taxRegime: 'new', pfApplicable: true, esiApplicable: false, ptApplicable: true, declaredDeductions: 0, split: { basicPercentOfGross: 50, hraPercentOfBasic: 40 } }).set('Idempotency-Key', crypto.randomUUID());
    expect(r.status).toBe(201);
    expect(r.body.lines.find((l: { code: string }) => l.code === 'BASIC')).toBeTruthy();
  });
});
