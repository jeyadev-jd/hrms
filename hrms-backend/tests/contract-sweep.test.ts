/**
 * S-06 sweep: every GET route without path parameters, called by each privileged role, must answer without a
 * server error. Doubles as contract capture for routes the feature tests do not reach.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, app, login, type Session } from './helpers';

type Layer = { route?: { path: string; methods: Record<string, boolean> }; name: string; handle: { stack?: Layer[] }; regexp?: RegExp };
function getRoutes(): string[] {
  const out = new Set<string>();
  const walk = (stack: Layer[], prefix: string) => {
    for (const l of stack) {
      if (l.route && l.route.methods.get && !l.route.path.includes(':')) out.add(prefix + l.route.path);
      else if (l.name === 'router' && l.handle.stack) {
        const m = String(l.regexp).match(/\\\/api\\\/v1(\\\/auth)?/);
        walk(l.handle.stack, m ? (m[1] ? '/auth' : '') : prefix);
      }
    }
  };
  walk((app as unknown as { router: { stack: Layer[] } }).router.stack, '');
  return [...out].filter((p) => !p.startsWith('/files') && p !== '/health' && p !== '/ready');
}

let sessions: Record<string, Session>;
beforeAll(async () => {
  sessions = Object.fromEntries(await Promise.all(['admin', 'hr', 'payroll', 'manager', 'employee'].map(async (u) => [u, await login(`${u}@example.com`)])));
});

describe('GET sweep (no 5xx)', () => {
  it('finds the mounted routes', () => expect(getRoutes().length).toBeGreaterThan(40));
  for (const role of ['admin', 'hr', 'payroll', 'manager', 'employee']) {
    it(`as ${role}`, async () => {
      const bad: string[] = [];
      for (const p of getRoutes()) {
        const r = await api(sessions[role]).get(p);
        if (r.status >= 500) bad.push(`${p} -> ${r.status}`);
      }
      expect(bad).toEqual([]);
    });
  }
});
