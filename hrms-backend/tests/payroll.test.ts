import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { settingVersion, api, login, type Session } from './helpers';

let emp: Session, mgr: Session, hr: Session, pay1: Session, pay2: Session;
let ids: Record<string, string>;
const now = new Date();
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const PERIOD = prev.toISOString().slice(0, 7);
let runId: string;

beforeAll(async () => {
  [emp, mgr, hr, pay1, pay2] = await Promise.all([login('employee@example.com'), login('manager@example.com'), login('hr@example.com'), login('payroll@example.com'), login('payroll2@example.com')]);
  ids = Object.fromEntries((await prisma.employee.findMany({ select: { publicId: true, employeeCode: true } })).map((r) => [r.employeeCode, r.publicId]));
  // Demo data has no punches for last month; treat missing attendance as present for this test.
  expect((await api(hr).put('/settings/payroll.policy', { version: await settingVersion('payroll.policy'), value: { missingAttendanceIsLop: false } })).status).toBe(204);
});

describe('payroll access', () => {
  it('employees and managers cannot touch payroll runs', async () => {
    expect((await api(emp).get('/payroll-runs')).status).toBe(403);
    expect((await api(mgr).post('/payroll-runs', { period: PERIOD })).status).toBe(403);
  });
  it('employee can read own salary structure but not a colleague', async () => {
    expect((await api(emp).get(`/employees/${ids.EMP00004}/salary-structures`)).status).toBe(200);
    expect((await api(emp).get(`/employees/${ids.EMP00005}/salary-structures`)).status).toBe(403);
  });
});

describe('reimbursement with GST bill', () => {
  // CR-07 (review of v0.3, D22-D24): hotel stays are taxed where the hotel is, so a Mumbai hotel bill carries
  // CGST + SGST of Maharashtra; finance approves after the manager and owns the credit flag.
  it('rejects a bad GSTIN, taxes a hotel where it is, manager then finance approve, approval creates a payroll adjustment', async () => {
    const bad = await api(emp).post('/reimbursements', { category: 'lodging', billNumber: 'H-1', billDate: '2026-11-20', vendorName: 'Hotel', vendorGstin: '27AAPFU0939F1ZX', taxableValue: 4000, gstRate: 12 });
    expect(bad.status).toBe(400);
    const ok = await api(emp).post('/reimbursements', { category: 'lodging', billNumber: 'H-2', billDate: '2026-11-20', vendorName: 'Hotel Mumbai', vendorGstin: '27AAPFU0939F1ZV', taxableValue: 4000, gstRate: 12 });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ taxType: 'IntraState', cgst: 240, sgst: 240, igst: 0, total: 4480, placeOfSupply: '27', supplyKind: 'hotel', itcEligible: false });
    expect(ok.body.itcReason).toMatch(/company GSTIN/);
    // This claim's own approval request: other test files run in parallel on the same database and may have
    // reimbursements pending too, so never pick "the first pending reimbursement" from an inbox.
    const reqId = (await prisma.approvalRequest.findFirstOrThrow({ where: { reimbursement: { publicId: ok.body.id } } })).publicId;
    expect((await api(emp).post(`/approvals/${reqId}/approve`)).status).toBe(403);
    expect((await api(mgr).get('/approvals/pending')).body.items.some((i: { id: string }) => i.id === reqId)).toBe(true);
    expect((await api(mgr).post(`/approvals/${reqId}/approve`)).body.status).toBe('pending'); // waits for finance
    expect((await api(pay1).get('/approvals/pending')).body.items.some((i: { id: string }) => i.id === reqId)).toBe(true);
    expect((await api(pay1).post(`/approvals/${reqId}/approve`)).body.status).toBe('approved');
    const adj = await prisma.payrollAdjustment.findFirst({ where: { reimbursement: { publicId: ok.body.id } } });
    expect(adj).toMatchObject({ code: 'REIMB', isTaxable: false });
  });

  it('refuses printed IGST on a hotel bill, blocks credit on food, lets finance grant credit only when checks pass', async () => {
    const wrong = await api(emp).post('/reimbursements', { category: 'lodging', billNumber: 'H-3', billDate: '2026-11-21', vendorName: 'Hotel Mumbai', vendorGstin: '27AAPFU0939F1ZV', taxableValue: 1000, gstRate: 12, printedTax: { cgst: 0, sgst: 0, igst: 120 } });
    expect(wrong.status).toBe(400);
    const food = await api(emp).post('/reimbursements', { category: 'food', billNumber: 'R-1', billDate: '2026-11-21', vendorName: 'Cafe', vendorGstin: '27AAPFU0939F1ZV', taxableValue: 500, gstRate: 5, buyerGstin: '27AAPFU0939F1ZV' });
    expect(food.status).toBe(201);
    expect(food.body.itcReason).toMatch(/17\(5\)/);
    expect((await api(pay1).post(`/reimbursements/${food.body.id}/itc`, { eligible: true })).status).toBe(422);
    expect((await api(mgr).post(`/reimbursements/${food.body.id}/itc`, { eligible: true })).status).toBe(403);
  });
});

describe('monthly payroll run', () => {
  it('creates, processes into review with statutory totals', async () => {
    const adj = await api(pay1).post('/payroll/adjustments', { employeeId: ids.EMP00004, period: PERIOD, kind: 'earning', code: 'BONUS', label: 'Performance bonus', amount: 5000, reason: 'Q3 bonus' });
    expect(adj.status).toBe(201);
    const r = await api(pay1).post('/payroll-runs', { period: PERIOD });
    expect(r.status).toBe(201);
    runId = r.body.id;
    expect((await api(pay1).post('/payroll-runs', { period: PERIOD })).status).toBe(409);
    const p = await api(pay1).post(`/payroll-runs/${runId}/process`);
    expect(p.status).toBe(200);
    expect(p.body.employees).toBe(8);
    expect(p.body.epf).toBeGreaterThan(0);
    expect((await api(pay1).get(`/payroll-runs/${runId}`)).body.status).toBe('review');
  });

  it('ESI applies only to the low-wage employee; bonus appears on the slip', async () => {
    const slips = (await api(pay1).get(`/payslips?runId=${runId}&pageSize=50`)).body.items;
    const low = slips.find((s: { employeeId: string }) => s.employeeId === ids.EMP00005);
    const full = (await api(pay1).get(`/payslips/${low.id}`)).body;
    expect(full.lines.some((l: { code: string }) => l.code === 'ESI')).toBe(true);
    const ravi = (await api(pay1).get(`/payslips/${slips.find((s: { employeeId: string }) => s.employeeId === ids.EMP00004).id}`)).body;
    expect(ravi.lines.find((l: { code: string }) => l.code === 'BONUS').amount).toBe(5000);
    expect(ravi.lines.some((l: { code: string }) => l.code === 'ESI')).toBe(false);
    expect(ravi.lines.find((l: { code: string }) => l.code === 'PT').amount).toBe(208);
  });

  it('employees do not see draft payslips', async () => {
    expect((await api(emp).get('/payslips')).body.items).toEqual([]);
  });

  it('attendance for the period is locked once processed', async () => {
    const r = await api(hr).patch(`/attendance/days/${ids.EMP00004}/${PERIOD}-10`, { status: 'present', reason: 'late correction' });
    expect([409, 422]).toContain(r.status);
  });

  it('maker-checker: processor cannot finalise, second officer can', async () => {
    expect((await api(pay1).post(`/payroll-runs/${runId}/finalise`)).status).toBe(403);
    expect((await api(pay2).post(`/payroll-runs/${runId}/finalise`)).status).toBe(204);
    expect((await api(pay1).post(`/payroll-runs/${runId}/process`)).status).toBe(409);
  });

  it('finalised payslips are immutable in the database', async () => {
    await expect(prisma.$executeRaw`UPDATE payslips SET net = 1 WHERE run_id = (SELECT id FROM payroll_runs WHERE public_id = ${runId}::uuid)`).rejects.toThrow(/locked/);
    await expect(prisma.$executeRaw`DELETE FROM payroll_runs WHERE public_id = ${runId}::uuid`).rejects.toThrow(/locked/);
  });

  it('employee sees and downloads own payslip PDF; not a colleague’s', async () => {
    const mine = (await api(emp).get('/payslips')).body.items;
    expect(mine.length).toBe(1);
    const pdf = await api(emp).get(`/payslips/${mine[0].id}/download`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const other = (await api(pay1).get(`/payslips?runId=${runId}&employeeId=${ids.EMP00005}`)).body.items[0];
    expect((await api(emp).get(`/payslips/${other.id}`)).status).toBe(403);
  });

  it('statutory files: PF ECR, ESI, bank; then mark paid', async () => {
    const ecr = await api(pay1).get(`/payroll-runs/${runId}/files/pf-ecr`);
    expect(ecr.status).toBe(200);
    expect(ecr.text.split('\n')[0].split('#~#')).toHaveLength(11);
    const esi = await api(pay1).get(`/payroll-runs/${runId}/files/esi`);
    expect(esi.text).toContain('IP Number');
    expect((await api(emp).get(`/payroll-runs/${runId}/files/bank`)).status).toBe(403);
    expect((await api(pay2).post(`/payroll-runs/${runId}/mark-paid`, { paymentRef: 'NEFT-BATCH-001' })).status).toBe(204);
    expect((await api(pay1).get(`/payroll-runs/${runId}`)).body.status).toBe('paid');
  });
});
