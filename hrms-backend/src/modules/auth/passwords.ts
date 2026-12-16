import { getSetting } from '../../lib/settings';
import { badRequest } from '../../lib/errors';
import argon2 from 'argon2';
import { z } from 'zod';

// FR-AUTH-003: short deny-list of the most common passwords (extend from a full list in production).
const COMMON = new Set(
  `password password1 password123 123456789 1234567890 12345678910 qwerty123 qwertyuiop iloveyou1 welcome123 welcome@123
  admin12345 administrator letmein123 football1 baseball1 sunshine1 princess1 dragon1234 monkey1234 abc1234567 abcdefghij
  passw0rd123 p@ssw0rd123 p@ssword123 changeme123 trustno1234 1q2w3e4r5t 1qaz2wsx3edc zaq12wsxcde qazwsxedc123 india12345
  india@1234 password@1 password@123 Password@123 Welcome@1 test123456 company123 hrms123456 employee123`
    .split(/\s+/)
    .map((p) => p.toLowerCase()),
);

export const passwordSchema = z
  .string()
  .min(10, 'at least 10 characters')
  .max(128)
  .refine((p) => !COMMON.has(p.toLowerCase()), 'this password is too common');

const OPTS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
export const hashPassword = (p: string) => argon2.hash(p, OPTS);

/** Returns { ok, rehash } - rehash when the stored hash uses older parameters (FR-AUTH-002). */
export async function verifyPassword(hash: string, plain: string): Promise<{ ok: boolean; rehash: boolean }> {
  if (!hash.startsWith('$argon2')) return { ok: false, rehash: false }; // legacy bcrypt: see README
  const ok = await argon2.verify(hash, plain).catch(() => false);
  return { ok, rehash: ok && argon2.needsRehash(hash, OPTS) };
}

// Constant-ish time for unknown users so login timing does not reveal which emails exist.
let dummy: string | null = null;
export async function burnTime(plain: string) {
  dummy ??= await hashPassword('dummy-password-for-timing');
  await argon2.verify(dummy, plain).catch(() => false);
}

/** D3 / table 4.2a: the minimum length is the security.password setting (never below 10, FR-AUTH-003). */
export async function assertPasswordPolicy(p: string) {
  const { minLength } = await getSetting<{ minLength: number }>('security.password');
  if (p.length < Math.max(10, minLength)) throw badRequest(`Password must be at least ${Math.max(10, minLength)} characters`, [{ path: 'newPassword', message: `at least ${Math.max(10, minLength)} characters` }]);
}
