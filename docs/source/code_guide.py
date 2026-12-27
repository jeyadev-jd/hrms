"""Builds docs/HRMS_Code_Guide.pdf source (code.html). Run: python3 code_guide.py, then print with Chrome."""
import re
exec(open(D_ := '/home/jeyadev/hrms/docs/source/code_old.py').read())  # original 11 pages into `c`
old = {re.search(r'<h1>(.*?)</h1>', p).group(1): p for p in c.pages[1:]}
c.pages = c.pages[:1]

def code(s): return '<pre>' + e(s) + '</pre>'
def steps(items): return ''.join(f'<div class="step"><div class="num">{i}</div><div><b>{a}</b> <span class="mut">{b}</span></div></div>' for i, (a, b) in enumerate(items, 1))
def tbl(head, rows, mono_first=True):
    return '<table><thead><tr>' + ''.join(f'<th>{h}</th>' for h in head) + '</tr></thead><tbody>' + ''.join(
        '<tr>' + ''.join(f'<td class="{"mono" if (j == 0 and mono_first) else ""}">{v}</td>' for j, v in enumerate(r)) + '</tr>' for r in rows) + '</tbody></table>'

new = {}
def add(title, kicker, lead, body):
    n = Doc('Code guide'); n.page(kicker, title, lead, body); new[title] = n.pages[0]

add('Backend modules', 'Backend', 'One folder per area under <code>src/modules</code>. Routes call services; services do the work.', tbl(
    ['Folder', 'What it does', 'Key files'], [
        ('auth', 'login, 2-step, SSO (Google / Microsoft), refresh, password reset, sessions', 'auth.service.ts · sso.ts · passwords.ts'),
        ('rbac', 'roles, permissions, scope checks', 'catalog.ts · rbac.service.ts'),
        ('org', 'legal entities, departments, locations, holidays', 'entities.ts · org.routes.ts'),
        ('employees', 'people, bank, addresses, profile changes', 'employees.service.ts · employees.dto.ts'),
        ('attendance', 'punches, days, shifts, regularisation, lock', 'attendance.service.ts · calendar.service.ts'),
        ('leave', 'types, requests, ledger, year-end', 'leave.service.ts · ledger.ts'),
        ('approvals', 'one engine for every request type', 'approvals.service.ts'),
        ('anomaly', 'flags odd attendance for HR review', 'anomaly.service.ts'),
        ('payroll', 'runs, payslips, files, claims, tax declarations, salary formulas', 'payroll.service.ts · payroll.routes.ts · settlement.ts'),
        ('talent', 'recruitment, performance, training, assets', 'talent.routes.ts'),
        ('checklists', 'joining and exit checklists', 'checklists.ts'),
        ('documents', 'uploads, letters from templates', 'documents.routes.ts'),
        ('comms', 'announcements, policies, acknowledgement', 'comms.routes.ts'),
        ('workforce', 'overtime, comp-off, probation', 'workforce.routes.ts'),
        ('reports · imports', 'Excel / PDF reports, bulk import with dry run', 'reports.routes.ts · imports.ts'),
        ('privacy · platform · dashboard', 'consent, data export, breach register, settings, module switches, notifications, audit, system health', '*.routes.ts'),
        ('packs/ (not a module)', 'country rules: in · ae · ae-difc · ae-adgm; clients/ for client extensions', 'engine.ts · registry.ts · extensions.ts'),
        ('lib/formula.ts', 'safe salary formulas: numbers, + - * / ( ), min, max, round', 'formula.ts'),
    ]))

add('Middleware chain', 'Backend', 'Order in <code>src/app.ts</code>. Top runs first.', flow([
    ('requestId', 'X-Request-Id'), ('pino', 'request log'), ('helmet', 'security headers'), ('cors', 'allow-list'), ('json 1 MB', 'body parse'), ('rateLimit', '600 / min')]) +
    '<div class="ard">↓</div>' + flow([('/auth', 'public: login, refresh', 'm'), ('fileRouter', 'signed links only'), ('authenticate', 'Bearer required below', 'd'), ('21 routers', 'each route: permit()'), ('404', 'unknown route'), ('errorHandler', 'same error shape', 'm')]) +
    '<h2>Health checks</h2>' + cards([('GET /health', '<code>{ status: "ok" }</code>: process alive'), ('GET /ready', 'runs <code>SELECT 1</code>; 503 if the database is down'), ('X-Request-Id', 'returned on every reply; search logs with it')], 3))

add('Helper cheat sheet', 'Backend', 'Use these instead of writing your own.', '<div class="grid g2"><div><h2 style="margin-top:0">Input (lib/validate.ts)</h2>' + tbl(['Helper', 'Checks'], [
    ('parse(schema, data)', 'runs zod, throws 400 with field errors'), ('reqStr(max)', 'required trimmed text'), ('optStr(max)', 'optional text, "" → empty'), ('ymdStr', 'YYYY-MM-DD, real date'),
    ('hhmm', 'HH:MM time'), ('uuid · idParam', 'public IDs in the path'), ('money', '≥ 0, 2 decimals'), ('phone', '7-15 digits')]) +
    '</div><div><h2 style="margin-top:0">Errors (lib/errors.ts)</h2>' + tbl(['Helper', 'Status · code'], [
    ('badRequest()', '400 · VALIDATION_FAILED'), ('unauthorized()', '401 · UNAUTHENTICATED'), ('forbidden()', '403 · FORBIDDEN'), ('notFound(what)', '404 · NOT_FOUND'),
    ('conflict(msg)', '409 · CONFLICT'), ('unprocessable(msg)', '422 · RULE_VIOLATION')]) +
    '<p class="mut" style="font-size:9pt">Database errors are turned into these too: duplicate → 409 DUPLICATE, in use → 409 IN_USE, overlap → 409 OVERLAP, locked → 409 LOCKED.</p></div></div>')

add('Permissions and scope', 'Backend', 'Two questions on every call: may this role do it, and whose data may it touch?',
    flow([('permit(\'leave_requests:read\')', 'role holds it?'), ('scopeOf(ctx, perm)', 'own · team · dept · all', 'm'), ('employeeScopeWhere()', 'filter for lists'), ('assertEmployeeInScope()', 'check one record', 'd')]) +
    '<div class="grid g2" style="margin-top:4mm"><div>' + code("""// list: only rows the user may see
const where = await employeeScopeWhere(req.auth!, 'leave_requests:read');
const rows = await prisma.leaveRequest.findMany({ where: { employee: where } });

// one record: stop if out of scope
await assertEmployeeInScope(req.auth!, 'documents:delete', d.employeeId);

// inside code: quick yes/no
if (can(req.auth!, 'payroll_runs:read', 'all')) { ... }""") + '</div><div>' +
    tbl(['Scope', 'Sees'], [('own', 'only self'), ('team', 'self + people reporting to them (all levels)'), ('dept', 'own department'), ('all', 'everyone')]) +
    '<p class="mut" style="font-size:9pt">Permissions live in <code>rbac/catalog.ts</code> and are seeded. Results are cached per user and cleared when roles change.</p></div></div>')

add('Approval engine', 'Backend', 'Leave, regularisation, claims, overtime, comp-off, probation, payroll and profile changes all use one engine.',
    flow([('Module', 'startApproval(tx, type, …)'), ('Flow (data)', 'up to 5 levels', 'm'), ('Approver', 'decide(): approve / reject'), ('Handler', 'onApproved / onRejected', 'd')]) +
    '<div class="grid g2" style="margin-top:4mm"><div>' + code("""registerApprovalHandler('leave', {
  permission: 'leave_requests:approve',
  async onApproved(tx, req, ctx, m) { /* debit ledger */ },
  async onRejected(tx, req, ctx, m, comment) { /* release days */ },
  async describe(req) { return { title: 'Leave', link: '/leave' }; },
});""") + '</div><div><h2 style="margin-top:0">New request type</h2>' + steps([
        ('Enum value', ''), ('Nullable FK on approval_requests', ''), ('CHECK num_nonnulls in a new migration', ''), ('Target type in approvals.service.ts', ''),
        ('Flow enum in approvals.routes.ts', ''), ('Seed a flow', ''), ('Add to frontend pages/admin/Flows.tsx', '')]) + '</div></div>')

add('Leave ledger', 'Backend', 'The ledger is the truth. The balance row is only a fast cache.',
    flow([('lockBalance(tx, key)', 'SELECT … FOR UPDATE'), ('post(tx, key, type, days)', 'insert ledger row', 'm'), ('balance updated', 'same transaction'), ('nightly ledgerCheck', 'cache = ledger sum?', 'd')]) +
    '<div class="grid g2" style="margin-top:4mm"><div>' + code("""const k = { employeeId, leaveTypeId, year: 2026 };
await lockBalance(tx, k);           // no one else can change it now
await post(tx, k, 'reserve', 2, {   // pending request holds 2 days
  leaveRequestId: req.id });
// on approve:  post(tx, k, 'release', 2) + post(tx, k, 'debit', 2)
// on reject:   post(tx, k, 'release', 2)""") + '</div><div>' + tbl(['Entry', 'Effect'], [
        ('credit', 'adds to allocated'), ('reserve', 'adds to pending'), ('release', 'removes from pending'), ('debit', 'adds to used'), ('adjust', 'HR correction with note')]) +
    '<p class="mut" style="font-size:9pt">Ledger rows can never be edited or deleted (trigger). Overlapping requests are blocked by an EXCLUDE constraint.</p></div></div>')

add('Pack contract', 'Country packs', 'Every pack implements <code>JurisdictionPack</code> in <code>src/packs/types.ts</code>.', '<div class="grid g2"><div>' + code("""interface Calculator {
  code: string;          // 'in.epf'
  label: string;         // 'EPF / EPS / EDLI'
  obligation?: string;   // pick one per entity
  isDefault?: boolean;
  run(ctx: CalcContext): void;   // adds PayLines
}""") + '<h2>Engine order</h2>' + flow([('prepare()', 'once per run'), ('employeeInputs()', 'per person', 'm'), ('calculators[]', 'in order', 'd')]) + '</div><div>' +
    tbl(['Field', 'Example'], [('code · currency · locale', 'IN · INR · en-IN'), ('defaultWeekend', '[0] Sunday / [5,6]'), ('settings', 'declared, shown on Settings'), ('documentTypes', 'PAN · Emirates ID'),
        ('files', 'NEFT, ECR, WPS SIF'), ('claimTax', 'GST · VAT'), ('settlementDue', '2 working days · 14 days'), ('totals', 'run total keys'), ('amountInWords()', 'lakh/crore · Arabic')]) + '</div></div>')

add('Settings', 'Backend', 'Declare once in <code>lib/settings.ts</code>. The API, validation and the Settings screen all come from it.', '<div class="grid g2"><div>' + code("""{
  key: 'employee.codePattern',
  label: 'Employee code', owner: 'hr', pack: 'core',
  help: 'Format of new employee codes, e.g. EMP00042.',
  fields: [
    { name: 'prefix', type: 'string', default: 'EMP', max: 6 },
    { name: 'width', type: 'integer', default: 5, min: 3, max: 8 },
  ],
}""") + '</div><div>' + code("""// read it anywhere (default used if never saved)
const p = await getSetting<{ prefix: string; width: number }>
  ('employee.codePattern', tx);""") +
    '<h2>Rules</h2>' + cards([('Never inline', 'no prisma.setting reads with a made-up default'), ('Owner', 'system = Super Admin, hr = HR Admin'), ('Packs', 'a pack adds its own settings list')], 1) + '</div></div>')

add('Worker and jobs', 'Backend', 'Side effects wait in an outbox table and run after the save commits. Several workers can run safely (FOR UPDATE SKIP LOCKED).',
    flow([('enqueue(tx, name, payload)', 'inside the transaction'), ('Commit', '', 'd'), ('worker.ts', 'picks job', 'm'), ('Handler', 'up to 5 tries')]) +
    '<div class="grid g2" style="margin-top:4mm"><div><h2 style="margin-top:0">Jobs</h2>' + tbl(['Name', 'Does'], [
        ('email.send', 'sends one email over SMTP'), ('announcement.fanout', 'notifies everyone'), ('policy.fanout', 'asks for acknowledgement'), ('anomaly.alert', 'tells HR about flags'), ('import.run', 'commits a bulk import')]) +
    '</div><div><h2 style="margin-top:0">Scheduled maintenance</h2>' + tbl(['Task', 'Does'], [
        ('auditPartitions', 'creates next months\' audit partitions'), ('cleanup', 'old sessions, tokens, done jobs'), ('ledgerCheck', 'balance cache vs ledger'), ('separations', 'deactivates leavers'),
        ('probationReminders · documentExpiry', 'reminder emails'), ('compOffExpiry', 'lapses old comp-off'), ('retention', 'clears old location data, removes deleted files'), ('approvalReminders', 'nudges approvers')]) + '</div></div>')

add('Files and storage', 'Backend', '<code>lib/storage.ts</code>. Local disk today; keep the same functions to move to S3.',
    flow([('Upload', 'max 10 MB'), ('sniff()', 'real type from magic bytes', 'm'), ('putObject()', 'random key, private folder'), ('signDownload()', '5-min link', 'm'), ('GET /files/:token', 'verifyDownload()', 'd')]) +
    '<div class="grid g2" style="margin-top:4mm"><div>' + code("""const type = sniff(buf, name, DOC_TYPES);      // PDF, PNG, JPG, DOCX
const key = await putObject('documents', buf);
const url = signDownload(key, safeName(name), type); // expires in 300 s""") + '</div><div>' +
    cards([('Never', 'serve files from a public folder'), ('Never', 'trust the file extension'), ('Delete', 'documents are soft-deleted; retention removes the file')], 1) + '</div></div>')

add('Environment variables', 'Backend', 'All declared and checked in <code>src/config/env.ts</code>. The API refuses to start if one is wrong.', tbl(
    ['Variable', 'Meaning', 'Example (dev)'], [
        ('DATABASE_URL', 'PostgreSQL connection', 'postgresql://…@127.0.0.1:5544/hrms'), ('ACCESS_TOKEN_SECRET', 'signs access tokens, 32+ chars', 'random'),
        ('FIELD_ENCRYPTION_KEY', 'AES key, 32 bytes base64', 'openssl rand -base64 32'), ('CORS_ORIGINS', 'allowed web origins', 'http://localhost:5173'),
        ('APP_URL', 'links in emails', 'http://localhost:5173'), ('STORAGE_DIR', 'upload folder', './storage'), ('SMTP_HOST · PORT · SECURE · USER · PASS', 'mail server; empty host = log only', 'localhost · 1025'),
        ('MAIL_FROM', 'sender', 'HRMS &lt;no-reply@example.com&gt;'), ('PORT · NODE_ENV', 'API port, mode', '4000 · development')]) +
    '<p class="mut" style="font-size:9pt">Copy <code>.env.example</code> to <code>.env</code>. Never commit <code>.env</code>. Add new variables to both files.</p>')

add('UI building blocks', 'Frontend', 'Everything lives in <code>components/ui.tsx</code>. Use these, no other UI library.', tbl(
    ['Component', 'Use for'], [
        ('Button', 'variants: primary, secondary, ghost, danger, dark · sizes sm, md, lg'), ('Input · Select · Textarea · PasswordInput', 'form controls, h-10, focus ring'),
        ('Field', 'label + control + error text'), ('Toolbar', 'filter row above a table'), ('Card', 'white panel with title and optional sub'),
        ('Table · Pager', 'sticky header; skeleton rows while loading; Page x of y'), ('Stat', 'big number with icon, loading state'), ('Status · Badge', 'coloured dot + label'),
        ('Tabs', 'section switch, e.g. Configuration'), ('Modal', 'portal to body, locks scroll, body scrolls'), ('Empty', 'icon + short text when nothing to show'),
        ('Skeleton · SkeletonRows · PageLoader · Spinner', 'loading states'), ('PageHeader · ErrorText', 'page title, inline errors')], mono_first=True))

add('Add a screen', 'Frontend', None, '<div class="grid g2"><div>' + steps([
        ('Create pages/MyPage.tsx', 'one file per screen'), ('Add the route in App.tsx', 'inside the signed-in layout'), ('Add a nav item in layout/Shell.tsx', 'with the permission that shows it'),
        ('Load data with useQuery + api()', 'never call fetch directly'), ('Gate buttons with useCan()', 'server still checks'), ('Use ui.tsx parts', 'loading, empty and error states'),
        ('Run tsc -b and vite build', 'both must pass')]) + '</div><div>' + code("""export default function MyPage() {
  const can = useCan();
  const { data } = useQuery({ queryKey: ['things'],
    queryFn: () => api<{ items: Thing[] }>('/things') });
  return (
    <Card title="Things">
      <Table head={['Name', 'Status']}>
        {data?.items.map((t) => (
          <tr key={t.id}><td>{t.name}</td><td><Status value={t.status} /></td></tr>
        ))}
      </Table>
      {can('things:create') && <Button>Add</Button>}
    </Card>);
}""") + '</div></div>')

add('Seed and demo data', 'Backend', 'Synthetic data only. Every email is <code>@example.com</code>.', tbl(['Script', 'Does'], [
        ('npm run db:seed (prisma/seed.ts)', 'roles, permissions, flows, leave types, statutory rates, 3 entities, 8 demo users; safe to rerun'),
        ('scripts/demo-passwords.ts', 'gives each demo user its own password → .demo-passwords.json (git-ignored)'),
        ('scripts/demo-mfa.ts', 'sets up 2-step for privileged demo users → .demo-mfa.json (git-ignored)'),
        ('scripts/project-graph.sh', 'rebuilds the code ↔ SRS knowledge graph'),
        ('docs/source/*.py', 'builds these PDFs')]) +
    '<h2>Demo users</h2>' + flow([('admin', 'Super Admin', 'd'), ('hr', 'HR Admin', 'm'), ('payroll · payroll2', 'Payroll Officers', 'm'), ('manager', 'Manager'), ('employee · employee2', 'Employees'), ('auditor', 'Auditor')]))

add('Troubleshooting', 'Help', None, tbl(['You see', 'Usually means', 'Fix'], [
        ('401 on every call', 'token expired and refresh failed', 'sign in again; check CORS_ORIGINS'), ('403 FORBIDDEN', 'role lacks the permission or scope', 'check roles screen / catalog.ts'),
        ('403 CSRF_FAILED', 'refresh without X-CSRF-Token', 'call through api(), not fetch'), ('409 OVERLAP', 'leave dates clash', 'pick other dates or cancel the old one'),
        ('409 LOCKED', 'payroll finalised or period locked', 'post an adjustment to next month'), ('409 CONFLICT (version)', 'someone saved first', 'reload, then save again'),
        ('429', 'rate limit or account lock', 'wait; lock clears after the set minutes'), ('/ready → 503', 'database down', 'docker compose up -d db'),
        ('No emails', 'SMTP_HOST empty or worker stopped', 'npm run worker; open :8025'), ('Graph says STALE', 'a doc changed', 'run /graphify … --update, then project-graph.sh'),
        ('core-neutral test fails', 'core code names PF, GST, WPS…', 'move that code into the pack')], mono_first=False))

add('Production safety', 'Backend', 'Runbook: hrms-backend/docs/OPERATIONS.md.', tbl(['File', 'Does'], [
        ('lib/storage.ts', 'driver interface: local disk or S3 (STORAGE_DRIVER); signed links unchanged'),
        ('lib/scan.ts', 'clamd INSTREAM scan; infected → 422, scanner down → 503'),
        ('lib/monitor.ts', 'heartbeats, /health/details, /metrics, watchdog alerts'),
        ('modules/auth/passwords.ts', 'breached-password check (HIBP range, k-anonymity)'),
        ('scripts/backup/*.sh', 'npm run backup · npm run backup:verify (restore drill)'),
        ('scripts/audit-check.mjs', 'npm run audit:check; exceptions in security/audit-allowlist.json'),
        ('scripts/demo-data.ts', 'npm run demo:data: paid + in-review payroll runs, claims')]) +
    '<h2>Typed API client</h2><pre>// frontend\nconst runs = await call(\'/payroll-runs\', \'get\', { query: { page } });\nawait call(\'/payroll-runs/{id}/process\', \'post\', { path: { id } });</pre>')

order = ['One repo, three parts', 'hrms-backend/src', 'Backend modules', 'Middleware chain', 'What one route file looks like', 'Add a new endpoint in 7 steps', 'Helper cheat sheet',
         'Permissions and scope', 'Approval engine', 'Leave ledger', 'How country rules plug in', 'Pack contract', 'Settings', 'Worker and jobs', 'Files and storage', 'Environment variables',
         'hrms-frontend/src', 'UI building blocks', 'How a screen gets its data', 'Add a screen', 'Tables and migrations', 'Production safety', 'Seed and demo data', 'Tests and checks', 'Troubleshooting',
         'Rules that never bend', 'Run it']
pages = {**old, **new}
toc = []
for i, t in enumerate(order, 1):
    p = pages[e(t)] if e(t) in pages else pages[t]
    p = re.sub(r'<p class="k">(?:\d+ · )?([^<]*)</p>', lambda m: f'<p class="k">{i} · {m.group(1).split(" · ")[-1]}</p>', p, count=1)
    p = re.sub(r'<span>\d+</span></div></section>$', f'<span>{i + 1}</span></div></section>', p)
    c.pages.append(p); toc.append(t)
# cover TOC in two columns
c.pages[0] = re.sub(r'<ol class="toc mut">.*?</ol>', '<ol class="toc mut" style="columns:2;column-gap:8mm;font-size:9.5pt">' + ''.join(f'<li>{e(t)}</li>' for t in toc) + '</ol>', c.pages[0], flags=re.S)
open('/home/jeyadev/hrms/docs/source/code.html', 'w').write(c.html())
print('pages', len(c.pages))
