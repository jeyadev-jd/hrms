// Needs: playwright-core + Chrome; frontend 'npx vite preview --port 4173' (see OPERATIONS.md §8).
// NFR-PER-002 / NFR-PERF-004: production build, throttled "standard broadband" (10 Mbps down, 5 up, 40 ms RTT), cold cache.
import { chromium } from 'playwright-core';
import { createRequire } from 'node:module';
const req = createRequire('/home/jeyadev/hrms/hrms-backend/');
const pw = req('./.demo-passwords.json');
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const res = [];
for (let i = 0; i < 3; i++) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const c = await ctx.newCDPSession(p);
  await c.send('Network.enable'); await c.send('Network.setCacheDisabled', { cacheDisabled: true });
  await c.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: 10e6 / 8, uploadThroughput: 5e6 / 8 });
  const t0 = Date.now();
  await p.goto('http://localhost:4173/login', { waitUntil: 'load' });
  await p.waitForSelector('input[type=email]');
  const login = Date.now() - t0;
  const lcp = await p.evaluate(() => new Promise((r) => new PerformanceObserver((l) => { const e = l.getEntries(); r(Math.round(e[e.length - 1].startTime)); }).observe({ type: 'largest-contentful-paint', buffered: true })));
  await p.fill('input[type=email]', 'employee@example.com'); await p.fill('input[type=password]', pw['employee@example.com']);
  const t1 = Date.now(); await p.keyboard.press('Enter');
  await p.waitForURL((u) => !u.pathname.startsWith('/login'));
  await p.waitForSelector('main h1, h1.page-title', { timeout: 15000 });
  const dash = Date.now() - t1;
  const t2 = Date.now(); await p.goto('http://localhost:4173/reports', { waitUntil: 'load' }); await p.waitForSelector('h1', { timeout: 15000 });
  const reload = Date.now() - t2;
  res.push({ run: i + 1, loginInteractiveMs: login, loginLcpMs: lcp, signInToDashboardMs: dash, hardReloadAnyPageMs: reload });
  await ctx.close();
}
console.log(JSON.stringify(res));
await b.close();
