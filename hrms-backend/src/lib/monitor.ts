/**
 * Monitoring (security checklist: monitoring and alerts; NFR-OPS-001..004).
 * - beat(): long-running components record a heartbeat in system_heartbeats.
 * - healthDetails(): database, worker heartbeat, job backlog, failed jobs, maintenance-task errors, disk.
 * - metricsText(): the same numbers in Prometheus text format.
 * - startWatchdog(): in the API, checks every minute and alerts (email and/or webhook) on a new problem and on
 *   recovery. One API instance alerts at a time (claimed through the 'watchdog' heartbeat row).
 * Alerts go out directly, not through the job queue, because a dead worker is one of the things it reports.
 */
import { readFile, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from './prisma';
import { env } from '../config/env';
import { logger, logUrl } from './logger';
import { sendMail } from './mailer';
import { pingStorage, storageDriverName } from './storage';
import { clamdPing } from './scan';

export const WORKER_STALE_SEC = 120;
const WORKER_BUSY_MIN = 30;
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
    // AS-7: the heartbeat has its own timer, so also flag one piece of work that never ends.
    const busy = (w?.info as { current?: { what: string; since: string } | null } | null)?.current;
    const busyMin = busy ? Math.round((Date.now() - Date.parse(busy.since)) / 60_000) : 0;
    const hung = busyMin > WORKER_BUSY_MIN;
    checks.push({ name: 'worker', ok: age >= 0 && age <= WORKER_STALE_SEC && !hung, detail: age < 0 ? 'never seen' : hung ? `running ${busy!.what} for ${busyMin} min` : `last heartbeat ${age}s ago`, value: age });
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
  // NFR-OPS-001: memory and CPU against the container limit (cgroup v2) or the host; the watchdog alerts above 80%.
  const r = await resourceUse();
  checks.push({ name: 'memory', ok: r.memPct < 80, detail: `${r.memPct}% of ${r.memLimitMb} MB`, value: r.memPct });
  checks.push({ name: 'cpu', ok: r.cpuPct < 80, detail: `${r.cpuPct}% (1-min load / ${r.cpus} cpu)`, value: r.cpuPct });
  const status = checks.every((c) => c.ok) ? 'ok' : checks.find((c) => c.name === 'database' && !c.ok) ? 'down' : 'degraded';
  return { version: env.HRMS_VERSION, status, checkedAt: new Date().toISOString(), checks };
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

export async function sendAlert(subject: string, body: string) {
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

/** FR-SET-004: last backup and last restore drill, from the status files the backup scripts write. */
export async function backupStatus() {
  const { readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const read = async (f: string) => { try { return JSON.parse(await readFile(join(env.BACKUP_DIR, f), 'utf8')) as Record<string, unknown>; } catch { return null; } };
  const last = await read('last-backup.json'), drill = await read('last-restore-drill.json');
  const ageH = last?.at ? Math.round((Date.now() - Date.parse(String(last.at))) / 3_600_000) : null;
  return { lastBackup: last, ageHours: ageH, ok: ageH !== null && ageH <= 26, lastRestoreDrill: drill };
}

/**
 * NFR-OBS-001: unhandled server errors alert the operators (email / webhook), at most one alert per error kind
 * every 15 minutes so a burst does not flood them. Only the error class, message start and request id are sent.
 */
const errorSeen = new Map<string, number>();
export function reportServerError(err: unknown, requestId: unknown, path: string) {
  const name = (err as Error)?.name ?? 'Error';
  const msg = String((err as Error)?.message ?? err).replace(/\s+/g, ' ').slice(0, 160);
  const key = `${name}:${msg.slice(0, 60)}`;
  const last = errorSeen.get(key) ?? 0;
  if (Date.now() - last < 15 * 60_000) return false;
  errorSeen.set(key, Date.now());
  void sendAlert(`HRMS server error: ${name}`, `${msg}\npath: ${logUrl(path).replace(/[0-9a-f-]{36}/g, ':id')}\nrequest id: ${String(requestId)}`);
  return true;
}

/**
 * NFR-OPS-003: security monitoring over the audit log (runs every 5 minutes from the worker).
 * Alerts on: many failed sign-ins for one account or one IP, many refused requests (403) by one user,
 * bulk exports by one user, and refresh-token reuse (stolen session).
 */
export async function securityScan(windowMin = 15) {
  const since = new Date(Date.now() - windowMin * 60_000);
  const alerts: string[] = [];
  // HP-6: throttled per account or address, so one noisy account does not hide an alert about another.
  const keys: string[] = [];
  const add = (text: string, key = text.replace(/^\d+/, 'n')) => { alerts.push(text); keys.push(`sec:${key}`); };
  const failed = await prisma.auditLog.groupBy({ by: ['actorId'], where: { action: 'login_failed', createdAt: { gte: since }, actorId: { not: null } }, _count: true });
  for (const f of failed) if (f._count >= 10) add(`${f._count} failed sign-ins for user #${f.actorId} in ${windowMin} min`);
  const ips = await prisma.auditLog.groupBy({ by: ['ip'], where: { action: { in: ['login_failed', 'mfa_failed', 'sso_failed'] }, createdAt: { gte: since }, ip: { not: null } }, _count: true });
  for (const f of ips) if (f._count >= 25) add(`${f._count} failed sign-ins from one IP in ${windowMin} min`, `ip:${f.ip}`);
  const denied = await prisma.auditLog.groupBy({ by: ['actorId'], where: { action: 'access_denied', createdAt: { gte: since }, actorId: { not: null } }, _count: true });
  for (const f of denied) if (f._count >= 20) add(`${f._count} refused requests by user #${f.actorId} in ${windowMin} min`);
  const exports = await prisma.auditLog.groupBy({ by: ['actorId'], where: { action: { in: ['export', 'export_queued', 'download'] }, createdAt: { gte: since }, actorId: { not: null } }, _count: true });
  for (const f of exports) if (f._count >= 30) add(`${f._count} exports/downloads by user #${f.actorId} in ${windowMin} min`);
  const reuse = await prisma.auditLog.count({ where: { action: 'refresh_reuse', createdAt: { gte: since } } });
  if (reuse) add(`${reuse} refresh-token reuse event(s): a session token may be stolen`);
  for (const [k, at] of errorSeen) if (Date.now() - at > 3_600_000) errorSeen.delete(k);
  for (const [i, a] of alerts.entries()) {
    const key = keys[i];
    if (Date.now() - (errorSeen.get(key) ?? 0) < windowMin * 60_000) continue;
    errorSeen.set(key, Date.now());
    await sendAlert('HRMS security alert', a);
  }
  return alerts;
}

async function cg(file: string) { return readFile(`/sys/fs/cgroup/${file}`, 'utf8').then((t) => t.trim(), () => null); }

/** Memory and CPU use as a percentage of the container limit when one is set, else of the host. */
export async function resourceUse() {
  const max = await cg('memory.max'), cur = await cg('memory.current');
  const limit = max && max !== 'max' ? Number(max) : os.totalmem();
  const used = max && max !== 'max' && cur ? Number(cur) : os.totalmem() - os.freemem();
  const quota = (await cg('cpu.max'))?.split(' ');
  const cpus = quota && quota[0] !== 'max' ? Math.max(1, Number(quota[0]) / Number(quota[1])) : os.cpus().length;
  return {
    memPct: Math.round((used / limit) * 100), memLimitMb: Math.round(limit / 1_048_576),
    cpus: Math.round(cpus * 10) / 10, cpuPct: Math.round((os.loadavg()[0] / cpus) * 100),
  };
}
