import { createHash, createPublicKey, randomBytes, verify as verifySig, type JsonWebKeyInput } from 'node:crypto';
type JsonWebKey = JsonWebKeyInput['key'];
import { Router } from 'express';
import { z } from 'zod';
import { env, isProd } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { audit } from '../../lib/audit';
import { meta } from '../../lib/context';
import { parse } from '../../lib/validate';
import { signToken, verifyToken } from '../../lib/token';
import { AppError } from '../../lib/errors';
import { afterPrimaryAuth } from './auth.service';
import { setAuthCookies } from './sessions';

/**
 * FR-AUTH-012: single sign-on with any OpenID Connect provider (Google Workspace, Microsoft Entra ID...).
 * Authorization-code flow with PKCE, state and nonce. The id_token is checked here: RS256 signature against
 * the provider's published keys, issuer, audience, expiry and nonce. SSO never creates accounts: the verified
 * email must belong to an existing, active user. Roles that need 2-step sign-in still need it after SSO.
 */
export const ssoRouter = Router();
const SSO_COOKIE = 'hrms_sso';

export const ssoEnabled = () => !!(env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET && env.OIDC_REDIRECT_URI);
const b64url = (b: Buffer) => b.toString('base64url');

interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string }
let disc: { at: number; value: Discovery } | null = null;
let jwks: { at: number; keys: (JsonWebKey & { kid?: string })[] } | null = null;
async function discovery(): Promise<Discovery> {
  if (disc && Date.now() - disc.at < 3_600_000) return disc.value;
  const r = await fetch(`${env.OIDC_ISSUER!.replace(/\/$/, '')}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new AppError(502, 'SSO_PROVIDER', 'Sign-in provider is not reachable');
  const value = (await r.json()) as Discovery;
  disc = { at: Date.now(), value };
  return value;
}
async function keyFor(kid: string | undefined) {
  const find = () => jwks?.keys.find((k) => k.kid === kid && k.kty === 'RSA');
  if (!jwks || Date.now() - jwks.at > 3_600_000 || !find()) {
    const r = await fetch((await discovery()).jwks_uri, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new AppError(502, 'SSO_PROVIDER', 'Sign-in provider keys are not reachable');
    jwks = { at: Date.now(), keys: ((await r.json()) as { keys: (JsonWebKey & { kid?: string })[] }).keys };
  }
  const k = find();
  if (!k) throw new AppError(401, 'SSO_TOKEN', 'Unknown signing key');
  return createPublicKey({ key: k, format: 'jwk' });
}
/** Test hook: forget cached provider metadata and keys. */
export function resetSsoCache() { disc = null; jwks = null; }

export interface IdClaims { iss: string; aud: string | string[]; exp: number; iat: number; nonce?: string; email?: string; email_verified?: boolean | string; sub: string }
export async function verifyIdToken(idToken: string, nonce: string): Promise<IdClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new AppError(401, 'SSO_TOKEN', 'Malformed id_token');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString()) as { alg: string; kid?: string };
  if (header.alg !== 'RS256') throw new AppError(401, 'SSO_TOKEN', 'Unsupported token algorithm');
  const ok = verifySig('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), await keyFor(header.kid), Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new AppError(401, 'SSO_TOKEN', 'Bad token signature');
  const c = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as IdClaims;
  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (c.iss !== (await discovery()).issuer) throw new AppError(401, 'SSO_TOKEN', 'Wrong token issuer');
  if (!aud.includes(env.OIDC_CLIENT_ID!)) throw new AppError(401, 'SSO_TOKEN', 'Token is for another application');
  if (c.exp < now - 60 || c.iat > now + 300) throw new AppError(401, 'SSO_TOKEN', 'Token expired');
  if (!c.nonce || c.nonce !== nonce) throw new AppError(401, 'SSO_TOKEN', 'Token nonce mismatch');
  return c;
}

ssoRouter.get('/sso/config', (_req, res) => { res.json({ enabled: ssoEnabled(), label: env.OIDC_LABEL }); });

ssoRouter.get('/sso/start', async (_req, res) => {
  if (!ssoEnabled()) throw new AppError(404, 'SSO_OFF', 'Single sign-on is not configured');
  const d = await discovery();
  const state = b64url(randomBytes(24)), nonce = b64url(randomBytes(24)), verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  res.cookie(SSO_COOKIE, signToken({ typ: 'sso', state, nonce, verifier }, 600), { httpOnly: true, secure: isProd, sameSite: 'lax', path: '/api/v1/auth/sso', maxAge: 600_000 });
  const u = new URL(d.authorization_endpoint);
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: env.OIDC_CLIENT_ID!, redirect_uri: env.OIDC_REDIRECT_URI!, scope: 'openid email profile', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' }))
    u.searchParams.set(k, v);
  res.redirect(302, u.toString());
});

ssoRouter.get('/sso/callback', async (req, res) => {
  // Results go in the fragment (#...), which browsers never send to servers or write to access logs.
  const back = (q: string) => res.redirect(302, `${env.APP_URL}/login#${q}`);
  const m = meta(req);
  const fail = async (reason: string, email?: string) => {
    await audit(prisma, null, m, { action: 'sso_failed', module: 'auth', entityId: null, newValue: { reason, email: email ? email.replace(/^(.).*@/, '$1***@') : undefined }, result: 'failure' });
    res.clearCookie(SSO_COOKIE, { path: '/api/v1/auth/sso' });
    back(`sso_error=${encodeURIComponent(reason)}`);
  };
  if (!ssoEnabled()) return fail('not_configured');
  const q = parse(z.object({ code: z.string().max(4000).optional(), state: z.string().max(200).optional(), error: z.string().max(200).optional() }).passthrough(), req.query);
  if (q.error || !q.code || !q.state) return fail(q.error ? 'provider_refused' : 'missing_code');
  let saved: { state: string; nonce: string; verifier: string };
  try { saved = verifyToken<{ state: string; nonce: string; verifier: string }>(req.cookies?.[SSO_COOKIE] ?? '', 'sso'); } catch { return fail('expired'); }
  if (saved.state !== q.state) return fail('state_mismatch');

  const tr = await fetch((await discovery()).token_endpoint, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: q.code, redirect_uri: env.OIDC_REDIRECT_URI!, client_id: env.OIDC_CLIENT_ID!, client_secret: env.OIDC_CLIENT_SECRET!, code_verifier: saved.verifier }),
  });
  if (!tr.ok) return fail('token_exchange');
  const tok = (await tr.json()) as { id_token?: string };
  if (!tok.id_token) return fail('no_id_token');
  let claims: IdClaims;
  try { claims = await verifyIdToken(tok.id_token, saved.nonce); } catch { return fail('bad_token'); }
  const email = claims.email?.toLowerCase();
  if (!email || !(claims.email_verified === true || claims.email_verified === 'true')) return fail('email_not_verified');
  const domains = (env.OIDC_ALLOWED_DOMAINS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (domains.length && !domains.includes(email.split('@')[1])) return fail('domain_not_allowed', email);

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, publicId: true, isActive: true, lockedUntil: true, mfaEnabled: true, mustChangePassword: true, roles: { select: { role: { select: { requiresMfa: true, permissions: { select: { scope: true, permission: { select: { resource: true } } } } } } } } },
  });
  if (!user || !user.isActive) return fail('no_account', email);
  if (user.lockedUntil && user.lockedUntil > new Date()) return fail('locked', email);
  res.clearCookie(SSO_COOKIE, { path: '/api/v1/auth/sso' });
  await audit(prisma, null, m, { actorId: user.id, action: 'sso_verified', module: 'auth', entityId: user.publicId, newValue: { issuer: claims.iss } });
  const r = await afterPrimaryAuth(user, m, { skipPasswordChange: true });
  if (r.kind === 'mfa') return back(`sso_ticket=${encodeURIComponent(r.ticket)}&setup=${r.setupRequired ? 1 : 0}`);
  // The SPA picks up the session on load with POST /auth/refresh (refresh cookie + CSRF cookie set here).
  setAuthCookies(res, r.refreshToken, r.expiresAt);
  res.redirect(302, `${env.APP_URL}/`);
});
