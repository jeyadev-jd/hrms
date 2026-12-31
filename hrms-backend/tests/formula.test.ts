/** FR-CFG-003: restricted expression language for company salary components (never statutory logic). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { evaluateFormula, formulaRefs, parseFormula } from '../src/lib/formula';
import { api, login, type Session } from './helpers';
import { prisma } from '../src/lib/prisma';

describe('formula language', () => {
  it('evaluates arithmetic, precedence, min / max / round and references', () => {
    expect(evaluateFormula('CTC_M * 0.5', { CTC_M: 50000 })).toBe(25000);
    expect(evaluateFormula('1 + 2 * 3 - (4 - 1) / 3', {})).toBe(6);
    expect(evaluateFormula('min(BASIC * 0.4, 15000)', { BASIC: 50000 })).toBe(15000);
    expect(evaluateFormula('max(1600, -BASIC)', { BASIC: 10 })).toBe(1600);
    expect(evaluateFormula('round(1234.5)', {})).toBe(1235);
    expect(evaluateFormula('round(1234, 100)', {})).toBe(1200);
    expect(formulaRefs('round(basic * 0.4) + HRA')).toEqual(['BASIC', 'HRA']);
  });
  it('refuses anything outside the grammar', () => {
    for (const bad of ['process.exit(1)', 'constructor', 'BASIC; 1', 'eval(1)', 'BASIC ** 2', 'BASIC[0]', '"x"', 'round', 'min()', '1 +', '(1', 'x'.repeat(201), 'BASIC = 1', '`1`'])
      expect(() => evaluateFormula(bad, { BASIC: 1 }), bad).toThrow();
    expect(() => evaluateFormula('UNKNOWN * 2', {})).toThrow(/Unknown name/);
    expect(() => evaluateFormula('1 / (BASIC - BASIC)', { BASIC: 3 })).toThrow(/Division by zero/);
    expect(() => parseFormula('(' .repeat(40) + '1' + ')'.repeat(40))).toThrow(/nested/);
  });
});

describe('salary components with formulas', () => {
  let pay: Session;
  beforeAll(async () => { pay = await login('payroll@example.com'); });
  afterAll(async () => { await prisma.$disconnect(); });

  it('validates references, previews, and builds a structure from the rules', async () => {
    const comps = (await api(pay).get('/salary-components')).body.items as { id: string; code: string; version: number }[];
    const basic = comps.find((c) => c.code === 'BASIC')!, hra = comps.find((c) => c.code === 'HRA')!;
    // HRA cannot refer to a later component, an unknown name, or itself.
    expect((await api(pay).patch(`/salary-components/${hra.id}`, { version: hra.version, calc: 'formula', formula: 'SPECIAL * 0.1' })).status).toBe(400);
    expect((await api(pay).patch(`/salary-components/${hra.id}`, { version: hra.version, calc: 'formula', formula: 'FOO + 1' })).status).toBe(400);
    expect((await api(pay).patch(`/salary-components/${hra.id}`, { version: hra.version, calc: 'formula', formula: 'HRA' })).status).toBe(400);
    // BASIC has no rule yet (amount per employee), so HRA cannot use it.
    expect((await api(pay).patch(`/salary-components/${hra.id}`, { version: hra.version, calc: 'formula', formula: 'BASIC * 0.4' })).body.message).toMatch(/entered per employee/);
    expect((await api(pay).patch(`/salary-components/${basic.id}`, { version: basic.version, calc: 'formula', formula: 'round(CTC_M * 0.5)' })).status).toBe(200);
    const h = await api(pay).patch(`/salary-components/${hra.id}`, { version: hra.version, calc: 'formula', formula: 'min(round(BASIC * 0.4), 20000)' });
    expect(h.status).toBe(200);
    expect(h.body.formula).toBe('min(round(BASIC * 0.4), 20000)');

    const pv = await api(pay).post('/salary-components/preview', { ctcAnnual: 1_200_000 });
    expect(pv.status).toBe(200);
    const by = Object.fromEntries((pv.body.lines as { code: string; monthly: number }[]).map((l) => [l.code, l.monthly]));
    expect(by).toMatchObject({ BASIC: 50000, HRA: 20000, SPECIAL: 30000 });
    expect(pv.body.monthlyTotal).toBe(100000);
    expect((await api(pay).post('/salary-components/preview', { ctcAnnual: 1_200_000, extra: 1 })).status).toBe(400);

    const emp = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00006' } });
    const s = await api(pay).post(`/employees/${emp.publicId}/salary-structures`, { effectiveFrom: '2027-03-01', ctcAnnual: 600000, useFormulas: true }).set('Idempotency-Key', `f-${Date.now()}`);
    expect(s.status).toBe(201);
    const lines = Object.fromEntries((s.body.lines as { code: string; monthly: number }[]).map((l) => [l.code, l.monthly]));
    expect(lines).toMatchObject({ BASIC: 25000, HRA: 10000, SPECIAL: 15000 });

    // BASIC cannot lose its rule while HRA's formula reads it.
    expect((await api(pay).patch(`/salary-components/${basic.id}`, { version: basic.version + 1, calc: 'fixed' })).body.message).toMatch(/HRA uses BASIC/);
    // Back to the seeded rules (dependent first) so other test files see the default setup.
    expect((await api(pay).patch(`/salary-components/${hra.id}`, { version: hra.version + 1, calc: 'fixed', formula: null })).status).toBe(200);
    expect((await api(pay).patch(`/salary-components/${basic.id}`, { version: basic.version + 1, calc: 'fixed', formula: null })).status).toBe(200);
  });
});
