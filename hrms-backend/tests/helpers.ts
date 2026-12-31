import request from 'supertest';
import { generateSync } from 'otplib';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

export const app = createApp();
export const PASSWORD = 'Demo-Passw0rd!';

export interface Session { token: string; cookies: string[]; csrf: string }

function parseCookies(res: request.Response): Session['cookies'] {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return (raw ?? []).map((c) => c.split(';')[0]);
}

export async function login(email: string, password = PASSWORD): Promise<Session> {
  let res = await request(app).post('/api/v1/auth/login').send({ email, password });
  if (res.body.mfaRequired && !res.body.mfaSetupRequired && !mfaSecrets.has(email)) {
    // Another test file enrolled this user; its secret lives in that file's memory. Re-enrol (test DB only).
    await prisma.user.update({ where: { email }, data: { mfaEnabled: false, mfaSecret: null } });
    res = await request(app).post('/api/v1/auth/login').send({ email, password });
  }
  if (res.body.mfaRequired) {
    const ticket = res.body.ticket;
    if (res.body.mfaSetupRequired) {
      const setup = await request(app).post('/api/v1/auth/mfa/setup').send({ ticket });
      mfaSecrets.set(email, setup.body.secret);
    }
    res = await request(app).post('/api/v1/auth/mfa/verify').send({ ticket, code: generateSync({ secret: mfaSecrets.get(email)! }) });
  }
  // HP-6: a code works once. Tests sign in several times within one 30-second step.
  await prisma.user.update({ where: { email }, data: { mfaLastStep: null } });
  if (res.status !== 200) throw new Error(`login ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  const cookies = parseCookies(res);
  return { token: res.body.accessToken, cookies, csrf: cookies.find((c) => c.startsWith('hrms_csrf='))!.split('=')[1] };
}
export const mfaSecrets = new Map<string, string>();

export const api = (s: Session) => ({
  get: (url: string) => request(app).get(`/api/v1${url}`).set('Authorization', `Bearer ${s.token}`),
  post: (url: string, body?: object) => request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${s.token}`).send(body ?? {}),
  patch: (url: string, body?: object) => request(app).patch(`/api/v1${url}`).set('Authorization', `Bearer ${s.token}`).send(body ?? {}),
  put: (url: string, body?: object) => request(app).put(`/api/v1${url}`).set('Authorization', `Bearer ${s.token}`).send(body ?? {}),
  delete: (url: string) => request(app).delete(`/api/v1${url}`).set('Authorization', `Bearer ${s.token}`),
});

/** Next working weekday (Mon-Fri) at least `ahead` days from today, as YYYY-MM-DD. */
export function futureWeekday(ahead: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + ahead);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Raw-body upload (documents, imports). */
export const upload = (s: Session, url: string, data: Buffer) =>
  request(app).post(`/api/v1${url}`).set('Authorization', `Bearer ${s.token}`).set('Content-Type', 'application/octet-stream').send(data);

// D-07: test fixture for a fresh edit of an existing or default setting.
export async function settingVersion(key: string) {
  return (await prisma.setting.findUnique({ where: { key }, select: { version: true } }))?.version;
}
