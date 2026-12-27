// Needs: npm i autocannon otplib (in a scratch folder), API on :4100 against hrms_test (see OPERATIONS.md §8).
import autocannon from 'autocannon';
import { generateSync } from 'otplib';
const B = 'http://127.0.0.1:4100/api/v1';
const PW = 'Demo-Passw0rd!';
async function login(email) {
  let r = await (await fetch(`${B}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PW }) })).json();
  if (r.mfaRequired) {
    const s = await (await fetch(`${B}/auth/mfa/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket: r.ticket }) })).json();
    r = await (await fetch(`${B}/auth/mfa/verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticket: r.ticket, code: generateSync({ secret: s.secret }) }) })).json();
  }
  if (!r.accessToken) throw new Error(email + ' ' + JSON.stringify(r));
  return r.accessToken;
}
const mode = process.argv[2];
if (mode === 'load') {
  const emp = await login('employee@example.com'), mgr = await login('manager@example.com');
  const H = (t) => ({ authorization: `Bearer ${t}` });
  const reads = [
    { path: '/api/v1/dashboard', headers: H(emp) }, { path: '/api/v1/leave-requests', headers: H(emp) }, { path: '/api/v1/payslips', headers: H(emp) },
    { path: '/api/v1/me/requests', headers: H(emp) }, { path: '/api/v1/employees?page=1', headers: H(mgr) }, { path: '/api/v1/dashboard', headers: H(mgr) },
  ];
  const run = (title, opts) => new Promise((res) => autocannon({ url: 'http://127.0.0.1:4100', duration: 30, ...opts }, (e, r) => res({ title, rps: Math.round(r.requests.average), p50: r.latency.p50, p97_5: r.latency.p97_5, p99: r.latency.p99, errors: r.errors, non2xx: r.non2xx, total: r.requests.total })));
  const a = await run('reads, 200 concurrent users', { connections: 200, requests: reads });
  const w = await run('writes (notification mark-read), 50 concurrent', { connections: 50, requests: [{ method: 'POST', path: '/api/v1/notifications/read-all', headers: { ...H(emp), 'content-type': 'application/json' }, body: '{}' }] });
  console.log(JSON.stringify([a, w], null, 1));
} else if (mode === 'payroll') {
  const pay = await login('payroll@example.com');
  const H = { authorization: `Bearer ${pay}`, 'content-type': 'application/json' };
  const run = await (await fetch(`${B}/payroll-runs`, { method: 'POST', headers: H, body: JSON.stringify({ period: '2026-11' }) })).json();
  const t0 = Date.now();
  const p = await fetch(`${B}/payroll-runs/${run.id}/process`, { method: 'POST', headers: H, body: '{}' });
  const body = await p.json();
  console.log(JSON.stringify({ status: p.status, seconds: (Date.now() - t0) / 1000, employees: body.employees ?? body.count ?? body.payslips ?? Object.keys(body), runStatus: body.status }));
}
