/**
 * Changes from the HRMS SRS v0.3 review (15 Dec 2026). Each test names the drawback (D) or change (CR) it covers.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { calculate, codeWages, type PayInput } from '../src/modules/payroll/engine';
import { DEFAULT_RATES, ptOverlap, lwfRules, DEFAULT_LWF } from '../src/modules/payroll/statutory';
import { ageAdjusted, annualTax, BUILT_IN_REGIMES, hraExemption, cappedSections, taxForms, taxBreakdown } from '../src/modules/payroll/tds';
import { gratuityAmount } from '../src/modules/payroll/payroll.service';
import { addWorkingDays } from '../src/modules/payroll/settlement';
import { itcBlocker, placeOfSupply } from '../src/modules/gst/gst';
import { grantsNeedMfa } from '../src/modules/rbac/catalog';
import { settingVersion, api, login, upload, type Session } from './helpers';
import request from 'supertest';
import { app } from './helpers';

const NEW = BUILT_IN_REGIMES.find((r) => r.regime === 'new' && r.fyStartYear === 2026)!;
const OLD = BUILT_IN_REGIMES.find((r) => r.regime === 'old' && r.fyStartYear === 2026)!;

function input(basic: number, other: number, over: Partial<PayInput> = {}): PayInput {
  return {
    month: 6, calendarDays: 30, payableDays: 30, lopDays: 0,
    structure: {
      lines: [
        { code: 'BASIC', name: 'Basic', monthly: basic, isTaxable: true, isPfWage: true, isEsiWage: true, sortOrder: 1 },
        { code: 'SPECIAL', name: 'Special', monthly: other, isTaxable: true, isPfWage: false, isEsiWage: true, sortOrder: 3 },
      ],
      pfApplicable: true, esiApplicable: false, ptApplicable: false, declaredDeductions: 0,
    },
    adjustments: [], rates: { ...DEFAULT_RATES, pfOnActualWage: true }, ptSlabs: [], tax: { regime: NEW, ytdTaxableIncome: 0, ytdTds: 0, monthsLeftInclThis: 10 },
    ...over,
  };
}

describe('India pack calculations (CR-10, CR-11)', () => {
  it('D19: rebate marginal relief - ₹12.1 lakh taxable pays ₹10,000 + cess, not ₹61,500', () => {
    const gross = 1210000 + NEW.standardDeduction;
    const t = taxBreakdown(gross, NEW);
    expect(t.taxOnIncome).toBe(61500);
    expect(t.totalTax).toBe(10400);
    expect(annualTax(1200000 + NEW.standardDeduction, NEW)).toBe(0);
  });

  it('D15: Labour Codes - Basic at 30% is topped up to half of pay for PF', () => {
    expect(codeWages(30000, 100000, { enabled: true, minShare: 0.5 })).toEqual({ wages: 50000, addBack: 20000 });
    expect(codeWages(60000, 100000, { enabled: true, minShare: 0.5 })).toEqual({ wages: 60000, addBack: 0 });
    const off = calculate(input(30000, 70000));
    const on = calculate(input(30000, 70000, { wageRule: { enabled: true, minShare: 0.5 } }));
    expect(off.statutory.epfEmployee).toBe(3600);
    expect(on.statutory.epfEmployee).toBe(6000);
    expect(on.statutory.codeWagesAddBack).toBe(20000);
  });

  it('D25: fixed 30-day month - 2 LOP days in a 31-day month cost 2/30 of pay', () => {
    const r = calculate(input(15000, 15000, { calendarDays: 31, payableDays: 31, lopDays: 2, payDivisor: 30 }));
    expect(r.gross).toBe(28000);
    const cal = calculate(input(15000, 15000, { calendarDays: 31, payableDays: 31, lopDays: 2 }));
    expect(cal.gross).toBe(28064.52);
  });

  it('D16: statutory bonus monthly for eligible wages, none above the ceiling', () => {
    const bonus = { enabled: true, rate: 0.0833, eligibilityCeiling: 21000, calcCeiling: 7000 };
    expect(calculate(input(10000, 8000, { bonus })).statutory.bonus).toBe(583.1);
    expect(calculate(input(30000, 30000, { bonus })).statutory.bonus).toBe(0);
  });

  it('D16: gratuity - 15/26 × wages × years, part-year of 6+ months rounds up, fixed-term after 1 year, capped', () => {
    const policy = { enabled: true, minYears: 5, fixedTermMinYears: 1, daysPerYear: 15, divisor: 26, cap: 2000000 };
    const g = gratuityAmount({ joining: new Date('2019-01-01'), lastDay: new Date('2026-08-15'), monthlyWages: 52000, fixedTerm: false, policy });
    expect(g).toEqual({ years: 8, amount: 240000 });
    expect(gratuityAmount({ joining: new Date('2023-01-01'), lastDay: new Date('2026-08-15'), monthlyWages: 52000, fixedTerm: false, policy })).toBeNull();
    expect(gratuityAmount({ joining: new Date('2025-01-01'), lastDay: new Date('2026-08-15'), monthlyWages: 26000, fixedTerm: true, policy })).toEqual({ years: 2, amount: 30000 });
    expect(gratuityAmount({ joining: new Date('1990-01-01'), lastDay: new Date('2026-08-15'), monthlyWages: 500000, fixedTerm: false, policy })!.amount).toBe(2000000);
  });

  it('D20: age-based old-regime slabs, HRA exemption, section caps, previous employer TDS', () => {
    expect(ageAdjusted(OLD, 65).slabs[0].upTo).toBe(300000);
    expect(ageAdjusted(OLD, 82).slabs[0].upTo).toBe(500000);
    expect(ageAdjusted(NEW, 82)).toBe(NEW);
    expect(hraExemption({ hraReceived: 240000, basic: 600000, rentPaid: 300000, metro: true })).toBe(240000);
    expect(hraExemption({ hraReceived: 240000, basic: 600000, rentPaid: 150000, metro: false })).toBe(90000);
    expect(cappedSections({ '80C': 200000, '80D': 25000 })).toBe(175000);
    const fresh = calculate(input(80000, 20000, { tax: { regime: NEW, ytdTaxableIncome: 0, ytdTds: 0, monthsLeftInclThis: 6 } })).statutory.tds;
    const joiner = calculate(input(80000, 20000, { tax: { regime: NEW, ytdTaxableIncome: 0, ytdTds: 0, monthsLeftInclThis: 6, prevEmployerIncome: 1000000, prevEmployerTds: 20000 } })).statutory.tds;
    expect(joiner).toBeGreaterThan(fresh);
  });

  it('D18: Form 130 / Form 138 and "tax year" from 2026-27; old names before', () => {
    expect(taxForms(2026)).toMatchObject({ annualCertificate: 'Form 130', quarterlyReturn: 'Form 138', yearLabel: 'Tax year 2026-27' });
    expect(taxForms(2025)).toMatchObject({ annualCertificate: 'Form 16', quarterlyReturn: 'Form 24Q', yearLabel: 'FY 2025-26' });
  });

  it('D31: overlapping PT bands are refused; month and gender rows are separate groups', () => {
    expect(ptOverlap([{ state: 'Karnataka', minSalary: 0, maxSalary: 25000, month: null }, { state: 'Karnataka', minSalary: 25000, maxSalary: null, month: null }])).toMatch(/Overlapping/);
    expect(ptOverlap([{ state: 'Karnataka', minSalary: 0, maxSalary: 24999.99, month: null }, { state: 'Karnataka', minSalary: 25000, maxSalary: null, month: null }, { state: 'Karnataka', minSalary: 25000, maxSalary: null, month: 2 }])).toBeNull();
  });

  it('CR-06: settlement due date counts working days', () => {
    expect(addWorkingDays('2026-12-18', 2)).toBe('2026-12-22'); // Fri -> Tue
  });
});

describe('GST claim rules (CR-07)', () => {
  it('D22: hotel and restaurant bills are supplied where the property is', () => {
    expect(placeOfSupply({ kind: 'hotel', supplierState: '27', buyerState: '33', stated: null, employeeState: '33' })).toBe('27');
    expect(placeOfSupply({ kind: 'service', supplierState: '27', buyerState: '33', stated: null, employeeState: '29' })).toBe('33');
  });
  it('D23: credit needs the company GSTIN, a registration in that state, and no s.17(5) block', () => {
    const base = { category: 'lodging', kind: 'hotel' as const, taxType: 'IntraState' as const, placeOfSupply: '27', gstRate: 12, companyGstins: ['33AAPFU0939F1ZW', '27AAPFU0939F1ZV'] };
    expect(itcBlocker({ ...base, buyerGstin: '27AAPFU0939F1ZV' })).toBeNull();
    expect(itcBlocker({ ...base, buyerGstin: null })).toMatch(/company GSTIN/);
    expect(itcBlocker({ ...base, companyGstins: ['33AAPFU0939F1ZW'], buyerGstin: '33AAPFU0939F1ZW' })).toMatch(/not registered/);
    expect(itcBlocker({ ...base, category: 'food', kind: 'restaurant', buyerGstin: '27AAPFU0939F1ZV' })).toMatch(/17\(5\)/);
  });
});

describe('access control (CR-09)', () => {
  it('D14: any role with sensitive access at dept/all scope needs 2-step sign-in', () => {
    expect(grantsNeedMfa([{ resource: 'payslips', scope: 'all' }])).toBe(true);
    expect(grantsNeedMfa([{ resource: 'payslips', scope: 'own' }, { resource: 'employees', scope: 'all' }])).toBe(false);
  });

  let auditor: Session, hr: Session, emp: Session, pay1: Session, pay2: Session;
  beforeAll(async () => {
    // auth.test.ts locks this account on purpose (FR-AUTH-004); test DB only.
    await prisma.user.update({ where: { email: 'auditor@example.com' }, data: { failedAttempts: 0, lockedUntil: null } });
    [auditor, hr, emp, pay1, pay2] = await Promise.all([login('auditor@example.com'), login('hr@example.com'), login('employee@example.com'), login('payroll@example.com'), login('payroll2@example.com')]);
  });

  it('D12: the seeded Auditor signs in with 2-step and cannot read pay, claims or files', async () => {
    const first = await request(app).post('/api/v1/auth/login').send({ email: 'auditor@example.com', password: 'Demo-Passw0rd!' });
    expect(first.body.mfaRequired).toBe(true);
    for (const url of ['/payroll-runs', '/payslips', '/reimbursements', '/documents/expiring']) expect((await api(auditor).get(url)).status).toBe(403);
    expect((await api(auditor).get('/audit-logs')).status).not.toBe(403);
  });

  it('D13: a manager can list a team member\'s files but cannot open an ID proof (needs employee_sensitive)', async () => {
    const mgr = await login('manager@example.com');
    const e = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00004' } });
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    const up = await upload(emp, `/employees/${e.publicId}/documents?type=pan&fileName=pan-card.pdf`, PDF);
    expect(up.status).toBe(201);
    expect((await api(mgr).get(`/employees/${e.publicId}/documents`)).status).toBe(200);
    expect((await api(mgr).post(`/documents/${up.body.id}/link`)).status).toBe(403);
    expect((await api(hr).post(`/documents/${up.body.id}/link`)).status).toBe(200);
  });

  it('CR-11: employee submits a tax declaration, payroll approves, unknown sections are refused', async () => {
    const year = 2026;
    expect((await api(emp).put(`/me/tax-declarations/${year}`, { regime: 'old', sections: { '80Z': 1000 } })).status).toBe(400);
    const s = await api(emp).put(`/me/tax-declarations/${year}`, { regime: 'old', prevEmployerIncome: 100000, prevEmployerTds: 5000, rentPaidAnnual: 180000, metroCity: true, sections: { '80C': 150000 } });
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ status: 'submitted', label: 'Tax year 2026-27' });
    expect((await api(emp).post(`/tax-declarations/${s.body.id}/approve`, {})).status).toBe(403);
    expect((await api(pay1).post(`/tax-declarations/${s.body.id}/reject`, {})).status).toBe(400);
    const ok = await api(pay1).post(`/tax-declarations/${s.body.id}/approve`, {});
    expect(ok.body.status).toBe('approved');
    expect((await api(emp).get(`/me/tax-declarations/${year}`)).body).toMatchObject({ annualCertificate: 'Form 130', declaration: { status: 'approved' } });
  });

  it('CR-04/05: settings come with declarations; LWF empty list falls back to built-in rules (table 4.2a)', async () => {
    const r = await api(hr).get('/settings');
    const policy = r.body.items.find((i: { key: string }) => i.key === 'payroll.policy');
    expect(policy.fields.map((f: { name: string }) => f.name)).toEqual(['payableDaysBasis', 'missingAttendanceIsLop', 'encashmentDivisor', 'makerChecker', 'attendanceCutoffDay']); // + D28 cut-off (CR-13)
    expect((await api(hr).put('/settings/payroll.policy', { version: await settingVersion('payroll.policy'), value: { payableDaysBasis: 'fixed_31' } })).status).toBe(400);
    expect((await api(hr).put('/settings/payroll.lwf', { version: await settingVersion('payroll.lwf'), value: { rules: [] } })).status).toBe(204);
    expect(await lwfRules()).toEqual(DEFAULT_LWF);
    expect((await api(hr).put('/settings/payroll.lwf', { version: await settingVersion('payroll.lwf'), value: { disabled: true } })).status).toBe(204);
    expect(await lwfRules()).toEqual([]);
    await api(hr).put('/settings/payroll.lwf', { version: await settingVersion('payroll.lwf'), value: { disabled: false } });
  });

  it('CR-06: off-cycle final settlement needs a separation and gets a due date; D27: self-finalise needs the policy and a reason', async () => {
    const e = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00005' } });
    expect((await api(pay1).post('/payroll-runs/off-cycle', { employeeIds: [e.publicId], reason: 'final_settlement' })).status).toBe(422);
    const lwd = new Date(); lwd.setUTCDate(1); lwd.setUTCMonth(lwd.getUTCMonth() + 2);
    await prisma.employee.update({ where: { id: e.id }, data: { lastWorkingDate: lwd } });
    try {
      const run = await api(pay1).post('/payroll-runs/off-cycle', { employeeIds: [e.publicId], reason: 'final_settlement' });
      expect(run.status).toBe(201);
      expect(run.body).toMatchObject({ kind: 'off_cycle', reason: 'final_settlement', employeeCount: 1 });
      expect(run.body.dueDate > lwd.toISOString().slice(0, 10)).toBe(true);
      const processed = await api(pay1).post(`/payroll-runs/${run.body.id}/process`);
      expect(processed.status).toBe(200);
      expect(processed.body.employees).toBe(1);
      expect((await api(pay1).post(`/payroll-runs/${run.body.id}/finalise`, {})).status).toBe(403);
      await api(hr).put('/settings/payroll.policy', { version: await settingVersion('payroll.policy'), value: { makerChecker: 'self_with_reason', missingAttendanceIsLop: false } });
      expect((await api(pay1).post(`/payroll-runs/${run.body.id}/finalise`, {})).status).toBe(422);
      expect((await api(pay1).post(`/payroll-runs/${run.body.id}/finalise`, { selfReason: 'Only payroll person this week' })).status).toBe(204);
    } finally {
      await api(hr).put('/settings/payroll.policy', { version: await settingVersion('payroll.policy'), value: { makerChecker: 'different_user', missingAttendanceIsLop: false } });
      await prisma.employee.update({ where: { id: e.id }, data: { lastWorkingDate: null } });
      void pay2;
    }
  });
});
