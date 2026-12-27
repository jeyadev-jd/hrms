import crypto from 'node:crypto';
import { grantsNeedMfa } from '../rbac/catalog';
import { generateSecret, generateURI, verifySync } from 'otplib';
import { prisma, withTx } from '../../lib/prisma';
import { AppError, badRequest, unauthorized } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { decrypt, encrypt, randomToken, sha256 } from '../../lib/crypto';
import { signToken, verifyToken } from '../../lib/token';
import { enqueue, notify } from '../../lib/jobs';
import { policy } from '../../config/env';
import type { AuthContext, RequestMeta } from '../../lib/context';
import { burnTime, hashPassword, passwordSchema, verifyPassword } from './passwords';
import { accessTokenFor, appUrl, createSession, revokeAllSessions } from './sessions';
import { invalidatePermissions } from '../rbac/rbac.service';

type LoginResult =
  | { kind: 'session'; accessToken: string; refreshToken: string; expiresAt: Date; mustChangePassword: boolean }
  | { kind: 'mfa'; ticket: string; setupRequired: boolean };

async function startSession(userId: bigint, publicId: string, mustChangePassword: boolean, m: RequestMeta): Promise<LoginResult> {
  return withTx(async (tx) => {
    const { session, refreshToken } = await createSession(tx, userId, m);
    await tx.user.update({ where: { id: userId }, data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await audit(tx, null, m, { actorId: userId, action: 'login', module: 'auth', entityId: publicId });
    return { kind: 'session', accessToken: accessTokenFor(publicId, session.id), refreshToken, expiresAt: session.expiresAt, mustChangePassword };
  });
}

export async function login(email: string, password: string, m: RequestMeta): Promise<LoginResult> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, publicId: true, passwordHash: true, isActive: true, lockedUntil: true, failedAttempts: true, mfaEnabled: true, mustChangePassword: true, roles: { select: { role: { select: { requiresMfa: true, permissions: { select: { scope: true, permission: { select: { resource: true } } } } } } } } },
  });
  const fail = async (userId: bigint | null, reason: string) => {
    await audit(prisma, null, m, { actorId: userId, action: 'login_failed', module: 'auth', entityId: userId, newValue: { reason }, result: 'failure' });
  };

  if (!user || !user.isActive) {
    await burnTime(password);
    await fail(user?.id ?? null, user ? 'inactive' : 'unknown_email');
    throw unauthorized('Invalid email or password');
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await fail(user.id, 'locked');
    const retryAfter = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000);
    throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.', undefined, retryAfter);
  }

  const { ok, rehash } = await verifyPassword(user.passwordHash, password);
  if (!ok) {
    // FR-AUTH-004: per-account counter in the database; atomic increment.
    const u = await prisma.user.update({ where: { id: user.id }, data: { failedAttempts: { increment: 1 } }, select: { failedAttempts: true } });
    if (u.failedAttempts >= policy.maxFailedLogins)
      await prisma.user.update({ where: { id: user.id }, data: { failedAttempts: 0, lockedUntil: new Date(Date.now() + policy.lockMinutes * 60_000) } });
    await fail(user.id, 'bad_password');
    throw unauthorized('Invalid email or password');
  }
  if (rehash) await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password) } });
  return afterPrimaryAuth(user, m);
}

/** After the first factor (password or SSO): ask for the TOTP code when the user's access needs it, else start a session. */
export async function afterPrimaryAuth(
  user: { id: bigint; publicId: string; mfaEnabled: boolean; mustChangePassword: boolean; roles: { role: { requiresMfa: boolean; permissions: { scope: import('@prisma/client').Scope; permission: { resource: string } }[] } }[] },
  m: RequestMeta,
  opts: { skipPasswordChange?: boolean } = {},
): Promise<LoginResult> {

  // FR-AUTH-005 / CR-09: TOTP for roles flagged requiresMfa and for any role with sensitive access at dept/all scope.
  const grants = await prisma.userPermissionOverride.findMany({
    where: { userId: user.id, effect: 'grant', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { scope: true, permission: { select: { resource: true } } },
  });
  if (grantsNeedMfa(grants.map((g) => ({ resource: g.permission.resource, scope: g.scope })))
    || user.roles.some((r) => r.role.requiresMfa || grantsNeedMfa(r.role.permissions.map((p) => ({ resource: p.permission.resource, scope: p.scope }))))) {
    // C-01: single-use ticket. The row is consumed by a successful verify; wrong codes count toward lockout.
    const jti = crypto.randomUUID();
    await prisma.mfaTicket.create({ data: { jti, userId: user.id, expiresAt: new Date(Date.now() + policy.mfaTicketTtlSec * 1000) } });
    const ticket = signToken({ typ: 'mfa', sub: user.publicId, jti }, policy.mfaTicketTtlSec);
    return { kind: 'mfa', ticket, setupRequired: !user.mfaEnabled };
  }
  return startSession(user.id, user.publicId, opts.skipPasswordChange ? false : user.mustChangePassword, m);
}

async function userFromTicket(ticket: string) {
  const { sub, jti } = verifyToken<{ sub: string; jti?: string }>(ticket, 'mfa');
  const user = await prisma.user.findUnique({ where: { publicId: sub } });
  if (!user || !user.isActive || !jti) throw unauthorized();
  const t = await prisma.mfaTicket.findUnique({ where: { jti } });
  if (!t || t.userId !== user.id || t.consumedAt || t.expiresAt <= new Date()) throw unauthorized('Sign-in step expired. Sign in again.');
  if (user.lockedUntil && user.lockedUntil > new Date()) throw new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
  return { user, jti };
}

export async function mfaSetup(ticket: string) {
  const { user } = await userFromTicket(ticket);
  if (user.mfaEnabled) throw new AppError(409, 'MFA_ALREADY_ENABLED', 'MFA is already set up');
  const secret = generateSecret();
  await prisma.user.update({ where: { id: user.id }, data: { mfaSecret: encrypt(secret) } });
  return { secret, otpauthUri: generateURI({ issuer: 'HRMS', label: user.email, secret }) };
}

export async function mfaVerify(ticket: string, code: string, m: RequestMeta) {
  const { user, jti } = await userFromTicket(ticket);
  if (!user.mfaSecret) throw badRequest('MFA has not been set up');
  const valid = verifySync({ secret: decrypt(user.mfaSecret), token: code, epochTolerance: 30 }).valid;
  if (!valid) {
    // C-01: wrong codes count toward the same lockout as wrong passwords; a lock also burns the ticket.
    const u = await prisma.user.update({ where: { id: user.id }, data: { failedAttempts: { increment: 1 } }, select: { failedAttempts: true } });
    if (u.failedAttempts >= policy.maxFailedLogins) {
      await prisma.user.update({ where: { id: user.id }, data: { failedAttempts: 0, lockedUntil: new Date(Date.now() + policy.lockMinutes * 60_000) } });
      await prisma.mfaTicket.updateMany({ where: { jti, consumedAt: null }, data: { consumedAt: new Date() } });
    }
    await audit(prisma, null, m, { actorId: user.id, action: 'mfa_failed', module: 'auth', entityId: user.publicId, result: 'failure' });
    throw unauthorized('Invalid code');
  }
  // Consume exactly once: a replay or a parallel request finds the row already used.
  const used = await prisma.mfaTicket.updateMany({ where: { jti, consumedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() } });
  if (used.count !== 1) throw unauthorized('Sign-in step expired. Sign in again.');
  if (!user.mfaEnabled) {
    await prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true } });
    await audit(prisma, null, m, { actorId: user.id, action: 'mfa_enabled', module: 'auth', entityId: user.publicId });
  }
  return startSession(user.id, user.publicId, user.mustChangePassword, m);
}

/** FR-AUTH-006/007: rotate refresh token; reuse of a rotated token revokes the whole family. */
export async function refresh(token: string | undefined, m: RequestMeta) {
  if (!token) throw unauthorized();
  const [sid, secret] = token.split('.');
  if (!sid || !secret || !/^[0-9a-f-]{36}$/.test(sid)) throw unauthorized();
  const s = await prisma.session.findUnique({ where: { id: sid }, include: { user: { select: { publicId: true, isActive: true } } } });
  if (!s || s.refreshHash !== sha256(secret)) throw unauthorized();

  if (s.revokedAt) {
    if (s.replacedBy) {
      await prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await audit(prisma, null, m, { actorId: s.userId, action: 'refresh_reuse', module: 'auth', entityId: s.familyId, result: 'failure' });
    }
    throw unauthorized();
  }
  const now = Date.now();
  if (!s.user.isActive || s.expiresAt.getTime() < now || s.absoluteExpiresAt.getTime() < now || now - s.lastSeenAt.getTime() > policy.idleTimeoutMin * 60_000) {
    await prisma.session.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
    throw unauthorized();
  }

  return withTx(async (tx) => {
    // Conditional revoke guards against two concurrent refreshes with the same token.
    const r = await tx.session.updateMany({ where: { id: s.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (r.count !== 1) throw unauthorized();
    const next = await createSession(tx, s.userId, m, s.familyId, s.absoluteExpiresAt);
    await tx.session.update({ where: { id: s.id }, data: { replacedBy: next.session.id } });
    return { accessToken: accessTokenFor(s.user.publicId, next.session.id), refreshToken: next.refreshToken, expiresAt: next.session.expiresAt };
  });
}

export async function logout(ctx: AuthContext | null, token: string | undefined, m: RequestMeta) {
  const sid = ctx?.sessionId ?? token?.split('.')[0];
  if (!sid || !/^[0-9a-f-]{36}$/.test(sid)) return;
  const s = await prisma.session.findUnique({ where: { id: sid } });
  if (!s) return;
  await prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(prisma, ctx, m, { actorId: s.userId, action: 'logout', module: 'auth', entityId: s.id });
}

export async function changePassword(ctx: AuthContext, current: string, next: string, m: RequestMeta) {
  passwordSchema.parse(next);
  if (current === next) throw badRequest('New password must differ from the current one');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
  if (!(await verifyPassword(user.passwordHash, current)).ok) throw unauthorized('Current password is incorrect');
  const hash = await hashPassword(next);
  return withTx(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash: hash, mustChangePassword: false } });
    await revokeAllSessions(tx, user.id);
    const { session, refreshToken } = await createSession(tx, user.id, m);
    await audit(tx, ctx, m, { action: 'password_change', module: 'auth', entityId: user.publicId });
    await notify(tx, user.id, { type: 'security', title: 'Your password was changed' });
    invalidatePermissions(user.id);
    return { accessToken: accessTokenFor(user.publicId, session.id), refreshToken, expiresAt: session.expiresAt };
  });
}

/** FR-AUTH-009: always answers the same way; emails a single-use 30-minute link if the account exists. */
export async function forgotPassword(email: string, m: RequestMeta) {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, isActive: true } });
  if (!user || !user.isActive) return;
  const token = randomToken();
  await withTx(async (tx) => {
    await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    await tx.passwordResetToken.create({
      data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + policy.resetTokenMinutes * 60_000) },
    });
    await enqueue(tx, 'email.send', { userId: user.id.toString(), subject: 'Reset your HRMS password', link: `${appUrl}/reset-password?token=${token}`, sensitive: true });
    await audit(tx, null, m, { actorId: user.id, action: 'password_reset_requested', module: 'auth', entityId: user.id });
  });
}

export async function resetPassword(token: string, next: string, m: RequestMeta) {
  passwordSchema.parse(next);
  const hash = await hashPassword(next);
  await withTx(async (tx) => {
    const t = await tx.passwordResetToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!t || t.usedAt || t.expiresAt < new Date()) throw new AppError(400, 'TOKEN_INVALID', 'Reset link is invalid or expired');
    const used = await tx.passwordResetToken.updateMany({ where: { id: t.id, usedAt: null }, data: { usedAt: new Date() } });
    if (used.count !== 1) throw new AppError(400, 'TOKEN_INVALID', 'Reset link is invalid or expired');
    await tx.user.update({ where: { id: t.userId }, data: { passwordHash: hash, mustChangePassword: false, failedAttempts: 0, lockedUntil: null } });
    await revokeAllSessions(tx, t.userId);
    await audit(tx, null, m, { actorId: t.userId, action: 'password_reset', module: 'auth', entityId: t.userId });
    await notify(tx, t.userId, { type: 'security', title: 'Your password was reset' });
  });
}
