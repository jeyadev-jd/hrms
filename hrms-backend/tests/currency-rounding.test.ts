import { describe, expect, it } from 'vitest';
import { roundFor, runEngine } from '../src/packs/engine';

// FR-PEN-005: totals round to the currency's minor unit.
describe('currency rounding', () => {
  it('rounds to 2, 3 or 0 decimals by currency', () => {
    expect(roundFor('INR')(10.005)).toBe(10.01);
    expect(roundFor('KWD')(1.23456)).toBe(1.235);
    expect(roundFor('JPY')(99.6)).toBe(100);
  });
  it('engine uses the input currency for totals', () => {
    const input = (currency?: string) => ({ month: 1, year: 2027, calendarDays: 31, payableDays: 31, lopDays: 0, currency,
      structure: { lines: [{ code: 'BASIC', name: 'Basic', monthly: 1000.1234, isTaxable: true, sortOrder: 1, classes: ['basic'] }], flags: {} }, adjustments: [] });
    expect(runEngine(input('KWD') as never, []).gross).toBe(1000.123);
    expect(runEngine(input() as never, []).gross).toBe(1000.12);
  });
});
