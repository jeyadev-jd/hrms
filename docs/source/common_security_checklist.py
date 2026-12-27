"""Common web-app security checklist (project-neutral) -> common-security-checklist.html -> PDF.
Each item: control, how, how to verify, level (Must / Should). Blank Notes column for the project."""
import html, pathlib
M, S = 'Must', 'Should'
SECTIONS = [
 ('1. Identity and sign-in', [
  ('Strong password hashing', 'Argon2id (or bcrypt cost ≥ 12). Never reversible encryption, never plain hashes like SHA-256.', 'Stored hash starts with $argon2id$ or $2b$', M),
  ('Password rules', 'Min length 10–12, max ≥ 64, block common and breached passwords. No forced symbols.', '"password123" rejected', M),
  ('Login rate limit', 'Limit per IP and per account on login, reset and 2-step endpoints.', 'Many fast attempts → 429 with Retry-After', M),
  ('Account lockout', 'Lock for some minutes after N failures. Same message for wrong user and wrong password.', 'N wrong tries → locked message', M),
  ('No user enumeration', 'Login, sign-up and reset answer the same for known and unknown emails.', 'Compare replies for real vs fake email', M),
  ('Two-step sign-in (TOTP / passkey)', 'Required for admins and anyone with broad access to sensitive data; optional for others.', 'Admin login asks for code', M),
  ('Safe password reset', 'Random single-use token, short expiry, stored hashed. Reset ends all sessions.', 'Reuse reset link → rejected', M),
  ('Temporary passwords changed on first login', 'Admin-set passwords must be changed at first sign-in.', 'New user → forced change screen', S),
  ('SSO done right (if used)', 'Validate issuer, audience, signature, nonce; no account linking by email alone.', 'Token from other app → rejected', S),
 ]),
 ('2. Sessions and tokens', [
  ('Short-lived access token', 'Minutes, not days. Keep in memory, not localStorage.', 'Browser storage has no token', M),
  ('Refresh token in secure cookie', 'httpOnly, Secure, SameSite, narrow path.', 'Inspect Set-Cookie flags', M),
  ('Refresh rotation + reuse detection', 'New refresh token on each use; reuse of an old one revokes the whole session family.', 'Replay old cookie → all sessions end', M),
  ('Idle and absolute timeout', 'End idle sessions (e.g. 30 min) and cap total session age.', 'Idle past limit → 401', M),
  ('CSRF protection', 'For cookie auth: double-submit token or SameSite=Strict + Origin check.', 'Request without token → 403', M),
  ('Revoke on privilege change', 'Role or permission change, password change, disable → end sessions.', 'Change role → user signed out', M),
  ('Users and admins can see/end sessions', 'List devices; "sign out everywhere".', 'End all → other device signed out', S),
 ]),
 ('3. Access control', [
  ('Deny by default', 'Every route declares the permission it needs. Missing check = no access.', 'Script lists routes without a check', M),
  ('Check on the server, in the query', 'Ownership/scope enforced in database queries, not only hidden in the UI.', 'Call API for other user\'s record → 404', M),
  ('Least privilege roles', 'Read-only and support roles do not see salaries, IDs, secrets or private files.', 'Auditor role → sensitive endpoints 403', M),
  ('No self-approval', 'Requester can never approve their own request.', 'Approve own request → 403', M),
  ('Four-eyes on sensitive actions', 'Money, bulk deletes, permission grants need a second person (or audited reason).', 'Same user prepares + approves → blocked', S),
  ('404 for out-of-scope records', 'Do not reveal that a record exists.', 'Guess an ID → 404, not 403', S),
  ('Time-boxed exceptions', 'Extra grants and delegations have an end date and are logged.', 'Expired grant → access gone', S),
 ]),
 ('4. Input, output and API', [
  ('Strict input validation', 'Schema for every body, query and param; reject unknown fields.', 'Extra field → 400', M),
  ('Injection-safe queries', 'ORM or parameterised SQL only; no string-built SQL, shell or templates.', 'grep for raw string queries', M),
  ('Output encoding / XSS', 'Framework auto-escaping; no raw HTML from users; sanitise rich text.', '<script> in a name renders as text', M),
  ('Body and upload size limits', 'Cap JSON size and file size.', 'Oversized request → rejected', M),
  ('Output DTOs', 'Map rows to response objects. Never return password hashes, tokens or internal fields.', 'Response has no secret fields', M),
  ('No internal IDs exposed', 'Public UUIDs and opaque cursors outside.', 'No sequential ids in responses', S),
  ('Safe error messages', 'Standard error format (RFC 9457). No stack traces or SQL in replies. Request id for support.', 'Force a 500 → generic message + id', M),
  ('Idempotency on create/pay endpoints', 'Same key → same result; no double charge or double booking.', 'Repeat POST with key → one record', S),
  ('Optimistic locking', 'Version column; stale update → 409.', 'Two tabs edit → second gets 409', S),
  ('Security headers', 'CSP, frame-ancestors none, nosniff, Referrer-Policy, HSTS.', 'curl -I shows headers', M),
  ('CORS allow-list', 'Only known origins; credentials only for them.', 'Other origin → blocked', M),
  ('SSRF protection', 'If the server fetches URLs: allow-list hosts, block private IP ranges.', 'Fetch http://169.254.169.254 → refused', S),
  ('API contract check in CI', 'Fail build on breaking API change.', 'Remove a field → CI red', S),
 ]),
 ('5. Data protection', [
  ('TLS everywhere', 'HTTPS only, TLS 1.2+, HSTS; TLS to database and mail.', 'SSL Labs grade A', M),
  ('Encrypt sensitive fields', 'AES-256-GCM for national IDs, bank numbers, 2-step secrets, API keys.', 'DB column shows ciphertext', M),
  ('Search without decrypting', 'HMAC blind index for lookups and uniqueness.', 'Duplicate value → 409', S),
  ('Keys outside code and config', 'KMS / Key Vault / Vault or protected secret file. Never in git.', 'Key not in repo or plain .env', M),
  ('Key rotation plan', 'Key id stored with ciphertext; re-encrypt script; tested.', 'Rotation dry run works', S),
  ('Masking + audited reveal', 'Show last 4 by default; full value only with reason, logged, not cached.', 'Reveal → audit row, value not logged', S),
  ('No secrets in logs', 'Redact tokens, passwords, IDs, emails in logs and audit.', 'grep logs for token/password', M),
  ('Privacy rights', 'Consent records, data export, deletion/anonymisation after retention.', 'Export my data works', S),
  ('Retention rules', 'Each data type has a retention period with a legal source; auto-purge job.', 'Old data purged by job', S),
 ]),
 ('6. File uploads and downloads', [
  ('Check type by content', 'Magic bytes + allow-list. Ignore extension and client MIME.', 'Renamed .exe → rejected', M),
  ('Size limit', 'Per-file and per-request caps.', 'Oversized file → rejected', M),
  ('Private storage', 'No public bucket; random object keys; never serve from web root.', 'Direct URL → 403', M),
  ('Short signed download links', 'HMAC/pre-signed links that expire in minutes.', 'Expired link → 403', M),
  ('Safe filenames', 'Strip paths and control chars; Content-Disposition attachment.', '../../x.pdf stored safely', M),
  ('Malware scan', 'ClamAV or cloud scan before file is downloadable.', 'EICAR file → quarantined', S),
  ('Shared storage for scale', 'S3/MinIO etc. before running 2+ app instances.', 'Two instances read same file', S),
 ]),
 ('7. Database safety', [
  ('Limited DB role for the app', 'App is not owner/superuser; no DDL rights at runtime.', 'App role cannot DROP', M),
  ('Constraints in the database', 'NOT NULL, CHECK, UNIQUE, FKs, no-overlap (EXCLUDE) where rules matter.', 'Bad insert → DB error', M),
  ('No cascade deletes of business data', 'Cascade only child rows; RESTRICT on people, money, audit.', 'Delete parent with history → refused', M),
  ('Soft delete / archive', 'Deactivate or archive instead of hard delete for business records.', 'Deleted user still in history', S),
  ('Append-only history', 'Audit, ledgers, consents refuse UPDATE/DELETE (triggers + grants).', 'UPDATE audit row → error', M),
  ('Lock finished records', 'Closed periods, paid invoices, finalised runs cannot change.', 'Edit finalised record → error', S),
  ('Transactions', 'Change + audit + queued side effects commit together.', 'Crash mid-request → nothing half-saved', M),
  ('Row locks on contested data', 'SELECT … FOR UPDATE on balances, stock, approvals.', 'Two parallel requests → one wins', S),
  ('Money as decimals', 'NUMERIC / integer minor units; never float. Currency stored.', 'No float money columns', M),
  ('Forward-only migrations', 'Reviewed migrations; never edit applied ones; no reset/db push on shared DBs.', 'Migration diff reviewed in PR', M),
  ('Backups + restore drill', 'Daily backup, point-in-time recovery, encrypted, off-site, tested restore.', 'Monthly restore to scratch DB', M),
  ('DB not public', 'Private network only; no 0.0.0.0 exposure; strong unique password.', 'Port scan from internet → closed', M),
 ]),
 ('8. Audit, logging and monitoring', [
  ('Audit every write', 'Who, what, when, from where; changed fields only.', 'Any edit → audit row', M),
  ('Audit is tamper-proof', 'Insert/select-only role; no FKs that can cascade-delete it.', 'UPDATE/DELETE audit → error', M),
  ('Security events logged', 'Failed logins, lockouts, token reuse, reveals, exports, permission changes.', 'Filter logs by auth events', M),
  ('Request id on every call', 'Correlate user reports with logs.', 'Error body shows request id', S),
  ('Monitoring and alerts', 'Uptime, error rate, latency, failed jobs, disk, cert expiry.', 'Alert fires on test failure', M),
  ('Central log store with retention', 'Logs shipped off the box; access limited.', 'Logs survive server loss', S),
 ]),
 ('9. Background jobs and email', [
  ('Outbox pattern', 'Queue side effects in the same transaction; worker sends after commit.', 'Rollback → no email sent', S),
  ('Retry, backoff, dead letter', 'Bounded retries; stuck jobs re-queued; failures visible.', 'Broken SMTP → retries then dead letter', S),
  ('Mail over TLS + SPF/DKIM/DMARC', 'Encrypted SMTP; domain auth records set.', 'Mail headers show pass', M),
  ('No header injection in templates', 'Single-line subjects; placeholders only.', 'Newline in subject → rejected', S),
  ('No sensitive data in email', 'Links instead of attachments with personal data.', 'Payslip mail has link only', S),
 ]),
 ('10. Secrets, config and supply chain', [
  ('Validate config at start', 'Fail fast on missing or weak secrets.', 'Short secret → app exits', M),
  ('No secrets in git', '.env ignored; example file; secret scanning on push.', 'Secret scan clean', M),
  ('Separate envs and secrets', 'Dev/test/prod have different keys and databases.', 'Prod key not in dev', M),
  ('Lockfiles + clean CI install', 'npm ci / pinned versions; reproducible builds.', 'CI green from scratch', M),
  ('Dependency scanning', 'Dependabot / npm audit / Snyk on schedule.', 'Alerts appear for vulnerable dep', M),
  ('Minimal containers', 'Non-root user, slim base image, no build tools in runtime image.', 'Container runs as non-root', S),
  ('Branch protection', 'PR review + green CI before merge to main.', 'Direct push to main → refused', S),
 ]),
 ('11. Process', [
  ('Tests for security rules', 'Each control above has an automated test.', 'Test suite green in CI', M),
  ('Threat model', 'List assets, attackers, entry points; review each release.', 'Doc updated this quarter', S),
  ('Rules file for people and AI tools', 'Never weaken controls, never delete schema/tests to pass.', 'File present in repo root', S),
  ('Penetration test before go-live', 'External test of auth, access control, uploads.', 'Report, all highs fixed', M),
  ('Incident response plan', 'Who to call, how to revoke keys, breach notice deadlines.', 'Tabletop exercise done', S),
 ]),
]

e = html.escape
def row(it):
    c, how, ver, lv = it
    return f'<tr><td class="box">☐</td><td><b>{e(c)}</b><div class="how">{e(how)}</div></td><td class="ver">{e(ver)}</td><td><span class="lv {lv.lower()}">{lv}</span></td><td class="note"></td></tr>'
n = sum(len(i) for _, i in SECTIONS); must = sum(1 for _, i in SECTIONS for x in i if x[3] == M)
body = ''.join(f'<section><h2>{e(t)}</h2><table><thead><tr><th></th><th>Control · how</th><th>How to verify</th><th>Level</th><th>Notes / where</th></tr></thead><tbody>' + ''.join(row(it) for it in items) + '</tbody></table></section>' for t, items in SECTIONS)
out = f'''<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Web app security checklist</title><style>
@page {{ size: A4 landscape; margin: 12mm 12mm 14mm; }}
* {{ box-sizing: border-box; }} body {{ font: 9.5pt/1.35 Arial, Helvetica, sans-serif; color: #111; margin: 0; }}
.cover {{ display: flex; gap: 18px; align-items: center; border-bottom: 3px solid #2f6fdf; padding-bottom: 10px; margin-bottom: 10px; }}
h1 {{ font-size: 20pt; margin: 0; }} .sub {{ color: #555; margin-top: 2px; }}
.meta {{ margin-left: auto; display: grid; grid-template-columns: auto 160px; gap: 4px 8px; font-size: 9pt; color: #444; }}
.meta span {{ border-bottom: 1px solid #bbb; }}
.use {{ background: #f2f6fd; border-left: 3px solid #2f6fdf; padding: 6px 10px; margin: 0 0 10px; }}
h2 {{ font-size: 11.5pt; margin: 12px 0 4px; break-after: avoid; }}
table {{ width: 100%; border-collapse: collapse; }}
th {{ text-align: left; font-size: 8pt; text-transform: uppercase; color: #666; border-bottom: 1.5px solid #111; padding: 3px 5px; }}
td {{ border-bottom: 1px solid #e4e4e4; padding: 4px 5px; vertical-align: top; }} tr {{ break-inside: avoid; }}
td.box {{ width: 18px; font-size: 12pt; color: #444; }} .how {{ color: #444; font-size: 8.8pt; }}
td:nth-child(2) {{ width: 44%; }} .ver {{ width: 24%; font-size: 8.8pt; }} .note {{ width: 22%; border-left: 1px dashed #ddd; }}
.lv {{ font-size: 8pt; font-weight: bold; padding: 1px 6px; border-radius: 9px; }}
.must {{ background: #fde2e2; color: #a12020; }} .should {{ background: #e6eefc; color: #234f9e; }}
</style></head><body>
<div class="cover"><div><h1>Web app security checklist</h1><div class="sub">{n} controls in 11 areas · {must} Must · {n-must} Should · reusable for any web project</div></div>
<div class="meta">Project<span></span>Reviewer<span></span>Date<span></span></div></div>
<p class="use"><b>How to use:</b> tick ☐ only when the control is in place <i>and</i> its verify step passes. <b>Must</b> = required before production. <b>Should</b> = strongly advised. Write the file, setting or ticket in Notes.</p>
{body}</body></html>'''
p = pathlib.Path(__file__).resolve().parent / 'common-security-checklist.html'
p.write_text(out); print(p, n, must)
