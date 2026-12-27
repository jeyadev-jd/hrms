"""Builds docs/hrms-system.html: (1) system design, (2) per-screen flow: screen -> API -> fields -> backend -> tables.
Inputs: routes.json (routes.py), samples.json (sample.mjs). Reads backend + frontend source directly. No network."""
import re, json, glob, os, html, collections
from pathlib import Path

SRC = Path('/home/jeyadev/hrms/docs/source')
BE = Path('/home/jeyadev/hrms/hrms-backend')
FE = Path('/home/jeyadev/hrms/hrms-frontend/src')
routes = json.loads((SRC / 'routes.json').read_text())
samples = json.loads((SRC / 'samples.json').read_text())

# ---------- prisma models -> tables, grouped by schema file
model_table, model_area = {}, {}
for f in sorted((BE / 'prisma/schema').glob('*.prisma')):
    s = f.read_text()
    for m in re.finditer(r'^model (\w+) \{(.*?)^\}', s, re.S | re.M):
        t = re.search(r'@@map\("([^"]+)"\)', m.group(2))
        model_table[m.group(1)] = t.group(1) if t else m.group(1)
        model_area[m.group(1)] = f.stem
lc = {k[0].lower() + k[1:]: k for k in model_table}

def models_in(text):
    out = {}
    for m in re.finditer(r'\b(?:tx|prisma|db)\.(\w+)\.(\w+)\(', text):
        mod = lc.get(m.group(1))
        if not mod: continue
        op = m.group(2)
        w = 'write' if op.startswith(('create', 'update', 'upsert', 'delete')) else 'read'
        out[mod] = 'write' if out.get(mod) == 'write' or w == 'write' else 'read'
    return out

# service functions, keyed by (file, name), plus each file's imports so calls resolve to the real function
fn_bodies, imports_of = {}, {}
def _resolve(f, spec):
    base = (Path(f).parent / spec).resolve()
    for c in (str(base) + '.ts', str(base / 'index.ts')):
        if os.path.exists(c): return c
    return None
for f in glob.glob(str(BE / 'src/**/*.ts'), recursive=True):
    s0 = open(f).read()
    imp = {}
    for m in re.finditer(r"import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'(\.[^']+)'", s0):
        tgt = _resolve(f, m.group(2))
        for nm in m.group(1).split(','):
            nm = nm.strip().split(' as ')
            if nm[0] and tgt: imp[nm[-1].strip()] = (tgt, nm[0].strip())
    for m in re.finditer(r"import\s+\*\s+as\s+(\w+)\s+from\s+'(\.[^']+)'", s0):
        tgt = _resolve(f, m.group(2))
        if tgt: imp[m.group(1) + '.*'] = (tgt, '*')
    imports_of[f] = imp
    for part in re.split(r'\n(?=export (?:async )?function |export const \w+ = (?:async )?\(|async function |function )', s0):
        m = re.match(r'(?:export )?(?:async )?function (\w+)|export const (\w+) =', part)
        if m: fn_bodies[(f, m.group(1) or m.group(2))] = part

def callees(f, text):
    """(file, name) of every function this text calls, resolved through the file's imports or local definitions."""
    imp = imports_of.get(f, {})
    out = set()
    for m in re.finditer(r'\b(?:(\w+)\.)?(\w+)\(', text):
        ns, nm = m.group(1), m.group(2)
        if ns and ns + '.*' in imp: out.add((imp[ns + '.*'][0], nm))
        elif not ns and nm in imp: out.add(imp[nm])
        elif not ns and (f, nm) in fn_bodies: out.add((f, nm))
    return out

# route bodies + DTO keys
dto_keys = {}
for f in glob.glob(str(BE / 'src/modules/*/*.ts')):
    s = open(f).read()
    for m in re.finditer(r'(?:const|function) (\w*[Dd]to\w*)\s*=?\s*\(([^)]*)\)\s*(?::[^=]+)?=>\s*\(\{(.*?)\}\);', s, re.S):
        keys = re.findall(r'(?:^|[,{\s])(\w+)\s*:', m.group(3))
        dto_keys[m.group(1)] = list(dict.fromkeys(keys))[:12]

bodies = {}
for f in sorted(glob.glob(str(BE / 'src/modules/*/*.routes.ts'))):
    s = open(f).read(); mod = f.split('/')[-2]; prefix = '/auth' if mod == 'auth' else ''
    starts = list(re.finditer(r"\w+Router\.(get|post|put|patch|delete)\(\s*'([^']+)'", s))
    for i, m in enumerate(starts):
        body = s[m.start(): starts[i + 1].start() if i + 1 < len(starts) else len(s)]
        # C-07: stop at the end of this handler, so top-level code after it (approval handlers, helpers)
        # is not counted as tables this route touches.
        end = re.search(r'\n\}\);\n', body)
        bodies[(m.group(1).upper(), '/api/v1' + prefix + m.group(2))] = body[: end.end()] if end else body

def tables_for(r):
    body = bodies.get((r['method'], r['path']), '')
    out = models_in(body)
    # C-08: follow the calls the handler really makes (through its imports), three levels deep.
    seen, frontier = set(), callees(str(BE / r['file']), body)
    for _ in range(3):
        nxt = set()
        for key in frontier - seen:
            seen.add(key)
            if key in fn_bodies:
                for k, v in models_in(fn_bodies[key]).items():
                    out[k] = 'write' if out.get(k) == 'write' or v == 'write' else 'read'
                nxt |= callees(key[0], fn_bodies[key])
        frontier = nxt
    if 'audit(' in body: out['AuditLog'] = 'write'
    if 'startApproval(' in body: out.setdefault('ApprovalRequest', 'write')
    if 'enqueue(' in body or 'notify(' in body: out.setdefault('Job', 'write')
    return out

def gets(r):
    if r.get('respShape') and (r['respShape']['fields'] or r['respShape']['extra']):
        return {**r['respShape']}  # captured from the running code (S-06)
    s = samples.get(r['path'])
    if isinstance(s, dict):
        if 'items' in s and isinstance(s['items'], list):
            it = s['items'][0] if s['items'] and isinstance(s['items'][0], dict) else {}
            return {'list': True, 'fields': list(it)[:14], 'extra': [k for k in s if k != 'items']}
        return {'list': False, 'fields': list(s)[:14], 'extra': []}
    if r['method'] == 'GET' and (r['resp'] == 'file / download' or re.search(r'/(files|pack-files|pdf|download|form-?\w*|export)\b', r['path']) or 'format' in [q['name'] for q in r['query']]):
        return {'file': True, 'fields': [], 'extra': []}
    body = bodies.get((r['method'], r['path']), '')
    m = re.search(r'res(?:\.status\(\d+\))?\.json\(\s*(?:\{\s*items:\s*[^,]*?\.map\()?(\w*[Dd]to\w*)', body)
    if m and m.group(1) in dto_keys: return {'list': 'items' in body[m.start():m.start() + 40], 'fields': dto_keys[m.group(1)], 'extra': []}
    if r['status'] == '204': return {'none': True, 'fields': [], 'extra': []}
    if r['method'] == 'GET': return {'unknown': True, 'list': ':' not in r['path'].split('/')[-1], 'fields': [], 'extra': []}
    m = re.search(r'res(?:\.status\(\d+\))?\.json\(\{([^\n]{0,200})', body)
    if m: return {'list': False, 'fields': list(dict.fromkeys(re.findall(r'(\w+)\s*[:,}]', m.group(1))))[:10], 'extra': []}
    return {'fields': [], 'extra': []}

# ---------- frontend calls per file
calls = collections.defaultdict(set)
for f in glob.glob(str(FE / '**/*.ts*'), recursive=True):
    src = open(f).read(); rel = os.path.relpath(f, FE)
    # only strings passed to the API helpers (api, download, uploadFile, openSigned) or fetch() to /api/v1
    for m in re.finditer(r"\b(?:api|download|uploadFile|openSigned|fetch)\s*(?:<[^()]*?>)?\(\s*(?:`((?:\$\{BASE\})?/[a-z][^`]*)`|'(/[a-z][^'\s]*)'|\"(/[a-z][^\"\s]*)\")", src):
        s = next(g for g in m.groups() if g).replace('${BASE}', '').replace('/api/v1', '')
        s = re.sub(r'\$\{qs\(.*\)\}$', '', s); s = re.sub(r'\?.*$', '', s)
        calls[rel].add(s)
    # typed client: call('/path/{id}', 'method', ...) from lib/api-client.ts
    for m in re.finditer(r"\bcall\(\s*'(/[a-z][^']*)'", src):
        calls[rel].add(re.sub(r'\{(\w+)\}', r'${\1}', m.group(1)))
def seg(rp, cp):
    a, b = rp.strip('/').split('/'), cp.strip('/').split('/')
    return len(a) == len(b) and all(x.startswith(':') or y.startswith('${') or x == y for x, y in zip(a, b))

NAMES = {'Dashboard': 'Dashboard', 'Attendance': 'Attendance', 'Leave': 'Leave', 'Approvals': 'Approvals', 'Announcements': 'Announcements', 'Payslips': 'Payslips',
         'Claims': 'Claims', 'TaxDeclaration': 'Tax declaration', 'Payroll': 'Payroll runs', 'Employees': 'Employees', 'Documents': 'Documents', 'Reports': 'Reports',
         'Imports': 'Import', 'Admin': 'Org setup · Anomalies · Audit', 'Privacy': 'Privacy', 'Overtime': 'Overtime & comp-off', 'Login': 'Sign-in', 'ChangePassword': 'Change password',
         'Configuration': 'Configuration', 'Entities': 'Entities', 'Flows': 'Approval flows', 'LeaveTypes': 'Leave types', 'Roles': 'Roles & users', 'SalaryEditor': 'Salary revision',
         'Settings': 'Settings', 'Shifts': 'Shifts & holidays', 'Delegations': 'Delegations', 'HrExtras': 'HR requests · team tools', 'LeaveEncash': 'Leave encashment', 'Templates': 'Letter templates', 'EmployeeSelect': 'Employee picker (shared)', 'Statutory': 'Statutory', 'Shell': 'App shell (header, search, bell)', 'api': 'API client (refresh)', 'auth': 'Session store', 'App': 'App start (load my profile)', 'org': 'Shared lists (depts, locations…)'}
GROUP = {'Dashboard': 'Workspace', 'Attendance': 'Workspace', 'Leave': 'Workspace', 'Approvals': 'Workspace', 'Announcements': 'Workspace', 'Overtime': 'Workspace',
         'Payslips': 'Pay', 'Claims': 'Pay', 'TaxDeclaration': 'Pay', 'Payroll': 'Pay', 'Employees': 'Organisation', 'Documents': 'Organisation', 'Reports': 'Organisation',
         'Imports': 'Organisation', 'Admin': 'Organisation', 'Delegations': 'Workspace', 'HrExtras': 'Organisation', 'LeaveEncash': 'Workspace', 'EmployeeSelect': 'Organisation', 'Templates': 'Configuration', 'Privacy': 'Account', 'Login': 'Account', 'ChangePassword': 'Account', 'Shell': 'Account', 'api': 'Account', 'auth': 'Account', 'App': 'Account', 'org': 'Organisation'}

screens = []
for rel, cs in sorted(calls.items()):
    stem = Path(rel).stem
    rs = [r for r in routes if any(seg(r['path'].replace('/api/v1', ''), c) for c in cs)]
    if not rs or stem in ('api-client', 'api-schema'): continue  # typed-client plumbing, not a screen
    apis = []
    for r in rs:
        tb = tables_for(r)
        apis.append({'m': r['method'], 'p': r['path'].replace('/api/v1', ''), 'perm': r['perms'], 'pub': not r['auth'], 'ct': r.get('contract', 'static'), 'idem': r['idem'], 'mod': r['module'], 'file': r['file'],
                     'send': [{'n': x['name'], 'o': x['optional'], 't': x['type']} for x in r['body'] if x['name'] not in ('z',)] + [{'n': x['name'], 'o': x.get('optional', True), 't': 'query'} for x in r['query']],
                     'get': gets(r), 'tables': [{'t': model_table[k], 'a': model_area[k], 'w': v == 'write'} for k, v in sorted(tb.items())]})
    order = {'GET': 0, 'POST': 1, 'PUT': 2, 'PATCH': 3, 'DELETE': 4}
    apis.sort(key=lambda a: (order[a['m']], a['p']))
    screens.append({'id': stem, 'name': NAMES.get(stem, stem), 'file': 'src/' + rel, 'group': 'Configuration' if '/admin/' in '/' + rel or stem == 'Configuration' else GROUP.get(stem, 'Other'), 'apis': apis})
gorder = ['Workspace', 'Pay', 'Organisation', 'Configuration', 'Account', 'Other']
screens.sort(key=lambda s: (gorder.index(s['group']), s['name']))

# table areas for the system tab
areas = collections.defaultdict(list)
for k, a in model_area.items(): areas[a].append(model_table[k])
stats = {'endpoints': len(routes), 'screens': len(screens), 'tables': len(model_table), 'used': sum(1 for r in routes if any(seg(r['path'].replace('/api/v1', ''), c) for cs in calls.values() for c in cs))}

tpl = (SRC / 'hrms-system.tpl').read_text()
out = tpl.replace('/*DATA*/null', json.dumps({'screens': screens, 'areas': {k: sorted(v) for k, v in sorted(areas.items())}, 'stats': stats}))
import re as _re
svg = (Path(__file__).parent / 'activity.svg').read_text()
svg = svg[svg.index('<svg'):]
svg = _re.sub(r'<svg width="[^"]*" height="[^"]*"', '<svg preserveAspectRatio="xMidYMid meet"', svg, 1)
out = out.replace('<!--ACTIVITY-->', svg).replace('/*REGIONS*/null', (Path(__file__).parent / 'activity.json').read_text())
Path('/home/jeyadev/hrms/docs/hrms-system.html').write_text(out)
print('screens', len(screens), 'apis', sum(len(s['apis']) for s in screens), stats)
