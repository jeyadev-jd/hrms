import { describe, expect, it } from 'vitest';
import { minutesBetween, zonedInstant } from '../src/lib/dates';
import { ymdStr } from '../src/lib/validate';

describe('FR-ATT-003 local shift boundaries', () => {
  it.each([
    ['America/New_York', '2026-03-08', '03:30', '2026-03-08T07:30:00Z'],
    ['America/New_York', '2026-11-01', '02:30', '2026-11-01T07:30:00Z'],
    ['America/New_York', '2026-11-01', '01:30', '2026-11-01T05:30:00Z'],
    ['America/New_York', '2026-03-08', '02:30', '2026-03-08T07:30:00Z'],
    ['Europe/Berlin', '2026-03-29', '01:30', '2026-03-29T00:30:00Z'],
    ['Europe/Berlin', '2026-10-25', '02:30', '2026-10-25T00:30:00Z'],
    ['Australia/Lord_Howe', '2026-10-04', '02:15', '2026-10-03T15:45:00Z'],
    ['Asia/Kolkata', '2026-03-08', '00:00', '2026-03-07T18:30:00Z'],
  ])('resolves %s %s %s', (zone, date, time, utc) => {
    expect(zonedInstant(date, time, zone)).toEqual(new Date(utc));
  });

  it('measures elapsed minutes across spring and autumn overnight shifts', () => {
    const at = (date: string, time: string) => zonedInstant(date, time, 'America/New_York');
    expect(minutesBetween(at('2026-03-07', '22:00'), at('2026-03-08', '06:00'))).toBe(420);
    expect(minutesBetween(at('2026-10-31', '22:00'), at('2026-11-01', '06:00'))).toBe(540);
  });
});

describe('FR-VAL-001 calendar date validation', () => {
  it.each(['2026-02-31', '2026-02-29', '1900-02-29', '2026-04-31', '2026-13-01', '2026-00-10',
    '2026-01-00', '2026-1-20', '0000-01-01', '2026-01-01T00:00:00Z'])('rejects %s', date => {
    expect(ymdStr.safeParse(date).success).toBe(false);
  });
  it.each(['2000-02-29', '2024-02-29', '2026-02-28', '2026-12-31'])('accepts %s', date => {
    expect(ymdStr.parse(date)).toBe(date);
  });
});
