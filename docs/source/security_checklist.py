"""Reusable web-app security checklist (from the HRMS build) -> security-checklist.html -> PDF.
Each item: control (generic), how (generic), HRMS reference, how to verify, HRMS status.
Edit ITEMS, run this, then print with Chrome headless (see bottom)."""
import html, pathlib
D = 'Done'; P = 'Partial'; G = 'Gap'
SECTIONS = [
 ('1. Identity and sign-in', [
  ('Strong password hashing', 'Argon2id (or bcrypt cost ≥ 12). Never reversible encryption.', 'auth/passwords.ts: argon2id 19 MiB, t=2', 'Hash in DB starts with $argon2id$', D),
  ('Password rules', 'Min length ≥ 10–12, block common passwords, no composition rules that annoy users.', 'Setting security.password.minLength (≥10); common-password deny list; breached-password check', 'Try "password123" → rejected', D),
  ('Full breached-password list', 'Check against a large list (e.g. Have I Been Pwned k-anonymity or offline list).', 'Have I Been Pwned range API (k-anonymity, 5-char SHA-1 prefix), setting security.password.breachCheck, fails open if unreachable — passwords.ts', 'Try a known breached password → "appeared in a data breach"', D),
  ('Login rate limit', 'Per-IP limit on login/forgot/MFA endpoints.', 'auth.routes.ts: 30 per 15 min; API-wide 600/min', 'Hammer /auth/login → 429 with Retry-After', D),
  ('Account lockout', 'Lock after N failures for M minutes; same answer whether user exists or not.', '5 failures → 15 min lock', 'Wrong password 5x → locked message', D),
  ('No user enumeration', 'Login and forgot-password answer the same for known/unknown emails.', 'forgot-password always 202, same body (test C-01)', 'Compare responses for real and fake email', D),
  ('Two-step sign-in (TOTP)', 'Required for admin/privileged roles and anyone with broad access to sensitive data.', 'requiresMfa roles + grantsNeedMfa (incl. per-user overrides)', 'Admin login asks for code; custom role with broad salary access asks too', D),
  ('Password reset tokens', 'Random, single-use, short expiry, stored hashed; reset ends all sessions.', 'password_reset_tokens (hashed); sessions revoked on reset', 'Reuse a reset link → rejected', D),
  ('Forced change of temporary password', 'First login with admin-set password must change it.', 'mustChangePassword flag', 'New user login → change-password screen', D),
 ]),
 ('2. Sessions and tokens', [
  ('Short-lived access token', 'Access token minutes, kept in memory (not localStorage).', '15 min; frontend keeps it in memory', 'DevTools → no token in storage', D),
  ('Refresh token in httpOnly cookie', 'httpOnly, Secure in prod, SameSite, path-scoped.', 'sessions.ts: httpOnly, path /api/v1/auth, SameSite=Lax, Secure in prod', 'Inspect Set-Cookie', D),
  ('Refresh rotation + reuse detection', 'Each refresh issues a new token; reuse of an old one kills the whole family.', 'auth.service.ts familyId revoke + audit refresh_reuse', 'Replay an old refresh cookie → all sessions ended', D),
  ('Idle and absolute timeout', 'End idle sessions (e.g. 30 min) and cap total session age.', 'idleTimeoutMin 30; absoluteExpiresAt', 'Leave idle → next call 401', D),
  ('CSRF protection for cookie auth', 'Double-submit token (or SameSite=strict + origin check) on cookie-authenticated calls.', 'hrms_csrf cookie + X-CSRF-Token header', 'Refresh without header → 403', D),
  ('Sessions ended on role/permission change', 'Changing roles or overrides revokes the user\'s sessions.', 'rbac.routes.ts revokeAllSessions', 'Change role → user signed out', D),
  ('Admin can list/end sessions', 'View devices, end all.', 'GET/DELETE /users/:id/sessions; Access screen', 'End all → user signed out', D),
 ]),
 ('3. Access control', [
  ('Deny by default', 'Every route declares the permission it needs; no permission = 403.', 'permit(...) on every route; S-07 route→permission table', 'Script: list routes without permit', D),
  ('Roles as data with scopes', 'resource:action at own/team/dept/all; checked in queries, not only in UI.', 'rbac catalog + employeeScopeWhere / assertEmployeeInScope', 'Manager reads other dept employee → 404/403', D),
  ('Per-user overrides with expiry', 'Grant/deny on top of roles; deny wins; time-boxed.', 'user_permission_overrides', 'Deny override → access gone', D),
  ('No self-approval', 'Requester never in the approver list.', 'approversFor filters requester', 'Approve own request → 403', D),
  ('Maker-checker on money', 'Person who prepares a pay run cannot finalise it (or must give an audited reason).', 'payroll.policy.makerChecker', 'Same user finalise → 403/422', D),
  ('Least privilege for auditors', 'Read-only roles do not see pay, IDs or uploaded ID proofs.', 'Auditor seed fixed (review D12/D13)', 'Auditor GET /payslips → 403', D),
  ('Return 404 for out-of-scope records', 'Do not reveal that a record exists.', 'notFound in scope checks', 'Fetch other user\'s leave id → 404', D),
  ('Delegation is explicit and audited', 'Stand-in approvers for a date range; revocable; kept.', 'approval_delegations', 'Delegate, revoke, check audit log', D),
 ]),
 ('4. Input, output and API', [
  ('Strict input schemas', 'Validate every body/query/param; reject unknown fields.', 'zod .strict() via parse()', 'Send extra field → 400', D),
  ('Body size limit', 'Cap JSON and upload size.', 'express.json 1 MB; uploads 10 MB', 'Send 2 MB JSON → rejected', D),
  ('Output DTOs', 'Map DB rows to response objects; never return raw rows.', '*.dto.ts, explicit res.json shapes', 'Response has no password_hash, no internal ids', D),
  ('No internal IDs exposed', 'Public UUIDs outside; opaque cursors.', 'public_id; cursor c1.<base64url>', 'grep responses for numeric id', D),
  ('Standard errors without leaks', 'RFC 9457 problem details; no stack traces; request id for support.', 'problem() in middleware/core.ts', 'Force 500 → generic message + requestId', D),
  ('Idempotency keys on money/attendance POSTs', 'Same key → same result, no double booking.', 'middleware/idempotency.ts', 'Repeat POST with same key → one row', D),
  ('Optimistic locking', 'Version column; stale update → 409.', 'version on employees etc.', 'Two tabs edit → second gets 409', D),
  ('Security headers', 'CSP, frame-ancestors none, no-referrer, nosniff, HSTS (at edge).', 'helmet: default-src none, frame-ancestors none, no-referrer', 'curl -I shows headers', D),
  ('CORS allow-list', 'Only known origins, credentials only for them.', 'CORS_ORIGINS', 'Request from other origin → blocked', D),
  ('API contract drift check in CI', 'Fail the build when an endpoint/field/required input changes unexpectedly.', 'npm run contract:check; .github/workflows/ci.yml', 'Remove a field → CI red', D),
 ]),
 ('5. Data protection', [
  ('Field encryption for identifiers', 'AES-256-GCM for national IDs, tax IDs, bank numbers, MFA secrets.', 'lib/crypto.ts v2.<kid>…', 'DB column shows ciphertext', D),
  ('Searchable without decrypting', 'HMAC blind index for equality/uniqueness.', 'pan_bidx, aadhaar_bidx (unique), account_bidx', 'Duplicate tax ID → 409', D),
  ('Key rotation', 'Key id in ciphertext; keyring; re-encrypt script; dry run first.', 'scripts/rotate-field-keys.ts', 'Dry run lists rows to change', D),
  ('Keys outside the app config', 'Load keys from a secret file or KMS command, never commit.', 'FIELD_KEYS_FILE (chmod 600) / FIELD_KEYS_COMMAND', 'Start without .env keys, keys from file', P),
  ('Managed KMS per deployment', 'AWS KMS / Azure Key Vault / GCP KMS / Vault.', 'Not chosen yet', 'Key never on disk in plain text', G),
  ('Masking + audited reveal', 'Show last 4 by default; full value only with reason, logged, not cached.', 'POST /employees/:id/reveal (no-store, audited)', 'Reveal → audit row without the value', D),
  ('Secrets never logged', 'Redact tokens, passwords, IDs, emails in logs and audit.', 'lib/logger.ts redact; audit sanitize', 'grep logs for token/PAN', D),
  ('Consent, export, erasure', 'Record consent; "download my data"; anonymise after retention.', 'consents (append-only), data_requests', 'Erasure before retention end → refused', D),
  ('Retention rules per country', 'Retention periods as settings with legal source.', 'Pack retention (IN 8 / AE 5 / DIFC 6 years) + privacy.retention can only lengthen; figures await counsel (verified: false)', 'Privacy screen → How long records are kept', P),
 ]),
 ('6. Files', [
  ('Check type by content', 'Magic bytes, allow-list; ignore client MIME/extension.', 'lib/storage.ts sniff (PDF/JPG/PNG/DOCX)', 'Upload .exe renamed .pdf → rejected', D),
  ('Size limit', 'Per-file cap.', '10 MB', 'Upload 11 MB → rejected (400)', D),
  ('Private storage + signed links', 'No public bucket; download via HMAC link that expires.', 'signDownload ttl 300 s', 'Use link after 5 min → 403', D),
  ('Per-country document types', 'Allowed types and expiry rules from the country pack.', 'pack documentTypes', 'Upload UAE type to India entity → 422', D),
  ('Malware scan', 'Scan uploads (ClamAV or cloud) before they are downloadable.', 'clamd INSTREAM (lib/scan.ts) on documents, tax proofs, imports; fail closed; prod refuses uploads without scanner', 'EICAR test file → 422 MALWARE_DETECTED (npm run test:av)', D),
  ('Shared object storage for scale', 'S3/MinIO before running 2+ API instances.', 'STORAGE_DRIVER=s3 (AWS S3 / SeaweedFS / MinIO), SSE AES256 — lib/storage.ts', 'npm run test:s3: upload + download through the S3 store', D),
 ]),
 ('7. Database safety', [
  ('App runs as limited DB role', 'No owner rights; audit table insert/select only.', 'hrms_app role; REVOKE UPDATE, DELETE on audit_logs', 'As app role: DELETE FROM audit_logs → error', D),
  ('Append-only tables by trigger', 'Audit, consents, ledgers, policy acks refuse UPDATE/DELETE.', 'DB triggers in migrations', 'UPDATE audit row → error', D),
  ('Lock finished money records', 'Finalised payroll and its payslips cannot change (trigger).', 'payroll lock triggers; attendance period lock', 'UPDATE finalised payslip → error', D),
  ('Constraints in the database', 'CHECK, UNIQUE, EXCLUDE (no overlap), FKs with RESTRICT.', 'leave/shift/salary EXCLUDE; one-target CHECK', 'Overlapping leave insert → error', D),
  ('No cascade deletes of business data', 'Cascade only child rows (lines, sessions); people/pay/audit never.', '67 RESTRICT, 9 child cascades', 'Delete employee with payslips → refused', D),
  ('Forward-only migrations', 'Never edit applied migrations; no reset/db push/DROP on shared DBs.', 'AGENTS.md 1.2', 'Review migration diff in PR', D),
  ('Every write in a transaction with its audit row', 'Change + audit + queued side effects commit together.', 'withTx + audit(tx) + enqueue', 'Kill mid-request → nothing half-saved', D),
  ('Row locks for balances/approvals', 'SELECT … FOR UPDATE on contested rows.', 'lockBalance, approval decide', 'Two approvers at once → one wins, other 409', D),
  ('Money as fixed decimals', 'NUMERIC(12,2); currency on each run.', 'S-02', 'No float columns for money', D),
  ('Backups + restore drill', 'Daily backup, point-in-time recovery, tested restore.', 'npm run backup (pg_dump + files, sha256, optional GPG, off-site hook) + npm run backup:verify restore drill; no point-in-time recovery yet', 'backup:verify passes (row counts vs live)', P),
 ]),
 ('8. Audit and monitoring', [
  ('Audit every write', 'Who, what, when, from where; changed fields only.', 'audit_logs, monthly partitions', 'Any edit → audit row', D),
  ('Audit cannot be changed', 'Triggers + DB role; no FKs that could cascade-delete it.', 'audit_logs', 'Try UPDATE/DELETE → error', D),
  ('Security events audited', 'Failed logins, lockouts, refresh reuse, reveals, exports, permission changes.', 'auth + reveal + exports + rbac audit', 'Filter audit by module auth', D),
  ('Request id on every call', 'Trace a user report to logs.', 'X-Request-Id', 'Error body has requestId', D),
  ('Monitoring and alerts', 'Uptime, error rate, job failures, dead letters.', 'Worker heartbeat, /health/details + /metrics (token), API watchdog → ALERT_EMAIL / webhook; external uptime check still to add', 'Stop the worker → alert within ~3 min', D),
 ]),
 ('9. Background jobs and email', [
  ('Outbox pattern', 'Side effects queued in the same transaction; worker sends after commit.', 'jobs table + worker', 'Rollback → no email sent', D),
  ('Retry, backoff, dead letter', 'Bounded retries; stuck jobs re-queued.', '5 attempts; stuck >15 min re-queued', 'Break SMTP → job retries then fails', D),
  ('TLS for mail in production', 'Refuse plain SMTP in prod.', 'lib/mailer.ts', 'Prod mail server without TLS → send refused (requireTLS)', D),
  ('Templates cannot inject headers', 'Subject one line; placeholders only.', 'notification-templates validation', 'Subject with newline → 400', D),
 ]),
 ('10. Secrets, config and supply chain', [
  ('Validated environment', 'Fail fast on missing/weak secrets.', 'config/env.ts (zod, min lengths)', 'Start with short secret → exits', D),
  ('No secrets in git', '.env ignored; example file with placeholders; scan before push.', '.gitignore, .env.example', 'git log -p | grep secret', D),
  ('Lockfiles + CI from clean install', 'npm ci; pinned versions.', 'package-lock.json; ci.yml', 'CI green from scratch', D),
  ('Dependency audit', 'npm audit / Dependabot on schedule.', 'npm run audit:check in CI with expiring allowlist (security/audit-allowlist.json) + Dependabot', 'CI fails on a new high advisory', D),
  ('Penetration test before go-live', 'External test of auth, access control, uploads.', 'Not done', 'Report with fixes closed', G),
 ]),
 ('11. Process', [
  ('Tests for every security rule', 'Each control above has an automated test.', '123 tests incl. auth, rbac, design-change', 'npm test green in CI', D),
  ('Rules file for people and AI tools', 'AGENTS.md: never weaken controls, never delete schema/tests.', 'hrms-backend/AGENTS.md', 'Read before first change', D),
  ('Architecture map kept current', 'Knowledge graph or diagrams updated with each change.', 'graphify graph', 'Graph shows new code', D),
 ]),
]

def row(i, it):
    c, how, ref, ver, st = it
    cls = {'Done': 'ok', 'Partial': 'part', 'Gap': 'gap'}[st]
    e = html.escape
    return f'<tr><td class="box">☐</td><td><b>{e(c)}</b><div class="how">{e(how)}</div></td><td class="ref">{e(ref)}</td><td class="ver">{e(ver)}</td><td><span class="st {cls}">{st}</span></td></tr>'

cnt = {'Done': 0, 'Partial': 0, 'Gap': 0}
for _, items in SECTIONS:
    for it in items: cnt[it[4]] += 1
total = sum(cnt.values())
body = ''.join(f'<section><h2>{html.escape(t)}</h2><table><thead><tr><th></th><th>Control · how</th><th>Where in HRMS</th><th>How to verify</th><th>HRMS</th></tr></thead><tbody>' + ''.join(row(i, it) for i, it in enumerate(items)) + '</tbody></table></section>' for t, items in SECTIONS)
out = f'''<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Security checklist</title><style>
@page {{ size: A4 landscape; margin: 12mm 12mm 14mm; }}
* {{ box-sizing: border-box; }} body {{ font: 9.5pt/1.35 Arial, Helvetica, sans-serif; color: #111; margin: 0; }}
.cover {{ display: flex; gap: 18px; align-items: center; border-bottom: 3px solid #7DBF78; padding-bottom: 10px; margin-bottom: 10px; }}
h1 {{ font-size: 20pt; margin: 0; }} .sub {{ color: #555; margin-top: 2px; }}
.stats {{ margin-left: auto; display: flex; gap: 8px; }} .stat {{ border: 1px solid #ddd; border-radius: 6px; padding: 6px 12px; text-align: center; }}
.stat b {{ display: block; font-size: 15pt; }}
.use {{ background: #f4f8f3; border-left: 3px solid #7DBF78; padding: 6px 10px; margin: 0 0 10px; }}
h2 {{ font-size: 11.5pt; margin: 12px 0 4px; break-after: avoid; }}
section {{ break-inside: auto; }} table {{ width: 100%; border-collapse: collapse; }}
th {{ text-align: left; font-size: 8pt; text-transform: uppercase; color: #666; border-bottom: 1.5px solid #111; padding: 3px 5px; }}
td {{ border-bottom: 1px solid #e4e4e4; padding: 4px 5px; vertical-align: top; }} tr {{ break-inside: avoid; }}
td.box {{ width: 18px; font-size: 12pt; color: #444; }} .how {{ color: #444; font-size: 8.8pt; }}
td:nth-child(2) {{ width: 36%; }} .ref {{ width: 28%; font-family: Menlo, Consolas, monospace; font-size: 8pt; color: #333; }} .ver {{ width: 24%; font-size: 8.8pt; }}
.st {{ font-size: 8pt; font-weight: bold; padding: 1px 6px; border-radius: 9px; white-space: nowrap; }}
.ok {{ background: #e3f3e1; color: #2c6b28; }} .part {{ background: #fff1d6; color: #8a5a00; }} .gap {{ background: #fde2e2; color: #a12020; }}
</style></head><body>
<div class="cover"><div><h1>Web app security checklist</h1><div class="sub">Built from the GM HRMS project · {total} controls in 11 areas · reuse it for any web project</div></div>
<div class="stats"><div class="stat"><b>{cnt["Done"]}</b>Done</div><div class="stat"><b>{cnt["Partial"]}</b>Partial</div><div class="stat"><b>{cnt["Gap"]}</b>Gap</div></div></div>
<p class="use"><b>How to use:</b> tick ☐ when the control is in place <i>and</i> its verify step passes. "Where in HRMS" shows one working example to copy. The HRMS column is this project's status on 27 Dec 2026; Gap items must be closed before production.</p>
{body}</body></html>'''
p = pathlib.Path(__file__).resolve().parent / 'security-checklist.html'
p.write_text(out)
print(p, total, cnt)
