/**
 * DEV ONLY. Gives each synthetic demo account its own random password on the dev database
 * and writes them to .demo-passwords.json (git-ignored, mode 600). Refuses to run when
 * NODE_ENV=production or against the test database. The seed keeps SEED_PASSWORD for new
 * databases and tests; this script only changes existing demo users.
 */
import { writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import argon2 from 'argon2';
import { PrismaClient } from '@prisma/client';

if (process.env.NODE_ENV === 'production') throw new Error('demo-passwords is dev only');
if ((process.env.DATABASE_URL ?? '').includes('hrms_test')) throw new Error('not for the test database');

const USERS = ['admin', 'hr', 'manager', 'employee', 'employee2', 'auditor', 'payroll', 'payroll2'];
const ABC = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const chunk = () => Array.from({ length: 4 }, () => ABC[randomInt(ABC.length)]).join('');
const make = (u: string) => `${u[0].toUpperCase()}${u.slice(1)}-${chunk()}-${chunk()}-${randomInt(10, 99)}!`;

const prisma = new PrismaClient();
async function main() {
  const out: Record<string, string> = {};
  for (const u of USERS) {
    const email = `${u}@example.com`;
    const pw = make(u);
    const passwordHash = await argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    const r = await prisma.user.updateMany({ where: { email }, data: { passwordHash, failedAttempts: 0, lockedUntil: null } });
    if (r.count) out[email] = pw; else console.log(email, 'not found');
  }
  writeFileSync('.demo-passwords.json', JSON.stringify(out, null, 2), { mode: 0o600 });
  console.log('updated', Object.keys(out).length, 'users; see .demo-passwords.json');
}
main().finally(() => prisma.$disconnect());
