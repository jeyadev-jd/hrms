/**
 * Monitoring (security checklist: monitoring and alerts; NFR-OPS-001..004).
 * - beat(): long-running components record a heartbeat in system_heartbeats.
 * - healthDetails(): database, worker heartbeat, job backlog, failed jobs, maintenance-task errors, disk.
 * - metricsText(): the same numbers in Prometheus text format.
 * - startWatchdog(): in the API, checks every minute and alerts (email and/or webhook) on a new problem and on
 *   recovery. One API instance alerts at a time (claimed through the 'watchdog' heartbeat row).
 * Alerts go out directly, not through the job queue, because a dead worker is one of the things it reports.
 */
import { statfs } from 'node:fs/promises';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from './prisma';
import { env } from '../config/env';
import { logger } from './logger';
import { sendMail } from './mailer';
import { pingStorage, storageDriverName } from './storage';
import { clamdPing } from './scan';

export const WORKER_STALE_SEC = 120;
const BACKLOG_STALE_MIN = 10;

export async function beat(component: string, info: Record<string, unknown> = {}) {
  await prisma.systemHeartbeat.upsert({
    where: { component },
    create: { component, info: info as object },
    update: { beatAt: new Date(), info: info as object },
  });
}

export type Check = { name: string; ok: boolean; detail: string; value?: number };

export async function healthDetails() {
  const checks: Check[] = [];
  const t0 = Date.now();
  let dbUp = true;
  try { await prisma.$queryRaw`SELECT 1`; } catch { dbUp = false; }
  checks.push({ name: 'database', ok: dbUp, detail: dbUp ? `up (${Date.now() - t0} ms)` : 'unreachable', value: dbUp ? Date.now() - t0 : -1 });
  if (dbUp) {
    const w = await prisma.systemHeartbeat.findUnique({ where: { component: 'worker' } });
    const age = w ? Math.round((Date.now() - w.beatAt.getTime()) / 1000) : -1;
    checks.push({ name: 'worker', ok: age >= 0 && age <= WORKER_STALE_SEC, detail: age < 0 ? 'never seen' : `last heartbeat ${age}s ago`, value: age });
    const old = new Date(Date.now() - BACKLOG_STALE_MIN * 60_000);
    const [queued, stale, failed] = await Promise.all([
      prisma.job.count({ where: { status: 'queued' } }),
      prisma.job.count({ where: { status: 'queued', runAt: { lt: old } } }),
      prisma.job.count({ where: { status: 'failed', createdAt: { gt: new Date(Date.now() - 86_400_000) } } }),
    ]);
    checks.push({ name: 'job_backlog', ok: stale === 0, detail: `${queued} queued, ${stale} waiting over ${BACKLOG_STALE_MIN} min`, value: stale });
    checks.push({ name: 'failed_jobs_24h', ok: failed === 0, detail: `${failed} failed after all retries`, value: failed });
    const tasks = ((w?.info as { tasks?: Record<string, { lastError?: string | null }> } | null)?.tasks) ?? {};
    const broken = Object.entries(tasks).filter(([, t]) => t.lastError).map(([n]) => n);
    checks.push({ name: 'maintenance_tasks', ok: broken.length === 0, detail: broken.length ? `failing: ${broken.join(', ')}` : 'all ran cleanly', value: broken.length });
  }
  const st = await pingStorage().then(() => null, (e: Error) => e.message || 'error');
  checks.push({ name: 'storage', ok: st === null, detail: st === null ? `${storageDriverName()} reachable` : `${storageDriverName()}: ${st}`, value: st === null ? 1 : 0 });
  if (env.CLAMAV_HOST) {
    const av = await clamdPing().then(() => null, (e: Error) => e.message || 'error');
    checks.push({ name: 'virus_scanner', ok: av === null, detail: av === null ? 'clamd answering' : `clamd: ${av}`, value: av === null ? 1 : 0 });
  } else if (env.NODE_ENV === 'production') {
    checks.push({ name: 'virus_scanner', ok: false, detail: 'CLAMAV_HOST not set: uploads are refused', value: 0 });
  }
  try {
    const fs = await statfs(path.resolve(env.STORAGE_DIR)).catch(() => statfs('.'));
    const freePct = Math.round((Number(fs.bavail) / Number(fs.blocks)) * 100);
    checks.push({ name: 'disk', ok: freePct >= 10, detail: `${freePct}% free`, value: freePct });
  } catch { /* statfs unsupported: skip */ }
  const status = checks.every((c) => c.ok) ? 'ok' : checks.find((c) => c.name === 'database' && !c.ok) ? 'down' : 'degraded';
  return { status, checkedAt: new Date().toISOString(), checks };
}

export async function metricsText() {
  const d = await healthDetails();
  const lines = ['# HELP hrms_check_ok 1 when the check passes', '# TYPE hrms_check_ok gauge'];
  for (const c of d.checks) lines.push(`hrms_check_ok{check="${c.name}"} ${c.ok ? 1 : 0}`);
  lines.push('# HELP hrms_check_value Raw value behind each check (ms, seconds, counts, percent)', '# TYPE hrms_check_value gauge');
  for (const c of d.checks) if (c.value !== undefined) lines.push(`hrms_check_value{check="${c.name}"} ${c.value}`);
  lines.push('# HELP hrms_up 1 ok, 0.5 degraded, 0 down', '# TYPE hrms_up gauge', `hrms_up ${d.status === 'ok' ? 1 : d.status === 'degraded' ? 0.5 : 0}`);
  return lines.join('\n') + '\n';
}

/** Bearer METRICS_TOKEN; routes look absent (404) when no token is configured. */
export function requireMetricsToken(req: Request, res: Response, next: NextFunction) {
  if (!env.METRICS_TOKEN) return res.status(404).end();
  const got = (req.headers.authorization ?? '').replace(/^Bearer /, '');
  const h = (s: string) => createHash('sha256').update(s).digest();
  if (!timingSafeEqual(h(got), h(env.METRICS_TOKEN))) return res.status(401).end();
  next();
}

// ---- watchdog ----
const open = new Map<string, number>(); // problem -> first seen
let timer: NodeJS.Timeout | null = null;

async function sendAlert(subject: string, body: string) {
  logger.warn({ subject }, 'monitoring alert');
  if (env.ALERT_EMAIL) await sendMail(env.ALERT_EMAIL, subject, null, body).catch((err) => logger.error({ err }, 'alert email failed'));
  if (env.ALERT_WEBHOOK_URL) {
    await fetch(env.ALERT_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: `${subject}\n${body}` }), signal: AbortSignal.timeout(5000) })
      .catch((err) => logger.error({ err: (err as Error).message }, 'alert webhook failed'));
  }
}

/** One pass: returns the alerts it sent (exported for tests). */
export async function watchdogTick(send: typeof sendAlert = sendAlert) {
  // Only one API instance alerts per minute: claim the 'watchdog' row if its last claim is older than 50 s.
  const claimed = await prisma.$executeRaw`
    INSERT INTO system_heartbeats (component, beat_at, info) VALUES ('watchdog', now(), '{}')
    ON CONFLICT (component) DO UPDATE SET beat_at = now() WHERE system_heartbeats.beat_at < now() - interval '50 seconds'`;
  if (!claimed) return [];
  const d = await healthDetails();
  const sent: string[] = [];
  for (const c of d.checks) {
    if (!c.ok && !open.has(c.name)) {
      open.set(c.name, Date.now());
      const s = `[HRMS] ${c.name} problem: ${c.detail}`; sent.push(s); await send(s, `Status ${d.status} at ${d.checkedAt}.\n${d.checks.map((x) => `${x.ok ? 'ok  ' : 'FAIL'} ${x.name}: ${x.detail}`).join('\n')}`);
    } else if (c.ok && open.has(c.name)) {
      const mins = Math.round((Date.now() - open.get(c.name)!) / 60_000);
      open.delete(c.name);
      const s = `[HRMS] ${c.name} recovered after ${mins} min`; sent.push(s); await send(s, c.detail);
    }
  }
  return sent;
}
export const resetWatchdog = () => open.clear();

export function startWatchdog() {
  if (timer || process.env.NODE_ENV === 'test') return;
  if (!env.ALERT_EMAIL && !env.ALERT_WEBHOOK_URL) { logger.warn('monitoring: no ALERT_EMAIL or ALERT_WEBHOOK_URL set, alerts only go to the log'); }
  timer = setInterval(() => { void watchdogTick().catch((err) => logger.error({ err }, 'watchdog failed')); }, 60_000);
  timer.unref();
}
