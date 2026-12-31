import { prisma } from '../../lib/prisma';
import { sha256 } from '../../lib/crypto';
import { PgRateStore } from '../../lib/rate-store';
import { policy } from '../../config/env';

/** HP-6: failed sign-ins for addresses without an active account, kept as a hash in the shared rate-limit table. */
const failures = new PgRateStore('login-fail');
failures.windowMs = 24 * 3_600_000;
const locks = new PgRateStore('login-lock');
locks.windowMs = policy.lockMinutes * 60_000;

/** Seconds until the address may try again, 0 when it is not locked. */
export async function unknownLockedFor(email: string) {
  const rows = await prisma.$queryRaw<{ s: number }[]>`SELECT extract(epoch FROM reset_at - now())::float8 AS s FROM rate_limit_hits WHERE "key" = ${`login-lock:${sha256(email)}`} AND reset_at > now()`;
  return rows[0]?.s ?? 0;
}

export async function failUnknown(email: string) {
  const key = sha256(email);
  if ((await failures.increment(key)).totalHits < policy.maxFailedLogins) return;
  await failures.resetKey(key);
  await locks.increment(key);
}
