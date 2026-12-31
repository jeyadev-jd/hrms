import crypto from 'node:crypto';
import type { Response } from 'express';
import { prisma, type Tx } from '../../lib/prisma';
import { randomToken, sha256 } from '../../lib/crypto';
import { signToken } from '../../lib/token';
import { env, isProd, policy } from '../../config/env';
import type { RequestMeta } from '../../lib/context';

export const REFRESH_COOKIE = 'hrms_rt';
export const CSRF_COOKIE = 'hrms_csrf';

export async function createSession(db: Tx, userId: bigint, m: RequestMeta, opts: { familyId?: string; absolute?: Date; passwordChangeExempt?: boolean } = {}) {
  const secret = randomToken();
  const now = Date.now();
  const session = await db.session.create({
    data: {
      userId, familyId: opts.familyId ?? crypto.randomUUID(), passwordChangeExempt: opts.passwordChangeExempt ?? false, refreshHash: sha256(secret), ip: m.ip, userAgent: m.userAgent?.slice(0, 300),
      expiresAt: new Date(now + policy.refreshTtlHours * 3_600_000),
      absoluteExpiresAt: opts.absolute ?? new Date(now + policy.absoluteSessionHours * 3_600_000),
    },
  });
  return { session, refreshToken: `${session.id}.${secret}` };
}

export const accessTokenFor = (userPublicId: string, sessionId: string) =>
  signToken({ typ: 'access', sub: userPublicId, sid: sessionId }, policy.accessTokenTtlSec);

export function setAuthCookies(res: Response, refreshToken: string, expires: Date) {
  const base = { secure: isProd, sameSite: 'lax' as const, expires };
  res.cookie(REFRESH_COOKIE, refreshToken, { ...base, httpOnly: true, path: '/api/v1/auth' });
  res.cookie(CSRF_COOKIE, randomToken(24), { ...base, httpOnly: false, path: '/' });
}

export function clearAuthCookies(res: Response) {
  res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
}

/** FR-AUTH-008: end every session of a user (password change, role change, deactivation). */
export async function revokeAllSessions(db: Tx | typeof prisma, userId: bigint, exceptSessionId?: string) {
  await db.session.updateMany({
    where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
    data: { revokedAt: new Date() },
  });
}

export const appUrl = env.APP_URL;
