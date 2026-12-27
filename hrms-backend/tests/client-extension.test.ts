/**
 * FR-EXT-001: a client extension changes behaviour through the pack interfaces only. The base pack and the core stay
 * untouched: the base result is reproduced exactly, the extension's calculator adds its line, a replaced calculator
 * takes over, and bad extensions are refused.
 */
import { describe, expect, it } from 'vitest';
import { extendPack } from '../src/packs/extensions';
import { getPack, PACKS } from '../src/packs/registry';
import { runPack, type EngineInput } from '../src/packs/engine';
import type { Calculator } from '../src/packs/types';

const PENSION = { employee: 11, employer: 15, govtSupport: 2.5, govtSupportBelow: 20000, minSalary: 1000, maxSalary: 100000 };
const GRAT = { daysFirst5: 21, daysAfter5: 30, minYears: 1, capYears: 2 };
const input = (): EngineInput => ({
  month: 3, year: 2027, calendarDays: 31, payableDays: 31, lopDays: 0,
  structure: { lines: [
    { code: 'BASIC', name: 'Basic', monthly: 10000, isTaxable: false, sortOrder: 1, classes: ['basic'] },
    { code: 'HRA', name: 'Housing', monthly: 5000, isTaxable: false, sortOrder: 2, classes: [] },
  ], flags: {} },
  adjustments: [],
  employee: { nationality: 'IN', dateOfBirth: null, joiningDate: new Date('2024-03-01'), lastWorkingDate: null, employmentType: 'full_time', gender: null, region: 'Dubai' } as EngineInput['employee'],
  params: { pension: PENSION, gratuity: GRAT, savings: { first5: 5.83, after5: 8.33 }, dews: { first5: 5.83, after5: 8.33 }, pensionBase: 15000 },
});

// A client rule: canteen subsidy recovery, 2% of basic, as a deduction. Client code only, no core change.
const canteen: Calculator = {
  code: 'ACME_CANTEEN', label: 'Canteen recovery',
  run(ctx) {
    const basic = ctx.lines.filter((l) => l.code === 'BASIC').reduce((x, l) => x + l.amount, 0);
    ctx.lines.push({ code: 'CANTEEN', name: 'Canteen recovery', kind: 'deduction', amount: Math.round(basic * 0.02), sortOrder: 900 });
  },
};

describe('client extensions', () => {
  it('build on a pack without changing it', () => {
    const base = getPack('AE');
    const ext = extendPack(base, { code: 'ACME', name: 'Acme', base: 'AE', version: '1', addCalculators: [canteen], documentTypes: [{ code: 'acme_badge', label: 'Site badge', sensitive: false, expiryRequired: true }] });
    expect(ext.code).toBe('AE+ACME');
    expect(ext.version).toMatch(/\+acme\.1$/);
    const a = runPack(base, input()), b = runPack(ext, input());
    expect(b.lines.filter((l) => l.code !== 'CANTEEN')).toEqual(a.lines);        // base result reproduced exactly
    expect(b.lines.find((l) => l.code === 'CANTEEN')!.amount).toBe(200);
    expect(base.calculators.some((c) => c.code === 'ACME_CANTEEN')).toBe(false); // base pack object untouched
    expect(ext.documentTypes.some((d) => d.code === 'acme_badge')).toBe(true);
    expect(PACKS['AE+ACME']).toBeUndefined();                                    // not installed in this deployment
  });
  it('can replace a base calculator by code', () => {
    const base = getPack('AE');
    const target = base.calculators[0].code;
    const ext = extendPack(base, { code: 'ACME', name: 'Acme', base: 'AE', version: '1', replaceCalculators: { [target]: { code: target, label: 'Client variant', run() {} } } });
    expect(ext.calculators.find((c) => c.code === target)!.label).toBe('Client variant');
    expect(ext.calculators.length).toBe(base.calculators.length);
  });
  it('refuses unsafe extensions', () => {
    const base = getPack('IN');
    expect(() => extendPack(base, { code: 'acme', name: 'x', base: 'IN', version: '1' })).toThrow(/capitals/);
    expect(() => extendPack(base, { code: 'ACME', name: 'x', base: 'IN', version: '1', replaceCalculators: { NOPE: canteen } })).toThrow(/unknown calculators/);
    expect(() => extendPack(base, { code: 'ACME', name: 'x', base: 'IN', version: '1', addCalculators: [{ ...canteen, code: base.calculators[0].code }] })).toThrow(/clash/);
  });
});
