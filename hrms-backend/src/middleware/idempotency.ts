import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import { withTx } from '../lib/prisma';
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
  const identity = { userId: req.auth.userId, key };
  // Zero is never an HTTP status. The token prevents a late writer completing a replacement claim.
  const pending = { owner: randomUUID() };
  const prior = await withTx(async (tx) => {
    await tx.idempotencyKey.deleteMany({ where: { ...identity, createdAt: { lte: since } } });
    const claim = await tx.idempotencyKey.createMany({
      data: [{ ...identity, method: req.method, path: req.originalUrl, requestHash, statusCode: 0, body: pending }],
      skipDuplicates: true,
    });
    if (claim.count) return null;
    const row = await tx.idempotencyKey.findUnique({ where: { userId_key: identity } });
    if (row && (row.method !== req.method || row.path !== req.originalUrl || (row.requestHash && row.requestHash !== requestHash)))
      throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request');
    if (!row || row.statusCode === 0) {
      res.setHeader('Retry-After', '1');
      throw new AppError(409, 'IDEMPOTENCY_IN_PROGRESS', 'This request is still being processed', undefined, 1);
    }
    return row;
  });
  if (prior) {
    res.setHeader('Idempotent-Replay', 'true');
    if (prior.statusCode >= 400) res.type('application/problem+json');
    res.status(prior.statusCode).json(prior.body);
    return;
  }

  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    res.json = json;
    const statusCode = res.statusCode;
    const where = { ...identity, statusCode: 0, body: { equals: pending } };
    // Release rejected input. Preserve uncertain server failures to avoid repeating a committed write.
    void withTx(async (tx) => {
      if (statusCode >= 400 && statusCode < 500) {
        await tx.idempotencyKey.deleteMany({ where });
        return;
      }
      const result = await tx.idempotencyKey.updateMany({
        where, data: { statusCode, body: sanitize(body) as Prisma.InputJsonValue },
      });
      if (!result.count) throw new Error('Idempotency reservation expired');
    }).then(() => json(body)).catch(next);
    return res;
  };
  next();
}
