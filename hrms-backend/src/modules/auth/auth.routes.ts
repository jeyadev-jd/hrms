import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { parse } from '../../lib/validate';
import { meta } from '../../lib/context';
import { prisma } from '../../lib/prisma';
import { notFound } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { authenticate, csrf, problem } from '../../middleware/core';
import { assertPasswordPolicy, passwordSchema } from './passwords';
import { REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from './sessions';
import * as svc from './auth.service';

import { ssoRouter } from './sso';
import { rateStore } from '../../lib/rate-limit';
export const authRouter = Router();
authRouter.use(ssoRouter); // FR-AUTH-012

const email = z.string().trim().toLowerCase().email().max(254);
const loginLimiter = rateLimit({ ...rateStore('login'), windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res) => res.status(429).type('application/problem+json').json(problem(req, 429, 'RATE_LIMITED', 'Too many attempts, try again later', undefined, 900)) });

function sendSession(res: import('express').Response, r: { accessToken: string; refreshToken: string; expiresAt: Date; mustChangePassword?: boolean }) {
  setAuthCookies(res, r.refreshToken, r.expiresAt);
  res.json({ accessToken: r.accessToken, expiresIn: 900, mustChangePassword: r.mustChangePassword ?? false });
}

authRouter.post('/login', loginLimiter, async (req, res) => {
  const b = parse(z.object({ email, password: z.string().min(1).max(128) }).strict(), req.body);
  const r = await svc.login(b.email, b.password, meta(req));
  if (r.kind === 'mfa') res.json({ mfaRequired: true, mfaSetupRequired: r.setupRequired, ticket: r.ticket });
  else sendSession(res, r);
});

authRouter.post('/mfa/setup', loginLimiter, async (req, res) => {
  const b = parse(z.object({ ticket: z.string().max(2000) }).strict(), req.body);
  res.json(await svc.mfaSetup(b.ticket));
});

authRouter.post('/mfa/verify', loginLimiter, async (req, res) => {
  const b = parse(z.object({ ticket: z.string().max(2000), code: z.string().regex(/^\d{6}$/) }).strict(), req.body);
  const r = await svc.mfaVerify(b.ticket, b.code, meta(req));
  if (r.kind === 'session') sendSession(res, r);
});

authRouter.post('/refresh', csrf, async (req, res) => {
  const r = await svc.refresh(req.cookies?.[REFRESH_COOKIE], meta(req));
  sendSession(res, r);
});

authRouter.post('/logout', csrf, async (req, res) => {
  await svc.logout(null, req.cookies?.[REFRESH_COOKIE], meta(req));
  clearAuthCookies(res);
  res.status(204).end();
});

authRouter.post('/change-password', authenticate, async (req, res) => {
  const b = parse(z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }).strict(), req.body);
  await assertPasswordPolicy(b.newPassword);
  sendSession(res, await svc.changePassword(req.auth!, b.currentPassword, b.newPassword, meta(req)));
});

authRouter.post('/forgot-password', loginLimiter, async (req, res) => {
  const b = parse(z.object({ email }).strict(), req.body);
  await svc.forgotPassword(b.email, meta(req));
  res.status(202).json({ message: 'If the account exists, a reset link has been sent.' });
});

authRouter.post('/reset-password', loginLimiter, async (req, res) => {
  const b = parse(z.object({ token: z.string().min(20).max(200), newPassword: passwordSchema }).strict(), req.body);
  await assertPasswordPolicy(b.newPassword);
  await svc.resetPassword(b.token, b.newPassword, meta(req));
  res.status(204).end();
});

// FR-AUTH-007: list and end own sessions.
authRouter.get('/sessions', authenticate, async (req, res) => {
  const rows = await prisma.session.findMany({
    where: { userId: req.auth!.userId, revokedAt: null, absoluteExpiresAt: { gt: new Date() } },
    select: { id: true, ip: true, userAgent: true, createdAt: true, lastSeenAt: true },
    orderBy: { lastSeenAt: 'desc' },
    take: 50,
  });
  res.json({ items: rows.map((s) => ({ ...s, current: s.id === req.auth!.sessionId })) });
});

authRouter.delete('/sessions/:id', authenticate, async (req, res) => {
  const { id } = parse(z.object({ id: z.string().uuid() }).strict(), req.params);
  const r = await prisma.session.updateMany({ where: { id, userId: req.auth!.userId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (!r.count) throw notFound('Session');
  await audit(prisma, req.auth!, meta(req), { action: 'session_revoke', module: 'auth', entityId: id });
  res.status(204).end();
});
