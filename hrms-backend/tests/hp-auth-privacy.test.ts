import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { generateSync } from 'otplib';
import { Prisma } from '@prisma/client';
import { app, api, login, mfaSecrets, PASSWORD, type Session } from './helpers';
import { prisma } from '../src/lib/prisma';
import { encrypt, blindIndex } from '../src/lib/crypto';
import { audit, hidePay, sanitize } from '../src/lib/audit';
import { createLogger, logUrl, requestLog } from '../src/lib/logger';
import express from 'express';
import pinoHttp from 'pino-http';
import * as mailer from '../src/lib/mailer';
import { maintenance, runJobs } from '../src/worker';
import { afterPrimaryAuth } from '../src/modules/auth/auth.service';
import { putObject, getObject } from '../src/lib/storage';
import { enforceRetention, retention } from '../src/modules/privacy/privacy.routes';
import { securityScan } from '../src/lib/monitor';

// A new client address per call: this file signs in more often than the per-address limit allows.
let n = 0;
const post = (url: string, body: object) => request(app).post(`/api/v1${url}`).set('X-Forwarded-For', `198.51.100.${++n}`).send(body);
const withCookies = (url: string, rt: string, csrf: string) =>
  request(app).post(`/api/v1${url}`).set('Cookie', [`hrms_rt=${rt}`, `hrms_csrf=${csrf}`]).set('X-CSRF-Token', csrf).send({});
const rtOf = (s: Session) => s.cookies.find((c) => c.startsWith('hrms_rt='))!.slice('hrms_rt='.length);
const clearJobs = () => prisma.job.updateMany({ where: { status: 'queued' }, data: { status: 'done' } });
let hr: Session;
beforeAll(async () => { hr = await login('hr@example.com'); });

describe('HP-1 logout needs the whole refresh token', () => {
  it('a session id with a wrong secret does not end the session; the real token does', async () => {
    const s = await login('employee@example.com');
    const rt = rtOf(s);
    expect((await withCookies('/auth/logout', `${rt.split('.')[0]}.guess`, s.csrf)).status).toBe(204);
    expect((await api(s).get('/me')).status).toBe(200);
    expect((await withCookies('/auth/logout', rt, s.csrf)).status).toBe(204);
    expect((await api(s).get('/me')).status).toBe(401);
  });
});

describe('HP-2 no usable token in the job queue', () => {
  it('reset: the job holds no link, the worker mails a working one', async () => {
    await clearJobs();
    const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { email: 'employee2@example.com' } });
    expect((await post('/auth/forgot-password', { email: 'employee2@example.com' })).status).toBe(202);
    const job = await prisma.job.findFirstOrThrow({ where: { name: 'auth.link', status: 'queued' } });
    expect(Object.keys(job.payload as object).sort()).toEqual(['kind', 'userId']);
    const mail = vi.spyOn(mailer, 'sendMail').mockResolvedValue(true);
    await runJobs();
    const url = new URL(mail.mock.calls[0][2]!);
    mail.mockRestore();
    expect(url.search).toBe(''); // HP-6: in the fragment, never sent to a server
    const token = new URLSearchParams(url.hash.slice(1)).get('token')!;
    expect(JSON.stringify(await prisma.job.findUnique({ where: { id: job.id } }), (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toContain(token);
    expect((await post('/auth/reset-password', { token, newPassword: 'Another-Passw0rd!' })).status).toBe(204);
    expect((await post('/auth/reset-password', { token, newPassword: 'Another-Passw0rd!' })).status).toBe(400);
    await login('employee2@example.com', 'Another-Passw0rd!');
    await prisma.user.update({ where: { email: 'employee2@example.com' }, data: { passwordHash } }); // other files sign in with the demo password
  });

  it('invite: a failed send cancels its link; the retry sends a new one', async () => {
    await clearJobs();
    const admin = await login('admin@example.com');
    const u = await api(admin).post('/users', { email: 'invitee@example.com', roles: ['Employee'] });
    expect(u.status).toBe(201);
    const mail = vi.spyOn(mailer, 'sendMail').mockRejectedValueOnce(new Error('smtp down')).mockResolvedValue(true);
    await runJobs();
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'invitee@example.com' } });
    expect(await prisma.passwordResetToken.count({ where: { userId: user.id, usedAt: null } })).toBe(0);
    await prisma.job.updateMany({ where: { name: 'auth.link', status: 'queued' }, data: { runAt: new Date(Date.now() - 1000) } });
    await runJobs();
    mail.mockRestore();
    const [t] = await prisma.passwordResetToken.findMany({ where: { userId: user.id, usedAt: null } });
    expect(t.expiresAt.getTime() - Date.now()).toBeGreaterThan(71 * 3_600_000);
  });

  it('cleanup removes old failed jobs too', async () => {
    const old = new Date(Date.now() - 31 * 86_400_000);
    const j = await prisma.job.create({ data: { name: 'email.send', payload: {}, status: 'failed', createdAt: old } });
    const recent = await prisma.job.create({ data: { name: 'email.send', payload: {}, status: 'failed' } });
    await maintenance.cleanup();
    expect(await prisma.job.findUnique({ where: { id: j.id } })).toBeNull();
    expect(await prisma.job.findUnique({ where: { id: recent.id } })).not.toBeNull();
    await prisma.job.delete({ where: { id: recent.id } });
  });
});

describe('HP-3 complete erasure', () => {
  it('removes identity everywhere, keeps pay figures, and the payslip lock still holds for everyone else', async () => {
    const hrUser = await prisma.user.findUniqueOrThrow({ where: { email: 'hr@example.com' } });
    const u = await prisma.user.create({ data: { email: 'leaver@example.com', passwordHash: 'x', mfaSecret: encrypt('s'), notificationPrefs: { leave_decision: false } } });
    const e = await prisma.employee.create({ data: {
      employeeCode: 'GONE01', firstName: 'Nila', lastName: 'Leaver', userId: u.id, workEmail: 'nila@example.com', phone: '9000000001', joiningDate: new Date('2005-01-01'), lastWorkingDate: new Date('2010-01-01'), status: 'terminated',
      panNumber: encrypt('GONEP7777G'), panBidx: blindIndex('tax_id', 'GONEP7777G'), aadhaarNumber: encrypt('999988887777'), aadhaarBidx: blindIndex('national_id', '999988887777'), uan: '777788889999', esiNumber: '3100099999', statutoryIds: { molPersonId: '123' }, nationality: 'IN' } });
    const type = await prisma.leaveType.findFirstOrThrow();
    const leave = await prisma.leaveRequest.create({ data: { employeeId: e.id, leaveTypeId: type.id, startDate: new Date('2009-02-02'), endDate: new Date('2009-02-02'), totalDays: 1, reason: 'surgery', status: 'approved' } });
    await prisma.session.create({ data: { userId: u.id, familyId: crypto.randomUUID(), refreshHash: 'gone', ip: '203.0.113.9', expiresAt: new Date(), absoluteExpiresAt: new Date() } });
    await prisma.notification.create({ data: { userId: u.id, type: 'x', title: 'Nila' } });
    const key = await putObject('documents', Buffer.from('file'));
    await prisma.document.create({ data: { employeeId: e.id, type: 'id_proof', storageKey: key, fileName: 'nila.pdf', mime: 'application/pdf', size: 4 } });
    const run = await prisma.payrollRun.create({ data: { period: new Date('2009-03-01'), status: 'draft', createdBy: hrUser.id } });
    const snapshot = { employee: { code: 'GONE01', name: 'Nila Leaver', uan: '777788889999', pan: '••••••777G', bank: { last4: '1234', accountEnc: 'v2.x' } }, days: { lop: 0 }, statutory: { a: 1 } };
    const slip = await prisma.payslip.create({ data: { runId: run.id, employeeId: e.id, calendarDays: 31, payableDays: 31, lopDays: 0, gross: 100, deductions: 10, net: 90, employerCost: 110, snapshot } });
    for (const status of ['processing', 'review', 'finalised'] as const) await prisma.payrollRun.update({ where: { id: run.id }, data: { status } });

    // Before erasure the lock refuses even the erased form.
    await expect(prisma.$executeRaw`UPDATE payslips SET snapshot = hrms_erased_snapshot(snapshot) WHERE id = ${slip.id}`).rejects.toThrow(/locked/);

    const reqRow = await prisma.dataRequest.create({ data: { employeeId: e.id, type: 'erasure', reason: 'please' } });
    await clearJobs();
    const r = await api(hr).post(`/data-requests/${reqRow.publicId}/decide`, { approve: true, note: 'retention over' });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    await runJobs();

    const after = await prisma.employee.findUniqueOrThrow({ where: { id: e.id } });
    expect(after).toMatchObject({ firstName: 'Erased', phone: null, panNumber: null, panBidx: null, aadhaarNumber: null, aadhaarBidx: null, uan: null, esiNumber: null, nationality: null, statutoryIds: {} });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(user).toMatchObject({ isActive: false, mfaSecret: null, notificationPrefs: {} });
    expect(user.email).toMatch(/@invalid\.local$/);
    expect((await prisma.leaveRequest.findUniqueOrThrow({ where: { id: leave.id } })).reason).toBe('erased');
    expect(await prisma.session.count({ where: { userId: u.id } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: u.id } })).toBe(0);
    await expect(getObject(key)).rejects.toThrow();
    const ps = await prisma.payslip.findUniqueOrThrow({ where: { id: slip.id } });
    expect(ps.snapshot).toEqual({ employee: { code: 'GONE01', name: 'Erased', bank: null, statutoryIds: {} }, days: { lop: 0 }, statutory: { a: 1 } });
    expect(Number(ps.net)).toBe(90);

    // Still locked for money and for any other snapshot edit, also on an erased employee.
    await expect(prisma.payslip.update({ where: { id: slip.id }, data: { net: 1 } })).rejects.toThrow(/locked/);
    await expect(prisma.payslip.update({ where: { id: slip.id }, data: { snapshot: { employee: { name: 'Other' } } } })).rejects.toThrow(/locked/);
  });
});

describe('HP-4 audit log', () => {
  it('stores no personal values, and hides pay from a reader without pay access', async () => {
    expect(sanitize({ phone: '9', dateOfBirth: 'x', uan: '1', pan: 'P', email: 'asha@example.com', nested: { ifsc: 'I', reason: 'ok' }, note: null }))
      .toEqual({ phone: '[redacted]', dateOfBirth: '[redacted]', uan: '[redacted]', pan: '[redacted]', email: 'a***@example.com', nested: { ifsc: '[redacted]', reason: 'ok' }, note: null });
    expect(hidePay({ ctcAnnual: 5, a: [{ amount: 1, code: 'X' }] })).toEqual({ ctcAnnual: '[hidden]', a: [{ amount: '[hidden]', code: 'X' }] });
    await audit(prisma, null, null, { action: 'hp4', module: 'payroll', newValue: { ctcAnnual: 987654, code: 'EMP' } });
    await prisma.user.update({ where: { email: 'auditor@example.com' }, data: { failedAttempts: 0, lockedUntil: null } }); // locked by auth.test.ts
    const auditor = await login('auditor@example.com');
    const seen = (await api(auditor).get('/audit-logs?action=hp4')).body.items[0];
    expect(seen.newValue).toEqual({ ctcAnnual: '[hidden]', code: 'EMP' });
    expect((await api(hr).get('/audit-logs?action=hp4')).body.items[0].newValue.ctcAnnual).toBe(987654);
  });

  it('an approval-flow change records approvers by public id', async () => {
    const approver = await prisma.user.findUniqueOrThrow({ where: { email: 'manager@example.com' } });
    const get = async () => (await api(hr).get('/approval-flows')).body.items.find((f: { requestType: string }) => f.requestType === 'comp_off');
    const save = async (steps: object[]) => expect((await api(hr).put('/approval-flows/comp_off', { steps, version: (await get()).version })).status).toBe(204);
    await save([{ approverRule: 'user', userId: approver.publicId }]);
    await save([{ approverRule: 'manager', escalateAfterH: 48 }]);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { module: 'approval_flows', entityId: 'comp_off' }, orderBy: { id: 'desc' } });
    expect((row.oldValue as { steps: { userId: string }[] }).steps[0].userId).toBe(approver.publicId);
  });
});

const flagged = (email: string) => prisma.user.findUniqueOrThrow({ where: { email }, include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } } });

describe('HP-5 single sign-on keeps its password-change exemption', () => {
  it('through the 2-step ticket and a refresh; a password sign-in still has to change it', async () => {
    await prisma.user.update({ where: { email: 'hr@example.com' }, data: { mustChangePassword: true } });
    try {
      const u = await flagged('hr@example.com');
      const step = async (skip: boolean) => {
        const r = await afterPrimaryAuth(u, { requestId: 'hp5' }, { skipPasswordChange: skip });
        if (r.kind !== 'mfa') throw new Error('expected a ticket');
        await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
        return post('/auth/mfa/verify', { ticket: r.ticket, code: generateSync({ secret: mfaSecrets.get('hr@example.com')! }) });
      };
      const sso = await step(true);
      expect(sso.body.mustChangePassword).toBe(false);
      const get = (t: string, url: string) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${t}`);
      expect((await get(sso.body.accessToken, '/employees')).status).toBe(200);
      expect((await get(sso.body.accessToken, '/me')).body.mustChangePassword).toBe(false);
      const c = Object.fromEntries((sso.headers['set-cookie'] as unknown as string[]).map((x) => x.split(';')[0].split('=') as [string, string]));
      const ref = await withCookies('/auth/refresh', c.hrms_rt, c.hrms_csrf);
      expect(ref.body.mustChangePassword).toBe(false);
      expect((await get(ref.body.accessToken, '/employees')).status).toBe(200);

      const pw = await step(false);
      expect(pw.body.mustChangePassword).toBe(true);
      expect((await get(pw.body.accessToken, '/employees')).body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    } finally { await prisma.user.update({ where: { email: 'hr@example.com' }, data: { mustChangePassword: false } }); }
  });
});

describe('HP-6', () => {
  it('lockout looks the same for an address without an account', async () => {
    const tryIt = () => post('/auth/login', { email: 'no-such-person@example.com', password: 'nope-nope-nope' });
    for (let i = 0; i < 5; i++) expect((await tryIt()).status).toBe(401);
    const r = await tryIt();
    expect(r.status).toBe(429);
    expect(r.body.code).toBe('ACCOUNT_LOCKED');
    expect(r.body.retryAfter).toBeGreaterThan(850);
  });

  it('parallel wrong passwords are all counted', async () => {
    await prisma.user.update({ where: { email: 'manager@example.com' }, data: { failedAttempts: 0, lockedUntil: null } });
    await Promise.all(Array.from({ length: 5 }, () => post('/auth/login', { email: 'manager@example.com', password: 'nope-nope-nope' })));
    expect((await prisma.user.findUniqueOrThrow({ where: { email: 'manager@example.com' } })).lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    await prisma.user.update({ where: { email: 'manager@example.com' }, data: { failedAttempts: 0, lockedUntil: null } });
  });

  it('guessing the current password in change-password locks as well', async () => {
    const s = await login('employee@example.com');
    const guess = () => api(s).post('/auth/change-password', { currentPassword: 'wrong-guess-1', newPassword: 'Brand-New-Passw0rd!' });
    for (let i = 0; i < 5; i++) expect((await guess()).status).toBe(401);
    expect((await guess()).body.code).toBe('ACCOUNT_LOCKED');
    await prisma.user.update({ where: { email: 'employee@example.com' }, data: { failedAttempts: 0, lockedUntil: null } });
  });

  it('a one-time code works once, also with a new ticket', async () => {
    const ticket = async () => (await post('/auth/login', { email: 'hr@example.com', password: PASSWORD })).body.ticket;
    const code = generateSync({ secret: mfaSecrets.get('hr@example.com')! });
    await prisma.user.update({ where: { email: 'hr@example.com' }, data: { mfaLastStep: null } });
    expect((await post('/auth/mfa/verify', { ticket: await ticket(), code })).status).toBe(200);
    const again = await post('/auth/mfa/verify', { ticket: await ticket(), code });
    expect(again.status).toBe(401);
    expect(again.body.accessToken).toBeUndefined();
    await prisma.user.update({ where: { email: 'hr@example.com' }, data: { mfaLastStep: null } });
  });

  it('log lines carry no tokens; the personal export masks the ID number', async () => {
    expect(logUrl('/api/v1/files/abc.def')).toBe('/api/v1/files/[redacted]');
    expect(logUrl('/api/v1/auth/sso/callback?code=1&state=2')).toBe('/api/v1/auth/sso/callback');
    const lines: string[] = [];
    const probe = express();
    probe.use(pinoHttp({ logger: createLogger({ write: (l: string) => { lines.push(l); } }, 'info'), ...requestLog }));
    probe.get('/api/v1/files/:token', (_req, res) => { res.redirect('/login#sso_ticket=TOKEN3'); });
    await request(probe).get('/api/v1/files/TOKEN1?code=TOKEN2').set('Authorization', 'Bearer TOKEN4').set('Referer', 'http://x/?t=TOKEN5');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('/api/v1/files/[redacted]');
    expect(lines[0]).not.toMatch(/TOKEN\d/);
    await prisma.employee.update({ where: { employeeCode: 'EMP00004' }, data: { panNumber: encrypt('ABCDE9999K') } });
    const s = await login('employee@example.com');
    expect((await api(s).get('/me/data-export')).body.profile.pan).toBe('••••••999K');
    await prisma.employee.update({ where: { employeeCode: 'EMP00004' }, data: { panNumber: null } });
  });

  it('an alert about one account does not silence another', async () => {
    const users = await prisma.user.findMany({ where: { email: { in: ['payroll@example.com', 'payroll2@example.com'] } } });
    const fail = (id: bigint, n: number) => prisma.auditLog.createMany({ data: Array.from({ length: n }, () => ({ actorId: id, action: 'login_failed', module: 'auth', result: 'failure' as const, newValue: Prisma.DbNull })) });
    const hook = vi.spyOn(mailer, 'sendMail').mockResolvedValue(true);
    const { env } = await import('../src/config/env');
    const before = env.ALERT_EMAIL; env.ALERT_EMAIL = 'ops@example.com';
    const sentFor = (id: bigint) => hook.mock.calls.filter((c) => String(c[3]).includes(`user #${id} `)).length;
    try {
      await fail(users[0].id, 10); await securityScan();
      await fail(users[1].id, 10); await fail(users[0].id, 1); await securityScan();
      expect([sentFor(users[0].id), sentFor(users[1].id)]).toEqual([1, 1]);
    } finally { env.ALERT_EMAIL = before; hook.mockRestore(); }
  });
});

describe('HP-7 punch-location retention', () => {
  it('uses the declared default, then the saved setting', async () => {
    const saved = await prisma.setting.findUnique({ where: { key: 'privacy.retention' } });
    await prisma.setting.deleteMany({ where: { key: 'privacy.retention' } });
    expect((await retention()).geoDays).toBe(90);
    const e = await prisma.employee.findUniqueOrThrow({ where: { employeeCode: 'EMP00005' } });
    const mk = (days: number) => prisma.attendanceEvent.create({ data: { employeeId: e.id, punchedAt: new Date(Date.now() - days * 86_400_000), type: 'in', geoLat: 13, geoLng: 80 } });
    const [d100, d60] = [await mk(100), await mk(60)];
    const lat = async (id: bigint) => (await prisma.attendanceEvent.findUniqueOrThrow({ where: { id } })).geoLat;
    await enforceRetention();
    expect(await lat(d100.id)).toBeNull();
    expect(await lat(d60.id)).not.toBeNull();
    await prisma.setting.create({ data: { key: 'privacy.retention', value: { geoDays: 30 } } });
    await enforceRetention();
    expect(await lat(d60.id)).toBeNull();
    await prisma.attendanceEvent.deleteMany({ where: { id: { in: [d100.id, d60.id] } } });
    await prisma.setting.deleteMany({ where: { key: 'privacy.retention' } });
    if (saved) await prisma.setting.create({ data: { key: saved.key, value: saved.value as Prisma.InputJsonValue } });
  });
});
