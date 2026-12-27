import type { Store, Options, ClientRateLimitInfo } from 'express-rate-limit';
import { prisma } from './prisma';

/**
 * NFR-SCL-001: express-rate-limit store kept in Postgres, so the limit is shared by every API instance behind the
 * load balancer. One atomic upsert per request; an expired window restarts at 1.
 */
export class PgRateStore implements Store {
  windowMs = 60_000;
  prefix: string;
  constructor(prefix: string) { this.prefix = prefix; }
  init(options: Options) { this.windowMs = options.windowMs; }
  async increment(key: string): Promise<ClientRateLimitInfo> {
    const k = `${this.prefix}:${key}`.slice(0, 200);
    const ms = this.windowMs;
    const rows = await prisma.$queryRaw<{ hits: number; reset_at: Date }[]>`
      INSERT INTO rate_limit_hits ("key", hits, reset_at) VALUES (${k}, 1, now() + make_interval(secs => ${ms / 1000}))
      ON CONFLICT ("key") DO UPDATE SET
        hits = CASE WHEN rate_limit_hits.reset_at <= now() THEN 1 ELSE rate_limit_hits.hits + 1 END,
        reset_at = CASE WHEN rate_limit_hits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limit_hits.reset_at END
      RETURNING hits, reset_at`;
    return { totalHits: Number(rows[0].hits), resetTime: rows[0].reset_at };
  }
  async decrement(key: string) {
    await prisma.$executeRaw`UPDATE rate_limit_hits SET hits = GREATEST(hits - 1, 0) WHERE "key" = ${`${this.prefix}:${key}`.slice(0, 200)}`;
  }
  async resetKey(key: string) {
    await prisma.$executeRaw`DELETE FROM rate_limit_hits WHERE "key" = ${`${this.prefix}:${key}`.slice(0, 200)}`;
  }
}

/** Maintenance: drop expired counters. */
export const purgeRateLimits = () => prisma.$executeRaw`DELETE FROM rate_limit_hits WHERE reset_at < now() - interval '1 hour'`;
