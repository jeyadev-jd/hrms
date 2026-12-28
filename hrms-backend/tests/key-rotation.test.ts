/**
 * NFR-SEC-009 / D-08: field-key rotation end to end on the test database. Every encrypted value is moved from
 * key k1 to a new key k2 by scripts/rotate-field-keys.ts, still decrypts to the same plaintext, then moved back.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma';
import { decrypt, encrypt, keyIdOf } from '../src/lib/crypto';
import { beforeAll } from 'vitest';

const K2 = randomBytes(32).toString('base64');
const tsx = require.resolve('tsx/cli');
const run = (activeKid: string, apply: boolean) => execFileSync(process.execPath, [tsx, 'scripts/rotate-field-keys.ts', ...(apply ? ['--apply'] : [])], {
  env: { ...process.env, FIELD_ENCRYPTION_KEYS: `k2:${K2}`, FIELD_ENCRYPTION_KEY_ID: activeKid }, encoding: 'utf8',
});
// Decrypt in a child process that holds the new key (this process only knows k1).
const decryptWithK2 = (blobs: string[]) => JSON.parse(execFileSync(process.execPath, [tsx, '-e',
  `import { decrypt } from './src/lib/crypto'; console.log(JSON.stringify(${JSON.stringify(blobs)}.map(decrypt)))`], {
  env: { ...process.env, FIELD_ENCRYPTION_KEYS: `k2:${K2}`, FIELD_ENCRYPTION_KEY_ID: 'k2' }, encoding: 'utf8' }).trim().split('\n').pop()!) as string[];

const pans = async () => (await prisma.employee.findMany({ where: { panNumber: { not: null } }, select: { id: true, panNumber: true }, orderBy: { id: 'asc' } }));
beforeAll(async () => {
  // Synthetic identifiers (not real): two encrypted values on key k1.
  await prisma.employee.update({ where: { employeeCode: 'EMP00005' }, data: { panNumber: encrypt('ABCDE1234F') } });
  await prisma.employee.update({ where: { employeeCode: 'EMP00006' }, data: { panNumber: encrypt('PQRST6789K') } });
});
afterAll(async () => { await prisma.$disconnect(); });

describe('field key rotation', () => {
  it('re-encrypts every value with the new key, keeps plaintext, and is reversible', async () => {
    const before = await pans();
    expect(before.length).toBeGreaterThan(0);
    expect(before.every((r) => keyIdOf(r.panNumber!) === 'k1')).toBe(true);
    const plain = before.map((r) => decrypt(r.panNumber!));

    expect(run('k2', false)).toContain('DRY RUN');
    expect((await pans()).every((r) => keyIdOf(r.panNumber!) === 'k1')).toBe(true); // dry run changes nothing

    expect(run('k2', true)).toContain('APPLIED · active key k2');
    const rotated = await pans();
    expect(rotated.every((r) => keyIdOf(r.panNumber!) === 'k2')).toBe(true);
    expect(decryptWithK2(rotated.map((r) => r.panNumber!))).toEqual(plain);
    expect(run('k2', false)).not.toMatch(/reencrypt\s*│\s*[1-9]/); // second pass: nothing left on the old key

    run('k1', true); // back to k1 so later test files (which only know k1) still decrypt
    const back = await pans();
    expect(back.every((r) => keyIdOf(r.panNumber!) === 'k1')).toBe(true);
    expect(back.map((r) => decrypt(r.panNumber!))).toEqual(plain);
  }, 120_000);
});
