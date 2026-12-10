import type { NextFunction, Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { badRequest } from '../lib/errors';
import { policy } from '../config/env';
import { sanitize } from '../lib/audit';

/** FR-VAL-007: a repeated Idempotency-Key within 24 h returns the first result. Use after authenticate. */
export async function idempotent(req: Request, res: Response, next: NextFunction) {
  const key = req.get('idempotency-key');
  if (!key || !req.auth) return next();
  if (!/^[\w-]{8,100}$/.test(key)) throw badRequest('Invalid Idempotency-Key');
  const since = new Date(Date.now() - policy.idempotencyHours * 3_600_000);
  const prior = await prisma.idempotencyKey.findUnique({ where: { userId_key: { userId: req.auth.userId, key } } });
  if (prior && prior.createdAt > since) {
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
          create: { userId: req.auth!.userId, key, method: req.method, path: req.originalUrl, statusCode: res.statusCode, body: sanitize(body) as Prisma.InputJsonValue },
          update: { statusCode: res.statusCode, body: sanitize(body) as Prisma.InputJsonValue, createdAt: new Date() },
        })
        .catch(() => undefined);
    }
    return json(body);
  };
  next();
}
