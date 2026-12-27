"""Reusable Development, Security & Production review checklist (any web project).
Writes review-checklist.html; print to PDF with Chrome. Each item:
(name, what to check, how to verify, level, reference example (not printed))."""
import html
from pathlib import Path
C, H, M = 'Critical', 'High', 'Medium'
S = [
('Authentication', 'Who is the user?', [
 ('Password hashing', 'Argon2id or bcrypt (cost ≥ 12). Never plain text, MD5, SHA-1/256 or reversible encryption.', 'Stored hash starts $argon2id$ / $2b$', C, 'argon2id (passwords.ts)'),
 ('Password rules', 'Min 10–12, max ≥ 64 characters. Block common and breached passwords. No forced symbols.', '"Password123" rejected', H, 'min 10 (setting), HIBP breach check'),
 ('Login rate limit', 'Limit per IP and per account on login, reset, 2-step and sign-up.', 'Burst of tries → 429 + Retry-After', C, 'auth rate limiter'),
 ('Account lockout', 'Temporary lock after N failures; admin can unlock.', 'N wrong tries → locked', H, '5 fails → 15 min'),
 ('No user enumeration', 'Login, reset and sign-up answer the same for known and unknown emails.', 'Compare replies real vs fake email', H, 'generic reset reply'),
 ('Two-step sign-in', 'TOTP or passkey mandatory for admins and any role with sensitive data.', 'Admin login asks for code', C, 'TOTP by role flag requiresMfa'),
 ('Secure password reset', 'Random single-use token, stored hashed, short expiry; reset ends all sessions.', 'Reuse link → rejected', C, 'SHA-256 token, 30 min'),
 ('First-login change', 'Admin-set or temporary passwords must be changed at first sign-in.', 'New user → change screen', H, 'mustChangePassword'),
 ('SSO / OAuth done right', 'Validate issuer, audience, signature, state and nonce. Never link accounts by email alone.', 'Forged / other-app token → rejected', H, 'OIDC Google / Microsoft, still 2-step'),
 ('Registration abuse', 'Email verification, rate limit and bot check on public sign-up.', 'Mass sign-up blocked', M, 'n/a (no public sign-up)'),
 ('Logout', 'Logout revokes server session / refresh token, not only the browser state.', 'Old refresh after logout → 401', H, 'refresh revoked'),
]),
('Sessions & tokens', 'How long is the user trusted?', [
 ('Short access token', 'Minutes, not days. Kept in memory, not localStorage.', 'No token in browser storage', C, '15-min JWT in memory'),
 ('Refresh token cookie', 'httpOnly, Secure, SameSite, narrow path.', 'Inspect Set-Cookie flags', C, 'httpOnly SameSite cookie'),
 ('Rotation + reuse detection', 'New refresh on every use; replay of an old one kills the whole family.', 'Replay old cookie → all sessions end', H, 'refresh family revocation'),
 ('Idle and absolute timeout', 'End idle sessions; cap total session age.', 'Idle past limit → 401', H, 'idle + absolute limits'),
 ('CSRF', 'Cookie-auth endpoints need CSRF token or SameSite=Strict + Origin check.', 'Cross-site POST → rejected', C, 'Bearer API; refresh cookie SameSite'),
 ('Revoke on change', 'Password, role, permission change or disable → end sessions.', 'Change role → user signed out', H, 'sessions ended on role change'),
 ('Session list', 'User/admin can see devices and "sign out everywhere".', 'End all → other device out', M, 'Sessions screen'),
 ('JWT hygiene', 'Fixed algorithm, verify signature + exp + aud; secret ≥ 32 bytes; no secrets in payload.', 'alg:none token → rejected', C, 'fixed HS256, env secret'),
]),
('Authorisation & access', 'May this user do this, to this record?', [
 ('Deny by default', 'Every route declares its permission; a missing check means no access.', 'Script lists routes without check', C, 'permit() on every route'),
 ('Object-level checks (IDOR)', 'Ownership / scope enforced inside the database query, not only in the UI.', 'Request other user\'s ID → 404', C, 'scope filter own/team/dept/all'),
 ('Role-based access', 'Roles as data; least privilege; read-only roles cannot see secrets or pay data.', 'Read-only role → secret data 403', C, 'roles in DB, catalog.ts'),
 ('Function-level checks', 'Admin APIs protected server-side even if hidden in UI.', 'Call admin API as user → 403', C, 'permit() + scope'),
 ('Mass assignment', 'Only allow-listed fields are written; role, owner, status never from the body.', 'Send isAdmin:true → ignored/400', C, 'strict zod, explicit data'),
 ('No self-approval', 'A requester can never approve their own request.', 'Approve own → 403', H, 'approval engine rule'),
 ('Four-eyes on money', 'Payments, payouts, refunds, bulk deletes, permission grants need a second person.', 'Same user prepares + approves → blocked', H, 'payroll maker-checker'),
 ('Hide existence', 'Out-of-scope records return 404, not 403.', 'Guess ID → 404', M, 'notFound in scope'),
 ('Time-boxed grants', 'Delegations and overrides have end dates and are logged.', 'Expired grant → no access', M, 'delegations, overrides with dates'),
 ('Frontend route guards', 'UI hides what the role cannot use — as convenience, never as the only control.', 'Direct URL → blocked screen', M, 'useCan() + server check'),
 ('Multi-tenant isolation', 'Every query filtered by tenant / company; tested with two tenants.', 'Tenant A cannot read tenant B', C, 'entity scoping per legal entity'),
]),
('Input validation', 'Never trust the client.', [
 ('Schema on every request', 'Body, query, params and headers validated server-side; unknown fields rejected.', 'Extra field → 400', C, 'zod .strict()'),
 ('Types and formats', 'Email, phone, date, integer, decimal, URL, enum, UUID checked.', 'Bad date → 400 field error', H, 'validate.ts helpers'),
 ('Length limits', 'Min / max on every string; max array sizes.', '10k-char name → 400', H, 'reqStr(max)'),
 ('Required / null / empty', 'Clear rules for missing, null and "" values.', 'Send null → defined result', M, 'optStr, nullable rules'),
 ('Boundaries', 'Min, max, negative, zero, huge numbers, leap days.', 'Amount -1 → 400', H, 'money ≥ 0, 2 decimals'),
 ('Cross-field rules', 'End ≥ start, quantity ≤ stock, totals match lines.', 'End before start → 400', H, 'zod refine'),
 ('Business rules server-side', 'Balances, limits, states enforced on server and in DB.', 'Order over stock → 422', C, 'ledger + DB constraints'),
 ('Safe sort / filter / search', 'Sort and filter fields from an allow-list; direction asc/desc only.', 'sort=password → 400', H, 'allow-listed sort'),
 ('Canonical encoding', 'Normalise Unicode / trim before compare; reject control characters.', 'Lookalike email handled', M, 'trim + lower email'),
]),
('Injection & output', 'Data must not become code.', [
 ('SQL injection', 'ORM or parameterised queries only; no string-built SQL.', 'grep for raw string SQL', C, 'Prisma; tagged $queryRaw'),
 ('XSS', 'Framework escaping; no raw HTML from users; sanitise rich text; CSP.', '<script> in name shows as text', C, 'React escaping, CSP'),
 ('Command / template injection', 'No shell, eval or template built from input.', 'grep exec/eval', C, 'none used'),
 ('Formula / CSV injection', 'Escape cells starting = + - @ in exports.', 'Export "=1+1" stays text', H, 'csv.ts escaping'),
 ('User expression languages', 'Own small parser with allow-list; no eval; length and depth caps.', 'constructor / __proto__ refused', H, 'formula.ts (200 chars, depth 30)'),
 ('Path traversal', 'File names never used as paths; generated keys only.', '../../etc/passwd refused', C, 'storage keys are UUIDs'),
 ('SSRF', 'No fetching of user-given URLs; if needed, allow-list hosts and block private IPs.', 'http://169.254.169.254 refused', H, 'no user URL fetch'),
 ('Output DTOs', 'Map rows to response objects; never return hashes, tokens, internal IDs.', 'Response lacks secret fields', C, '*.dto.ts'),
 ('Error messages', 'No stack traces, SQL or paths to clients; request ID instead.', 'Force error → generic + ID', H, 'errors.ts + X-Request-Id'),
]),
('Files & uploads', 'Uploads are the easiest way in.', [
 ('Type by content', 'Check magic bytes, not only extension / MIME header; allow-list types.', '.exe renamed .pdf → rejected', C, 'magic-byte check'),
 ('Size limit', 'Per-file and per-request caps.', 'Oversize → 413', H, 'upload limit'),
 ('Virus scan', 'Scan before storing (ClamAV or service); fail closed in production.', 'EICAR file → rejected', H, 'ClamAV scan.ts'),
 ('Private storage', 'Files outside web root / private bucket; never public URLs.', 'Guess URL → denied', C, 'local or S3 private'),
 ('Signed short links', 'Downloads through short-lived signed links after permission check.', 'Expired link → 403', H, '5-min signed links'),
 ('Safe names', 'Store with generated keys; original name only as metadata, sanitised on download.', 'Header injection in name safe', M, 'UUID keys'),
 ('Image / PDF processing', 'Process untrusted files in limits (time, memory); strip metadata if shared.', 'Decompression bomb refused', M, 'n/a'),
]),
('Data protection & encryption', 'Protect data at rest and in transit.', [
 ('TLS everywhere', 'HTTPS only, HSTS, TLS 1.2+; internal links encrypted where possible.', 'http:// redirects; HSTS header', C, 'Caddy TLS in deploy/'),
 ('Field encryption', 'IDs, bank numbers, health data encrypted (AES-256-GCM) with key outside the DB.', 'DB column shows ciphertext', C, 'AES-256-GCM crypto.ts'),
 ('Key management', 'Keys in KMS / vault; rotation plan with re-encryption; no keys in code.', 'Rotation runbook exists', H, 'key version + rotate script'),
 ('Masking', 'Show last 4 digits; full value only to allowed roles and audited.', 'Support role sees XXXX1234', H, 'masked IDs'),
 ('Secrets never logged', 'Logger redacts passwords, tokens, cookies, IDs.', 'grep logs for token', C, 'pino redact'),
 ('Backup encryption', 'Backups encrypted and access-restricted.', 'Backup file unreadable plain', H, 'encrypted dumps'),
 ('Data minimisation', 'Collect only needed fields; drop what is not used.', 'Field list reviewed', M, ''),
]),
('Database', 'Correct, fast and recoverable.', [
 ('Constraints', 'Foreign keys, unique, check and exclusion constraints back the business rules.', 'Duplicate insert → 409', C, 'FKs, exclusion for leave overlap'),
 ('Transactions', 'Multi-row changes in one transaction; audit row and jobs in the same one.', 'Kill mid-request → no half data', C, 'withTx + outbox'),
 ('Concurrency', 'Row locks or version column for conflicting edits; 409 on stale version.', 'Two edits → second 409', H, 'version column + row locks'),
 ('Idempotency', 'Idempotency keys on create / payment / submit endpoints.', 'Same key twice → one record', H, 'Idempotency-Key'),
 ('Indexes', 'Index columns used in filters, joins and sorts; check EXPLAIN on hot queries.', 'No seq scan on big tables', H, 'schema indexes'),
 ('N+1 queries', 'Load relations in one query; no query per row.', 'Query count per page bounded', H, 'include/select'),
 ('Connection pool', 'Pool sized for workers; timeouts; release on error.', 'Load test: no pool exhaustion', H, 'Prisma pool'),
 ('Least-privilege DB users', 'App user cannot DROP / ALTER; audit user insert-only; no superuser for app.', 'App role lacks DDL', C, 'insert/select-only audit role'),
 ('Locked records', 'Finalised data (invoices, orders, ledgers) protected by DB triggers, not only code.', 'UPDATE finalised → error', H, 'payroll lock triggers'),
 ('Safe migrations', 'Reviewed, forward-only, expand-then-contract; tested on a copy first.', 'Migration dry run on staging', C, 'hand-written forward migrations'),
 ('Deletion safety', 'Soft delete or archive; no CASCADE on critical data; hard delete needs approval.', 'Delete parent → blocked/soft', H, 'RESTRICT + IN_USE 409'),
 ('Not internet-facing', 'DB port private; IP allow-list; no default passwords.', 'Port scan from outside fails', C, '127.0.0.1 bind'),
 ('Archiving', 'Archive / partition old rows so active tables stay small.', 'Plan documented', M, 'retention per pack'),
 ('Read replica for reports', 'Heavy reports read from a replica or snapshot.', 'Report hits replica', M, 'reportsDb'),
]),
('Pagination, search & bulk', 'Never load everything.', [
 ('Server-side pagination', 'Every list paged on the server; default and max page size.', 'limit=100000 → 400', H, '50 default, 100 max'),
 ('Stable order', 'Paging uses a unique sort key (cursor or id tie-break) so rows are not skipped.', 'Insert during paging → no gaps', M, 'id tie-break'),
 ('Search', 'Indexed or full-text search; no leading-wildcard scans on big tables.', 'EXPLAIN search query', M, ''),
 ('Bulk import', 'Dry run first, row errors reported, batch commit, size cap.', 'Bad row → report, nothing saved', H, 'imports dry run'),
 ('Large exports', 'Built in background jobs, downloaded later, links expire.', 'Big export → job + link', H, 'exports, 7-day links'),
 ('Infinite scroll', 'Fetch next page only; cancel stale requests.', 'Scroll → no duplicate calls', M, ''),
]),
('API design', 'Predictable and hard to abuse.', [
 ('Versioning', 'Version in path or header; breaking changes only in a new version.', 'Contract diff in CI', H, '/api/v1 + contract drift check'),
 ('Contract', 'OpenAPI or equivalent generated from code; typed client.', 'Spec matches responses', M, 'openapi.json + typed client'),
 ('Payload limits', 'Body size, array length, nesting depth capped.', '2 MB body → 413', H, 'json 1 MB'),
 ('Rate limits', 'Global and per-route limits; shared store when scaled out.', 'Burst → 429', H, '600/min, PgRateStore'),
 ('Consistent errors', 'One error shape with code, message, field errors, request ID.', 'All errors same JSON', M, 'errors.ts'),
 ('Correct status codes', '201 create, 400 validation, 401, 403, 404, 409, 422, 429.', 'Contract tests', M, ''),
 ('Webhooks in', 'Verify signature and timestamp; reject replays.', 'Unsigned webhook → 401', H, 'n/a'),
 ('Third-party calls', 'Timeouts, retries with backoff, circuit breaker; failure does not crash.', 'Provider down → graceful', H, 'mailer retries via outbox'),
 ('CORS', 'Explicit allow-list of origins; no * with credentials.', 'Other origin → blocked', C, 'allow-list'),
]),
('Backend code & performance', 'Clean, fast, safe under load.', [
 ('Layering', 'Routes → services → data; no business logic in controllers or views.', 'Review structure', M, 'routes / service / dto'),
 ('No duplicate logic', 'Shared helpers for validation, money, dates, permissions.', 'grep duplicates', M, 'lib/'),
 ('Money and rounding', 'Decimal / integer minor units; defined rounding per currency.', '0.1+0.2 issues absent', C, 'Decimal + currency rounding'),
 ('Dates and time zones', 'Store UTC; convert per user/entity; date-only fields as dates.', 'DST boundary test', H, 'dates.ts'),
 ('Background jobs', 'Email, reports, imports in a worker; retries and dead-letter.', 'Failed job visible + retried', H, 'outbox worker'),
 ('Outbox pattern', 'Side effects queued in the same transaction, sent after commit.', 'Rollback → no email', H, 'outbox'),
 ('Timeouts', 'DB statement, HTTP client and request timeouts set.', 'Slow query cancelled', H, ''),
 ('Caching', 'Cache only safe data; invalidate on change; never cache per-user data shared.', 'Change → cache refreshed', M, 'settings cache'),
 ('Memory and handles', 'Stream large files; close handles; no unbounded arrays.', 'Big export memory flat', M, 'streamed exports'),
 ('Graceful shutdown', 'Stop taking requests, finish in-flight, close pools.', 'SIGTERM → clean exit', M, ''),
]),
('Logging, audit & monitoring', 'Know what happened and when.', [
 ('Audit trail', 'Who did what, when, from where, before/after — for every change to important data.', 'Edit → audit row', C, 'audit() in every write'),
 ('Tamper-proof audit', 'Append-only; app cannot update/delete audit rows.', 'UPDATE audit → denied', H, 'insert-only role'),
 ('Structured logs', 'JSON logs with request ID, user ID, no secrets.', 'Trace one request end to end', H, 'pino + X-Request-Id'),
 ('Security events', 'Log failed logins, lockouts, permission denials, admin actions.', 'Failed login logged', H, 'auth events'),
 ('Health checks', 'Liveness and readiness (DB) endpoints.', '/ready 503 when DB down', H, '/health, /ready'),
 ('Metrics + alerts', 'Errors, latency, CPU/RAM/disk, queue depth; alert someone.', 'Stop worker → alert', H, '/metrics, heartbeats, alerts'),
 ('Uptime monitor', 'External check every minute.', 'Downtime alert received', H, 'needs hosting'),
 ('Log retention', 'Rotate, ship off-box, keep for policy period (e.g. 90 days).', 'Old logs searchable', M, 'needs hosting'),
]),
('Secrets, Git & supply chain', 'Keep keys out of code.', [
 ('.env never committed', '.gitignore covers .env, keys, certs, dumps, logs.', 'git ls-files | grep .env', C, '.gitignore'),
 ('Secret scanning', 'Pre-commit and CI scan (gitleaks / trufflehog); history checked.', 'Fake key → CI fails', C, 'scan before commit'),
 ('Secrets store', 'Production secrets in vault / platform secrets, not files on servers.', 'No secrets in repo or image', H, 'deploy/.env.prod ignored'),
 ('Separate environments', 'Dev, test, staging, prod: different DBs, keys and accounts.', 'Dev key fails on prod', C, 'separate DBs'),
 ('Rotation', 'Rotate on staff exit or leak; runbook exists.', 'Rotation tested', H, ''),
 ('Lock files', 'Lock files committed; installs use them (npm ci).', 'CI uses npm ci', H, 'package-lock'),
 ('Dependency audit', 'npm audit / pip-audit / Dependabot in CI; block critical.', 'Vulnerable pkg → CI fails', H, 'audit in CI'),
 ('New packages reviewed', 'Check maintainer, downloads, licence, typosquatting.', 'Review note per new dep', M, ''),
 ('Branch protection', 'PR + review + passing CI before main; no force-push.', 'Direct push blocked', H, ''),
 ('Signed / pinned builds', 'Pin base images and CI actions by digest/SHA.', 'Pins present', M, ''),
]),
('Infrastructure & deployment', 'Run it safely.', [
 ('Security headers', 'CSP, HSTS, X-Content-Type-Options, frame-ancestors, Referrer-Policy.', 'securityheaders scan A', H, 'helmet + Caddy'),
 ('Non-root containers', 'Run as non-root, read-only filesystem where possible, resource limits.', 'docker inspect User', H, 'deploy/ Dockerfiles'),
 ('Minimal exposure', 'Only 80/443 public; admin tools behind VPN.', 'External port scan', C, 'only proxy public'),
 ('CI/CD gates', 'Tests, lint, type check, audit, secret scan must pass before deploy.', 'Failing test blocks deploy', H, 'coverage gate, contract check'),
 ('Rollback', 'Previous version can be restored in minutes.', 'Rollback drill', H, ''),
 ('Smoke test after deploy', 'Login, key page, health check right after release.', 'Script output', M, ''),
 ('Horizontal scaling ready', 'Stateless app; shared storage, sessions, rate limits.', 'Two instances behind LB work', M, 'S3 + PgRateStore'),
 ('High availability', 'No single point of failure for production critical parts.', 'Failover plan', M, 'needs hosting'),
 ('CDN / static assets', 'Static files cached with hashes; compression on.', 'Cache headers set', M, 'Vite hashed assets'),
]),
('Backup & recovery', 'Assume something will break.', [
 ('Automatic backups', 'Daily at least; point-in-time for critical data.', 'Backup list shows today', C, 'npm run backup daily'),
 ('Off-site copy', 'Copy in another location / account with separate credentials.', 'Restore from off-site', H, 'needs hosting'),
 ('Restore drill', 'Restore tested regularly into a scratch DB; time recorded.', 'Drill report', C, 'restore drill to hrms_restore_test'),
 ('RPO / RTO', 'Written targets for data loss and downtime.', 'Targets documented', M, 'OPERATIONS.md'),
 ('Delete protection', 'Backups immutable or versioned; deletion needs two people.', 'Try delete → blocked', H, ''),
]),
('Privacy & compliance', 'Personal data has rules.', [
 ('Lawful basis / consent', 'Record consent and notice version where needed.', 'Consent row exists', H, 'consent records'),
 ('Access / export', 'User can download their data.', 'Export works', M, 'Download my data'),
 ('Erasure', 'Erasure requests honoured, subject to legal retention.', 'Request → anonymised', H, 'erasure vs retention'),
 ('Retention', 'Retention period per record type and country; purge job.', 'Old records purged', H, 'per-pack retention'),
 ('Breach process', 'Register incidents; notification deadlines (e.g. 72 h) tracked.', 'Test incident logged', H, 'breach register'),
 ('Test data', 'Dummy or anonymised data in dev/test; never real customers.', 'Seed uses example.com', C, 'synthetic data only'),
 ('Production access', 'Direct prod DB access limited, logged and time-boxed.', 'Access log', H, ''),
 ('Data residency', 'Know where data is hosted; meet client/country rules.', 'Hosting doc', M, 'open decision'),
]),
('Frontend', 'Fast, safe and usable.', [
 ('No secrets in bundle', 'Only public config in frontend env; check built JS.', 'grep dist for keys', C, 'VITE_ public only'),
 ('Token storage', 'Access token in memory; no sensitive data in localStorage.', 'Inspect storage', H, 'memory token'),
 ('Client validation', 'Mirrors server rules for good UX; server still decides.', 'Bypass UI → server 400', M, 'forms + zod server'),
 ('Error and loading states', 'Every call handles loading, empty, error; no blank screens.', 'Kill API → friendly error', M, 'ui.tsx states'),
 ('Code splitting / lazy', 'Routes lazy-loaded; bundle size watched.', 'Initial JS size', M, 'lazy routes'),
 ('Performance', 'LCP, INP, CLS within targets; images optimised.', 'Lighthouse run', M, 'perf scripts'),
 ('Accessibility', 'Labels, keyboard, contrast, focus; WCAG 2.1 AA.', 'axe scan clean', M, 'a11y sweep'),
 ('Responsive + browsers', 'Mobile, tablet, desktop; major browsers.', 'Manual pass', M, ''),
 ('i18n / RTL', 'All text translatable; RTL layout if needed.', 'Switch language', M, 'EN / AR'),
]),
('Testing & QA', 'Prove it works.', [
 ('Unit + integration tests', 'Business rules and API flows covered; run in CI.', 'Coverage report', H, '213 tests, coverage gate'),
 ('Security tests', 'Tests for auth, scope, IDOR, validation, rate limits.', 'Negative tests exist', H, 'scope + 403/404 tests'),
 ('Known-answer tests', 'Money, tax and pricing calculations checked against signed-off cases.', 'Cases signed', H, 'pack tests (sign-off pending)'),
 ('Load test', 'Expected users and data volumes; record numbers.', 'p95 latency report', M, 'perf scripts'),
 ('Pen test', 'Independent test before go-live and yearly.', 'Report + fixes', H, 'needs people'),
 ('ASVS self-check', 'OWASP ASVS L2 (or L1) self-assessment.', 'Sheet complete', M, 'ASVS_L2_SELF_ASSESSMENT.md'),
 ('Usability test', 'Real users try key tasks.', 'Findings logged', M, 'needs people'),
]),
('AI-generated code', 'Review AI output like a stranger\'s pull request.', [
 ('Human review', 'Every AI change read and understood before merge.', 'Reviewer named', C, ''),
 ('Security logic', 'Auth, permissions, SQL, file handling, crypto double-checked.', 'Checklist sections above', C, ''),
 ('No invented packages', 'Verify every suggested package exists and is the right one.', 'npm view / pip show', H, ''),
 ('No real data or keys to AI', 'Never paste prod data, secrets or customer files into AI tools.', 'Team rule signed', C, 'demo data only'),
 ('No deleted safeguards', 'AI must not remove checks, tests or constraints to make things pass.', 'Diff review', C, 'AGENTS.md rules'),
 ('Generated SQL / migrations', 'Review deletes, drops, cascades and data changes line by line.', 'Migration review', C, 'forward-only rule'),
 ('Project rules file', 'AGENTS.md / CLAUDE.md with do / don\'t rules for assistants.', 'File present', M, 'AGENTS.md ×2'),
 ('Tests for AI changes', 'New behaviour comes with tests.', 'Test diff present', H, ''),
]),
('Incident & operations', 'When things go wrong.', [
 ('Incident plan', 'Who to call, how to contain, how to tell users.', 'Plan document', H, 'OPERATIONS.md'),
 ('Threat model', 'Main assets, attackers and mitigations written down.', 'Model reviewed yearly', M, 'design PDF'),
 ('Runbooks', 'Restore, rotate keys, unlock user, scale, roll back.', 'Runbooks exist', M, 'OPERATIONS.md'),
 ('Access reviews', 'Quarterly review of admin and prod access.', 'Review record', M, ''),
 ('Email security', 'SPF, DKIM, DMARC on sending domain; TLS to mail server.', 'DNS check', H, 'requireTLS in prod'),
]),
]

def build():
    e = html.escape; n = 0; rows = []; idx = []; app = []
    for si, (title, sub, items) in enumerate(S, 1):
        idx.append(f"<tr><td>{si}</td><td>{e(title)}</td><td>{len(items)}</td><td></td><td></td><td></td></tr>")
        rows.append(f"<tr class=sec><td colspan=6>{si}. {e(title)} <span>· {e(sub)}</span></td></tr>")
        for name, what, ver, lvl, hr in items:
            n += 1
            rows.append(f"<tr><td class=n>{n}</td><td><b>{e(name)}</b><br>{e(what)}</td><td>{e(ver)}</td><td><span class='lv {lvl[0]}'>{lvl}</span></td>"
                        f"<td class=pf>☐ Pass<br>☐ Fail<br>☐ N/A</td><td></td></tr>")
            if hr: app.append(f"<tr><td class=n>{n}</td><td>{e(name)}</td><td>{e(hr)}</td></tr>")
    crit = sum(1 for _, _, it in S for x in it if x[3] == C)
    css = """@page{size:A4 landscape;margin:11mm 11mm 13mm}*{box-sizing:border-box}body{font-family:Inter,'Segoe UI',Arial,sans-serif;font-size:8.6pt;color:#1f2937;margin:0}
h1{font-size:24pt;margin:0;color:#0f1e33}h2{font-size:13pt;color:#0f1e33;margin:4mm 0 1.5mm}.bar{height:1.6mm;width:36mm;background:#5aa347;margin:3mm 0 5mm}
table{border-collapse:collapse;width:100%}th{background:#0f1e33;color:#fff;text-align:left;padding:2mm;font-size:8pt}td{border-bottom:1px solid #e5e7eb;padding:1.8mm 2mm;vertical-align:top}
thead{display:table-header-group}tr{break-inside:avoid}.sec td{background:#2164ab;color:#fff;font-weight:700;font-size:10pt;padding:2.2mm}.sec span{font-weight:400;opacity:.85}
.n{color:#6b7280;width:8mm}.pf{width:17mm;white-space:nowrap;color:#374151}.lv{font-weight:700;font-size:7.5pt;padding:.4mm 1.6mm;border-radius:1mm}.C{background:#fee2e2;color:#991b1b}.H{background:#fef3c7;color:#92400e}.M{background:#e0f2fe;color:#075985}
.page{page-break-after:always}.meta td{border:1px solid #d1d5db;height:7.5mm;width:25%}.meta td:nth-child(odd){background:#f8fafc;font-weight:600;width:15%}.tip{border-left:1.2mm solid #5aa347;background:#f0f7ee;padding:3mm 4mm;margin:3mm 0}
.sum td{padding:.45mm 2mm;font-size:8pt}.sum th{padding:1mm 2mm}.grid{display:grid;grid-template-columns:1fr 1fr;gap:8mm}"""
    out = [f"<!doctype html><html><head><meta charset=utf-8><title>Development, Security & Production Review Checklist</title><style>{css}</style></head><body>"]
    out.append(f"""<div class=page><h1>Development, Security &amp; Production Review Checklist</h1><div class=bar></div>
<p style='font-size:11pt;max-width:240mm'>Reusable review sheet for any web project: CMS, e-commerce, CRM, ERP, LMS, SaaS, portals, mobile back-ends, APIs, chatbots. Works for Node.js, Python, PHP/Laravel, Java, .NET, React, Vue and any SQL database. <b>{n} checks in {len(S)} areas</b>, {crit} of them Critical.</p>
<table class=meta><tr><td>Project</td><td></td><td>Version / commit</td><td></td></tr><tr><td>Reviewer</td><td></td><td>Date</td><td></td></tr><tr><td>Environment</td><td>☐ Dev ☐ Staging ☐ Production</td><td>Review type</td><td>☐ Pre-release ☐ Periodic ☐ After incident</td></tr></table>
<div class=grid><div><h2>How to use</h2><ol><li>Tick Pass, Fail or N/A for each check. Write evidence in Notes (file, test, screenshot).</li><li>Any <b>Critical</b> Fail blocks release.</li><li><b>High</b> Fails need a fix date and owner.</li><li><b>Medium</b> Fails go to the backlog.</li><li>Fill the summary table, sign, keep with the release.</li></ol>
<div class=tip>Levels: <span class='lv C'>Critical</span> breach or data loss likely · <span class='lv H'>High</span> serious risk · <span class='lv M'>Medium</span> good practice</div></div>
<div><h2>Summary</h2><table class=sum><thead><tr><th>#</th><th>Area</th><th>Checks</th><th>Pass</th><th>Fail</th><th>N/A</th></tr></thead>{''.join(idx)}</table></div></div>
<table class=meta style='margin-top:5mm'><tr><td>Release decision</td><td>☐ Go ☐ Go with fixes ☐ No go</td><td>Signed</td><td></td></tr></table></div>""")
    out.append(f"<table><thead><tr><th>#</th><th>Check</th><th>How to verify</th><th>Level</th><th>Result</th><th style='width:45mm'>Notes / evidence</th></tr></thead><tbody>{''.join(rows)}</tbody></table>")
    out.append("</body></html>")
    p = Path('/home/jeyadev/hrms/docs/source/review-checklist.html'); p.write_text(''.join(out)); print(n, 'checks', crit, 'critical', len(app), 'hrms refs')
build()
