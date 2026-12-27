/**
 * FR-AUTH-012: single sign-on over OpenID Connect, against a mock provider started by this file.
 * Checks the full code flow with PKCE/state/nonce and the id_token checks (signature, issuer, audience, nonce).
 */
import { vi, afterAll, beforeAll, describe, expect, it } from 'vitest';

const PORT = 4599;
vi.hoisted(() => {
  Object.assign(process.env, {
    OIDC_ISSUER: 'http://127.0.0.1:4599', OIDC_CLIENT_ID: 'hrms-test', OIDC_CLIENT_SECRET: 'test-secret',
    OIDC_REDIRECT_URI: 'http://localhost:4000/api/v1/auth/sso/callback', OIDC_ALLOWED_DOMAINS: 'example.com',
  });
});

import { createServer, type Server } from 'node:http';
import { generateKeyPairSync, createSign } from 'node:crypto';
import request from 'supertest';
import { app } from './helpers';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: rogueKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const ISS = `http://127.0.0.1:${PORT}`;
let next: { claims: Record<string, unknown>; key?: typeof privateKey } = { claims: {} };
let lastTokenBody = '';
let server: Server;

function sign(claims: Record<string, unknown>, key = privateKey) {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const s = createSign('RSA-SHA256').update(`${h}.${p}`).sign(key).toString('base64url');
  return `${h}.${p}.${s}`;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const send = (o: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (req.url === '/.well-known/openid-configuration') return send({ issuer: ISS, authorization_endpoint: `${ISS}/authorize`, token_endpoint: `${ISS}/token`, jwks_uri: `${ISS}/jwks` });
    if (req.url === '/jwks') return send({ keys: [jwk] });
    if (req.url === '/token') {
      let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => { lastTokenBody = body; send({ id_token: sign(next.claims, next.key), token_type: 'Bearer' }); });
      return;
    }
    res.statusCode = 404; res.end();
  });
  await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', () => r()));
});
afterAll(async () => { await new Promise((r) => server.close(r)); });

/** Start the flow; returns the state, nonce and the signed SSO cookie the API set. */
async function start() {
  const r = await request(app).get('/api/v1/auth/sso/start');
  expect(r.status).toBe(302);
  const loc = new URL(r.headers.location);
  const cookie = (r.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('hrms_sso='))!.split(';')[0];
  return { loc, state: loc.searchParams.get('state')!, nonce: loc.searchParams.get('nonce')!, cookie };
}
const claimsFor = (email: string, nonce: string, extra: Record<string, unknown> = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return { iss: ISS, aud: 'hrms-test', sub: `sub-${email}`, email, email_verified: true, iat: now, exp: now + 300, nonce, ...extra };
};
const callback = (s: { state: string; cookie: string }, state = s.state) =>
  request(app).get(`/api/v1/auth/sso/callback?code=abc&state=${encodeURIComponent(state)}`).set('Cookie', s.cookie);
const frag = (r: request.Response) => new URLSearchParams(new URL(r.headers.location).hash.slice(1));

describe('FR-AUTH-012 single sign-on', () => {
  it('config says SSO is on', async () => {
    expect((await request(app).get('/api/v1/auth/sso/config')).body).toMatchObject({ enabled: true });
  });
  it('redirects to the provider with PKCE, state and nonce', async () => {
    const s = await start();
    expect(s.loc.origin + s.loc.pathname).toBe(`${ISS}/authorize`);
    expect(s.loc.searchParams.get('code_challenge_method')).toBe('S256');
    expect(s.loc.searchParams.get('client_id')).toBe('hrms-test');
  });
  it('signs an employee in: refresh cookie set, PKCE verifier sent to the token endpoint', async () => {
    const s = await start();
    next = { claims: claimsFor('employee@example.com', s.nonce) };
    const r = await callback(s);
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe('http://localhost:5173/');
    const cookies = r.headers['set-cookie'] as unknown as string[];
    expect(cookies.some((c) => c.startsWith('hrms_rt='))).toBe(true);
    expect(new URLSearchParams(lastTokenBody).get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The refresh cookie works: the SPA gets an access token on load.
    const rt = cookies.find((c) => c.startsWith('hrms_rt='))!.split(';')[0], csrf = cookies.find((c) => c.startsWith('hrms_csrf='))!.split(';')[0];
    const ref = await request(app).post('/api/v1/auth/refresh').set('Cookie', [rt, csrf]).set('X-CSRF-Token', csrf.split('=')[1]);
    expect(ref.status).toBe(200);
    expect(ref.body.accessToken).toBeTruthy();
  });
  it('a role that needs 2-step sign-in gets a ticket in the URL fragment, not a session', async () => {
    const s = await start();
    next = { claims: claimsFor('hr@example.com', s.nonce) };
    const r = await callback(s);
    expect(r.headers.location).toMatch(/\/login#sso_ticket=/);
    expect(new URL(r.headers.location).search).toBe('');
    expect((r.headers['set-cookie'] as unknown as string[] | undefined)?.some((c) => c.startsWith('hrms_rt=')) ?? false).toBe(false);
  });
  it.each([
    ['wrong nonce', (n: string) => claimsFor('employee@example.com', n + 'x'), undefined, 'bad_token'],
    ['wrong audience', (n: string) => claimsFor('employee@example.com', n, { aud: 'other-app' }), undefined, 'bad_token'],
    ['wrong issuer', (n: string) => claimsFor('employee@example.com', n, { iss: 'https://evil.example' }), undefined, 'bad_token'],
    ['expired', (n: string) => claimsFor('employee@example.com', n, { exp: Math.floor(Date.now() / 1000) - 600 }), undefined, 'bad_token'],
    ['signed by another key', (n: string) => claimsFor('employee@example.com', n), rogueKey, 'bad_token'],
    ['unverified email', (n: string) => claimsFor('employee@example.com', n, { email_verified: false }), undefined, 'email_not_verified'],
    ['other domain', (n: string) => claimsFor('someone@other.test', n), undefined, 'domain_not_allowed'],
    ['no such user', (n: string) => claimsFor('nobody@example.com', n), undefined, 'no_account'],
  ])('refuses %s', async (_name, mk, key, reason) => {
    const s = await start();
    next = { claims: mk(s.nonce), key };
    const r = await callback(s);
    expect(frag(r).get('sso_error')).toBe(reason);
    expect((r.headers['set-cookie'] as unknown as string[] | undefined)?.some((c) => c.startsWith('hrms_rt=')) ?? false).toBe(false);
  });
  it('refuses a state that does not match the cookie, and a missing cookie', async () => {
    const s = await start();
    next = { claims: claimsFor('employee@example.com', s.nonce) };
    expect(frag(await callback(s, 'forged')).get('sso_error')).toBe('state_mismatch');
    expect(frag(await request(app).get(`/api/v1/auth/sso/callback?code=abc&state=${s.state}`)).get('sso_error')).toBe('expired');
  });
});
