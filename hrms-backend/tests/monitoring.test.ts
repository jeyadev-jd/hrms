/** Monitoring: heartbeat, health details, metrics behind a token, and watchdog alert/recovery (NFR-OPS). */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/lib/prisma';
import { beat, healthDetails, metricsText, resetWatchdog, watchdogTick } from '../src/lib/monitor';
import { createApp } from '../src/app';

beforeEach(async () => {
  resetWatchdog();
  await prisma.systemHeartbeat.deleteMany({ where: { component: { in: ['worker', 'watchdog'] } } });
});
afterAll(async () => { await prisma.systemHeartbeat.deleteMany({ where: { component: { in: ['worker', 'watchdog'] } } }); });

describe('health details', () => {
  it('reports the worker missing, then alive after a heartbeat', async () => {
    expect((await healthDetails()).checks.find((c) => c.name === 'worker')).toMatchObject({ ok: false, detail: 'never seen' });
    await beat('worker', { tasks: { cleanup: { lastRun: new Date().toISOString(), lastError: null } } });
    const d = await healthDetails();
    expect(d.checks.find((c) => c.name === 'worker')?.ok).toBe(true);
    expect(d.checks.find((c) => c.name === 'database')?.ok).toBe(true);
  });

  it('flags a failing maintenance task and a stale heartbeat', async () => {
    await beat('worker', { tasks: { retention: { lastRun: new Date().toISOString(), lastError: 'boom' } } });
    await prisma.systemHeartbeat.update({ where: { component: 'worker' }, data: { beatAt: new Date(Date.now() - 10 * 60_000) } });
    const d = await healthDetails();
    expect(d.status).toBe('degraded');
    expect(d.checks.find((c) => c.name === 'worker')?.ok).toBe(false);
    expect(d.checks.find((c) => c.name === 'maintenance_tasks')?.detail).toContain('retention');
  });

  it('metrics are Prometheus text', async () => {
    const m = await metricsText();
    expect(m).toMatch(/^hrms_check_ok\{check="database"\} 1$/m);
    expect(m).toMatch(/^hrms_up /m);
  });
});

describe('metrics endpoints', () => {
  it('are hidden without METRICS_TOKEN configured', async () => {
    const app = createApp();
    await request(app).get('/metrics').expect(404);
    await request(app).get('/health/details').expect(404);
  });
});

describe('watchdog', () => {
  it('alerts once on a new problem and once on recovery', async () => {
    const sent: string[] = [];
    const send = async (s: string) => { sent.push(s); };
    await watchdogTick(send);
    expect(sent.some((s) => s.includes('worker problem'))).toBe(true);
    const n = sent.length;
    await prisma.systemHeartbeat.update({ where: { component: 'watchdog' }, data: { beatAt: new Date(Date.now() - 60_000) } });
    await watchdogTick(send); // still broken: no repeat
    expect(sent.filter((s) => s.includes('worker problem')).length).toBe(1);
    await beat('worker', { tasks: {} });
    await prisma.systemHeartbeat.update({ where: { component: 'watchdog' }, data: { beatAt: new Date(Date.now() - 60_000) } });
    await watchdogTick(send);
    expect(sent.slice(n).some((s) => s.includes('worker recovered'))).toBe(true);
  });

  it('only one instance claims a tick', async () => {
    const sent: string[] = [];
    await watchdogTick(async (s) => { sent.push(s); });
    expect(await watchdogTick(async (s) => { sent.push(s); })).toEqual([]);
  });
});
