import type { NextFunction, Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError, badRequest } from '../lib/errors';
import { sha256 } from '../lib/crypto';
import { policy } from '../config/env';
import { sanitize } from '../lib/audit';

/** Key order does not change the hash: {a,b} and {b,a} are the same request. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

/** FR-VAL-007 / D-07: a repeated Idempotency-Key within 24 h returns the first result if the request is the same,
 *  and is rejected (422) if the method, path or body differ. Use after authenticate. */
export async function idempotent(req: Request, res: Response, next: NextFunction) {
  const key = req.get('idempotency-key');
  if (!key || !req.auth) return next();
  if (!/^[\w-]{8,100}$/.test(key)) throw badRequest('Invalid Idempotency-Key');
  const since = new Date(Date.now() - policy.idempotencyHours * 3_600_000);
  const requestHash = sha256(`${req.method} ${req.originalUrl} ${canonical(req.body)}`);
  const prior = await prisma.idempotencyKey.findUnique({ where: { userId_key: { userId: req.auth.userId, key } } });
  if (prior && prior.createdAt > since) {
    if (prior.requestHash && prior.requestHash !== requestHash)
      throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request');
    res.setHeader('Idempotent-Replay', 'true');
    res.status(prior.statusCode).json(prior.body);
    return;
  }
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    if (res.statusCode < 300) {
      void prisma.idempotencyKey
        .upsert({
          where: { userId_key: { userId: req.auth!.userId, key } },
          create: { userId: req.auth!.userId, key, method: req.method, path: req.originalUrl, statusCode: res.statusCode, body: sanitize(body) as Prisma.InputJsonValue, requestHash },
          update: { statusCode: res.statusCode, body: sanitize(body) as Prisma.InputJsonValue, requestHash, createdAt: new Date() },
        })
        .catch(() => undefined);
    }
    return json(body);
  };
  next();
}
