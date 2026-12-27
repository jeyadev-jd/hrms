import { env, isProd } from '../config/env';
import { PgRateStore } from './rate-store';

/** NFR-SCL-001: pick the rate-limit store; spread into rateLimit({...}). */
export function rateStore(prefix: string) {
  const kind = env.RATE_LIMIT_STORE ?? (isProd ? 'postgres' : 'memory');
  return kind === 'postgres' ? { store: new PgRateStore(prefix) } : {};
}
