import json, base64, html, re, collections
D = '/home/jeyadev/hrms/docs/source/'
routes = json.load(open(D + 'routes.json'))
samples = json.load(open(D + 'samples.json'))
LOGO = 'data:image/jpeg;base64,' + base64.b64encode(open('/home/jeyadev/Downloads/greenmonkey_powerhouse_logo.jpeg', 'rb').read()).decode()
e = html.escape

CSS = """
@page { size: A4 landscape; margin: 14mm 14mm 14mm 14mm; }
* { box-sizing: border-box; }
body { font-family: 'Manrope','Inter','Helvetica Neue',Arial,sans-serif; color:#111412; margin:0; font-size:11pt; line-height:1.45; }
.page { page-break-after: always; position: relative; height: 180mm; overflow: hidden; }
.page:last-child { page-break-after: auto; }
.k { color:#4E944A; font-weight:800; font-size:9pt; letter-spacing:.08em; text-transform:uppercase; margin:0 0 2mm; }
h1 { font-size:24pt; margin:0 0 3mm; letter-spacing:-.01em; }
h2 { font-size:13pt; margin:6mm 0 2mm; }
.lead { color:#5B635E; font-size:12pt; margin:0 0 6mm; max-width:230mm; }
.mut { color:#5B635E; }
.logo { position:absolute; top:0; right:0; width:12mm; height:12mm; border-radius:2mm; }
.foot { position:absolute; bottom:0; left:0; right:0; font-size:8pt; color:#8a918c; display:flex; justify-content:space-between; }
.row { display:flex; align-items:stretch; gap:0; }
.b { border:1.2px solid #DDE3DE; border-radius:3mm; padding:3mm 3.5mm; background:#fff; text-align:center; }
.b strong { display:block; font-size:11.5pt; }
.b span { display:block; color:#5B635E; font-size:9pt; margin-top:.6mm; }
.b.m { background:#EEF7ED; border-color:#7DBF78; }
.b.d { background:#111412; border-color:#111412; color:#fff; }
.b.d span { color:#C8D6CA; }
.b.dash { border-style:dashed; border-color:#7DBF78; }
.ar { display:flex; align-items:center; justify-content:center; width:9mm; color:#4E944A; font-size:15pt; font-weight:700; }
.ard { text-align:center; color:#4E944A; font-size:15pt; font-weight:700; line-height:1; margin:1.5mm 0; }
.grid { display:grid; gap:4mm; }
.g2 { grid-template-columns:1fr 1fr; } .g3 { grid-template-columns:repeat(3,1fr); } .g4 { grid-template-columns:repeat(4,1fr); }
.card { border:1.2px solid #DDE3DE; border-radius:3mm; padding:4mm 4.5mm; }
.card h3 { margin:0 0 1.5mm; font-size:11.5pt; }
.card p { margin:0; color:#5B635E; font-size:9.5pt; }
.card.m { background:#EEF7ED; border-color:#7DBF78; }
.pill { display:inline-block; font-size:8pt; font-weight:700; padding:.4mm 2mm; border-radius:10mm; background:#EEF7ED; color:#2f6b2c; }
.pill.r { background:#FDECEC; color:#a12b2b; } .pill.a { background:#FFF4DD; color:#8a5a00; } .pill.g { background:#EEF0EF; color:#5B635E; }
table { width:100%; border-collapse:collapse; font-size:8.6pt; }
th { text-align:left; background:#111412; color:#fff; padding:1.6mm 2mm; font-weight:700; }
td { padding:1.4mm 2mm; border-bottom:1px solid #E8ECE9; vertical-align:top; }
tr:nth-child(even) td { background:#F7F9F7; }
td.mth { font-weight:800; width:13mm; }
.GET{color:#2f6b2c}.POST{color:#1d4ed8}.PATCH{color:#8a5a00}.PUT{color:#8a5a00}.DELETE{color:#a12b2b}
code, .mono { font-family:'JetBrains Mono','DejaVu Sans Mono',monospace; font-size:8.3pt; }
pre { background:#111412; color:#e6efe7; border-radius:3mm; padding:3mm 4mm; font-size:8.2pt; margin:0; white-space:pre-wrap; }
.seq { display:grid; grid-template-columns: 34mm 1fr; gap:2mm 4mm; align-items:center; }
.lane { font-weight:800; font-size:10pt; }
.step { display:flex; align-items:center; gap:3mm; margin:1.6mm 0; }
.num { flex:none; width:7mm; height:7mm; border-radius:50%; background:#7DBF78; color:#fff; font-weight:800; font-size:9pt; display:flex; align-items:center; justify-content:center; }
.num.d { background:#111412; color:#7DBF78; }
.ring { border-radius:5mm; padding:4mm; border:1.5px solid #7DBF78; }
.cover { display:flex; height:178mm; margin:-0mm; }
.cover .l { width:42%; background:#111412; display:flex; align-items:center; justify-content:center; border-radius:4mm; }
.cover .l img { width:70%; }
.cover .r { flex:1; padding:22mm 0 0 14mm; }
.toc li { margin:1.2mm 0; }
"""

def foot(title, n):
    return f'<div class="foot"><span>GM IT Solutions · HRMS · {e(title)}</span><span>{n}</span></div>'

class Doc:
    def __init__(self, title): self.t = title; self.pages = []
    def page(self, kicker, h, lead, body):
        n = len(self.pages) + 1
        self.pages.append(f'<section class="page"><img class="logo" src="{LOGO}"><p class="k">{e(kicker)}</p><h1>{e(h)}</h1>' + (f'<p class="lead">{lead}</p>' if lead else '') + body + foot(self.t, n) + '</section>')
    def cover(self, title, sub, items):
        self.pages.append(f'<section class="page"><div class="cover"><div class="l"><img src="{LOGO}"></div><div class="r"><p class="k">GM IT Solutions · HRMS</p><h1 style="font-size:32pt">{e(title)}</h1><p class="lead">{e(sub)}</p><div style="height:1.5mm;width:22mm;background:#7DBF78;margin:6mm 0"></div><ol class="toc mut">' + ''.join(f'<li>{e(i)}</li>' for i in items) + '</ol><p class="mut" style="margin-top:10mm;font-size:9pt">Version 0.4 · 16 December 2026 · generated from the code</p></div></div></section>')
    def html(self):
        return f'<!doctype html><html><head><meta charset="utf-8"><title>{e(self.t)}</title><style>{CSS}</style></head><body>' + ''.join(self.pages) + '</body></html>'

def flow(items, arrow='→'):
    out = []
    for i, it in enumerate(items):
        if i: out.append(f'<div class="ar">{arrow}</div>')
        t, s, *c = it
        out.append(f'<div class="b {c[0] if c else ""}" style="flex:1"><strong>{e(t)}</strong>' + (f'<span>{e(s)}</span>' if s else '') + '</div>')
    return '<div class="row">' + ''.join(out) + '</div>'

def cards(items, cols=3, cls=''):
    return f'<div class="grid g{cols}">' + ''.join(f'<div class="card {c[2] if len(c) > 2 else cls}"><h3>{e(c[0])}</h3><p>{c[1]}</p></div>' for c in items) + '</div>'

# ------------------------------------------------------------------ DESIGN PDF
d = Doc('Design: API, security, database, audit')
d.cover('System design', 'API flow and contract · security · database safety · audit', [
    'Big picture', 'How one request travels', 'Sign-in and tokens', 'Rules for calling the API', 'API contract: all 168 endpoints',
    'Security layers', 'Encryption', 'Database safety', 'Stopping failures and deletion', 'Threats and fixes', 'How audit works'])

d.page('1 · Big picture', 'Who talks to whom', 'One web app, one API, one database. Background jobs run in a separate worker.',
    flow([('Browser', 'React app · :5173'), ('API', 'Express · /api/v1 · :4000', 'm'), ('PostgreSQL 16', 'all data', 'd')]) +
    '<div class="row" style="margin-top:3mm"><div style="flex:1"></div><div class="ar"></div><div style="flex:1;text-align:center" class="ard">↓ writes a job in the same save</div><div class="ar"></div><div style="flex:1"></div></div>' +
    flow([('File storage', 'uploads · local disk → S3'), ('Worker', 'reads jobs after save', 'm'), ('Email', 'SMTP · Mailpit in dev')]) +
    '<h2>What sits inside the API</h2>' + flow([('Core', 'people · leave · payroll engine · approvals · talent · audit', 'm'), ('Country packs', 'India · UAE · DIFC · ADGM rules', 'dash'), ('Settings', 'per company choices')]))

d.page('2 · One request', 'How one request travels', 'Every call passes the same checks, in this order. Any failed check stops it with a clear error.',
    flow([('1 Request ID', 'tag + rate limit'), ('2 Sign-in', 'Bearer token valid?'), ('3 Permission', 'role allows it?', 'm'), ('4 Scope', 'own / team / dept / all', 'm'), ('5 Validation', 'strict input check'), ('6 Save', 'one transaction', 'd')]) +
    '<div class="ard">↓</div>' +
    flow([('Change', 'rows updated'), ('Audit row', 'same transaction'), ('Job queued', 'email / notify'), ('Commit', 'all or nothing', 'd'), ('Response', 'JSON (DTO)', 'm')]) +
    '<h2>Error shape (always the same)</h2><pre>{ "code": "VALIDATION_FAILED", "message": "Check the highlighted fields", "fields": { "startDate": "Required" }, "requestId": "a1b2…" }</pre>' +
    '<div class="grid g4" style="margin-top:4mm">' + ''.join(f'<div class="card"><h3>{a}</h3><p>{b}</p></div>' for a, b in [
        ('400', 'bad input (VALIDATION_FAILED)'), ('401', 'not signed in / token expired'), ('403', 'no permission or out of scope'), ('409', 'duplicate, overlap, stale, locked'),
        ('404', 'not found (or hidden)'), ('429', 'too many requests / locked'), ('422', 'business rule broken'), ('500', 'bug: has requestId to trace')]) + '</div>')

d.page('3 · Sign-in', 'Sign-in and tokens', 'Short access token in memory. Long refresh token in a locked cookie. Stolen refresh tokens are caught.',
    '<div class="seq">' + ''.join(f'<div class="lane">{a}</div>{flow(b)}' for a, b in [
        ('Password', [('POST /auth/login', 'email + password'), ('Check', 'argon2id hash · 5 fails = lock', 'm'), ('MFA needed?', 'sensitive roles: yes')]),
        ('2-step', [('POST /auth/mfa/verify', 'ticket + 6-digit code'), ('Session saved', 'refresh hash only', 'm'), ('Reply', 'accessToken · 15 min')]),
        ('Every call', [('Authorization', 'Bearer <accessToken>'), ('API checks', 'signature + session alive', 'm'), ('Data', 'scoped to the user')]),
        ('Expired', [('POST /auth/refresh', 'cookie + X-CSRF-Token'), ('Rotate', 'old token dies, new one issued', 'm'), ('Reused old token?', 'whole family revoked', 'd')]),
    ]) + '</div>' +
    '<div class="grid g4" style="margin-top:5mm">' + ''.join(f'<div class="card"><h3>{a}</h3><p>{b}</p></div>' for a, b in [
        ('Access token', '15 min · HMAC-SHA256 signed · kept in memory, never in localStorage'), ('Refresh cookie', '12 h · httpOnly · path /api/v1/auth · SameSite=Lax · Secure in prod'),
        ('CSRF', 'double-submit cookie: header must match cookie on refresh'), ('Role change', 'all sessions of that user end at once')]) + '</div>')

d.page('4 · Calling the API', 'Rules for the frontend', 'Use the shared <code>api()</code> helper in <code>src/lib/api.ts</code>. It already does all of this.',
    cards([
        ('Base URL', '<code>/api/v1</code> (Vite forwards to :4000)'),
        ('Auth header', '<code>Authorization: Bearer &lt;token&gt;</code>; on 401 it refreshes once and retries'),
        ('Money-moving POST', 'send <code>Idempotency-Key: &lt;uuid&gt;</code>; same key within 24 h returns the first result'),
        ('Edits', 'send the record\'s <code>version</code>; if someone saved first you get <b>409</b>: reload and retry'),
        ('Lists', 'pages: <code>?page=1&amp;pageSize=20</code> → <code>{ items, page, pageSize, total }</code>; logs use <code>?cursor=&amp;limit=50</code>'),
        ('IDs', 'public UUIDs only. Internal numeric IDs never leave the API'),
        ('Dates', '<code>YYYY-MM-DD</code> for days, ISO time for moments'),
        ('Money', 'decimal numbers, 2 places, plus the run\'s <code>currency</code>'),
        ('Files', 'API returns a signed link valid 5 min: <code>GET /files/:token</code>'),
    ], 3) +
    '<h2>Example: apply for leave</h2><div class="grid g2"><pre>POST /api/v1/leave/requests\nAuthorization: Bearer eyJ…\nIdempotency-Key: 6f1c…\n\n{ "leaveTypeId": "uuid", "startDate": "2026-12-22",\n  "endDate": "2026-12-23", "reason": "Family" }</pre>'
    '<pre>201 Created\n{ "id": "uuid", "status": "pending", "days": 2,\n  "leaveType": { "code": "CL", "name": "Casual Leave" },\n  "startDate": "2026-12-22", "endDate": "2026-12-23" }</pre></div>')

# ---- API contract tables
NAMES = {'auth': 'Sign-in & sessions', 'platform': 'Platform: settings, notifications, audit', 'dashboard': 'Dashboard', 'rbac': 'Roles & users', 'org': 'Organisation & entities',
         'employees': 'Employees', 'attendance': 'Attendance & shifts', 'leave': 'Leave', 'approvals': 'Approvals', 'anomaly': 'Anomalies', 'payroll': 'Payroll, claims, tax',
         'documents': 'Documents & letters', 'comms': 'Announcements & policies', 'workforce': 'Overtime, comp-off, probation', 'reports': 'Reports', 'imports': 'Imports', 'privacy': 'Privacy'}
ORDER = list(NAMES)

def gets(r):
    s = samples.get(r['path'])
    if r['resp'] == 'file / download' and r['method'] == 'GET': return 'file (PDF / XLSX / CSV)'
    if r['resp'] == 'file / download': return '204 no body' if r['status'] == '204' else 'the saved record'
    if isinstance(s, dict):
        if 'items' in s:
            it = s['items'][0] if isinstance(s['items'], list) and s['items'] and isinstance(s['items'][0], dict) else {}
            extra = [k for k in s if k != 'items']
            return 'items[ ' + ', '.join(list(it)[:6]) + (' …' if len(it) > 6 else '') + ' ]' + (' + ' + ', '.join(extra[:4]) if extra else '')
        return '{ ' + ', '.join(list(s)[:7]) + (' …' if len(s) > 7 else '') + ' }'
    t = r['resp']
    if t.startswith('list'): return t.replace('list: ', '')
    if r['status'] == '204': return '204 no body'
    if t.startswith('{ ok'): return '{ ok: true }'
    m = re.match(r'object \((\w+)\)', t)
    return 'the saved record' if (m or t.startswith('object')) and r['method'] != 'GET' else ('object' if t else '—')

def sends(r):
    f = [x['name'] + ('?' if x['optional'] else '') for x in r['body']]
    q = ['?' + x['name'] for x in r['query']]
    s = ', '.join(f) if f else ''
    if q: s += (' · ' if s else '') + 'query: ' + ', '.join(x['name'] for x in r['query'])
    return s or '—'

def perm(r):
    if r['module'] == 'auth' and not r['perms']: return '<span class="pill g">signed in</span>' if 'sessions' in r['path'] or 'change' in r['path'] or r['path'].endswith(('/me', '/mfa/setup')) and False else '<span class="pill g">public</span>' if any(k in r['path'] for k in ('login', 'mfa', 'forgot', 'reset', 'refresh')) else '<span class="pill g">signed in</span>'
    if r['path'].startswith('/api/v1/files/'): return '<span class="pill g">signed link</span>'
    return '<br>'.join(e(p) for p in r['perms']) or '<span class="pill g">signed in</span>'

by = collections.defaultdict(list)
for r in routes: by[r['module']].append(r)
counts = collections.Counter(r['method'] for r in routes)
used = sum(1 for r in routes if r['frontend'])
d.page('5 · API contract', 'All endpoints at a glance', f'{len(routes)} endpoints in {len(by)} areas. {used} are called by a screen today; the rest are for scripts, admins or future screens.',
    '<div class="grid g4">' + ''.join(f'<div class="card {"m" if i == 0 else ""}"><h3 style="font-size:20pt">{v}</h3><p>{k}</p></div>' for i, (k, v) in enumerate([('endpoints', len(routes)), ('GET (read)', counts['GET']), ('POST (create / action)', counts['POST']), ('PATCH / PUT / DELETE', counts['PATCH'] + counts['PUT'] + counts['DELETE'])])) + '</div>' +
    '<h2>How to read the tables</h2>' + cards([
        ('Sends', 'body fields. <code>name?</code> = optional. <code>query:</code> = URL parameters'),
        ('Gets', 'top keys of the JSON reply, taken from the live API where possible'),
        ('Permission', '<code>resource:action</code>. The role must hold it; scope decides whose data'),
        ('Screen', 'frontend file that calls it. <span class="pill g">API only</span> = no screen yet'),
        ('Idem', '<span class="pill">key</span> = send an Idempotency-Key'),
        ('Source', 'every route lives in <code>src/modules/&lt;area&gt;/*.routes.ts</code>'),
    ], 3) +
    '<h2>Areas</h2><p class="mut" style="font-size:9.5pt">' + ' · '.join(f'{e(NAMES[m])} ({len(by[m])})' for m in ORDER if m in by) + '</p>')

def table_rows(rs):
    out = []
    for r in rs:
        fe = '<br>'.join(e(f.replace('pages/', '').replace('.tsx', '')) for f in r['frontend'][:2]) if r['frontend'] else '<span class="pill g">API only</span>'
        idem = '<span class="pill">key</span>' if r['idem'] else ''
        out.append(f'<tr><td class="mth {r["method"]}">{r["method"]}</td><td class="mono">{e(r["path"].replace("/api/v1", ""))}</td><td class="mono">{e(sends(r))}</td><td class="mono">{e(gets(r))}</td><td class="mono">{perm(r)}</td><td>{fe} {idem}</td></tr>')
    return out
HEAD = '<table><thead><tr><th>Method</th><th style="width:22%">Path (after /api/v1)</th><th style="width:24%">Sends</th><th style="width:24%">Gets</th><th>Permission</th><th>Screen</th></tr></thead><tbody>'
for m in ORDER:
    rs = by.get(m)
    if not rs: continue
    rows = table_rows(rs)
    for i in range(0, len(rows), 10):
        part = '' if i == 0 else ' (cont.)'
        d.page('5 · API contract', NAMES[m] + part, None, HEAD + ''.join(rows[i:i + 10]) + '</tbody></table>')

d.page('6 · Security', 'Security in layers', 'An attacker must beat every ring. Each ring works on its own.',
    '<div class="ring" style="background:#fff"><b>Network</b> <span class="mut">· HTTPS in prod · CORS allow-list · Helmet headers · 1 MB body limit · 600 req/min per IP</span>'
    '<div class="ring" style="margin-top:3mm;background:#F7F9F7"><b>Identity</b> <span class="mut">· argon2id passwords · lockout · 2-step for sensitive roles · 15-min tokens · refresh rotation</span>'
    '<div class="ring" style="margin-top:3mm;background:#EEF7ED"><b>Access</b> <span class="mut">· permission on every route · own/team/dept/all scope · output DTOs hide fields · masking</span>'
    '<div class="ring" style="margin-top:3mm;background:#dcefd9"><b>Data</b> <span class="mut">· validated input (zod strict) · field encryption · signed 5-min file links · upload type check</span>'
    '<div class="ring" style="margin-top:3mm;background:#111412;color:#fff;border-color:#111412"><b>Database</b> <span style="color:#C8D6CA">· triggers lock history · constraints · app role cannot edit audit · forward-only migrations</span></div></div></div></div></div>' +
    '<h2>Who can see salary and IDs</h2>' + flow([('Employee', 'own only'), ('Manager', 'team, no salary'), ('HR Admin', 'all · 2-step', 'm'), ('Payroll', 'pay data · 2-step', 'm'), ('Auditor', 'audit log only, no pay/IDs')]))

d.page('7 · Encryption', 'What is encrypted and how', 'Sensitive values are scrambled before they reach the database. A stolen backup shows only gibberish.',
    flow([('PAN 1234 entry', 'plain text in request'), ('encrypt()', 'AES-256-GCM · random 12-byte IV', 'm'), ('Stored', 'v1.<iv>.<tag>.<cipher>', 'd'), ('Read', 'decrypt + mask: ••••••1234', 'm')]) +
    '<h2>By data type</h2><table><thead><tr><th>Data</th><th>Method</th><th>Can it be read back?</th></tr></thead><tbody>' + ''.join(f'<tr><td>{a}</td><td class="mono">{b}</td><td>{c}</td></tr>' for a, b, c in [
        ('PAN, Aadhaar, bank account number', 'AES-256-GCM (FIELD_ENCRYPTION_KEY)', 'yes, by the API only; shown masked'),
        ('2-step (TOTP) secret', 'AES-256-GCM', 'yes, by the API only'),
        ('Passwords', 'argon2id (19 MB memory, 2 passes)', 'no, one-way'),
        ('Refresh + reset tokens', 'SHA-256 hash', 'no, one-way'),
        ('Access token', 'HMAC-SHA256 signature', 'not secret, but cannot be forged'),
        ('Audit values', 'secrets replaced by [redacted]', 'no, never stored'),
        ('Uploaded files', 'private folder, random names, signed links', 'only through a 5-min link')]) + '</tbody></table>' +
    '<h2>Keys</h2>' + cards([('Where', 'environment variables, never in git'), ('Tamper check', 'GCM tag: changed data fails to decrypt'), ('Still to do', '<span class="pill a">open</span> key rotation with re-encryption (v1 → v2 prefix ready)')], 3))

d.page('8 · Database safety', 'How the database protects itself', 'Rules live inside PostgreSQL, so even a bug or a bad script cannot break them.',
    '<div class="grid g2"><div>' +
    '<h2 style="margin-top:0">Triggers (cannot be skipped)</h2><table><thead><tr><th>Table</th><th>Rule</th></tr></thead><tbody>' + ''.join(f'<tr><td class="mono">{a}</td><td>{b}</td></tr>' for a, b in [
        ('audit_logs', 'append only: no edit, no delete'), ('leave_ledger', 'append only'), ('consents · policies · policy_acks', 'append only'),
        ('payroll_runs · payslips · lines', 'locked after finalise'), ('attendance_days', 'locked once payroll processed'), ('employees · departments', 'no manager / parent loops')]) + '</tbody></table>' +
    '<h2>Constraints</h2><table><tbody>' + ''.join(f'<tr><td>{a}</td><td class="mut">{b}</td></tr>' for a, b in [
        ('EXCLUDE (gist)', 'no overlapping leave · no overlapping pack periods'), ('CHECK', 'each approval points to exactly one thing'), ('UNIQUE', 'one regular run per entity per month'), ('Foreign keys', '67 of 77 set to RESTRICT')]) + '</tbody></table></div><div>' +
    '<h2 style="margin-top:0">Database user for the app</h2>' + flow([('hrms (owner)', 'migrations only', 'd'), ('hrms_app', 'used by API + worker', 'm')]) +
    '<p class="mut" style="font-size:9.5pt;margin:2mm 0 0">hrms_app has <b>no UPDATE / DELETE</b> on audit_logs and leave_ledger, and insert/select only on consents and policies.</p>' +
    '<h2>Migrations</h2>' + flow([('New change', 'new SQL file'), ('Review', 'line by line'), ('Deploy', 'migrate deploy', 'm')]) +
    '<p class="mut" style="font-size:9.5pt;margin:2mm 0 0">Never: <code>migrate reset</code>, <code>db push</code>, DROP, TRUNCATE, deleting the volume. Old migrations are never edited.</p></div></div>')

d.page('9 · Failures and deletion', 'Stopping failures and accidental deletion', None,
    '<h2 style="margin-top:0">Delete rules</h2>' + flow([('RESTRICT · 67', 'parent cannot be deleted while used → 409 IN_USE', 'm'), ('CASCADE · 9', 'only child-only rows: role↔permission, sessions, payslip lines, flow steps, salary items'), ('SET NULL · 1', 'approval action keeps history if a step is removed')]) +
    '<p class="mut" style="font-size:9.5pt">People, payroll, leave and audit are never deleted by a cascade. Employees are separated, not deleted; documents are soft-removed; privacy erasure only blanks personal fields after 8 years.</p>' +
    '<h2>When something fails</h2>' + cards([
        ('Half-done save', 'everything runs in one transaction: all or nothing'),
        ('Double click', 'Idempotency-Key returns the first result'),
        ('Two people edit', 'version check → 409, nobody overwrites silently'),
        ('Email server down', 'job stays in the outbox, retried 5 times'),
        ('Two payroll runs at once', 'row locks + unique run per month'),
        ('Leave balance drift', 'nightly check: balances vs ledger'),
        ('Crash mid-request', 'requestId in logs and audit to trace it'),
        ('Bad deploy', 'forward-only migrations; tests must pass first'),
    ], 4) +
    '<h2>Backups <span class="pill a">to set up before go-live</span></h2>' + flow([('Nightly pg_dump', 'kept 30 days'), ('WAL archiving', 'restore to any minute', 'm'), ('Off-site copy', 'encrypted'), ('Restore drill', 'monthly test', 'd')]))

d.page('10 · Threats', 'Threats and how we stop them', None,
    '<table><thead><tr><th style="width:22%">Threat</th><th>What stops it</th><th style="width:10%">Status</th></tr></thead><tbody>' + ''.join(f'<tr><td><b>{a}</b></td><td>{b}</td><td>{c}</td></tr>' for a, b, c in [
        ('Password guessing', 'argon2id, lockout after 5 fails, 600 req/min limit', '<span class="pill">done</span>'),
        ('Stolen password', '2-step code for any role with sensitive access', '<span class="pill">done</span>'),
        ('Stolen token', '15-min access tokens; refresh rotation; reuse revokes all', '<span class="pill">done</span>'),
        ('CSRF', 'Bearer header + double-submit cookie on refresh', '<span class="pill">done</span>'),
        ('XSS', 'React escaping, strict CSP, token not in localStorage', '<span class="pill">done</span>'),
        ('SQL injection', 'Prisma parameterised queries; strict zod input', '<span class="pill">done</span>'),
        ('Seeing others\' data', 'permission + scope on every route; DTOs hide fields', '<span class="pill">done</span>'),
        ('Insider edits history', 'append-only triggers; app role cannot UPDATE/DELETE audit', '<span class="pill">done</span>'),
        ('Changing paid payroll', 'finalise lock trigger; maker-checker', '<span class="pill">done</span>'),
        ('Malicious upload', 'magic-byte type check, 10 MB cap, private storage', '<span class="pill a">no virus scan yet</span>'),
        ('Leaked DB backup', 'field encryption; passwords hashed', '<span class="pill a">key rotation open</span>'),
        ('Server loss', 'backups + restore drill', '<span class="pill r">to set up</span>'),
        ('Unknown holes', 'penetration test before go-live', '<span class="pill r">to do</span>')]) + '</tbody></table>')

d.page('11 · Audit', 'How audit works', 'Every change writes one audit row in the same save. If the change fails, no audit row; if the audit fails, no change.',
    flow([('User saves', 'e.g. edit salary'), ('Service', 'withTx(...)'), ('Change rows', 'updated'), ('audit()', 'who · what · before → after', 'm'), ('Commit', 'both or neither', 'd')]) +
    '<div class="grid g2" style="margin-top:5mm"><div><h2 style="margin-top:0">One audit row</h2><pre>{ "actor": "hr@…", "role": "hr_admin",\n  "action": "update", "module": "employee.salary",\n  "entityId": "uuid",\n  "oldValue": { "ctc": "600000" },\n  "newValue": { "ctc": "660000" },\n  "ip": "…", "userAgent": "…",\n  "requestId": "…", "result": "success" }</pre></div><div>' +
    '<h2 style="margin-top:0">Not a dump</h2>' + cards([
        ('Only what changed', '<code>diff()</code> keeps changed fields, not the whole record'),
        ('Secrets removed', 'password, token, PAN, Aadhaar, bank → [redacted]'),
        ('Failures logged too', 'bad logins, token reuse: result = failure'),
        ('Monthly partitions', 'one partition per month, created automatically'),
    ], 2) + '</div></div>' +
    '<h2>Can audit be lost through cascade?</h2>' + flow([('No foreign keys', 'audit rows store IDs as text, so deleting anything never touches them', 'm'), ('Append-only trigger', 'UPDATE / DELETE raise an error'), ('No grant', 'app user has insert + select only', 'd')]))

d.page('12 · Running it safely', 'Backups, storage, scanning, monitoring', 'Controls that keep production data safe and tell someone when something breaks. Runbook: hrms-backend/docs/OPERATIONS.md.',
    flow([('Upload', 'document · proof · import'), ('Type check', 'magic bytes'), ('Virus scan', 'clamd; infected → 422', 'm'), ('Store', 'S3 / local, encrypted', 'd'), ('Signed link', '5 min download')]) +
    '<div class="grid g2" style="margin-top:5mm"><div>' + cards([
        ('Backups', '<code>npm run backup</code>: pg_dump + files, sha256, optional GPG, off-site hook'),
        ('Restore drill', '<code>npm run backup:verify</code> restores into a throwaway DB and compares row counts'),
        ('Shared storage', '<code>STORAGE_DRIVER=s3</code> (AWS S3 / SeaweedFS / MinIO), needed for 2+ API servers'),
        ('Virus scan', 'every upload; scanner down → 503; production without scanner refuses uploads'),
    ], 1) + '</div><div>' + cards([
        ('Heartbeat', 'worker writes every 15 s; stale after 120 s'),
        ('Health + metrics', '<code>/health/details</code>, <code>/metrics</code> (token); DB, worker, jobs, storage, scanner, disk'),
        ('Watchdog', 'API checks each minute → email / webhook on problem and on recovery'),
        ('Supply chain', '<code>audit:check</code> in CI with expiring exceptions; Dependabot weekly'),
        ('Breached passwords', 'Have I Been Pwned range check; only 5 hash characters leave the server'),
    ], 1) + '</div></div>')

open(D + 'design.html', 'w').write(d.html())

# ------------------------------------------------------------------ CODE PDF
c = Doc('Code guide')
c.cover('Code guide', 'Where things live and how to change them, in plain words', ['Repo map', 'Backend folders', 'Life of a route', 'Add an endpoint', 'Country packs', 'Frontend folders', 'Screen → API', 'Database & migrations', 'Tests & checks', 'Rules that never bend', 'Commands'])

c.page('1 · Repo map', 'One repo, three parts', '<code>~/hrms</code> holds everything. Each app has its own <code>AGENTS.md</code> with the full rules.',
    flow([('hrms-frontend', 'React 19 · Vite · Tailwind', 'm'), ('hrms-backend', 'Node 22 · Express 5 · Prisma 6', 'd'), ('docs', 'SRS · screens · review')]) +
    '<h2>Tools</h2>' + cards([('TypeScript', 'both apps, strict'), ('PostgreSQL 16', 'Docker, port 5544'), ('zod', 'checks every input'), ('TanStack Query', 'frontend data loading'), ('vitest', 'backend tests (96)'), ('graphify', 'code ↔ SRS knowledge graph')], 3))

c.page('2 · Backend folders', 'hrms-backend/src', None,
    '<div class="grid g2"><pre>src/\n  app.ts        middleware chain, mounts routers\n  server.ts     starts HTTP\n  worker.ts     background jobs\n  config/env.ts every env variable\n  lib/          shared helpers\n  middleware/   auth, permit, csrf, idempotency\n  modules/      one folder per area\n  packs/        country law: in, ae, ae-difc\nprisma/schema/  tables (*.prisma) + migrations/\ntests/          API tests\nscripts/        graph, demo logins</pre><div>' +
    cards([('lib/prisma.ts', '<code>withTx()</code>: one transaction'), ('lib/audit.ts', '<code>audit()</code> + <code>diff()</code>'), ('lib/crypto.ts', 'encrypt, decrypt, mask'), ('lib/settings.ts', 'every setting + default'), ('lib/storage.ts', 'files on disk, signed links'), ('lib/jobs.ts', '<code>enqueue()</code> outbox')], 2) + '</div></div>')

c.page('3 · Life of a route', 'What one route file looks like', 'Every endpoint follows this pattern. Copy it.',
    '<pre>// src/modules/leave/leave.routes.ts\nleaveRouter.post(\'/leave/requests\',            // 1 path\n  permit(\'leave_requests:create\'),               // 2 permission\n  idempotent,                                      // 3 safe repeat\n  async (req, res) => {\n    const b = parse(applyBody, req.body);          // 4 strict input\n    const row = await withTx(async (tx) => {       // 5 one transaction\n      const r = await svc.apply(tx, req.auth!, b); // 6 business rule\n      await audit(tx, req.auth!, meta(req), {      // 7 audit, same tx\n        action: \'create\', module: \'leave.request\', entityId: r.publicId, newValue: b });\n      await enqueue(tx, \'notify\', {...});          // 8 email after commit\n      return r;\n    });\n    res.status(201).json(dto(row));               // 9 safe output\n  });</pre>')

c.page('4 · Add an endpoint', 'Add a new endpoint in 7 steps', None,
    ''.join(f'<div class="step"><div class="num">{i}</div><div><b>{a}</b> <span class="mut">{b}</span></div></div>' for i, (a, b) in enumerate([
        ('Pick the module', 'src/modules/&lt;area&gt;/&lt;area&gt;.routes.ts'),
        ('Write a zod schema', 'z.object({...}).strict(): unknown fields rejected'),
        ('Add permit()', 'reuse a permission from rbac/catalog.ts, or add one + seed it'),
        ('Check scope', 'assertEmployeeInScope / employeeScopeWhere for employee data'),
        ('Save in withTx + audit()', 'never write outside a transaction'),
        ('Return a DTO', 'publicId only, mask secrets'),
        ('Test it', 'tests/*.test.ts with supertest, then npm test'),
    ], 1)) +
    '<h2>Frontend side</h2>' + flow([('Call api()', 'api&lt;T&gt;(\'/path\', { method, body })'), ('useQuery / useMutation', 'cache + reload'), ('Show state', 'Skeleton · Empty · ErrorText', 'm')]))

c.page('5 · Country packs', 'How country rules plug in', 'The core never names a country. Each pack fills the same slots.',
    flow([('Core engine', 'run, lock, round, payslip', 'd'), ('Pack calculators', 'ordered list', 'm'), ('Payslip lines', 'earnings · deductions · employer cost')]) +
    '<h2>What a pack provides (src/packs/types.ts)</h2>' + cards([('calculators', 'PF, ESI, TDS… or gratuity, GPSSA'), ('settings', 'declared with type + default'), ('documentTypes', 'PAN, Emirates ID, expiry rules'), ('claimTax', 'GST or VAT checks'), ('files', 'NEFT, ECR, WPS SIF'), ('settlementDays', 'final dues deadline')], 3) +
    '<h2>Add a country</h2>' + flow([('src/packs/&lt;code&gt;/', 'new folder'), ('registry.ts', 'one line'), ('settings-index.ts', 'its settings'), ('tests', 'known answers', 'm')]) +
    '<h2>One client needs something extra</h2>' + flow([('src/packs/clients/', 'ClientExtension'), ('extendPack()', 'add or replace calculators, settings, doc types', 'm'), ('registry', 'pack code IN+ACME')]))

c.page('6 · Frontend folders', 'hrms-frontend/src', None,
    '<div class="grid g2"><pre>src/\n  main.tsx, App.tsx   routes + boot\n  index.css           theme tokens, animations\n  lib/api.ts          ALL server calls go here\n  lib/auth.ts         session store, useCan()\n  components/ui.tsx   Button, Input, Table, Modal…\n  components/GmLogo   vector logo\n  layout/Shell.tsx    sidebar, header, crumbs\n  pages/              one file per screen\n  pages/admin/        Configuration screens</pre><div>' +
    cards([('Token', 'memory only, never localStorage'), ('useCan(perm, scope)', 'hide buttons a role cannot use'), ('ui.tsx', 'use these, no other UI library'), ('Design', 'mint #7DBF78 on white, black sidebar, short labels')], 2) + '</div></div>')

c.page('7 · Screen → API', 'How a screen gets its data', None,
    flow([('Page', 'pages/Leave.tsx'), ('useQuery', "key ['leave']"), ('api()', 'adds token, retries on 401', 'm'), ('API', '/api/v1/leave/requests', 'd'), ('Table', 'shows rows or skeleton')]) +
    '<h2>Code</h2><pre>const { data } = useQuery({ queryKey: [\'leave\'], queryFn: () => api&lt;{ items: Req[] }&gt;(\'/leave/requests\') });\nconst apply = useMutation({\n  mutationFn: (b: Body) => api(\'/leave/requests\', { method: \'POST\', body: b, idempotent: true }),\n  onSuccess: () => qc.invalidateQueries({ queryKey: [\'leave\'] }),\n});</pre>' +
    '<p class="mut">The full list of endpoints, fields and screens is in the Design PDF, section 5.</p>')

c.page('8 · Database', 'Tables and migrations', None,
    '<div class="grid g2"><pre>prisma/schema/\n  identity.prisma    users, roles, sessions\n  org.prisma         entities, depts, locations\n  employee.prisma    people, bank, documents\n  attendance.prisma  punches, days, shifts\n  leave.prisma       types, requests, ledger\n  payroll.prisma     runs, payslips, statutory\n  workflow.prisma    approvals\n  platform.prisma    audit, settings, jobs\n  extras.prisma      letters, privacy, overtime\n  migrations/        forward only</pre><div>' +
    '<h2 style="margin-top:0">Change the schema</h2>' + ''.join(f'<div class="step"><div class="num">{i}</div><div>{a}</div></div>' for i, a in enumerate([
        'Edit the .prisma file (add only)', 'npx prisma migrate diff → new folder YYYYMMDDHHMMSS_name', 'Keep hand-written SQL (triggers, EXCLUDE)', 'npm run db:migrate', 'npm test'], 1)) +
    '<p class="mut" style="font-size:9.5pt">Rename = add new column + copy. Never drop.</p></div></div>')

c.page('9 · Tests', 'Tests and checks', 'Nothing is done until all of these pass.',
    flow([('npx tsc --noEmit', 'types clean'), ('npm test', '96 tests green', 'm'), ('vite build', 'frontend builds'), ('project-graph.sh', 'graph not STALE', 'd')]) +
    '<h2>Important test files</h2>' + cards([('core-neutral.test.ts', 'fails if core code names PF, GST, WPS…'), ('pack-parity.test.ts', 'India pack = old engine, to the rupee'), ('packs-uae.test.ts', 'Dubai payroll run, WPS, Arabic PDF'), ('admin-screens.test.ts', 'same requests as Config screens'), ('review-v03.test.ts', 'review fixes stay fixed'), ('helpers.ts', 'login(), test users')], 3))

c.page('10 · Rules', 'Rules that never bend', None,
    cards([
        ('Never delete code to pass', 'fix the cause; prove unused first (grep + graphify affected)', 'm'),
        ('Never delete schema', 'no drop, no reset, no editing old migrations', 'm'),
        ('Never weaken security', 'permit, scope, audit, locks, encryption stay', 'm'),
        ('Never skip tests', 'no .skip, no .only, no deleting'),
        ('No real data', 'synthetic *@example.com only'),
        ('No secrets in git', '.env, keys, demo password files ignored'),
        ('Keep API stable', 'add fields freely; rename only with frontend change'),
        ('Cite requirement IDs', '// FR-LEV-004 in code'),
        ('Update the graph', 'scripts/project-graph.sh after every change'),
    ], 3))

c.page('11 · Commands', 'Run it', None,
    '<pre>cd ~/hrms/hrms-backend\ndocker compose up -d db mail     # database + mail catcher\nnpm run db:migrate               # apply migrations\nnpm run db:seed                  # demo data\nnpm run dev                      # API      http://localhost:4000\nnpm run worker                   # background jobs\nnpm test                         # all tests\nscripts/project-graph.sh         # refresh graph\n\ncd ~/hrms/hrms-frontend\nnpm run dev                      # web app  http://localhost:5173\n\nMail inbox                       # http://localhost:8025</pre>')
open(D + 'code.html', 'w').write(c.html())
print('ok', len(d.pages), len(c.pages))
