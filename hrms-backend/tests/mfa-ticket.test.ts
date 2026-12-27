import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { generateSync } from 'otplib';
import { app, PASSWORD } from './helpers';
import { prisma } from '../src/lib/prisma';

// C-01 (design change doc p40): the 2-step ticket is single-use; wrong codes count toward lockout.
const EMAIL = 'payroll2@example.com';
async function freshTicket() {
  await prisma.user.update({ where: { email: EMAIL }, data: { mfaEnabled: false, mfaSecret: null, failedAttempts: 0, lockedUntil: null } });
  const r = await request(app).post('/api/v1/auth/login').send({ email: EMAIL, password: PASSWORD });
  expect(r.body.mfaRequired).toBe(true);
  const setup = await request(app).post('/api/v1/auth/mfa/setup').send({ ticket: r.body.ticket });
  expect(setup.status).toBe(200);
  return { ticket: r.body.ticket as string, secret: setup.body.secret as string };
}

describe('single-use 2-step ticket', () => {
  it('works once, then a replay is refused', async () => {
    const { ticket, secret } = await freshTicket();
    const ok = await request(app).post('/api/v1/auth/mfa/verify').send({ ticket, code: generateSync({ secret }) });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
    const replay = await request(app).post('/api/v1/auth/mfa/verify').send({ ticket, code: generateSync({ secret }) });
    expect(replay.status).toBe(401);
  });

  it('counts wrong codes toward lockout and burns the ticket when locked', async () => {
    const { ticket, secret } = await freshTicket();
    const bad = await request(app).post('/api/v1/auth/mfa/verify').send({ ticket, code: '000000' });
    expect(bad.status).toBe(401);
    expect((await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } })).failedAttempts).toBe(1);
    // a typo does not burn the ticket: the right code still works
    const ok = await request(app).post('/api/v1/auth/mfa/verify').send({ ticket, code: generateSync({ secret }) });
    expect(ok.status).toBe(200);

    const t2 = await freshTicket();
    await prisma.user.update({ where: { email: EMAIL }, data: { failedAttempts: 50 } });
    const lockHit = await request(app).post('/api/v1/auth/mfa/verify').send({ ticket: t2.ticket, code: '000000' });
    expect(lockHit.status).toBe(401);
    const after = await request(app).post('/api/v1/auth/mfa/verify').send({ ticket: t2.ticket, code: generateSync({ secret: t2.secret }) });
    expect(after.status).toBeGreaterThanOrEqual(401);
    expect(await prisma.mfaTicket.count({ where: { consumedAt: { not: null }, user: { email: EMAIL } } })).toBeGreaterThanOrEqual(2);
    await prisma.user.update({ where: { email: EMAIL }, data: { failedAttempts: 0, lockedUntil: null } });
  });

  it('refuses an old-style ticket without a stored row', async () => {
    const { signToken } = await import('../src/lib/token');
    const u = await prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    const forged = signToken({ typ: 'mfa', sub: u.publicId }, 300);
    expect((await request(app).post('/api/v1/auth/mfa/setup').send({ ticket: forged })).status).toBe(401);
  });
});
