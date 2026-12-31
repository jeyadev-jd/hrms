import crypto from 'node:crypto';
import { grantsNeedMfa } from '../rbac/catalog';
import { generateSecret, generateURI, verifySync } from 'otplib';
import { prisma, withTx, type Tx } from '../../lib/prisma';
import { AppError, badRequest, unauthorized } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { decrypt, encrypt, randomToken, sha256 } from '../../lib/crypto';
import { signToken, verifyToken } from '../../lib/token';
import { enqueue, notify } from '../../lib/jobs';
import { sendMail } from '../../lib/mailer';
import { failUnknown, unknownLockedFor } from './lockout';
import { policy } from '../../config/env';
import type { AuthContext, RequestMeta } from '../../lib/context';
import { burnTime, hashPassword, passwordSchema, verifyPassword } from './passwords';
import { accessTokenFor, appUrl, createSession, revokeAllSessions } from './sessions';
import { invalidatePermissions } from '../rbac/rbac.service';

type LoginResult =
  | { kind: 'session'; accessToken: string; refreshToken: string; expiresAt: Date; mustChangePassword: boolean }
  | { kind: 'mfa'; ticket: string; setupRequired: boolean };

/** FR-AUTH-004: one atomic step, so parallel wrong attempts are all counted. Locks the account at the limit. */
async function recordFailure(userId: bigint) {
  const rows = await prisma.$queryRaw<{ locked: boolean }[]>`
    UPDATE users SET
      locked_until = CASE WHEN failed_attempts + 1 >= ${policy.maxFailedLogins} THEN now() + make_interval(mins => ${policy.lockMinutes}::int) ELSE locked_until END,
      failed_attempts = CASE WHEN failed_attempts + 1 >= ${policy.maxFailedLogins} THEN 0 ELSE failed_attempts + 1 END
    WHERE id = ${userId} RETURNING failed_attempts = 0 AS locked`;
  return rows[0]?.locked ?? false;
}

const lockedError = (seconds: number) => new AppError(429, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.', undefined, Math.max(1, Math.ceil(seconds)));
const lockedSeconds = (until: Date | null) => (until && until > new Date() ? (until.getTime() - Date.now()) / 1000 : 0);

async function startSession(userId: bigint, publicId: string, mustChangePassword: boolean, m: RequestMeta, passwordChangeExempt = false): Promise<LoginResult> {
  return withTx(async (tx) => {
    const { session, refreshToken } = await createSession(tx, userId, m, { passwordChangeExempt });
    await tx.user.update({ where: { id: userId }, data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await audit(tx, null, m, { actorId: userId, action: 'login', module: 'auth', entityId: publicId });
    return { kind: 'session', accessToken: accessTokenFor(publicId, session.id), refreshToken, expiresAt: session.expiresAt, mustChangePassword: mustChangePassword && !passwordChangeExempt };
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
    // HP-6: an address without an account locks in the same way, so the lock does not reveal who has one.
    const wait = await unknownLockedFor(email);
    if (wait) {
      await fail(user?.id ?? null, 'locked');
      throw lockedError(wait);
    }
    await burnTime(password);
    await failUnknown(email);
    await fail(user?.id ?? null, user ? 'inactive' : 'unknown_email');
    throw unauthorized('Invalid email or password');
  }
  const wait = lockedSeconds(user.lockedUntil);
  if (wait) {
    await fail(user.id, 'locked');
    throw lockedError(wait);
  }

  const { ok, rehash } = await verifyPassword(user.passwordHash, password);
  if (!ok) {
    await recordFailure(user.id);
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
    const ticket = signToken({ typ: 'mfa', sub: user.publicId, jti, sso: opts.skipPasswordChange ?? false }, policy.mfaTicketTtlSec);
    return { kind: 'mfa', ticket, setupRequired: !user.mfaEnabled };
  }
  return startSession(user.id, user.publicId, user.mustChangePassword, m, opts.skipPasswordChange);
}

async function userFromTicket(ticket: string) {
  const { sub, jti, sso } = verifyToken<{ sub: string; jti?: string; sso?: boolean }>(ticket, 'mfa');
  const user = await prisma.user.findUnique({ where: { publicId: sub } });
  if (!user || !user.isActive || !jti) throw unauthorized();
  const t = await prisma.mfaTicket.findUnique({ where: { jti } });
  if (!t || t.userId !== user.id || t.consumedAt || t.expiresAt <= new Date()) throw unauthorized('Sign-in step expired. Sign in again.');
  const wait = lockedSeconds(user.lockedUntil);
  if (wait) throw lockedError(wait);
  return { user, jti, sso: sso === true };
}

export async function mfaSetup(ticket: string) {
  const { user } = await userFromTicket(ticket);
  if (user.mfaEnabled) throw new AppError(409, 'MFA_ALREADY_ENABLED', 'MFA is already set up');
  const secret = generateSecret();
  await prisma.user.update({ where: { id: user.id }, data: { mfaSecret: encrypt(secret), mfaLastStep: null } });
  return { secret, otpauthUri: generateURI({ issuer: 'HRMS', label: user.email, secret }) };
}

export async function mfaVerify(ticket: string, code: string, m: RequestMeta) {
  const { user, jti, sso } = await userFromTicket(ticket);
  if (!user.mfaSecret) throw badRequest('MFA has not been set up');
  const check = verifySync({ secret: decrypt(user.mfaSecret), token: code, epochTolerance: 30 });
  // HP-6 / RFC 6238 5.2: a code works once. Claiming its time step in one statement also stops two parallel uses.
  const step = check.valid ? (check as { timeStep: number }).timeStep : null;
  const fresh = step !== null && await prisma.$executeRaw`UPDATE users SET mfa_last_step = ${step} WHERE id = ${user.id} AND (mfa_last_step IS NULL OR mfa_last_step < ${step})` === 1;
  if (check.valid && !fresh) {
    await audit(prisma, null, m, { actorId: user.id, action: 'mfa_failed', module: 'auth', entityId: user.publicId, newValue: { reason: 'code_reused' }, result: 'failure' });
    throw unauthorized('This code was already used. Wait for the next one.');
  }
  if (!check.valid) {
    // C-01: wrong codes count toward the same lockout as wrong passwords; a lock also burns the ticket.
    if (await recordFailure(user.id)) await prisma.mfaTicket.updateMany({ where: { jti, consumedAt: null }, data: { consumedAt: new Date() } });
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
  return startSession(user.id, user.publicId, user.mustChangePassword, m, sso);
}

/** FR-AUTH-006/007: rotate refresh token; reuse of a rotated token revokes the whole family. */
export async function refresh(token: string | undefined, m: RequestMeta) {
  if (!token) throw unauthorized();
  const [sid, secret] = token.split('.');
  if (!sid || !secret || !/^[0-9a-f-]{36}$/.test(sid)) throw unauthorized();
  const s = await prisma.session.findUnique({ where: { id: sid }, include: { user: { select: { publicId: true, isActive: true, mustChangePassword: true } } } });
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
    const next = await createSession(tx, s.userId, m, { familyId: s.familyId, absolute: s.absoluteExpiresAt, passwordChangeExempt: s.passwordChangeExempt });
    await tx.session.update({ where: { id: s.id }, data: { replacedBy: next.session.id } });
    return { accessToken: accessTokenFor(s.user.publicId, next.session.id), refreshToken: next.refreshToken, expiresAt: next.session.expiresAt, mustChangePassword: s.user.mustChangePassword && !s.passwordChangeExempt };
  });
}

/** HP-1: the whole refresh token must match. The session id alone is not a secret and must not end a session. */
export async function logout(token: string | undefined, m: RequestMeta) {
  const [sid, secret] = token?.split('.') ?? [];
  if (!sid || !secret || !/^[0-9a-f-]{36}$/.test(sid)) return;
  const s = await prisma.session.findUnique({ where: { id: sid } });
  if (!s || s.refreshHash !== sha256(secret)) return;
  await prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(prisma, null, m, { actorId: s.userId, action: 'logout', module: 'auth', entityId: s.id });
}

export async function changePassword(ctx: AuthContext, current: string, next: string, m: RequestMeta) {
  passwordSchema.parse(next);
  if (current === next) throw badRequest('New password must differ from the current one');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
  // HP-6: a stolen access token must not allow unlimited guesses at the password.
  const wait = lockedSeconds(user.lockedUntil);
  if (wait) throw lockedError(wait);
  if (!(await verifyPassword(user.passwordHash, current)).ok) {
    await recordFailure(user.id);
    await audit(prisma, ctx, m, { action: 'password_change_failed', module: 'auth', entityId: user.publicId, result: 'failure' });
    throw unauthorized('Current password is incorrect');
  }
  const hash = await hashPassword(next);
  return withTx(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash: hash, mustChangePassword: false, failedAttempts: 0 } });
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
  await withTx(async (tx) => {
    await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    await enqueue(tx, 'auth.link', { userId: user.id.toString(), kind: 'reset' });
    await audit(tx, null, m, { actorId: user.id, action: 'password_reset_requested', module: 'auth', entityId: user.id });
  });
}

export type LinkKind = 'reset' | 'invite';

/** Creates a single-use link; only the hash is stored. The token sits in the URL fragment, which no server or log sees. */
export async function createPasswordLink(db: Tx, userId: bigint, kind: LinkKind) {
  const token = randomToken();
  const minutes = kind === 'invite' ? policy.inviteTokenHours * 60 : policy.resetTokenMinutes;
  const row = await db.passwordResetToken.create({ data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + minutes * 60_000) } });
  return { id: row.id, url: `${appUrl}/reset-password#token=${token}` };
}

/** HP-2: runs in the worker. The link is made here, so a usable token is never stored in a job. */
export async function sendPasswordLink(userId: bigint, kind: LinkKind) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, isActive: true, mustChangePassword: true } });
  if (!user?.isActive || user.email.endsWith('@invalid.local')) return;
  if (kind === 'invite' && !user.mustChangePassword) return; // the person has set a password already
  const link = await createPasswordLink(prisma, userId, kind);
  try {
    await sendMail(user.email, kind === 'invite' ? 'Your HRMS account' : 'Reset your HRMS password', link.url);
  } catch (err) {
    await prisma.passwordResetToken.update({ where: { id: link.id }, data: { usedAt: new Date() } }); // the retry makes a new one
    throw err;
  }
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
