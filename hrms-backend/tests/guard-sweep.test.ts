/**
 * ASVS V4.1.1/4.1.3 (NFR-SEC-001): deny by default. Every mounted route, every method, called without signing in,
 * must be refused (401/403) - except the short public list below, which is the whole unauthenticated surface.
 */
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from './helpers';

type Layer = { route?: { path: string; methods: Record<string, boolean> }; name: string; handle: { stack?: Layer[] }; regexp?: RegExp };
const PUBLIC = new Set([
  'POST /auth/login', 'POST /auth/mfa/setup', 'POST /auth/mfa/verify', 'POST /auth/refresh', 'POST /auth/logout',
  'POST /auth/forgot-password', 'POST /auth/reset-password', 'GET /auth/sso/config', 'GET /auth/sso/start', 'GET /auth/sso/callback',
  'GET /files/:token', 'GET /health', 'GET /ready', 'GET /health/details', 'GET /metrics',
]);

function routes(): [string, string][] {
  const out: [string, string][] = [];
  const walk = (stack: Layer[], prefix: string) => {
    for (const l of stack) {
      if (l.route) for (const m of Object.keys(l.route.methods)) out.push([m.toUpperCase(), prefix + l.route.path]);
      else if (l.name === 'router' && l.handle.stack) {
        const m = String(l.regexp).match(/\\\/api\\\/v1(\\\/auth)?/);
        walk(l.handle.stack, m ? (m[1] ? '/auth' : '') : prefix);
      }
    }
  };
  walk((app as unknown as { router: { stack: Layer[] } }).router.stack, '');
  return out;
}

describe('every route denies anonymous callers', () => {
  it('has a known public surface and nothing else', async () => {
    const all = routes();
    expect(all.length).toBeGreaterThan(200);
    const leaks: string[] = [];
    for (const [method, path] of all) {
      if (PUBLIC.has(`${method} ${path}`)) continue;
      const url = '/api/v1' + path.replace(/:[a-zA-Z]+/g, '00000000-0000-4000-8000-000000000000');
      const r = await request(app)[method.toLowerCase() as 'get'](url).send({});
      if (r.status !== 401 && r.status !== 403) leaks.push(`${method} ${path} -> ${r.status}`);
    }
    expect(leaks).toEqual([]);
  }, 120_000);
});
