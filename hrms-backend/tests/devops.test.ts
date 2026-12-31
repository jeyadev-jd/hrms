/** Ashwin's tasks AS-1..AS-11: database role, exports, keys, audit gate, worker, long jobs, paging, deploy settings. */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { api, login, type Session } from './helpers';
import { prisma, withTx, type Tx } from '../src/lib/prisma';
import { putObject, getObject } from '../src/lib/storage';
import { failExport, purgeExports, renderExport } from '../src/modules/platform/exports';
import { claimTask, finishTask, heartbeat, maintenance, runJobs } from '../src/worker';
import { healthDetails, beat } from '../src/lib/monitor';

let admin: Session, hr: Session;
beforeAll(async () => { [admin, hr] = await Promise.all([login('admin@example.com'), login('hr@example.com')]); });
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
afterAll(async () => { await prisma.systemHeartbeat.deleteMany({ where: { component: { startsWith: 'task:' } } }); await prisma.$disconnect(); });

describe('AS-1 least-privilege database role', () => {
  const asApp = async (sql: string) => {
    const undo = new Error('undo');
    let failure = '';
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL ROLE hrms_app');
      await tx.$executeRawUnsafe(sql);
      throw undo;
    }).catch((e: Error) => { if (e !== undo) failure = e.message; });
    return failure;
  };
  it('can use every application table', async () => {
    const missing = await prisma.$queryRaw<{ relname: string }[]>`
      SELECT relname::text FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND NOT relispartition
        AND relname NOT IN ('_prisma_migrations') AND NOT has_table_privilege('hrms_app', oid, 'SELECT')`;
    expect(missing).toEqual([]);
  });
  it.each([
    ['UPDATE audit_logs SET action = action'], ['DELETE FROM leave_ledger'], ['DELETE FROM rule_revisions'],
    ['DELETE FROM audit_logs_default'], ['TRUNCATE jobs'], ['SELECT * FROM _prisma_migrations'], ['INSERT INTO workflow_edges SELECT * FROM workflow_edges'],
  ])('is refused: %s', async (sql) => { expect(await asApp(sql)).toMatch(/permission denied/); });
  it('is refused schema changes', async () => {
    expect(await asApp('CREATE TABLE sneaky (id int)')).toMatch(/permission denied/);
    expect(await asApp('ALTER TABLE jobs DISABLE TRIGGER ALL')).toMatch(/must be owner/);
  });
  it('can still create the next audit partition, and gets no direct rights on it', async () => {
    const month = "(date_trunc('month', now()) + interval '20 months')::date";
    expect(await asApp(`SELECT hrms_ensure_audit_partition(${month})`)).toBe('');
    const undo = new Error('undo');
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SELECT hrms_ensure_audit_partition(${month})`);
      const [r] = await tx.$queryRawUnsafe<{ open: boolean }[]>(`SELECT has_table_privilege('hrms_app', 'audit_logs_' || to_char(${month}, 'YYYY_MM'), 'SELECT, INSERT, UPDATE, DELETE') AS open`);
      expect(r.open).toBe(false);
      throw undo;
    }).catch((e) => { if (e !== undo) throw e; });
  });
});

describe('AS-4 export retry and expiry', () => {
  const queued = async (rows: unknown, expiresAt = new Date(Date.now() + 86_400_000)) => {
    const rowsKey = await putObject('exports-src', Buffer.from(typeof rows === 'string' ? rows : JSON.stringify(rows)));
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'hr@example.com' } });
    const e = await prisma.exportFile.create({ data: { userId: user.id, report: 'headcount', format: 'xlsx', rows: 1, expiresAt } });
    return { e, p: { exportId: e.id.toString(), rowsKey, name: 'headcount', title: 'Headcount', cols: [{ key: 'a', label: 'A' }] } };
  };
  const state = (id: bigint) => prisma.exportFile.findUniqueOrThrow({ where: { id } });

  it('keeps the export queued and its rows after a failure, so a retry succeeds', async () => {
    const { e, p } = await queued([{ a: 1 }]);
    await expect(renderExport({ ...p, cols: null }, false)).rejects.toThrow();
    expect((await state(e.id)).status).toBe('queued');
    await renderExport(p, false);
    expect((await state(e.id)).status).toBe('ready');
    await expect(getObject(p.rowsKey)).rejects.toThrow(); // the stored rows are gone once the file exists
  });
  it('fails after the last attempt, tells the requester and removes the rows', async () => {
    const { e, p } = await queued('not json');
    await expect(renderExport(p, true)).rejects.toThrow();
    expect((await state(e.id)).status).toBe('failed');
    await expect(getObject(p.rowsKey)).rejects.toThrow();
    expect(await prisma.notification.count({ where: { userId: e.userId, type: 'export', title: { contains: 'could not be made' } } })).toBe(1);
    await failExport(p, 'again'); // no second notice
    expect(await prisma.notification.count({ where: { userId: e.userId, type: 'export', title: { contains: 'could not be made' } } })).toBe(1);
  });
  it('gives no link after the expiry time, even before the file is purged', async () => {
    const { e, p } = await queued([{ a: 1 }]);
    await renderExport(p);
    expect((await api(hr).post(`/me/exports/${e.publicId}/link`)).status).toBe(200);
    await prisma.exportFile.update({ where: { id: e.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await api(hr).post(`/me/exports/${e.publicId}/link`)).body.code).toBe('NOT_READY');
    expect((await api(hr).get('/me/exports')).body.items.find((x: { id: string }) => x.id === e.publicId).status).toBe('expired');
    await purgeExports();
    expect((await state(e.id)).storageKey).toBeNull();
  });
});

describe('AS-5 field keys without FIELD_ENCRYPTION_KEY', () => {
  const k = () => randomBytes(32).toString('base64');
  it('reads the keyring from a command, and needs a blind-index key when k1 is absent', async () => {
    vi.stubEnv('FIELD_ENCRYPTION_KEY', '');
    vi.stubEnv('FIELD_KEYS_COMMAND', `echo k7:${k()}`);
    vi.stubEnv('FIELD_ENCRYPTION_KEY_ID', 'k7');
    vi.resetModules();
    await expect(import('../src/lib/crypto')).rejects.toThrow(/BLIND_INDEX_KEY/);
    vi.stubEnv('BLIND_INDEX_KEY', k());
    vi.resetModules();
    const c = await import('../src/lib/crypto');
    const blob = c.encrypt('synthetic');
    expect(blob.startsWith('v2.k7.')).toBe(true);
    expect(c.decrypt(blob)).toBe('synthetic');
  });
  it('reads the keyring from a file', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'hrms-keys-'));
    try {
      writeFileSync(path.join(dir, 'ring'), `k1:${k()}\n`, { mode: 0o600 });
      vi.stubEnv('FIELD_ENCRYPTION_KEY', '');
      vi.stubEnv('FIELD_KEYS_FILE', path.join(dir, 'ring'));
      vi.resetModules();
      const c = await import('../src/lib/crypto');
      expect(c.decrypt(c.encrypt('synthetic'))).toBe('synthetic');
    } finally { rmSync(dir, { recursive: true }); }
  });
  it('does not start without any key source', async () => {
    for (const v of ['FIELD_ENCRYPTION_KEY', 'FIELD_ENCRYPTION_KEYS', 'FIELD_KEYS_FILE', 'FIELD_KEYS_COMMAND']) vi.stubEnv(v, '');
    vi.resetModules();
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(import('../src/config/env')).rejects.toThrow();
    expect(said.mock.calls.flat().join(' ')).toContain('FIELD_ENCRYPTION_KEY');
    said.mockRestore();
  });
});

describe('AS-6 dependency audit gate', () => {
  const gate = (stdout: string, exit: number) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'hrms-audit-'));
    try {
      const npm = path.join(dir, 'npm.js');
      writeFileSync(npm, `process.stdout.write(${JSON.stringify(stdout)}); process.exitCode = ${exit};`);
      return spawnSync(process.execPath, ['scripts/audit-check.mjs'], { env: { ...process.env, npm_execpath: npm }, encoding: 'utf8' }).status;
    } finally { rmSync(dir, { recursive: true }); }
  };
  const report = (vulnerabilities: object) => JSON.stringify({ auditReportVersion: 2, vulnerabilities });
  const bad = { x: { via: [{ severity: 'high', url: 'https://github.com/advisories/GHSA-test-test-test', title: 'synthetic' }] } };
  it.each([
    ['a clean report passes', report({}), 0, 0],
    ['an unknown high advisory fails', report(bad), 1, 1],
    ['no output fails', '', 1, 1],
    ['a registry error fails', '{"error":{"code":"ENOTFOUND"}}', 1, 1],
    ['an error exit without findings fails', report({}), 1, 1],
    ['an unexpected exit code fails', report({}), 7, 1],
  ])('%s', (_name, out, exit, want) => { expect(gate(out, exit)).toBe(want); });
});

describe('AS-7 worker', () => {
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  it('gives a task to one worker, remembers it across restarts and retries a failure early', async () => {
    const HOUR = 3_600_000;
    expect((await Promise.all([1, 2, 3, 4].map(() => claimTask('t1', HOUR)))).filter(Boolean).length).toBe(1);
    await finishTask('t1', HOUR, null);
    expect(await claimTask('t1', HOUR)).toBe(false);
    await finishTask('t1', HOUR, 'boom');
    expect(await claimTask('t1', HOUR)).toBe(false);
    await prisma.$executeRaw`UPDATE system_heartbeats SET beat_at = beat_at - interval '16 minutes' WHERE component = 'task:t1'`;
    expect(await claimTask('t1', HOUR)).toBe(true);
    // Claimed and abandoned: another worker takes over after the lease.
    await prisma.$executeRaw`UPDATE system_heartbeats SET beat_at = now() - interval '6 minutes' WHERE component = 'task:t1'`;
    expect(await claimTask('t1', HOUR)).toBe(true);
  });
  it('flags one piece of work that never ends, although the heartbeat is fresh', async () => {
    await beat('worker', { tasks: {}, current: { what: 'export.render', since: ago(45).toISOString() } });
    expect((await healthDetails()).checks.find((c) => c.name === 'worker')).toMatchObject({ ok: false, detail: 'running export.render for 45 min' });
    await heartbeat();
    expect((await healthDetails()).checks.find((c) => c.name === 'worker')?.ok).toBe(true);
    await prisma.systemHeartbeat.deleteMany({ where: { component: 'worker' } });
  });
  it('requeues an abandoned job, and ends one that used its attempts', async () => {
    const mk = (attempts: number, runAt: Date) => prisma.job.create({ data: { name: 'test.none', payload: {}, status: 'running', attempts, runAt } });
    const [lost, dead, live] = await Promise.all([mk(1, ago(20)), mk(5, ago(20)), mk(1, ago(1))]);
    await maintenance.stuckJobs();
    const status = async (id: bigint) => (await prisma.job.findUniqueOrThrow({ where: { id } })).status;
    expect([await status(lost.id), await status(dead.id), await status(live.id)]).toEqual(['queued', 'failed', 'running']);
    await prisma.job.deleteMany({ where: { name: 'test.none' } });
  });
  it('runs a queued job once with two passes at the same time', async () => {
    await prisma.job.updateMany({ where: { status: 'queued' }, data: { runAt: new Date(Date.now() + 3_600_000) } });
    const j = await prisma.job.create({ data: { name: 'test.none', payload: {} } });
    await Promise.all([runJobs(), runJobs()]);
    expect(await prisma.job.findUniqueOrThrow({ where: { id: j.id } })).toMatchObject({ attempts: 1, status: 'queued', lastError: 'no handler for test.none' });
    await prisma.job.deleteMany({ where: { name: 'test.none' } });
  });
  it('sends each reminder once, also after a missed day', async () => {
    const e = await prisma.employee.findFirstOrThrow({ where: { workEmail: 'employee@example.com' } });
    // Nine days left: the exact 15-day mark was missed.
    await prisma.employee.update({ where: { id: e.id }, data: { probationEndDate: new Date(new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10)), status: 'active' } });
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'hr@example.com' } });
    const count = () => prisma.notification.count({ where: { userId: user.id, type: 'probation', title: { contains: `(${e.employeeCode})` } } });
    await maintenance.probationReminders();
    await maintenance.probationReminders();
    expect(await count()).toBe(1);
    await prisma.employee.update({ where: { id: e.id }, data: { probationEndDate: e.probationEndDate, status: e.status } });
  });
  it('reminds approvers once per step, however late the worker is', async () => {
    const e = await prisma.employee.findFirstOrThrow({ where: { workEmail: 'employee@example.com' } });
    const type = await prisma.leaveType.findFirstOrThrow({ where: { isPaid: true } });
    const day = new Date('2024-05-15');
    const leave = await prisma.leaveRequest.create({ data: { employeeId: e.id, leaveTypeId: type.id, startDate: day, endDate: day, totalDays: 1, reason: 'reminder test', status: 'pending' } });
    const flow = await prisma.approvalFlow.findFirst({ where: { requestType: 'leave' } });
    const r = await prisma.approvalRequest.create({ data: { requestType: 'leave', requesterId: e.id, leaveRequestId: leave.id, flowId: flow?.id } });
    await prisma.$executeRaw`UPDATE approval_requests SET updated_at = now() - interval '30 days' WHERE id = ${r.id}`;
    const marked = async () => (await prisma.approvalRequest.findUniqueOrThrow({ where: { id: r.id } })).lastRemindedAt;
    await maintenance.approvalReminders();
    const first = await marked();
    const sent = await prisma.notification.count({ where: { type: 'approval_reminder' } });
    expect(first).not.toBeNull();
    expect(sent).toBeGreaterThan(0);
    await maintenance.approvalReminders();
    expect(await marked()).toEqual(first);
    expect(await prisma.notification.count({ where: { type: 'approval_reminder' } })).toBe(sent);
    await prisma.approvalRequest.delete({ where: { id: r.id } });
    await prisma.leaveRequest.delete({ where: { id: leave.id } });
  });
  it('every maintenance task runs cleanly', async () => {
    for (const [name, run] of Object.entries(maintenance)) await expect(run(), name).resolves.toBeUndefined();
  });
});

describe('AS-8 long transactions', () => {
  const timeout = async (tx: Tx) => (await tx.$queryRaw<{ statement_timeout: string }[]>`SHOW statement_timeout`)[0].statement_timeout;
  it('raise the statement timeout for themselves only', async () => {
    const usual = await withTx(timeout);
    expect(await withTx(timeout, { timeoutMs: 300_000 })).toBe('1min');
    expect(await withTx(timeout)).toBe(usual);
  });
});

describe('AS-10 long lists are paged', () => {
  it.each([
    ['/attendance/daily?date=2026-11-02'], ['/documents/expiring?days=365'], ['/checklist-tasks?'], ['/leave/calendar?from=2026-01-01&to=2026-12-31'],
  ])('%s', async (url) => {
    const r = await api(hr).get(`${url}&pageSize=1`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ page: 1, pageSize: 1, total: expect.any(Number) });
    if (!url.startsWith('/leave')) expect(r.body.items.length).toBeLessThanOrEqual(1); // the calendar pages people, not requests
    expect((await api(hr).get(`${url}&pageSize=101`)).status).toBe(400);
  });
  it('the approvals inbox says when there is more', async () => {
    expect((await api(admin).get('/approvals/pending')).body.hasMore).toBe(false);
  });
});

describe('AS-2 / AS-11 deployment files', () => {
  const file = (f: string) => readFileSync(path.join(__dirname, '../../deploy', f), 'utf8');
  it('the example settings pass validation once the keys are filled in', async () => {
    for (const line of file('env.prod.example').split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m) vi.stubEnv(m[1], m[2]);
    }
    vi.stubEnv('FIELD_ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    vi.stubEnv('ACCESS_TOKEN_SECRET', randomBytes(32).toString('hex'));
    vi.resetModules();
    expect((await import('../src/config/env')).env.METRICS_TOKEN!.length).toBeGreaterThanOrEqual(24);
  });
  it('the API and worker never use the owner account', () => {
    const c = file('docker-compose.prod.yml');
    for (const s of ['api', 'worker']) expect(c.split(`\n  ${s}:\n`)[1].split(/\n {2}\w[\w-]*:\n/)[0]).toMatch(/postgresql:\/\/hrms_app:/);
  });
});
