// Needs: npm i autocannon otplib (in a scratch folder), API on :4100 against hrms_test (see OPERATIONS.md §8).
import autocannon from 'autocannon';
import { generateSync } from 'otplib';
const B = 'http://127.0.0.1:4100/api/v1';
async function login(email) { const r = await (await fetch(`${B}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo-Passw0rd!' }) })).json(); return r.accessToken; }
const emp = await login('employee@example.com'), mgr = await login('manager@example.com');
const H = (t) => ({ authorization: `Bearer ${t}` });
const eps = [['/api/v1/dashboard', emp], ['/api/v1/leave-requests', emp], ['/api/v1/payslips', emp], ['/api/v1/me/requests', emp], ['/api/v1/employees?page=1', mgr], ['/api/v1/dashboard', mgr]];
const out = [];
for (const [path, t] of eps) {
  const r = await new Promise((res) => autocannon({ url: 'http://127.0.0.1:4100' + path, headers: H(t), connections: 20, duration: 8 }, (e, r) => res(r)));
  out.push({ path, who: t === emp ? 'employee' : 'manager', rps: Math.round(r.requests.average), p50: r.latency.p50, p97_5: r.latency.p97_5 });
}
const mix = eps.map(([path, t]) => ({ path, headers: H(t) }));
const real = await new Promise((res) => autocannon({ url: 'http://127.0.0.1:4100', connections: 200, overallRate: 100, duration: 30, requests: mix }, (e, r) => res(r)));
out.push({ path: 'MIX 200 users, 100 req/s total', p50: real.latency.p50, p90: real.latency.p90, p97_5: real.latency.p97_5, p99: real.latency.p99, non2xx: real.non2xx, total: real.requests.total });
console.log(JSON.stringify(out, null, 1));
