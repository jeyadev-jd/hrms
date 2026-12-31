import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { AppError, forbidden, unauthorized } from '../lib/errors';
import { logger } from '../lib/logger';
import { verifyToken } from '../lib/token';
import { prisma } from '../lib/prisma';
import { policy } from '../config/env';
import { effectivePermissions } from '../modules/rbac/rbac.service';

import { reportServerError } from '../lib/monitor';
import { audit } from '../lib/audit';
import { meta } from '../lib/context';
export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.get('x-request-id');
  (req as { id: unknown }).id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('X-Request-Id', String(req.id));
  next();
}

/** Bearer access token -> live session check (revocation, idle timeout) -> permissions. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.get('authorization');
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  const p = verifyToken<{ sub: string; sid: string }>(header.slice(7), 'access');

  const session = await prisma.session.findUnique({
    where: { id: p.sid },
    select: {
      revokedAt: true, lastSeenAt: true, absoluteExpiresAt: true, passwordChangeExempt: true,
      user: { select: { id: true, publicId: true, isActive: true, mustChangePassword: true, employee: { select: { id: true, departmentId: true } } } },
    },
  });
  const now = Date.now();
  if (
    !session || session.revokedAt || !session.user.isActive || session.user.publicId !== p.sub ||
    session.absoluteExpiresAt.getTime() < now || now - session.lastSeenAt.getTime() > policy.idleTimeoutMin * 60_000
  ) throw unauthorized();

  // Touch at most once a minute to keep idle tracking cheap.
  if (now - session.lastSeenAt.getTime() > 60_000)
    await prisma.session.update({ where: { id: p.sid }, data: { lastSeenAt: new Date() } });

  const { roles, perms } = await effectivePermissions(session.user.id);
  req.auth = {
    userId: session.user.id, userPublicId: session.user.publicId, sessionId: p.sid,
    employeeId: session.user.employee?.id ?? null, departmentId: session.user.employee?.departmentId ?? null,
    mustChangePassword: session.user.mustChangePassword && !session.passwordChangeExempt,
    roles, perms,
  };
  // FR-AUTH-010: forced password change blocks everything except the auth endpoints that allow it.
  if (req.auth.mustChangePassword && !req.originalUrl.startsWith('/api/v1/auth/') && req.originalUrl !== '/api/v1/me')
    throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'You must set a new password first');
  next();
}

/** Deny by default: route needs at least this permission (any scope); services narrow by scope. */
export const permit = (...anyOf: string[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!req.auth) throw unauthorized();
  if (!anyOf.some((p) => req.auth!.perms.has(p))) throw forbidden();
  next();
};

/** Double-submit CSRF check for endpoints that rely on the refresh cookie. */
export function csrf(req: Request, _res: Response, next: NextFunction) {
  const cookie = req.cookies?.['hrms_csrf'];
  const header = req.get('x-csrf-token');
  if (typeof cookie === 'string' && cookie && header) {
    const cookieBytes = Buffer.from(cookie);
    const headerBytes = Buffer.from(header);
    if (cookieBytes.length === headerBytes.length && crypto.timingSafeEqual(cookieBytes, headerBytes)) {
      next();
      return;
    }
  }
  throw new AppError(403, 'CSRF_FAILED', 'CSRF token missing or invalid');
}

// Map database errors to API errors without leaking internals (NFR-SEC-010).
function fromDb(err: unknown): AppError | null {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') return new AppError(409, 'DUPLICATE', 'A record with these values already exists');
    if (err.code === 'P2025') return new AppError(404, 'NOT_FOUND', 'Record not found');
    if (err.code === 'P2003') return new AppError(409, 'IN_USE', 'Record is referenced by other data');
    if (err.code === 'P2034') return new AppError(409, 'RETRY', 'Concurrent update, please retry');
  }
  const msg = (err as Error)?.message ?? '';
  if (/no_overlap|23P01|exclusion constraint/.test(msg)) return new AppError(409, 'OVERLAP', 'Overlaps an existing record');
  if (/is locked/.test(msg)) return new AppError(409, 'LOCKED', 'Record is locked');
  if (/hierarchy cycle|chain cycle/.test(msg)) return new AppError(409, 'CYCLE', 'Change would create a circular hierarchy');
  if (/append-only/.test(msg)) return new AppError(409, 'IMMUTABLE', 'Record cannot be changed');
  if (/HRMS_BAD_TRANSITION/.test(msg)) return new AppError(409, 'BAD_TRANSITION', 'This status change is not allowed');
  if (/HRMS_PERIOD_CLOSED/.test(msg)) return new AppError(409, 'PERIOD_CLOSED', msg.match(/HRMS_PERIOD_CLOSED: ([^\n"]+)/)?.[1] ?? 'Payroll for this month is finalised');
  if (/violates check constraint|23514/.test(msg)) return new AppError(400, 'CONSTRAINT', 'Values violate a data rule');
  return null;
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if ((err as { type?: string }).type === 'entity.too.large') err = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
  if ((err as { type?: string }).type === 'entity.parse.failed') err = new AppError(400, 'BAD_JSON', 'Malformed JSON');
  if (err instanceof ZodError)
    err = new AppError(400, 'VALIDATION_FAILED', 'Validation failed', err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  const e = err instanceof AppError ? err : fromDb(err);
  if (e) {
    // NFR-OPS-003: refused requests are recorded so the security scan can spot probing (best effort, never blocks the reply).
    if (e.status === 403 && req.auth) void audit(prisma, req.auth, meta(req), { action: 'access_denied', module: 'rbac', entityId: null, newValue: { path: req.path.replace(/[0-9a-f-]{36}/g, ':id'), method: req.method }, result: 'failure' }).catch(() => undefined);
    if (e.status >= 500) { logger.error({ err, requestId: req.id }, 'request failed'); reportServerError(err, req.id, req.path); }
    res.status(e.status).type('application/problem+json').json(problem(req, e.status, e.code, e.message, e.fields, e.retryAfter));
    return;
  }
  logger.error({ err, requestId: req.id }, 'unhandled error');
  reportServerError(err, req.id, req.path); // NFR-OBS-001
  res.status(500).type('application/problem+json').json(problem(req, 500, 'INTERNAL', 'Something went wrong'));
}

/**
 * D-07: one error shape for every endpoint, RFC 9457 problem details. The legacy `code`, `message` and
 * `fields` members are kept as extension members so existing clients keep working.
 */
export function problem(req: Request, status: number, code: string, message: string, fields?: unknown, retryAfter?: number) {
  const body: Record<string, unknown> = {
    type: `https://hrms.local/problems/${code.toLowerCase().replace(/_/g, '-')}`,
    title: code.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()),
    status, detail: message, instance: req.originalUrl.split('?')[0], requestId: req.id,
    code, message,
  };
  if (fields) body.fields = fields;
  if (retryAfter) body.retryAfter = retryAfter;
  return body;
}
