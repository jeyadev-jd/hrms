import crypto from 'node:crypto';
import { env } from '../config/env';
import { unauthorized } from './errors';

/** Minimal HS256 JWT (header.payload.signature) – no external dependency. */
const secret = Buffer.from(env.ACCESS_TOKEN_SECRET);
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const HEADER = b64({ alg: 'HS256', typ: 'JWT' });

export function signToken(payload: Record<string, unknown>, ttlSec: number): string {
  const now = Math.floor(Date.now() / 1000);
  const body = b64({ ...payload, iat: now, exp: now + ttlSec });
  const sig = crypto.createHmac('sha256', secret).update(`${HEADER}.${body}`).digest('base64url');
  return `${HEADER}.${body}.${sig}`;
}

export function verifyToken<T extends Record<string, unknown>>(token: string, purpose: string): T {
  const [h, body, sig] = token.split('.');
  if (!h || !body || !sig || h !== HEADER) throw unauthorized();
  const expected = crypto.createHmac('sha256', secret).update(`${h}.${body}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw unauthorized();
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as T & { exp: number; typ: string };
  if (payload.typ !== purpose || payload.exp < Math.floor(Date.now() / 1000)) throw unauthorized();
  return payload;
}
