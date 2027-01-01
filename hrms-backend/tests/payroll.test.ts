import { beforeAll, describe, expect, it, vi } from 'vitest';
import { getPack } from '../src/packs/registry';
import { prisma, withTx } from '../src/lib/prisma';
import { lockBalance, post } from '../src/modules/leave/ledger';
import { settingVersion, api, login, type Session } from './helpers';

let emp: Session, mgr: Session, hr: Session, pay1: Session, pay2: Session;
let ids: Record<string, string>;
const now = new Date();
// The month before last: other files write attendance up to about 16 days back, which early in a month falls in
// the previous month, and this file closes its month for good.
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
const PERIOD = prev.toISOString().slice(0, 7);
let runId: string, claimAdjustmentId: string;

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
    claimAdjustmentId = adj!.publicId;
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

// JD-9 / FR-PAY-011 / FR-PAY-014: settle the actual year to date, including earlier employment once.
describe('India final salary and annual tax statement', () => {
  it('stops forecasting at exit and reconciles both employers against the frozen declaration', async () => {
    const entity = await api(hr).post('/legal-entities', { code: 'JD9', name: 'Tax example', pack: 'IN' });
    expect(entity.status).toBe(201);
    const e = await prisma.employee.create({ data: {
      employeeCode: 'JD9001', firstName: 'Demo', joiningDate: new Date('2026-05-01'), lastWorkingDate: new Date('2026-06-30'),
      dateOfBirth: new Date('1960-02-01'), legalEntityId: (await prisma.legalEntity.findUniqueOrThrow({ where: { publicId: entity.body.id } })).id,
    } });
    const component = async (code: string) => (await prisma.salaryComponent.findUniqueOrThrow({ where: { code } })).id;
    await prisma.salaryStructure.create({ data: {
      employeeId: e.id, effectiveFrom: e.joiningDate, ctcAnnual: 1680000, taxRegime: 'new', declaredDeductions: 9000,
      pfApplicable: false, esiApplicable: false, ptApplicable: false,
      lines: { create: [{ componentId: await component('BASIC'), monthlyAmount: 100000 }, { componentId: await component('HRA'), monthlyAmount: 40000 }] },
    } });
    const declaration = await prisma.taxDeclaration.create({ data: {
      employeeId: e.id, taxYear: 2026, regime: 'old', status: 'approved', submissionNo: 1, sections: { '80C': 200000 },
      rentPaidAnnual: 120000, metroCity: true, prevEmployerIncome: 850000, prevEmployerTds: 40000,
    } });
    const process = async (id: string) => {
      const url = `/payroll-runs/${id}`;
      expect((await api(pay1).put(`${url}/lop`, { employeeId: e.publicId, lopDays: 0, reason: 'Full attendance' })).status).toBe(204);
      expect((await api(pay1).post(`${url}/process`)).body.employees).toBe(1);
      expect((await api(pay2).post(`${url}/finalise`)).status).toBe(204);
      const slip = await prisma.payslip.findFirstOrThrow({ where: { employeeId: e.id, run: { publicId: id } } });
      return (slip.snapshot as { statutory: Record<string, number> }).statutory;
    };
    const regular = await api(pay1).post('/payroll-runs', { period: '2026-05', legalEntityId: entity.body.id });
    expect(regular.status).toBe(201);
    const may = await process(regular.body.id);
    expect(may.projectedAnnualIncome).toBe(850000 + 11 * 140000);
    const exit = await api(pay1).post('/payroll-runs/off-cycle', { employeeIds: [e.publicId], reason: 'final_settlement' });
    expect(exit.status).toBe(201);
    const june = await process(exit.body.id);
    expect(june.projectedAnnualIncome).toBe(1130000);
    expect(june.tds).toBeGreaterThan(0);
    expect(june.tds + may.tds + 40000).toBe(june.projectedAnnualTax);
    // A later submission must not change the declaration applied to this settlement.
    await prisma.taxDeclaration.update({ where: { id: declaration.id }, data: { status: 'submitted', submissionNo: 2, prevEmployerIncome: 0, sections: {} } });
    const { annualStatement } = await import('../src/packs/in/certificate');
    const statement = await annualStatement(prisma, e, 2026);
    expect(statement).toMatchObject({
      gross: 280000, taxable: 280000, exemption: 80000, deducted: may.tds + june.tds, balance: 0,
      basis: { submissionNo: 1, prevEmployerIncome: 850000, prevEmployerTds: 40000, regime: { regime: 'old' } },
      tax: { chapterVIA: 150000, taxable: 850000, totalTax: june.projectedAnnualTax },
    });
    // JD-9: no old-regime exemptions under the new regime, and no pending inputs.
    const { taxBasis, BUILT_IN_REGIMES } = await import('../src/packs/in/tds');
    const fallback = { taxRegime: 'old', declaredDeductions: 9000 };
    expect(taxBasis(BUILT_IN_REGIMES, 2026, null, fallback, { ...declaration, regime: 'new' }))
      .toMatchObject({ deductions: 0, rentPaid: 0, prevEmployerTds: 40000 });
    expect(taxBasis(BUILT_IN_REGIMES, 2026, null, fallback, { ...declaration, status: 'submitted' }))
      .toMatchObject({ deductions: 9000, rentPaid: 0, prevEmployerTds: 0, prevEmployerIncome: 0 });
    const url = `/form16/2026?employeeId=${e.publicId}`;
    expect((await api(emp).get(url)).status).toBe(403);
    const pdf = await api(pay1).get(url).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (d: Buffer) => chunks.push(d));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });
});

// JD-2 / FR-SEP-004 / FR-LEV-002: pay the unused leave once, on finalisation only.
describe('settlement leave ledger', () => {
  it.each(['IN', 'AE'])('itemises and debits only available leave for %s', async pack => {
    const entity = await api(hr).post('/legal-entities', { code: `JD2-${pack}`, name: `Settlement ${pack}`, pack });
    expect(entity.status).toBe(201);
    const employee = await prisma.employee.create({ data: {
      employeeCode: `JD2${pack}`, firstName: 'Demo', joiningDate: new Date('2027-01-01'), lastWorkingDate: new Date('2027-02-28'),
      legalEntityId: (await prisma.legalEntity.findUniqueOrThrow({ where: { publicId: entity.body.id } })).id,
    } });
    const employeeId = employee.id;
    const basic = await prisma.salaryComponent.findUniqueOrThrow({ where: { code: 'BASIC' } });
    await prisma.salaryStructure.create({ data: {
      employeeId, effectiveFrom: employee.joiningDate, ctcAnnual: 360000, pfApplicable: false, esiApplicable: false, ptApplicable: false,
      lines: { create: [{ componentId: basic.id, monthlyAmount: 30000 }] },
    } });
    const extra = await prisma.leaveType.create({ data: { code: `JD2${pack}`, name: 'Settlement leave', encashable: true } });
    const earned = await prisma.leaveType.findUniqueOrThrow({ where: { code: 'EL' } });
    const casual = await prisma.leaveType.findUniqueOrThrow({ where: { code: 'CL' } });
    const key = (leaveTypeId: bigint, year = 2027) => ({ employeeId, leaveTypeId, year });
    await withTx(async tx => {
      for (const k of [key(earned.id), key(extra.id), key(casual.id), key(earned.id, 2026)]) {
        await lockBalance(tx, k);
        await post(tx, k, 'credit', 4);
      }
      await post(tx, key(earned.id), 'reserve', 0.5);
    });
    // An in-service encashment already posted its own debit. Only the remaining days are due.
    const manual = await api(hr).post('/leave-encashments', {
      employeeId: employee.publicId, leaveTypeId: earned.publicId, period: '2027-02', days: 1, reason: 'Before separation',
    });
    expect(manual.status).toBe(201);
    const run = pack === 'IN'
      ? await api(pay1).post('/payroll-runs/off-cycle', { employeeIds: [employee.publicId], reason: 'final_settlement' })
      : await api(pay1).post('/payroll-runs', { period: '2027-02', legalEntityId: entity.body.id });
    expect(run.status).toBe(201);
    const url = `/payroll-runs/${run.body.id}`;
    const debits = () => prisma.leaveLedger.findMany({
      where: { employeeId, entryType: 'debit', note: { startsWith: 'Encashed in final settlement' } }, orderBy: { leaveTypeId: 'asc' },
    });
    expect((await api(pay1).post(`${url}/process`)).status).toBe(200);
    if (pack === 'IN') {
      const review = (await api(pay1).get(url)).body;
      expect((await api(pay1).post(`${url}/unlock-attendance`, { reason: 'Off-cycle run cannot unlock', processedAt: review.processedAt })).body.code).toBe('LOCKED');
    }
    const slip = await prisma.payslip.findFirstOrThrow({ where: { employeeId, run: { publicId: run.body.id } }, include: { lines: true } });
    const amount = Number(slip.lines.find(l => l.componentCode === (pack === 'IN' ? 'LEAVE_ENC' : 'LEAVE_PAY')
      && Number(l.amount) !== manual.body.amount)?.amount);
    expect(amount).toBeGreaterThan(0);
    expect(slip.snapshot).toMatchObject({ encashment: { days: 6.5, amount, items: [
      { leaveTypeId: String(earned.id), year: 2027, days: 2.5 },
      { leaveTypeId: String(extra.id), year: 2027, days: 4 },
    ] } });
    if (pack === 'AE') expect(slip.snapshot).toMatchObject({ leavePay: { days: 6.5, amount } });
    // A review generated before JD-2 cannot be paid without a breakdown.
    await prisma.payslip.update({ where: { id: slip.id }, data: { snapshot: { encashment: { days: 6.5, amount } } } });
    expect((await api(pay2).post(`${url}/finalise`)).body.code).toBe('PAYROLL_INPUTS_CHANGED');
    expect((await api(pay1).post(`${url}/process`)).status).toBe(200);
    await withTx(async tx => {
      await lockBalance(tx, key(extra.id));
      await post(tx, key(extra.id), 'reserve', 1);
    });
    expect((await api(pay2).post(`${url}/finalise`)).body.code).toBe('PAYROLL_INPUTS_CHANGED');
    expect((await api(pay1).post(`${url}/process`)).status).toBe(200);
    expect(await debits()).toHaveLength(0);
    expect((await api(pay2).post(`${url}/finalise`)).status).toBe(204);
    expect((await api(pay2).post(`${url}/finalise`)).status).toBe(409);
    expect((await debits()).map(d => [d.leaveTypeId, d.year, Number(d.days)])).toEqual([[earned.id, 2027, 2.5], [extra.id, 2027, 3]]);
    for (const id of [earned.id, extra.id]) {
      const b = await prisma.leaveBalance.findUniqueOrThrow({ where: { employeeId_leaveTypeId_year: key(id) } });
      expect(Number(b.used) + Number(b.pending)).toBe(Number(b.allocated));
    }
  });
});

// JD-3 / FR-PEN-004: the employee, not the request key or the run, identifies a settlement.
describe('duplicate final settlements', () => {
  const period = '2027-03';
  const create = (employeeIds: string[]) => api(pay1).post('/payroll-runs/off-cycle', { employeeIds, reason: 'final_settlement' });

  it('serialises overlapping requests, rejects the whole duplicate group and lets the original run be reprocessed', async () => {
    const entity = await api(hr).post('/legal-entities', { code: 'JD3', name: 'Settlement checks', pack: 'IN' });
    expect(entity.status).toBe(201);
    const legalEntityId = (await prisma.legalEntity.findUniqueOrThrow({ where: { publicId: entity.body.id } })).id;
    const basic = await prisma.salaryComponent.findUniqueOrThrow({ where: { code: 'BASIC' } });
    const hire = (suffix: string, lastWorkingDate: Date | null = new Date('2027-03-31')) => prisma.employee.create({ data: {
      employeeCode: 'JD3' + suffix, firstName: 'Demo', legalEntityId,
      joiningDate: new Date('2027-01-01'), lastWorkingDate,
    } });
    const a = await hire('A'), b = await hire('B'), c = await hire('C', null);
    for (const emp of [a, b, c]) {
      await prisma.salaryStructure.create({ data: {
        employeeId: emp.id, effectiveFrom: emp.joiningDate, ctcAnnual: 360000,
        lines: { create: [{ componentId: basic.id, monthlyAmount: 30000 }] },
      } });
    }
    const attempts = await Promise.all([create([a.publicId]), create([a.publicId])]);
    expect(attempts.map(r => r.status).sort()).toEqual([201, 409]);
    expect(attempts.find(r => r.status === 409)?.body.code).toBe('DUPLICATE_SETTLEMENT');
    const runId = attempts.find(r => r.status === 201)!.body.id;
    const url = `/payroll-runs/${runId}`;
    expect((await create([b.publicId, a.publicId])).status).toBe(409);
    expect(await prisma.payrollRun.count({ where: { legalEntityId } })).toBe(1);
    expect((await api(pay1).post(`${url}/process`)).status).toBe(200);
    expect((await api(pay1).post(`${url}/process`)).status).toBe(200);
    expect((await create([a.publicId])).status).toBe(409);
    expect((await api(pay1).post('/payroll-runs/off-cycle', { employeeIds: [a.publicId], reason: 'correction' })).status).toBe(409);

    // The regular run can pay B but cannot include A's settlement.
    const regular = await api(pay1).post('/payroll-runs', { period, legalEntityId: entity.body.id });
    expect(regular.status).toBe(201);
    const monthly = `/payroll-runs/${regular.body.id}`;
    // JD-5: the previous review still owns this adjustment until its replacement publishes.
    const extra = await api(pay1).post('/payroll/adjustments', {
      employeeId: c.publicId, period, kind: 'earning', code: 'BONUS', label: 'Bonus', amount: 500, reason: 'Before separation',
    });
    expect(extra.status).toBe(201);
    expect((await api(pay1).post(`${monthly}/process`)).body.employees).toBe(2);
    expect((await create([b.publicId])).body.code).toBe('DUPLICATE_SETTLEMENT');

    // C's existing review predates the separation and must give way to the new settlement.
    await prisma.employee.update({ where: { id: c.id }, data: { lastWorkingDate: new Date('2027-03-31') } });
    const late = await create([c.publicId]);
    expect(late.status).toBe(201);
    const lateUrl = `/payroll-runs/${late.body.id}`;
    expect((await api(pay1).post(`${lateUrl}/process`)).status).toBe(200);
    expect((await api(pay2).post(`${monthly}/finalise`)).body.code).toBe('PAYROLL_INPUTS_CHANGED');
    expect((await api(pay1).post(`${monthly}/process`)).body.employees).toBe(1);
    expect((await api(pay2).post(`${lateUrl}/finalise`)).body.code).toBe('PAYROLL_INPUTS_CHANGED');
    expect((await api(pay1).post(`${lateUrl}/process`)).status).toBe(200);
    expect((await api(pay2).post(`${lateUrl}/finalise`)).status).toBe(204);

    // Simulate an overlapping run created before JD-3. It cannot be processed
    // over the current review, and even two existing reviews cannot both lock.
    const original = await prisma.payrollRun.findUniqueOrThrow({ where: { publicId: runId }, include: { payslips: true } });
    const legacy = await prisma.payrollRun.create({ data: {
      period: original.period, employeeIds: [a.id], legalEntityId, kind: 'off_cycle', reason: 'final_settlement', dueDate: original.dueDate,
    } });
    const legacyUrl = `/payroll-runs/${legacy.publicId}`;
    expect((await api(pay1).post(`${legacyUrl}/process`)).body.code).toBe('DUPLICATE_SETTLEMENT');
    const slip = original.payslips[0];
    await withTx(async tx => {
      await tx.payrollRun.update({ where: { id: legacy.id }, data: { status: 'processing' } });
      await tx.payslip.create({ data: {
        runId: legacy.id, employeeId: a.id, calendarDays: slip.calendarDays, payableDays: slip.payableDays, lopDays: slip.lopDays,
        gross: slip.gross, deductions: slip.deductions, net: slip.net, employerCost: slip.employerCost, snapshot: slip.snapshot!,
      } });
      await tx.payrollRun.update({ where: { id: legacy.id }, data: {
        status: 'review', processedBy: original.processedBy, processedAt: original.processedAt, ratesSnapshot: original.ratesSnapshot!,
      } });
    });
    const checks = await Promise.all([url, legacyUrl].map(path => api(pay2).post(`${path}/finalise`)));
    expect(checks.map(r => r.status).sort()).toEqual([204, 409]);
    expect(checks.find(r => r.status === 409)?.body.code).toBe('DUPLICATE_SETTLEMENT');
    expect((await create([a.publicId])).status).toBe(409);
    expect((await api(pay2).post(`${monthly}/finalise`)).status).toBe(204);
    expect((await create([b.publicId])).status).toBe(409);
    for (const employee of [a, b, c]) {
      expect(await prisma.payslip.count({ where: { employeeId: employee.id, run: { status: 'finalised' } } })).toBe(1);
      await prisma.employee.update({ where: { id: employee.id }, data: { lastWorkingDate: new Date('2027-04-01') } });
      expect((await create([employee.publicId])).body.code).toBe('DUPLICATE_SETTLEMENT');
    }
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
    // JD-5 / FR-PAY-005: force an error after one employee has completed.
    for (const day of ['10', '11']) {
      const created = await api(hr).patch(`/attendance/days/${ids.EMP00004}/${PERIOD}-${day}`, { status: 'present', reason: 'Attendance fixture' });
      expect(created.status).toBeLessThan(300);
    }
    expect((await api(hr).post('/attendance/lock', { from: `${PERIOD}-11`, to: `${PERIOD}-11` })).status).toBe(200);
    const pack = getPack('IN');
    const original = pack.employeeInputs;
    const lookup = vi.spyOn(pack, 'employeeInputs').mockImplementationOnce(original).mockRejectedValueOnce(new Error('JD-5 calculation failure'));
    try {
      expect((await api(pay1).post(`/payroll-runs/${runId}/process`)).status).toBe(500);
      expect(lookup.mock.calls).toHaveLength(2);
      expect(lookup.mock.calls[0][0]).not.toBe(lookup.mock.calls[1][0]);
    } finally { lookup.mockRestore(); }
    expect((await api(pay1).get(`/payroll-runs/${runId}`)).body.status).toBe('draft');
    expect(await prisma.payslip.count({ where: { run: { publicId: runId } } })).toBe(0);
    expect((await prisma.attendanceDay.findFirstOrThrow({ where: { employee: { publicId: ids.EMP00004 }, date: new Date(`${PERIOD}-10`) } })).isLocked).toBe(false);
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

  // JD-5 / FR-ATT-010: only the locks held by this review can be reopened.
  it('preserves the prior review on a failed retry and requires fresh processing after unlock', async () => {
    const url = `/payroll-runs/${runId}`;
    const run = await prisma.payrollRun.findUniqueOrThrow({ where: { publicId: runId } });
    const unlock = { processedAt: run.processedAt!.toISOString(), reason: 'Correct attendance before closing' };
    expect((await api(emp).post(`${url}/unlock-attendance`, unlock)).status).toBe(403);
    expect((await api(pay1).post(`${url}/unlock-attendance`, { ...unlock, reason: '   ' })).status).toBe(400);
    expect((await api(pay1).post(`${url}/unlock-attendance`, { ...unlock, processedAt: prev.toISOString() })).body.code).toBe('STALE_VERSION');
    const where = { runId: run.id };
    const before = await prisma.payslip.findMany({ where, select: { id: true }, orderBy: { id: 'asc' } });
    const pack = getPack('IN');
    const lookup = vi.spyOn(pack, 'employeeInputs').mockRejectedValueOnce(new Error('JD-5 retry failure'));
    try {
      expect((await api(pay1).post(`${url}/process`)).status).toBe(500);
    } finally { lookup.mockRestore(); }
    expect(await prisma.payslip.findMany({ where, select: { id: true }, orderBy: { id: 'asc' } })).toEqual(before);
    expect(await prisma.attendanceDay.count({ where: { payrollLockId: run.id } })).toBeGreaterThan(0);
    const opened = await api(pay1).post(`${url}/unlock-attendance`, unlock);
    expect(opened.status).toBe(200);
    expect(opened.body.unlocked).toBeGreaterThan(0);
    expect((await api(pay1).get(url)).body).toMatchObject({ status: 'draft', totals: null, processedAt: null });
    expect(await prisma.payslip.count({ where })).toBe(0);
    expect(await prisma.payrollAdjustment.count({ where })).toBe(0);
    expect(await prisma.attendanceDay.count({ where: { payrollLockId: run.id } })).toBe(0);
    expect(await prisma.auditLog.findFirst({ where: { action: 'unlock', module: 'attendance', entityId: runId } })).toMatchObject({ newValue: { reason: unlock.reason } });
    expect((await api(pay2).post(`${url}/finalise`)).status).toBe(409);
    const correct = async (day: string) => {
      const { version } = await prisma.attendanceDay.findFirstOrThrow({ where: { employee: { publicId: ids.EMP00004 }, date: new Date(`${PERIOD}-${day}`) } });
      return api(hr).patch(`/attendance/days/${ids.EMP00004}/${PERIOD}-${day}`, { status: 'present', reason: 'Attendance correction', version });
    };
    expect((await correct('11')).body.code).toBe('LOCKED');
    expect((await correct('10')).status).toBeLessThan(300);
    expect((await api(pay1).post(`${url}/process`)).body.employees).toBe(8);
    expect((await correct('10')).body.code).toBe('LOCKED');
  });

  // JD-1 / FR-PAY-007: a checker must approve exactly the inputs the processor reviewed.
  it('keeps the run in review after late claims, arrears, encashments, edits and removals', async () => {
    const url = `/payroll-runs/${runId}`;
    const stale = async () => {
      const result = await api(pay2).post(`${url}/finalise`);
      expect(result.status).toBe(409);
      expect(result.body.code).toBe('PAYROLL_INPUTS_CHANGED');
      expect((await api(pay1).get(url)).body).toMatchObject({ status: 'review', finalisedAt: null });
    };
    const reprocess = async () => expect((await api(pay1).post(`${url}/process`)).status).toBe(200);
    // Move the approved fixture into this test month, as if approval happened during review.
    const claim = await prisma.payrollAdjustment.update({ where: { publicId: claimAdjustmentId }, data: { period: prev } });
    await stale();
    await reprocess();
    // Detaching an otherwise identical claim must also block finalisation.
    await prisma.payrollAdjustment.update({ where: { publicId: claimAdjustmentId }, data: { runId: null } });
    await stale();
    await reprocess();
    for (const code of ['ARREARS', 'LEAVE_ENC']) {
      const added = await api(pay1).post('/payroll/adjustments', {
        employeeId: ids.EMP00004, period: PERIOD, kind: 'earning', code, label: code, amount: 350, reason: 'Late input',
      });
      expect(added.status).toBe(201);
      await stale();
      await reprocess();
      const where = { publicId: added.body.id };
      await prisma.payrollAdjustment.update({ where, data: { amount: 375 } });
      await stale();
      await reprocess();
      await prisma.payrollAdjustment.delete({ where });
      await stale();
      await reprocess();
    }
    expect((await prisma.reimbursementClaim.findUniqueOrThrow({ where: { id: claim.reimbursementId! } })).status).toBe('approved');
    expect((await api(pay1).put(`${url}/lop`, { employeeId: ids.EMP00004, lopDays: 0.5, reason: 'Late correction' })).status).toBe(204);
    await stale();
    await reprocess();
  });

  it('requires reprocessing for a legacy review and ignores unassigned inputs in another month', async () => {
    const url = `/payroll-runs/${runId}`;
    await prisma.payrollRun.update({ where: { publicId: runId }, data: { ratesSnapshot: {} } });
    expect((await api(pay2).post(`${url}/finalise`)).body.code).toBe('PAYROLL_INPUTS_CHANGED');
    expect((await api(pay1).post(`${url}/process`)).status).toBe(200);
    const later = await api(pay1).post('/payroll/adjustments', {
      employeeId: ids.EMP00004, period: now.toISOString().slice(0, 7), kind: 'earning',
      code: 'ARREARS', label: 'Next month', amount: 120, reason: 'Future adjustment',
    });
    expect(later.status).toBe(201);
  });

  it('maker-checker: processor cannot finalise, second officer can', async () => {
    expect((await api(pay1).post(`/payroll-runs/${runId}/finalise`)).status).toBe(403);
    expect((await api(pay2).post(`/payroll-runs/${runId}/finalise`)).status).toBe(204);
    const paid = await prisma.payrollAdjustment.findUniqueOrThrow({ where: { publicId: claimAdjustmentId }, include: { reimbursement: true } });
    expect(paid.reimbursement?.status).toBe('paid');
    expect((await api(pay1).post(`/payroll-runs/${runId}/process`)).status).toBe(409);
    expect((await api(pay1).post(`/payroll-runs/${runId}/unlock-attendance`, { reason: 'Attempt after finalisation', processedAt: prev.toISOString() })).body.code).toBe('LOCKED');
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
