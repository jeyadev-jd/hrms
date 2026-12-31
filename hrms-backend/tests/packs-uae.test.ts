/**
 * Review CR-22, FR-JUR-001..003, FR-PEN-001..005, FR-CLM-001: UAE mainland and DIFC packs through the same
 * interfaces as India, with no core change per country. Figures are the review §9 defaults.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { overtimeAmount } from '../src/modules/workforce/workforce.routes';
import { runPack, selectCalculators } from '../src/packs/engine';
import { PACKS, getPack } from '../src/packs/registry';
import { uaeGratuity } from '../src/packs/ae/calculators';
import { WPS_SIF } from '../src/packs/ae/wps';
import { VAT_CLAIM_TAX } from '../src/packs/ae';
import { amountWords } from '../src/packs/words';
import type { EngineInput } from '../src/packs/engine';
import { api, login, type Session } from './helpers';

const PENSION = { employeeRate: 0.11, employerRate: 0.15, governmentShare: 0.025, governmentShareBelow: 20000, minSalary: 1000, maxSalary: 50000, components: ['BASIC', 'HRA'] };
const GRAT = { daysFirstFive: 21, daysAfterFive: 30, minYears: 1, capMonths: 24 };
const SAV = { rateUnderFive: 0.0583, rateFiveAndOver: 0.0833 };
const DEWS = { ...SAV, excludeNationalities: ['AE', 'SA', 'KW', 'QA', 'BH', 'OM'] };

function uae(over: Partial<EngineInput['employee']> = {}, params: Record<string, unknown> = {}): EngineInput {
  return {
    month: 3, year: 2027, calendarDays: 31, payableDays: 31, lopDays: 0,
    structure: { lines: [
      { code: 'BASIC', name: 'Basic', monthly: 10000, isTaxable: false, sortOrder: 1, classes: ['basic'] },
      { code: 'HRA', name: 'Housing', monthly: 5000, isTaxable: false, sortOrder: 2, classes: [] },
    ], flags: {} },
    adjustments: [],
    employee: { nationality: 'IN', dateOfBirth: null, joiningDate: new Date('2024-03-01'), lastWorkingDate: null, employmentType: 'full_time', gender: null, region: 'Dubai', zone: null, leavesThisPeriod: false, ...over },
    params: { pension: PENSION, gratuity: GRAT, savings: SAV, dews: DEWS, pensionBase: 15000, ...params },
  };
}

describe('ADGM pack', () => {
  it('sends Emirati pension to ADPF even when the location says Dubai, and keeps gratuity', () => {
    const r = runPack(getPack('AE-ADGM'), uae({ nationality: 'AE', region: 'Dubai' }));
    expect(r.lines.find((l) => l.code === 'PENSION')!.name).toMatch(/ADPF/);
    expect(runPack(getPack('AE'), uae({ nationality: 'AE', region: 'Dubai' })).lines.find((l) => l.code === 'PENSION')!.name).toMatch(/GPSSA/);
    expect(r.accruals.some((a) => a.code === 'EOSG_PROVISION')).toBe(true);
    expect(getPack('AE-ADGM').retention).toMatchObject({ breachNotifyHours: 72, verified: false });
  });
});

describe('pack registry', () => {
  it('has India, UAE mainland, DIFC and ADGM, each complete', () => {
    expect(Object.keys(PACKS).sort()).toEqual(['AE', 'AE-ADGM', 'AE-DIFC', 'IN']);
    for (const p of Object.values(PACKS)) {
      expect(p.calculators.length).toBeGreaterThan(0);
      expect(p.settlementDue.days).toBeGreaterThan(0);
      for (const s of p.settings) expect(s.pack).toBe(p.code === 'AE-DIFC' ? 'AE-DIFC' : p.code);
    }
    expect(getPack('AE').settlementDue).toEqual({ days: 14, workingDays: false });
    expect(getPack('IN').settlementDue).toEqual({ days: 2, workingDays: true });
  });
});

describe('UAE mainland calculators', () => {
  it('no income tax; expatriate has no pension; gratuity is accrued, not paid', () => {
    const r = runPack(getPack('AE'), uae());
    expect(r.gross).toBe(15000);
    expect(r.deductions).toBe(0);
    expect(r.net).toBe(15000);
    expect(r.lines.some((l) => l.code === 'PENSION')).toBe(false);
    expect(r.accruals[0].code).toBe('EOSG_PROVISION');
    expect(r.accruals[0].amount).toBeCloseTo(((10000 * 12) / 365) * 21 / 12, 2);
  });

  it('GPSSA for a UAE national: 11% employee, 15% employer less 2.5% government share below AED 20,000', () => {
    const r = runPack(getPack('AE'), uae({ nationality: 'AE' }));
    expect(r.lines.find((l) => l.code === 'PENSION')!.amount).toBe(1650);
    expect(r.lines.find((l) => l.code === 'ER_PENSION')!.amount).toBe(1875); // 2250 - 375
    expect(r.statutory.pensionFund).toBe('GPSSA');
    expect(runPack(getPack('AE'), uae({ nationality: 'AE', region: 'Abu Dhabi' })).statutory.pensionFund).toBe('ADPF');
    expect(runPack(getPack('AE'), uae({ nationality: 'SA' })).statutory.pensionNote).toMatch(/GCC extension/);
  });

  it('gratuity: 21 days a year for 5 years, 30 after, nothing under 1 year, capped at 2 years', () => {
    expect(uaeGratuity(GRAT, 10000, new Date('2026-06-01'), new Date('2027-03-01'))).toBeNull();
    const three = uaeGratuity(GRAT, 10000, new Date('2024-03-01'), new Date('2027-03-01'))!;
    expect(three.amount).toBeCloseTo(((10000 * 12) / 365) * 21 * three.years, 0);
    const seven = uaeGratuity(GRAT, 10000, new Date('2020-01-01'), new Date('2027-01-01'))!;
    expect(seven.days).toBeCloseTo(21 * 5 + 30 * (seven.years - 5), 0);
    expect(uaeGratuity(GRAT, 10000, new Date('1990-01-01'), new Date('2027-01-01'))!.amount).toBe(240000);
  });

  it('gratuity is paid in the final settlement month', () => {
    const r = runPack(getPack('AE'), uae({ lastWorkingDate: new Date('2027-03-31'), leavesThisPeriod: true }));
    expect(r.lines.find((l) => l.code === 'EOSG')!.amount).toBeGreaterThan(0);
  });

  it('FR-PEN-003: the entity can choose the savings scheme instead of gratuity', () => {
    const r = runPack(getPack('AE'), uae(), { end_of_service: 'ae.savings_scheme' });
    expect(r.lines.find((l) => l.code === 'ER_SAVINGS')!.amount).toBe(583);
    expect(r.accruals).toHaveLength(0);
    expect(selectCalculators(getPack('AE').calculators).map((c) => c.code)).toEqual(['ae.pension', 'ae.gratuity']);
  });
});

describe('DIFC calculators', () => {
  it('DEWS 5.83% of basic under 5 years, 8.33% after; not for GCC nationals; no gratuity lump sum', () => {
    expect(runPack(getPack('AE-DIFC'), uae()).lines.find((l) => l.code === 'ER_DEWS')!.amount).toBe(583);
    expect(runPack(getPack('AE-DIFC'), uae({ joiningDate: new Date('2018-01-01') })).lines.find((l) => l.code === 'ER_DEWS')!.amount).toBe(833);
    const nat = runPack(getPack('AE-DIFC'), uae({ nationality: 'AE' }));
    expect(nat.lines.some((l) => l.code === 'ER_DEWS')).toBe(false);
    expect(nat.lines.some((l) => l.code === 'PENSION')).toBe(true);
    expect(runPack(getPack('AE-DIFC'), uae({ lastWorkingDate: new Date('2027-03-31'), leavesThisPeriod: true })).lines.some((l) => l.code === 'EOSG')).toBe(false);
  });
});

describe('UAE files, claim tax and words', () => {
  it('NK-3 / FR-EMP-003: validates the checksum and keeps routing requirements separate', () => {
    const iban = 'AE070331234567890123456';
    for (const pack of Object.values(PACKS).filter(p => p.country === 'AE')) {
      expect(pack.bankDetails('ae07 0331 2345 6789 0123 456', '')).toEqual({ accountNo: iban, ifsc: '' });
      expect(pack.bankDetails(iban.slice(0, -1) + '7', '')).toBeNull();
      expect(pack.bankDetails('123456789012', 'HDFC0001234')).toBeNull();
    }
    expect(getPack('IN').bankDetails(iban, '')).toBeNull();
    expect(getPack('IN').bankDetails('123456789012', '')).toBeNull();
  });

  it('NK-3 / FR-PAY-010: fixed and variable amounts reconcile to each net and the control total', () => {
    const out = WPS_SIF.build({
      run: { publicId: '0a1b2c3d', period: new Date('2027-03-01'), paidAt: null, currency: 'AED' },
      entity: { name: 'Demo', registrations: {} },
      slips: [900.15, 1000.25, 0].map(net => ({ net, gross: 1000, snapshot: {},
        lines: [{ code: 'BASIC', kind: 'earning' as const, amount: 1000 }] })),
    });
    const rows = out.body.trim().split('\r\n').map(row => row.split(','));
    expect(rows.slice(0, 3).map(row => row.slice(7, 9))).toEqual([['900.15', '0.00'], ['1000.00', '0.25'], ['0.00', '0.00']]);
    expect(rows[3].slice(6, 8)).toEqual(['3', '1900.40']);
  });
  it('WPS SIF has one EDR per employee and an SCR control line', () => {
    const out = WPS_SIF.build({
      run: { publicId: '0a1b2c3d-0000-4000-8000-000000000000', period: new Date('2027-03-01'), paidAt: null, currency: 'AED' },
      entity: { name: 'Demo FZ', registrations: { molEstablishmentId: '1000000000001', bankRoutingCode: '803320101' } },
      slips: [{ gross: 15000, net: 15000, snapshot: { employee: { statutoryIds: { molPersonId: '10000000000001', agentRoutingCode: '803320101' }, iban: 'AE070331234567890123456' }, days: { forSalary: 31 } }, lines: [{ code: 'BASIC', kind: 'earning', amount: 10000 }, { code: 'HRA', kind: 'earning', amount: 5000 }] }],
    });
    const rows = out.body.trim().split('\r\n');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe('EDR,10000000000001,803320101,AE070331234567890123456,2027-03-01,2027-03-31,31,15000.00,0.00,0');
    expect(rows[1]).toMatch(/^SCR,1000000000001,803320101,\d{4}-\d{2}-\d{2},\d{4},032027,1,15000.00,AED,0a1b2c3d$/);
    expect(out.name).toMatch(/\.SIF$/);
  });
  it('TRN validation and AED words', () => {
    expect(VAT_CLAIM_TAX.validateTaxId('100123456700003').ok).toBe(true);
    expect(VAT_CLAIM_TAX.validateTaxId('200123456700003').ok).toBe(false);
    expect(amountWords(15250.5, 'UAE Dirhams', 'Fils')).toBe('UAE Dirhams Fifteen Thousand Two Hundred Fifty and Fifty Fils Only');
  });
});

describe('UAE entity end to end (FR-JUR-001/002, FR-PEN-005, FR-CLM-001)', () => {
  let hr: Session, pay1: Session, pay2: Session;
  beforeAll(async () => { [hr, pay1, pay2] = await Promise.all([login('hr@example.com'), login('payroll@example.com'), login('payroll2@example.com')]); });

  it('a Dubai entity runs its own AED payroll with GPSSA, a WPS file and VAT claims', async () => {
    const ent = await api(hr).post('/legal-entities', { code: 'AE-DXB', name: 'Demo Trading LLC', pack: 'AE', registrations: { molEstablishmentId: '1000000000001', bankRoutingCode: '803320101' } });
    expect(ent.status).toBe(201);
    expect(ent.body).toMatchObject({ country: 'AE', currency: 'AED', weekendDays: [0, 6], timeZone: 'Asia/Dubai' });
    expect((await api(hr).post('/legal-entities', { code: 'X1', name: 'Bad', pack: 'AE', calculatorChoices: { end_of_service: 'in.pf' } })).status).toBe(422);
    const packs = await api(hr).get('/packs');
    expect(packs.body.items.find((p: { code: string }) => p.code === 'AE').files[0].code).toBe('wps_sif');

    const loc = await api(hr).post('/locations', { name: 'Dubai Office', state: 'Dubai', timeZone: 'Asia/Dubai', legalEntityId: ent.body.id });
    expect(loc.status).toBe(201);
    expect(loc.body.legalEntity.code).toBe('AE-DXB');

    const emp = await prisma.employee.create({ data: {
      employeeCode: 'AEX0001', firstName: 'Mariam', joiningDate: new Date('2024-01-01'), nationality: 'AE',
      locationId: (await prisma.location.findUniqueOrThrow({ where: { publicId: loc.body.id } })).id,
      statutoryIds: { molPersonId: '10000000000001', agentRoutingCode: '803320101' },
    } });
    const comp = async (code: string) => (await prisma.salaryComponent.findUniqueOrThrow({ where: { code } })).id;
    const structure = await prisma.salaryStructure.create({ data: { employeeId: emp.id, effectiveFrom: new Date('2024-01-01'), ctcAnnual: 180000, pfApplicable: false, esiApplicable: false, ptApplicable: false,
      lines: { create: [{ componentId: await comp('BASIC'), monthlyAmount: 10000 }, { componentId: await comp('HRA'), monthlyAmount: 5000 }] } } });

    // NK-3: employee inherits the location's pack. Only basic salary contributes to overtime.
    const bankPath = `/employees/${emp.publicId}/bank-accounts`;
    expect((await api(hr).post(bankPath, { accountNo: 'AE070331234567890123457' })).status).toBe(400);
    const bank = await api(hr).post(bankPath, { accountNo: 'ae07 0331 2345 6789 0123 456' });
    expect(bank.status).toBe(201);
    expect(bank.body.accountNo).toMatch(/3456$/);
    expect(bank.body.accountNo).not.toContain('0331');
    expect(await prisma.$transaction(tx => overtimeAmount(tx, emp.id, new Date('2027-02-01'), 90))).toBe(78.13);
    // NK-4 / FR-JUR-003: the employee inherits the Dubai entity through the work location.
    const previewPath = `/salary-structures/${structure.publicId}/preview`;
    const preview = await api(pay1).get(previewPath);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ currency: 'AED', gross: 15000, deductions: 1650, net: 13350 });
    expect(preview.body.lines.map((l: { code: string }) => l.code).sort()).toEqual(['BASIC', 'ER_PENSION', 'HRA', 'PENSION']);
    expect(await prisma.payslip.count({ where: { employeeId: emp.id } })).toBe(0);
    const own = await login('employee@example.com');
    expect((await api(own).get(previewPath)).status).toBe(403);
    const domestic = await prisma.salaryStructure.findFirstOrThrow({
      where: { employee: { employeeCode: 'EMP00004' } }, orderBy: { effectiveFrom: 'desc' },
    });
    const india = await api(own).get(`/salary-structures/${domestic.publicId}/preview`);
    expect(india.status).toBe(200);
    expect(india.body.currency).toBe('INR');
    expect(india.body.statutory).toHaveProperty('tds');

    const run = await api(pay1).post('/payroll-runs', { period: '2027-02', legalEntityId: ent.body.id });
    expect(run.status).toBe(201);
    expect(run.body.currency).toBe('AED');
    const processed = await api(pay1).post(`/payroll-runs/${run.body.id}/process`);
    expect(processed.status).toBe(200);
    expect(processed.body).toMatchObject({ employees: 1, gross: 15000, net: 13350, pension: 3525, currency: 'AED', pack: 'AE' });
    expect(processed.body.tds).toBeUndefined();

    const slip = await prisma.payslip.findFirstOrThrow({ where: { employeeId: emp.id }, include: { lines: true } });
    expect(slip.currency).toBe('AED');
    expect(preview.body.net).toBe(Number(slip.net));
    expect(slip.lines.map((l) => l.componentCode).sort()).toEqual(['BASIC', 'ER_PENSION', 'HRA', 'PENSION']);

    expect((await api(pay1).get(`/payroll-runs/${run.body.id}/pack-files/wps_sif`)).status).toBe(409); // not finalised
    expect((await api(pay2).post(`/payroll-runs/${run.body.id}/finalise`, {})).status).toBe(204);
    const sif = await api(pay1).get(`/payroll-runs/${run.body.id}/pack-files/wps_sif`);
    expect(sif.status).toBe(200);
    expect(sif.text).toMatch(/^EDR,10000000000001,803320101,/);
    expect(sif.text).toContain(',AE070331234567890123456,');
    expect(sif.text).toContain(',13350.00,0.00,0');
    expect(sif.text).toContain(',1,13350.00,AED,');
    expect((await api(pay1).get(`/payroll-runs/${run.body.id}/pack-files/pf_ecr`)).status).toBe(404);

    // FR-LOC-001: the UAE payslip PDF is bilingual and in AED.
    const pdf = await api(pay1).get(`/payslips/${slip.publicId}/download`).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    expect((pdf.body as Buffer).toString('latin1')).toMatch(/NotoSansArabic/);
    if (process.env.PDF_OUT) (await import('node:fs')).writeFileSync(process.env.PDF_OUT, pdf.body as Buffer);

    // Default (India) employees are not in the UAE run, and India runs exclude the UAE employee.
    const inRun = await api(pay1).post('/payroll-runs', { period: '2027-02' });
    const inProcessed = await api(pay1).post(`/payroll-runs/${inRun.body.id}/process`);
    expect(inProcessed.status).toBe(200);
    expect(await prisma.payslip.count({ where: { runId: (await prisma.payrollRun.findUniqueOrThrow({ where: { publicId: inRun.body.id } })).id, employeeId: emp.id } })).toBe(0);
    expect(inProcessed.body.currency).toBe('INR');
  });

  it('FR-CLM-001: a UAE employee claims VAT with a TRN; food VAT is not recoverable', async () => {
    const empRow = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00005' } });
    const dxb = await prisma.location.findFirstOrThrow({ where: { name: 'Dubai Office' } });
    const before = empRow.locationId;
    await prisma.employee.update({ where: { id: empRow.id }, data: { locationId: dxb.id } });
    try {
      const s = await login('employee2@example.com');
      const bill = { category: 'travel', billNumber: 'T-1', billDate: '2026-12-01', vendorName: 'Taxi LLC', taxableValue: 100, vendorTaxId: '100123456700003', taxRate: 5, printedTaxAmount: 5 };
      const ok = await api(s).post('/reimbursements', bill);
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({ taxKind: 'vat', currency: 'AED', total: 105, taxLines: [{ code: 'VAT', rate: 5, amount: 5 }] });
      expect((await api(s).post('/reimbursements', { ...bill, billNumber: 'T-2', taxRate: 18 })).status).toBe(400);
      expect((await api(s).post('/reimbursements', { ...bill, billNumber: 'T-3', vendorTaxId: '123' })).status).toBe(400);
      const food = await api(s).post('/reimbursements', { ...bill, billNumber: 'F-1', category: 'food' });
      expect(food.body.itcReason).toMatch(/not recoverable/);
      expect((await api(pay1).post(`/reimbursements/${food.body.id}/itc`, { eligible: true })).status).toBe(422);
      expect((await api(pay1).post(`/reimbursements/${ok.body.id}/itc`, { eligible: true })).status).toBe(200);
    } finally {
      await prisma.employee.update({ where: { id: empRow.id }, data: { locationId: before } });
    }
  });
});
