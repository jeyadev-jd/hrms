/**
 * DEV ONLY. Enrols the synthetic demo accounts that require 2-step sign-in and writes their
 * TOTP secrets to .demo-mfa.json (git-ignored) so they can be added to an authenticator app
 * or used by scripts/screenshots. Refuses to run when NODE_ENV=production.
 */
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { generateSync } from 'otplib';

if (process.env.NODE_ENV === 'production') throw new Error('demo-mfa is dev only');
const API = process.env.API ?? 'http://127.0.0.1:4000/api/v1';
const PW: Record<string, string> = existsSync('.demo-passwords.json') ? JSON.parse(readFileSync('.demo-passwords.json', 'utf8')) : {};
const passwordFor = (email: string) => PW[email] ?? process.env.SEED_PASSWORD ?? 'Demo-Passw0rd!';
const USERS = ['admin@example.com', 'hr@example.com', 'manager@example.com', 'employee@example.com', 'employee2@example.com', 'auditor@example.com', 'payroll@example.com', 'payroll2@example.com'];
const file = '.demo-mfa.json';
const secrets: Record<string, string> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const post = async (p: string, b: object) => { const r = await fetch(API + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };

async function main() {
for (const email of USERS) {
  const l = await post('/auth/login', { email, password: passwordFor(email) });
  if (l.status !== 200) { console.log(email, 'login failed', l.status, l.body.code); continue; }
  if (!l.body.mfaRequired) { console.log(email, 'no 2-step'); continue; }
  if (l.body.mfaSetupRequired) {
    const s = await post('/auth/mfa/setup', { ticket: l.body.ticket });
    secrets[email] = s.body.secret;
    const v = await post('/auth/mfa/verify', { ticket: l.body.ticket, code: generateSync({ secret: secrets[email] }) });
    console.log(email, v.status === 200 ? 'enrolled' : `verify failed ${v.status}`);
  } else console.log(email, secrets[email] ? 'already enrolled (secret on file)' : 'already enrolled, secret NOT on file');
}
writeFileSync(file, JSON.stringify(secrets, null, 2), { mode: 0o600 });
}
void main();
