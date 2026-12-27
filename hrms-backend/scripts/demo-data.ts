/**
 * DEV ONLY. Fills the dev database with a realistic month for demos and screenshots, through the real API:
 * claims (approved by manager + finance, one left pending), the November payroll run finalised by a second officer
 * and marked paid, and a December run processed with the approved claims in it.
 * Needs the API running (npm run dev) and the demo sign-in files from scripts/demo-passwords.ts / demo-mfa.ts.
 * Idempotent enough to re-run: steps that are already done are skipped.
 */
import { readFileSync } from 'node:fs';
import { generateSync } from 'otplib';
import { env } from '../src/config/env';
import { prisma } from '../src/lib/prisma';

if (env.NODE_ENV === 'production' || /hrms_test/.test(env.DATABASE_URL)) { console.error('refusing: dev database only'); process.exit(1); }
const API = process.env.API_URL ?? 'http://localhost:4000/api/v1';
const pw: Record<string, string> = JSON.parse(readFileSync('.demo-passwords.json', 'utf8'));
const mfa: Record<string, string> = JSON.parse(readFileSync('.demo-mfa.json', 'utf8'));

async function req(token: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...(method !== 'GET' && { 'Idempotency-Key': crypto.randomUUID() }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
async function login(email: string) {
  let r = await req(null, 'POST', '/auth/login', { email, password: pw[email] });
  if (r.body?.mfaRequired) r = await req(null, 'POST', '/auth/mfa/verify', { ticket: r.body.ticket, code: generateSync({ secret: mfa[email] }) });
  if (r.status !== 200) throw new Error(`login ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.accessToken as string;
}
const ok = (r: { status: number; body: unknown }, what: string) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`); return r.body as any; };

async function main() {
  const [emp, mgr, pay1, pay2] = await Promise.all(['employee@example.com', 'manager@example.com', 'payroll@example.com', 'payroll2@example.com'].map(login));

  // 1. November run: processed (review) -> finalised by the second officer -> paid.
  const runs = ok(await req(pay1, 'GET', '/payroll-runs'), 'list runs').items as { id: string; period: string; status: string }[];
  let nov = runs.find((r) => r.period.startsWith('2026-11'));
  if (!nov) nov = ok(await req(pay1, 'POST', '/payroll-runs', { period: '2026-11' }), 'create nov');
  if (nov!.status === 'draft') ok(await req(pay1, 'POST', `/payroll-runs/${nov!.id}/process`), 'process nov');
  nov = ok(await req(pay1, 'GET', `/payroll-runs/${nov!.id}`), 'get nov');
  if (nov!.status === 'review') ok(await req(pay2, 'POST', `/payroll-runs/${nov!.id}/finalise`, {}), 'finalise nov (second officer)');
  nov = ok(await req(pay1, 'GET', `/payroll-runs/${nov!.id}`), 'get nov');
  if (nov!.status === 'finalised') ok(await req(pay1, 'POST', `/payroll-runs/${nov!.id}/mark-paid`, { paymentRef: 'NEFT-DEMO-2611', paidOn: '2026-12-01' }), 'mark nov paid');
  console.log('November run:', (await req(pay1, 'GET', `/payroll-runs/${nov!.id}`)).body.status);

  // 2. Claims: two approved by manager then finance, one left waiting for the manager.
  const mine = ok(await req(emp, 'GET', '/reimbursements'), 'my claims').items as { billNumber: string }[];
  const claims = [
    { category: 'lodging', billNumber: 'DEMO-H-101', billDate: '2026-12-08', vendorName: 'Harbour View Hotel, Mumbai', vendorGstin: '27AAPFU0939F1ZV', taxableValue: 6200, gstRate: 12, approve: true },
    { category: 'internet', billNumber: 'DEMO-I-102', billDate: '2026-12-10', vendorName: 'City Broadband', vendorGstin: '27AAPFU0939F1ZV', taxableValue: 999, gstRate: 18, approve: true },
    { category: 'local_conveyance', billNumber: 'DEMO-C-103', billDate: '2026-12-15', vendorName: 'Metro Cabs', vendorGstin: '27AAPFU0939F1ZV', taxableValue: 640, gstRate: 5, approve: false },
  ];
  for (const { approve, ...c } of claims) {
    const existing = (mine as { id: string; billNumber: string; status: string }[]).find((m) => m.billNumber === c.billNumber);
    if (existing && (!approve || existing.status !== 'pending')) continue;
    const created = existing ?? ok(await req(emp, 'POST', '/reimbursements', c), `claim ${c.billNumber}`);
    if (!approve) continue;
    const reqId = (await prisma.approvalRequest.findFirstOrThrow({ where: { reimbursement: { publicId: created.id } } })).publicId;
    for (const [who, name] of [[mgr, 'manager'], [pay1, 'finance']] as const) ok(await req(who, 'POST', `/approvals/${reqId}/approve`, {}), `${name} approves ${c.billNumber}`);
  }
  console.log('Claims:', (ok(await req(emp, 'GET', '/reimbursements'), 'claims').items as { status: string }[]).map((x) => x.status).join(', '));

  // 3. December run processed (review), carrying the approved claims.
  let dec = (ok(await req(pay1, 'GET', '/payroll-runs'), 'runs').items as { id: string; period: string; status: string }[]).find((r) => r.period.startsWith('2026-12'));
  if (!dec) dec = ok(await req(pay1, 'POST', '/payroll-runs', { period: '2026-12' }), 'create dec');
  // Re-process while still open so newly approved claims are included.
  if (['draft', 'review'].includes(dec!.status)) ok(await req(pay1, 'POST', `/payroll-runs/${dec!.id}/process`), 'process dec');
  console.log('December run:', (await req(pay1, 'GET', `/payroll-runs/${dec!.id}`)).body.status);
}
main().then(() => prisma.$disconnect()).catch((e) => { console.error((e as Error).message); process.exit(1); });
