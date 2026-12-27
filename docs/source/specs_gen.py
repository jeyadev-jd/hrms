"""Generates the two specs that must match the code exactly:
  ../specs/S-02_data_model.md   every table: columns, types, keys, uniques, indexes, plus the hand-written SQL rules
  ../specs/S-07_rbac_matrix.md  default roles x resource:action x scope, MFA rule, route -> permission index
Inputs: hrms-backend/prisma/schema/*.prisma + migrations, rbac.json (catalog export), routes.json.
Run from docs/source after: npx tsx -e "...catalog export..." > rbac.json (see build-system-html.sh).
"""
import json, re, glob, collections
from pathlib import Path

SRC = Path(__file__).resolve().parent
BE = SRC.parent.parent / 'hrms-backend'
OUT = SRC.parent / 'specs'
OUT.mkdir(exist_ok=True)

# ---------- S-02 ----------
models, enums = [], {}
for f in sorted((BE / 'prisma/schema').glob('*.prisma')):
    s = f.read_text()
    for m in re.finditer(r'^enum (\w+) \{(.*?)^\}', s, re.S | re.M):
        enums[m.group(1)] = [x.strip() for x in m.group(2).split('\n') if x.strip() and not x.strip().startswith('//')]
    for m in re.finditer(r'^((?:///[^\n]*\n)*)model (\w+) \{(.*?)^\}', s, re.S | re.M):
        doc = ' '.join(x[3:].strip() for x in m.group(1).splitlines())
        body = m.group(3)
        table = (re.search(r'@@map\("([^"]+)"\)', body) or [None, m.group(2)])[1]
        cols, rels, extra = [], [], []
        pending_doc = ''
        for line in body.splitlines():
            t = line.strip()
            if not t: continue
            if t.startswith('///'): pending_doc += t[3:].strip() + ' '; continue
            if t.startswith('//'): continue
            if t.startswith('@@'):
                if not t.startswith('@@map'): extra.append(t)
                continue
            p = re.match(r'(\w+)\s+([\w\[\]?]+)\s*(.*)', t)
            if not p: continue
            name, typ, attrs = p.groups()
            base = typ.rstrip('?[]')
            comment = (re.search(r'//\s*(.*)$', attrs) or [None, ''])[1]
            attrs = re.sub(r'//.*$', '', attrs)
            if '@relation' in attrs or (base not in enums and base[0].isupper() and base not in ('String', 'Int', 'BigInt', 'Boolean', 'DateTime', 'Decimal', 'Json', 'Bytes', 'Float')):
                if '@relation' in attrs:
                    fk = re.search(r'fields:\s*\[([^\]]+)\]', attrs); od = re.search(r'onDelete:\s*(\w+)', attrs)
                    rels.append((name, base, fk.group(1) if fk else '', od.group(1) if od else 'default'))
                pending_doc = ''
                continue
            col = (re.search(r'@map\("([^"]+)"\)', attrs) or [None, re.sub(r'(?<!^)(?=[A-Z])', '_', name).lower()])[1]
            db = (re.search(r'@db\.(\w+(?:\([^)]*\))?)', attrs) or [None, ''])[1]
            flags = []
            if '@id' in attrs: flags.append('PK')
            if '@unique' in attrs: flags.append('unique')
            if '@default' in attrs: flags.append('default ' + re.search(r'@default\(((?:[^()]|\([^()]*\))*)\)', attrs).group(1))
            if typ.endswith('?'): flags.append('null')
            enc = 'encrypted' in (comment + pending_doc).lower()
            cols.append((col, (db or base) + ('[]' if typ.endswith('[]') else ''), ', '.join(flags), ('**encrypted** ' if enc else '') + (pending_doc + ' ' + comment).strip()))
            pending_doc = ''
        models.append({'model': m.group(2), 'table': table, 'area': f.stem, 'doc': doc, 'cols': cols, 'rels': rels, 'extra': extra})

# hand-written SQL Prisma cannot see
sqlrules = collections.defaultdict(list)
for f in sorted(glob.glob(str(BE / 'prisma/schema/migrations/*/migration.sql'))):
    sql = Path(f).read_text(); mig = Path(f).parent.name
    for m in re.finditer(r'ALTER TABLE\s+"?(\w+)"?\s+ADD CONSTRAINT\s+"?(\w+)"?\s+(CHECK|EXCLUDE)', sql):
        sqlrules[m.group(1)].append(f'{m.group(3)} `{m.group(2)}` ({mig})')
    for m in re.finditer(r'CREATE (?:OR REPLACE )?TRIGGER\s+(\w+)\s+(BEFORE|AFTER)\s+([\w\s]+?)\s+ON\s+"?(\w+)"?', sql):
        sqlrules[m.group(4)].append(f'trigger `{m.group(1)}` {m.group(2).lower()} {m.group(3).strip().lower()} ({mig})')
    for m in re.finditer(r'PARTITION BY (\w+)\s*\(([^)]+)\)', sql):
        pass

APPEND_ONLY = {'audit_logs', 'leave_ledger', 'policy_acks', 'consents', 'policies'}
EFFECTIVE = {'salary_structures': 'valid_during (EXCLUDE no overlap)', 'employee_shifts': 'valid_during (EXCLUDE no overlap)',
             'statutory_configs': 'valid_from', 'pt_slabs': 'valid_from', 'tax_slabs': 'tax year', 'settings': 'valid_from', 'legal_entities': 'pack_from + pack_history'}
L = ['# S-02 Data model (generated)', '',
     f'Generated from `prisma/schema/*.prisma` and the migrations. {len(models)} tables. Do not edit by hand: run `docs/source/specs_gen.py`.', '',
     '- **Append-only** (DB triggers refuse UPDATE/DELETE): ' + ', '.join(f'`{t}`' for t in sorted(APPEND_ONLY)) + '.',
     '- **Effective-dated** (D-06): ' + '; '.join(f'`{k}` by {v}' for k, v in EFFECTIVE.items()) + '. Rows used by a finalised run are never edited; payslips keep a full input snapshot.',
     '- **Encrypted** (D-08): AES-256-GCM, ciphertext `v2.<kid>.<iv>.<tag>.<ct>`; equality lookups use the `*_bidx` HMAC column.',
     '- **IDs** (D-03): `id` BIGINT is internal and never leaves the API; `public_id` UUID is the external reference.',
     '- **Money** (D-04): `NUMERIC(12,2)` (fixed scale) in the database and `number` rounded to 2 places in code; every payroll run and payslip carries its `currency`.',
     '- **Time** (D-05): instants are `timestamptz` (UTC); attendance/leave/payroll dates are `date` in the location (else entity) time zone.', '']
by_area = collections.defaultdict(list)
for m in models: by_area[m['area']].append(m)
L.append('| Area | Tables |'); L.append('|---|---|')
for a, ms in by_area.items(): L.append(f'| {a} | ' + ', '.join(f'`{m["table"]}`' for m in ms) + ' |')
L.append('')
for a, ms in by_area.items():
    L += [f'## {a}', '']
    for m in ms:
        L.append(f'### `{m["table"]}`' + (' · append-only' if m['table'] in APPEND_ONLY else '') + (' · effective-dated' if m['table'] in EFFECTIVE else ''))
        if m['doc']: L.append(m['doc'])
        L += ['', '| Column | Type | Keys / null / default | Notes |', '|---|---|---|---|']
        for c in m['cols']: L.append(f'| `{c[0]}` | {c[1]} | {c[2]} | {c[3]} |')
        if m['rels']:
            L.append(''); L.append('Foreign keys: ' + '; '.join(f'`{r[2]}` → {r[1]} (on delete {r[3]})' for r in m['rels'] if r[2]) )
        if m['extra']: L.append(''); L.append('Indexes / keys: ' + '; '.join(f'`{x}`' for x in m['extra']))
        if sqlrules.get(m['table']): L.append(''); L.append('Database rules: ' + '; '.join(sqlrules[m['table']]))
        L.append('')
L += ['## Enums', '']
for k, v in enums.items(): L.append(f'- `{k}`: ' + ', '.join(v))
(OUT / 'S-02_data_model.md').write_text('\n'.join(L) + '\n')

# ---------- S-07 ----------
rb = json.loads((SRC / 'rbac.json').read_text())
routes = json.loads((SRC / 'routes.json').read_text())
roles = rb['roles']
L = ['# S-07 Role, permission and scope matrix (generated)', '',
     'Source of truth: `hrms-backend/src/modules/rbac/catalog.ts` (seed). Super Admins change roles at runtime; this is the starting matrix every client gets.', '',
     '**Scopes:** `own` = the user\'s own employee record; `team` = **direct reports only** (employees whose `manager_id` is the user\'s employee, proposed answer to the open question); `dept` = employees in the user\'s department, **not** child departments; `all` = every employee.', '',
     '**2-step sign-in:** required for a role flagged `requiresMfa`, and automatically for any role or per-user grant that reads one of these resources at `dept` or `all` scope: ' + ', '.join(f'`{r}`' for r in rb['sensitive']) + '.', '',
     '**Finance:** not a sixth default role. Finance work (claim tax credit, mark paid) is the Payroll Officer role; a client that splits it creates a custom role with `reimbursements:approve` and `payroll_runs:mark_paid` (no `payroll_runs:finalise`). Open question, proposed answer.', '',
     '| Role | MFA | Description |', '|---|---|---|']
for n, r in roles.items(): L.append(f'| {n} | {"yes" if r["requiresMfa"] else "if sensitive scope"} | {r["description"]} |')
L += ['', '## Matrix', '', 'Cell = actions with scope. `C R U D A E F P` = create, read, update, delete, approve, export, finalise, mark_paid.', '']
ab = {'create': 'C', 'read': 'R', 'update': 'U', 'delete': 'D', 'approve': 'A', 'export': 'E', 'finalise': 'F', 'mark_paid': 'P'}
L.append('| Resource | ' + ' | '.join(roles) + ' |'); L.append('|---|' + '---|' * len(roles))
for res in rb['resources']:
    row = []
    for n, r in roles.items():
        cells = collections.defaultdict(str)
        for g in r['grants']:
            if g[0] == res:
                for a in g[1]: cells[g[2]] += ab.get(a, a)
        row.append(' '.join(f'{v}:{k}' for k, v in cells.items()) or '—')
    L.append(f'| `{res}` | ' + ' | '.join(row) + ' |')
L += ['', '## Route → permission', '', 'Every route\'s permission, from the code (`permit(...)`). A route with none is public (auth) or open to any signed-in user.', '',
      '| Method | Path | Permission |', '|---|---|---|']
for r in sorted(routes, key=lambda x: (x['path'], x['method'])):
    L.append(f'| {r["method"]} | `{r["path"].replace("/api/v1", "")}` | ' + (', '.join(f'`{p}`' for p in r['perms']) or ('public' if not r['auth'] else 'signed in')) + ' |')
used = {p for r in routes for p in r['perms']}
seeded = {f'{g[0]}:{a}' for r in roles.values() for g in r['grants'] for a in g[1]}
missing = sorted(p for p in used if p not in seeded)
L += ['', f'Check: {len(used)} permissions used by routes; ' + (f'**not granted to any default role:** {", ".join(missing)}' if missing else 'every one is granted to at least one default role.')]
(OUT / 'S-07_rbac_matrix.md').write_text('\n'.join(L) + '\n')
print('S-02', len(models), 'tables;', 'S-07', len(used), 'perms; ungranted:', missing)
