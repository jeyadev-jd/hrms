/** Every router a module exports is mounted through src/modules/manifest.ts (auth and signed files mount first). */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { MODULES } from '../src/modules/manifest';

const root = path.join(__dirname, '../src/modules');
const files = (d: string): string[] => readdirSync(d).flatMap((f) => statSync(path.join(d, f)).isDirectory() ? files(path.join(d, f)) : [path.join(d, f)]);
const EXEMPT = new Set(['authRouter', 'fileRouter', 'ssoRouter']); // mounted ahead of authentication in app.ts (sso inside authRouter)

describe('module manifest', () => {
  it('mounts every exported router', async () => {
    const exported: string[] = [];
    for (const f of files(root).filter((x) => x.endsWith('.ts') && x !== path.join(root, 'manifest.ts')))
      for (const m of readFileSync(f, 'utf8').matchAll(/export const (\w+Router)\b/g)) exported.push(m[1]);
    const mounted = new Set<unknown>(MODULES.flatMap((m) => m.routers));
    const mods = await Promise.all(files(root).filter((x) => x.endsWith('.ts') && !x.endsWith('manifest.ts')).map((f) => import(f)));
    const missing = exported.filter((n) => !EXEMPT.has(n) && !mods.some((m) => m[n] && mounted.has(m[n])));
    expect(missing).toEqual([]);
  });
  it('has unique names', () => {
    expect(new Set(MODULES.map((m) => m.name)).size).toBe(MODULES.length);
  });
});
