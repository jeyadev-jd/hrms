/**
 * Breached-password check (FR-AUTH-003, security checklist): k-anonymity range lookup, refuses known-breached
 * passwords on reset/change, fails open when the lookup service is down, and can be switched off by setting.
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { assertPasswordPolicy, breachCount, setBreachLookup } from '../src/modules/auth/passwords';
import { prisma } from '../src/lib/prisma';

const sha = (p: string) => createHash('sha1').update(p).digest('hex').toUpperCase();
const BREACHED = 'Tr0ub4dor&3-breached';
let seen: string[] = [];
const fake = async (prefix: string) => {
  seen.push(prefix);
  const s = sha(BREACHED);
  return prefix === s.slice(0, 5) ? `0000000000000000000000000000000000A:0\r\n${s.slice(5)}:42\r\n` : '0000000000000000000000000000000000B:1\r\n';
};

afterEach(async () => {
  setBreachLookup(null); seen = [];
  await prisma.setting.deleteMany({ where: { key: 'security.password' } });
});

describe('breached-password check', () => {
  it('sends only the 5-character hash prefix and finds the count', async () => {
    setBreachLookup(fake);
    expect(await breachCount(BREACHED)).toBe(42);
    expect(seen).toEqual([sha(BREACHED).slice(0, 5)]);
    expect(await breachCount('a-fresh-unbreached-passphrase')).toBe(0);
  });

  it('refuses a breached password', async () => {
    setBreachLookup(fake);
    await expect(assertPasswordPolicy(BREACHED)).rejects.toMatchObject({ status: 400 });
    await expect(assertPasswordPolicy('a-fresh-unbreached-passphrase')).resolves.toBeUndefined();
  });

  it('fails open when the lookup is unreachable', async () => {
    setBreachLookup(async () => { throw new Error('timeout'); });
    expect(await breachCount(BREACHED)).toBeNull();
    await expect(assertPasswordPolicy(BREACHED)).resolves.toBeUndefined();
  });

  it('can be switched off', async () => {
    setBreachLookup(fake);
    await prisma.setting.create({ data: { key: 'security.password', value: { minLength: 10, breachCheck: 'off' } } });
    await expect(assertPasswordPolicy(BREACHED)).resolves.toBeUndefined();
    expect(seen).toEqual([]);
  });
});
