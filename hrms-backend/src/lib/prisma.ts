import { Prisma, PrismaClient } from '@prisma/client';
import { logger } from './logger';

export const prisma = new PrismaClient({
  log: [{ emit: 'event', level: 'query' }, { emit: 'event', level: 'warn' }, { emit: 'event', level: 'error' }],
});

// NFR-DB-002: log slow queries (no parameters, they can contain personal data).
prisma.$on('query', (e) => {
  if (e.duration > 500) logger.warn({ durationMs: e.duration, query: e.query.slice(0, 500) }, 'slow query');
});
prisma.$on('warn', (e) => logger.warn(e.message));
prisma.$on('error', (e) => logger.error(e.message));

/** AS-8: limit for transactions that touch every employee (payroll run, finalise, year end, device imports). */
export const LONG_TX_MS = 300_000;

export type Tx = Prisma.TransactionClient;

/**
 * NFR-SCL-003: report queries can go to a read replica. Set REPORTS_DATABASE_URL when measured load needs it;
 * unset, reports read the primary. Read-only use only: writes (audit rows) always go to `prisma`.
 */
export const reportsDb: PrismaClient = process.env.REPORTS_DATABASE_URL
  ? new PrismaClient({ datasourceUrl: process.env.REPORTS_DATABASE_URL })
  : prisma;

const RETRYABLE = new Set(['P2034', '40001', '40P01']);

/** NFR-DB-003: run a transaction, retrying deadlock / serialization failures up to 3 attempts. */
export async function withTx<T>(fn: (tx: Tx) => Promise<T>, opts?: { serializable?: boolean; timeoutMs?: number }): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        // AS-8: a transaction allowed to run long may also run single statements past the 10 s database default.
        if (opts?.timeoutMs) await tx.$executeRaw`SELECT set_config('statement_timeout', ${String(Math.min(opts.timeoutMs, 60_000))}, true)`;
        return fn(tx);
      }, {
        isolationLevel: opts?.serializable ? Prisma.TransactionIsolationLevel.Serializable : undefined,
        timeout: opts?.timeoutMs ?? 10_000,
      });
    } catch (err) {
      const failure = err as { code?: string; meta?: { code?: string } };
      // Raw balance locks report PostgreSQL serialization failures inside Prisma P2010.
      const code = failure.code === 'P2010' ? failure.meta?.code : failure.code ?? failure.meta?.code;
      if (attempt < 3 && code && RETRYABLE.has(code)) continue;
      throw err;
    }
  }
}
