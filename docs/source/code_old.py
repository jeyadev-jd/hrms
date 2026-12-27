from common import *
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
    '<h2>Add a country</h2>' + flow([('src/packs/&lt;code&gt;/', 'new folder'), ('registry.ts', 'one line'), ('settings-index.ts', 'its settings'), ('tests', 'known answers', 'm')]))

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
