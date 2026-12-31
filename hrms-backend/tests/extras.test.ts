import { beforeAll, describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { lockBalance, post } from '../src/modules/leave/ledger';
import { prisma, withTx } from '../src/lib/prisma';
import { toDate } from '../src/lib/dates';
import { app, api, login, upload, type Session } from './helpers';
import * as auditLog from '../src/lib/audit';
import { recoverStaleImports, runImport } from '../src/modules/imports/imports';
import { lapseCompOffs } from '../src/modules/workforce/workforce.routes';
import { annualTax, BUILT_IN_REGIMES, taxBreakdown } from '../src/modules/payroll/tds';
import { DEFAULT_LWF, lwfFor } from '../src/modules/payroll/statutory';

let emp: Session, emp2: Session, mgr: Session, hr: Session;
let ids: Record<string, string>;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const ago = (n: number, pred: (d: Date) => boolean) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); while (!pred(d)) d.setUTCDate(d.getUTCDate() - 1); return d; };

beforeAll(async () => {
  [emp, emp2, mgr, hr] = await Promise.all(["employee", "employee2", "manager", "hr"].map((u) => login(`${u}@example.com`)));
  ids = Object.fromEntries((await prisma.employee.findMany({ select: { publicId: true, employeeCode: true } })).map((r) => [r.employeeCode, r.publicId]));
});

describe('tax extras', () => {
  it('applies surcharge with marginal relief and caps the new regime at 25%', () => {
    const r = BUILT_IN_REGIMES.find((x) => x.regime === 'new')!;
    const at50 = annualTax(5_000_000 + 75_000, r);
    const just = annualTax(5_010_000 + 75_000, r);
    expect(just - at50).toBeLessThanOrEqual(Math.round(10_000 * 1.04) + 1); // marginal relief
    const b = taxBreakdown(30_000_000 + 75_000, r);
    expect(b.surcharge / b.taxOnIncome).toBeCloseTo(0.25, 2);
  });
  it('LWF only in the state months', () => {
    expect(lwfFor(DEFAULT_LWF, 'Tamil Nadu', 12)).toEqual({ employee: 20, employer: 40 });
    expect(lwfFor(DEFAULT_LWF, 'Tamil Nadu', 6)).toEqual({ employee: 0, employer: 0 });
  });
});

describe('documents (local storage)', () => {
  it('uploads a PDF, rejects a fake one, serves a signed link, blocks colleagues', async () => {
    const ok = await upload(emp, `/employees/${ids.EMP00004}/documents?type=pan&fileName=pan.pdf`, PDF);
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ type: 'pan', mime: 'application/pdf', isSensitive: true });
    expect((await upload(emp, `/employees/${ids.EMP00004}/documents?type=pan&fileName=evil.pdf`, Buffer.from('<script>'))).status).toBe(400);
    expect((await upload(emp, `/employees/${ids.EMP00004}/documents?type=pan&fileName=x.png`, PDF)).status).toBe(400);
    expect((await upload(emp, `/employees/${ids.EMP00005}/documents?type=pan&fileName=pan.pdf`, PDF)).status).toBe(403);
    const link = await api(emp).post(`/documents/${ok.body.id}/link`);
    expect(link.status).toBe(200);
    const file = await request(app).get(link.body.url);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect((await request(app).get(link.body.url.replace(/.$/, 'x'))).status).toBe(403);
    expect((await api(emp2).post(`/documents/${ok.body.id}/link`)).status).toBe(403);
    expect(await prisma.auditLog.count({ where: { module: 'documents', action: 'view_sensitive', entityId: ok.body.id } })).toBe(1);
  });

  it('HR generates an experience letter into the vault', async () => {
    const prev = await api(hr).post(`/employees/${ids.EMP00004}/letters`, { templateCode: 'appointment', preview: true });
    expect(prev.body.text).toContain('Ravi');
    const r = await api(hr).post(`/employees/${ids.EMP00004}/letters`, { templateCode: 'appointment' });
    expect(r.status).toBe(201);
    expect((await api(emp).get(`/employees/${ids.EMP00004}/documents`)).body.items.some((d: { type: string }) => d.type === 'appointment_letter')).toBe(true);
    expect((await api(emp).post(`/employees/${ids.EMP00004}/letters`, { templateCode: 'appointment' })).status).toBe(403);
    expect((await api(hr).put('/letter-templates/bad', { name: 'x', body: 'Hi {{employee.salary}}' })).status).toBe(400);
  });
});

describe('announcements and policies', () => {
  it('department-targeted announcement; policy versions need fresh acknowledgement', async () => {
    expect((await api(emp).post('/announcements', { title: 'x', body: 'y' })).status).toBe(403);
    expect((await api(hr).post('/announcements', { title: 'Office closed Friday', body: 'Diwali.' })).status).toBe(201);
    expect((await api(emp).get('/announcements')).body.items[0].title).toBe('Office closed Friday');
    const v1 = await api(hr).post('/policies', { code: 'leave_policy', title: 'Leave Policy', body: 'v1' });
    await api(emp).post(`/policies/${v1.body.id}/acknowledge`);
    let mine = (await api(emp).get('/policies')).body.items.find((p: { code: string }) => p.code === 'leave_policy');
    expect(mine.acknowledgedAt).not.toBeNull();
    const v2 = await api(hr).post('/policies', { code: 'leave_policy', title: 'Leave Policy', body: 'v2' });
    expect(v2.body.version).toBe(2);
    mine = (await api(emp).get('/policies')).body.items.find((p: { code: string }) => p.code === 'leave_policy');
    expect(mine).toMatchObject({ version: 2, acknowledgedAt: null });
    const acks = await api(hr).get(`/policies/${v2.body.id}/acknowledgements`);
    expect(acks.body.acknowledged).toBe(0);
    await expect(prisma.$executeRaw`DELETE FROM policy_acks`).rejects.toThrow(/append-only/);
  });
});

describe('overtime and comp-off', () => {
  // FR-AUD-001/002: rejected attempts must not create successful cancellation entries.
  it('audits an overtime cancellation once and closes the pending approval', async () => {
    const e = await prisma.employee.findUniqueOrThrow({ where: { publicId: ids.EMP00004 } });
    const date = toDate(ymd(ago(10, d => d.getUTCDay() === 2)));
    await prisma.attendanceDay.upsert({
      where: { employeeId_date: { employeeId: e.id, date } },
      create: { employeeId: e.id, date, status: 'present', workedMinutes: 540, overtimeMinutes: 60 },
      update: { overtimeMinutes: 60 },
    });
    const created = await api(emp).post('/overtime-requests', { date: ymd(date), reason: 'Late shift' });
    expect(created.status).toBe(201);
    const publicId = created.body.id;
    const url = `/overtime-requests/${publicId}/cancel`;
    const where = { action: 'cancel', module: 'overtime', entityId: publicId };
    expect((await api(emp2).post(url)).status).toBe(404);
    expect(await prisma.auditLog.count({ where })).toBe(0);
    const attempts = await Promise.all([api(emp).post(url), api(emp).post(url)]);
    expect(attempts.map(r => r.status).sort()).toEqual([204, 409]);
    const request = await prisma.overtimeRequest.findUniqueOrThrow({ where: { publicId } });
    expect(request.status).toBe('cancelled');
    const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { overtimeId: request.id } });
    expect(approval.status).toBe('cancelled');
    const logs = await prisma.auditLog.findMany({ where });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      actorId: e.userId, oldValue: { status: 'pending' }, newValue: { status: 'cancelled' },
    });
  });

  it('overtime claim → manager approval → OT earning adjustment', async () => {
    const d = ago(3, (x) => x.getUTCDay() >= 1 && x.getUTCDay() <= 5);
    const e = await prisma.employee.findUniqueOrThrow({ where: { publicId: ids.EMP00004 } });
    await prisma.attendanceDay.upsert({ where: { employeeId_date: { employeeId: e.id, date: toDate(ymd(d)) } }, create: { employeeId: e.id, date: toDate(ymd(d)), status: 'present', workedMinutes: 600, overtimeMinutes: 90 }, update: { overtimeMinutes: 90, workedMinutes: 600, isLocked: false } });
    const r = await api(emp).post('/overtime-requests', { date: ymd(d), reason: 'Release night' });
    expect(r.status).toBe(201);
    expect(r.body.minutes).toBe(90);
    const pend = (await api(mgr).get('/approvals/pending')).body.items.find((i: { type: string }) => i.type === 'overtime');
    expect((await api(mgr).post(`/approvals/${pend.id}/approve`)).status).toBe(200);
    const adj = await prisma.payrollAdjustment.findFirst({ where: { employeeId: e.id, code: 'OT' } });
    expect(Number(adj?.amount)).toBeGreaterThan(0);
  });

  it('comp-off for a Sunday worked; credited as CO leave and lapses after expiry', async () => {
    const sun = ago(2, (x) => x.getUTCDay() === 0);
    const e = await prisma.employee.findUniqueOrThrow({ where: { publicId: ids.EMP00004 } });
    await prisma.attendanceDay.upsert({ where: { employeeId_date: { employeeId: e.id, date: toDate(ymd(sun)) } }, create: { employeeId: e.id, date: toDate(ymd(sun)), status: 'present', workedMinutes: 420 }, update: { workedMinutes: 420, status: 'present' } });
    const weekday = ago(2, (x) => x.getUTCDay() === 3);
    expect((await api(emp).post('/comp-off-requests', { workDate: ymd(weekday), reason: 'x worked' })).status).toBe(400);
    const r = await api(emp).post('/comp-off-requests', { workDate: ymd(sun), reason: 'Server migration' });
    expect(r.status).toBe(201);
    const pend = (await api(mgr).get('/approvals/pending')).body.items.find((i: { type: string }) => i.type === 'comp_off');
    await api(mgr).post(`/approvals/${pend.id}/approve`);
    const co = (await api(emp).get(`/leave/balances?year=${sun.getUTCFullYear()}`)).body.items.find((b: { leaveType: { code: string } }) => b.leaveType.code === 'CO');
    expect(co.available).toBe(1);
    expect(await lapseCompOffs(new Date(Date.now() + 200 * 86_400_000))).toBe(1);
    const after = (await api(emp).get(`/leave/balances?year=${sun.getUTCFullYear()}`)).body.items.find((b: { leaveType: { code: string } }) => b.leaveType.code === 'CO');
    expect(after.available).toBe(0);
  });
});

describe('probation', () => {
  it('manager proposes extension; HR approves; date moves', async () => {
    const e = await prisma.employee.update({ where: { publicId: ids.EMP00004 }, data: { probationEndDate: toDate('2027-01-15'), status: 'active' } });
    expect((await api(emp).post(`/employees/${ids.EMP00004}/probation`, { outcome: 'confirm', reason: 'self' })).status).toBe(403);
    const r = await api(mgr).post(`/employees/${ids.EMP00004}/probation`, { outcome: 'extend', newEndDate: '2027-04-15', reason: 'Needs more time on module X' });
    expect(r.status).toBe(201);
    const pend = (await api(hr).get('/approvals/pending')).body.items.find((i: { type: string }) => i.type === 'probation');
    await api(hr).post(`/approvals/${pend.id}/approve`);
    expect(ymd((await prisma.employee.findUniqueOrThrow({ where: { id: e.id } })).probationEndDate!)).toBe('2027-04-15');
  });
});

describe('reports', () => {
  it('headcount JSON is scoped; attendance exports to xlsx and pdf; audited', async () => {
    const all = await api(hr).get('/reports/headcount?from=2026-01-01&to=2026-12-31');
    const team = await api(mgr).get('/reports/headcount?from=2026-01-01&to=2026-12-31');
    const total = (r: { body: { items: { department: string; closing: number }[] } }) => r.body.items.find((x) => x.department === 'Total')!.closing;
    expect(total(team)).toBeLessThan(total(all));
    expect((await api(emp).get('/reports/headcount?from=2026-01-01&to=2026-12-31')).status).toBe(403);
    const x = await api(hr).get('/reports/attendance?from=2026-11-01&to=2026-11-30&format=xlsx').buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(x.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    expect(wb.worksheets[0].getRow(1).getCell(1).value).toBe('Code');
    const p = await api(hr).get('/reports/leave?format=pdf');
    expect(p.headers['content-type']).toBe('application/pdf');
    expect((await api(hr).get('/reports/trends?months=6')).body.items).toHaveLength(6);
    expect(await prisma.auditLog.count({ where: { module: 'reports', action: 'export' } })).toBeGreaterThanOrEqual(2);
  });
});

describe('imports', () => {
  async function sheet(rows: (string | number)[][]) {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('s').addRows(rows);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  // FR-DIM-002..004: the same upload may reach both the route and worker twice.
  async function balances(year: number) {
    const file = await sheet([['employeeCode', 'leaveTypeCode', 'year', 'openingDays'], ['EMP00004', 'CO', year, 2]]);
    const r = await upload(hr, '/imports?type=leave_balances&fileName=balances.xlsx', file);
    expect(r.status).toBe(202);
    await runImport(r.body.id);
    return String(r.body.id);
  }

  it('credits opening leave once across simultaneous commits and worker deliveries', async () => {
    const id = await balances(2097);
    const commit = () => api(hr).post(`/imports/${id}/commit`);
    const results = await Promise.all([commit(), commit()]);
    expect(results.map(r => r.status).sort()).toEqual([202, 409]);
    await Promise.all([runImport(id), runImport(id)]);
    await runImport(id);
    expect((await commit()).status).toBe(409);
    expect((await api(hr).post(`/imports/${id}/recheck`)).status).toBe(409);
    const job = await prisma.importJob.findUniqueOrThrow({ where: { publicId: id } });
    expect(job.status).toBe('completed');
    expect(job.committedAt).toBeTruthy();
    expect(await prisma.leaveLedger.count({ where: { year: 2097, note: 'Opening balance (import)' } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: id, action: 'import' } })).toBe(1);
  });

  it('rolls back credits and reports a commit failure separately from spreadsheet errors', async () => {
    const id = await balances(2098);
    expect((await api(hr).post(`/imports/${id}/commit`)).status).toBe(202);
    const fail = vi.spyOn(auditLog, 'audit').mockRejectedValueOnce(new Error('internal test detail'));
    try { await runImport(id); } finally { fail.mockRestore(); }
    const result = (await api(hr).get(`/imports/${id}`)).body;
    expect(result).toMatchObject({ status: 'failed', committedAt: null, okRows: 0, totals: { valid: 0 } });
    expect(result.errors[0].message).toContain('commit failed');
    expect(result.errors[0].message).not.toContain('internal test detail');
    expect(await prisma.leaveLedger.count({ where: { year: 2098, note: 'Opening balance (import)' } })).toBe(0);
  });

  it('recovers stale attempts, preserves live ones and recognizes pre-migration commits', async () => {
    const actor = await prisma.user.findFirstOrThrow();
    const start = (startedAt: Date | null) => prisma.importJob.create({ data: {
      type: 'leave_balances', dryRun: false, createdBy: actor.id, status: 'running', startedAt,
      createdAt: new Date(0), storageKey: crypto.randomUUID(), fileName: 'stale.xlsx', totalRows: 1,
    } });
    const stale = await start(new Date(0)), live = await start(new Date()), legacy = await start(null);
    await withTx(tx => auditLog.audit(tx, null, null, { action: 'import', module: 'imports.leave_balances',
      entityId: legacy.publicId, actorId: actor.id, newValue: { rows: 1, skipped: 0 } }));
    await recoverStaleImports(new Date(Date.now() - 900_000));
    const state = (id: bigint) => prisma.importJob.findUniqueOrThrow({ where: { id } });
    expect((await state(stale.id)).status).toBe('failed');
    expect((await state(live.id)).status).toBe('running');
    expect((await state(legacy.id)).status).toBe('completed');
    expect((await api(hr).post(`/imports/${legacy.publicId}/recheck`)).status).toBe(409);
    await prisma.importJob.update({ where: { id: live.id }, data: { status: 'failed' } });
  });

  // FR-VAL-001: no silent rollover to March at either entry point.
  it('rejects impossible dates in entity settings and spreadsheet dry runs', async () => {
    const date = '2026-02-31';
    const entity = await api(hr).post('/legal-entities', { code: 'DATE-18', name: 'Date test', pack: 'IN', packFrom: date });
    expect(entity.status).toBe(400);
    const file = await sheet([['firstName', 'joiningDate'], ['Calendar', date]]);
    const job = await upload(hr, '/imports?type=employees&fileName=dates.xlsx', file);
    expect(job.status).toBe(202);
    await runImport(job.body.id);
    const result = await api(hr).get(`/imports/${job.body.id}`);
    expect(result.body.status).toBe('failed');
    expect(result.body.errors).toContainEqual({ row: 2, field: 'joiningDate', message: 'invalid date' });
  });

  it('dry run reports row errors and writes nothing; valid file commits', async () => {
    const before = await prisma.employee.count();
    const bad = await upload(hr, '/imports?type=employees&fileName=new.xlsx', await sheet([['firstName', 'joiningDate', 'departmentCode'], ['Asha', '2026-12-01', 'NOPE'], ['', '2026-13-01', '']]));
    expect(bad.status).toBe(202);
    await runImport(bad.body.id);
    const b = (await api(hr).get(`/imports/${bad.body.id}`)).body;
    expect(b.status).toBe('failed');
    expect(b.errors.map((e: { row: number }) => e.row)).toEqual(expect.arrayContaining([2, 3]));

    const good = await upload(hr, '/imports?type=employees&fileName=new.xlsx', await sheet([['employeeCode', 'firstName', 'joiningDate', 'managerCode'], ['IMP001', 'Asha', '2026-12-01', ''], ['IMP002', 'Bala', '2026-12-01', 'IMP001']]));
    await runImport(good.body.id);
    expect((await api(hr).get(`/imports/${good.body.id}`)).body.status).toBe('validated');
    expect(await prisma.employee.count()).toBe(before);
    expect((await api(hr).post(`/imports/${good.body.id}/commit`)).status).toBe(202);
    await runImport(good.body.id);
    expect((await api(hr).get(`/imports/${good.body.id}`)).body.status).toBe('completed');
    const bala = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'IMP002' }, include: { manager: true } });
    expect(bala.manager?.employeeCode).toBe('IMP001');
    expect((await upload(emp, '/imports?type=employees&fileName=x.xlsx', await sheet([['a']]))).status).toBe(403);
  });
});

describe('privacy', () => {
  it('consent is recorded; data export works; erasure blocked inside retention', async () => {
    expect((await api(emp).post('/me/consents', { purpose: 'geo_location', granted: true })).status).toBe(204);
    expect((await prisma.employee.findUniqueOrThrow({ where: { publicId: ids.EMP00004 } })).geoConsent).toBe(true);
    const x = await api(emp).get('/me/data-export');
    expect(x.status).toBe(200);
    expect(x.body.profile.employeeCode).toBe('EMP00004');
    expect(x.body.consents.length).toBeGreaterThan(0);
    const r = await api(emp).post('/me/data-requests', { type: 'erasure', reason: 'leaving' });
    expect(r.status).toBe(201);
    const d = await api(hr).post(`/data-requests/${r.body.id}/decide`, { approve: true, note: 'ok' });
    expect(d.status).toBe(422);
    expect((await api(emp).get('/data-requests')).status).toBe(403);
  });
});


// NK-9 / FR-OTC-003. The funding year stays fixed through the entire leave lifecycle.
describe('comp-off grant accounting', () => {
  it('uses December credit in January and never expires a newer grant twice', async () => {
    const employee = await prisma.employee.findUniqueOrThrow({ where: { publicId: ids.EMP00004 } });
    const type = await prisma.leaveType.findUniqueOrThrow({ where: { code: 'CO' } });
    const key = { employeeId: employee.id, leaveTypeId: type.id, year: 2030 };
    const grant = (workDate: string, expiry: string) => withTx(async (tx) => {
      await lockBalance(tx, key);
      const row = await tx.compOffRequest.create({ data: {
        employeeId: employee.id, workDate: toDate(workDate), days: 1, reason: 'Weekend duty',
        status: 'approved', expiresOn: toDate(expiry),
      } });
      await post(tx, key, 'credit', 1, { compOffId: row.id });
      return row;
    });
    const first = await grant('2030-12-01', '2031-01-15');
    const second = await grant('2030-12-08', '2031-02-01');
    const balance = async () => (await api(emp).get('/leave/balances?year=2031')).body.items
      .find((x: { leaveType: { code: string } }) => x.leaveType.code === 'CO')?.available ?? 0;
    expect(await balance()).toBe(2);
    const requestBody = { leaveTypeId: type.publicId, startDate: '2031-01-07', endDate: '2031-01-07' };
    const preview = await api(emp).post('/leave-requests/preview', requestBody);
    expect(preview.body.balance).toMatchObject({ available: 2, after: 1 });
    const leave = await api(emp).post('/leave-requests', { ...requestBody, reason: 'January leave' });
    expect(leave.status).toBe(201);
    expect((await api(mgr).post(`/leave-requests/${leave.body.id}/approve`, { comment: 'Approved' })).status).toBe(200);
    expect(await prisma.leaveLedger.findFirst({ where: { ...key, entryType: 'debit', compOffId: first.id } })).toBeTruthy();
    expect(await lapseCompOffs(toDate('2031-01-16'))).toBe(0);
    expect(await balance()).toBe(1);
    expect(await lapseCompOffs(toDate('2031-02-01'))).toBe(0);
    const due = () => lapseCompOffs(toDate('2031-02-02'));
    expect((await Promise.all([due(), due()])).sort()).toEqual([0, 1]);
    expect(await prisma.leaveLedger.count({ where: { compOffId: second.id, entryType: 'lapse' } })).toBe(1);
    expect(await balance()).toBe(0);
  });
});
