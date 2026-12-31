import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { TEST_DB } from './test-db';
import { sha256 } from '../src/lib/crypto';

// AS Phase 3: runs the real command against its own empty, migrated database.
const NAME = `${new URL(TEST_DB).pathname.slice(1)}_boot`;
const URL_ = TEST_DB.replace(/\/[^/]+$/, `/${NAME}`);
const psql = (sql: string) => execFileSync('psql', ['-q', '-v', 'ON_ERROR_STOP=1', '-d', TEST_DB, '-c', sql], { stdio: 'ignore' });
const example = JSON.parse(readFileSync('../deploy/client.example.json', 'utf8'));
const run = (config: unknown, ...args: string[]) => {
  const r = spawnSync('npx', ['tsx', 'src/bootstrap-client.ts', '-', ...args], { input: typeof config === 'string' ? config : JSON.stringify(config), encoding: 'utf8', env: { ...process.env, DATABASE_URL: URL_, SMTP_HOST: '' } });
  return { status: r.status, out: r.stdout + r.stderr };
};
let db: PrismaClient;

beforeAll(() => {
  psql(`DROP DATABASE IF EXISTS ${NAME}`);
  psql(`CREATE DATABASE ${NAME}`);
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: URL_ }, stdio: 'ignore' });
  db = new PrismaClient({ datasourceUrl: URL_ });
});
afterAll(async () => { await db.$disconnect(); psql(`DROP DATABASE IF EXISTS ${NAME}`); });

describe('bootstrap-client', () => {
  it('names the wrong fields and refuses unknown options', () => {
    const bad = run({ ...example, entity: { ...example.entity, pack: 'XX' }, admin: { email: 'nope' } });
    expect(bad.status).toBe(1);
    expect(bad.out).toContain('entity.pack');
    expect(bad.out).toContain('admin.email');
    expect(run(example, '--aply').status).toBe(1);
    expect(run('{oops').out).toContain('not valid JSON');
  });

  it('a dry run changes nothing', async () => {
    const r = run(example);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('nothing changed');
    expect([await db.role.count(), await db.user.count(), await db.location.count()]).toEqual([0, 0, 0]);
  });

  it('will not promise an email without a mail server', () => {
    expect(run(example, '--apply').out).toContain('SMTP_HOST');
  });

  it('sets up the client with no demo data and gives the admin a working link', async () => {
    const r = run(example, '--apply', '--print-link');
    expect(r.status, r.out).toBe(0);
    const token = r.out.match(/#token=(\S+)/)![1];
    const users = await db.user.findMany({ include: { roles: { include: { role: true } }, resetTokens: true } });
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ email: 'admin@example.com', mustChangePassword: true, mfaEnabled: false });
    expect(users[0].roles.map((x) => x.role.name)).toEqual(['Super Admin']);
    expect(users[0].resetTokens.map((t) => t.tokenHash)).toEqual([sha256(token)]);
    expect(await db.employee.count()).toBe(0);
    const ent = await db.legalEntity.findMany();
    expect(ent).toHaveLength(1);
    expect(ent[0]).toMatchObject({ code: 'EXAMPLE-IN', packCode: 'IN', currency: 'INR' });
    expect((await db.location.findFirstOrThrow()).legalEntityId).toBe(ent[0].id);
    expect(await db.approvalFlow.count()).toBe(8);
    expect((await db.leaveType.findMany({ orderBy: { code: 'asc' } })).map((t) => t.code)).toEqual(['CL', 'CO', 'EL', 'LOP', 'SL']);
  });

  it('a second run keeps the client\'s own changes and does not add a second admin', async () => {
    const hr = await db.role.findUniqueOrThrow({ where: { name: 'HR Admin' } });
    await db.rolePermission.deleteMany({ where: { roleId: hr.id, permission: { resource: 'letters' } } });
    await db.leaveType.update({ where: { code: 'CL' }, data: { annualQuota: 8 } });
    await db.user.updateMany({ data: { mustChangePassword: false } });
    const before = await db.rolePermission.count();
    const r = run(example, '--apply', '--print-link');
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('nothing, all present');
    expect(r.out).not.toContain('#token=');
    expect(await db.rolePermission.count()).toBe(before);
    expect(Number((await db.leaveType.findUniqueOrThrow({ where: { code: 'CL' } })).annualQuota)).toBe(8);
    expect(await db.user.count()).toBe(1);
  });

  it('refuses another company, another admin, and a database with demo data', () => {
    expect(run({ ...example, entity: { ...example.entity, code: 'OTHER' } }, '--apply', '--print-link').out).toContain('already belongs to EXAMPLE-IN');
    expect(run({ ...example, admin: { email: 'second@example.com' } }, '--apply', '--print-link').out).toContain('different Super Admin');
    const demo = spawnSync('npx', ['tsx', 'src/bootstrap-client.ts', '-'], { input: JSON.stringify(example), encoding: 'utf8', env: { ...process.env, DATABASE_URL: TEST_DB } });
    expect(demo.status).toBe(1);
    expect(demo.stderr).toContain('already belongs to');
  });
}, 120_000);
