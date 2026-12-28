import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, api, login, PASSWORD } from './helpers';

describe('auth', () => {
  it('signs in and returns /me with roles and permissions', async () => {
    const s = await login('employee@example.com');
    const me = await api(s).get('/me');
    expect(me.status).toBe(200);
    expect(me.body.roles).toEqual(['Employee']);
    expect(me.body.permissions['leave_requests:create']).toBe('own');
    expect(me.headers['x-request-id']).toBeTruthy();
  });

  it('rejects requests without a token (401) and bad passwords with a generic message', async () => {
    expect((await request(app).get('/api/v1/me')).status).toBe(401);
    const r = await request(app).post('/api/v1/auth/login').send({ email: 'employee@example.com', password: 'wrong-password' });
    expect(r.status).toBe(401);
    expect(r.body.message).toBe('Invalid email or password');
  });

  it('locks the account after 5 failures (FR-AUTH-004)', async () => {
    for (let i = 0; i < 5; i++) await request(app).post('/api/v1/auth/login').send({ email: 'auditor@example.com', password: 'nope-nope-nope' });
    const r = await request(app).post('/api/v1/auth/login').send({ email: 'auditor@example.com', password: PASSWORD });
    expect(r.status).toBe(429);
    expect(r.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('requires TOTP for privileged roles (FR-AUTH-005)', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ email: 'hr@example.com', password: PASSWORD });
    expect(r.body.mfaRequired).toBe(true);
    expect(r.body.accessToken).toBeUndefined();
    const bad = await request(app).post('/api/v1/auth/mfa/verify').send({ ticket: r.body.ticket, code: '000000' });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    const s = await login('hr@example.com'); // completes setup + verify
    expect((await api(s).get('/me')).body.roles).toContain('HR Admin');
  });

  it('rotates refresh tokens and revokes the family on reuse (FR-AUTH-007)', async () => {
    const s = await login('employee2@example.com');
    const rt = s.cookies.find((c) => c.startsWith('hrms_rt='))!;
    const refresh = (cookie: string) => request(app).post('/api/v1/auth/refresh').set('Cookie', [cookie, `hrms_csrf=${s.csrf}`]).set('X-CSRF-Token', s.csrf);

    const first = await refresh(rt);
    expect(first.status).toBe(200);
    const reuse = await refresh(rt);
    expect(reuse.status).toBe(401);
    // the rotated token from the first refresh is now dead too
    const rotated = (first.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('hrms_rt='))!.split(';')[0];
    expect((await refresh(rotated)).status).toBe(401);
  });

  it('refresh requires the CSRF header', async () => {
    const s = await login('employee2@example.com');
    const r = await request(app).post('/api/v1/auth/refresh').set('Cookie', s.cookies);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('CSRF_FAILED');
  });

  it('rejects a malformed CSRF cookie with the standard forbidden response (FR-AUTH-006)', async () => {
    const r = await request(app).post('/api/v1/auth/refresh')
      .set('Cookie', 'hrms_csrf=j%3Atrue').set('X-CSRF-Token', 'invalid');
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('CSRF_FAILED');
  });

  it('rejects unknown fields (mass assignment, FR-VAL-002)', async () => {
    const r = await request(app).post('/api/v1/auth/login').send({ email: 'employee@example.com', password: PASSWORD, role: 'Super Admin' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('VALIDATION_FAILED');
  });
});
