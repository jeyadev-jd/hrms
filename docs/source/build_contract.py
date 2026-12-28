"""S-06: build the API contract from what the code really enforces.

Inputs
  routes.json                      static route list from routes.py (method, path, permissions, file)
  $CONTRACT_DIR/contract-*.json    captured by src/lib/contract.ts while `npm test` runs with CONTRACT_CAPTURE_DIR
Outputs
  ../api/openapi.json              OpenAPI 3.1; routes the tests never call are marked x-contract: static
  routes.json                      body / query / status / response fields replaced by the captured truth
"""
import glob, json, os, re, sys
from pathlib import Path

SRC = Path(__file__).resolve().parent
DOCS = SRC.parent
CAP = Path(os.environ.get('CONTRACT_DIR', '/tmp/hrms-contract'))
ROUTES_JSON = Path(os.environ.get('ROUTES_JSON', str(SRC / 'routes.json')))
routes = json.loads(ROUTES_JSON.read_text(encoding='utf-8'))

def merge(a, b):
    if not a: return b
    if not b: return a
    if a.get('type') == 'object' and b.get('type') == 'object':
        p = dict(a.get('properties', {}))
        for k, v in b.get('properties', {}).items(): p[k] = merge(p.get(k), v)
        return {**a, 'properties': p}
    if a.get('type') == 'array' and b.get('type') == 'array':
        return {'type': 'array', 'items': merge(a.get('items'), b.get('items'))}
    return a

ops = {}
files = glob.glob(str(CAP / 'contract-*.json'))
if not files: sys.exit(f'no capture files in {CAP}: run `CONTRACT_CAPTURE_DIR={CAP} npm test` in hrms-backend first')
known = {f"{r['method']} {r['path']}" for r in routes}
def norm(k):
    # Error responses are written after the router exits, when Express has reset baseUrl: restore the mount.
    m, p = k.split(' ', 1)
    if k in known or p.startswith('/api/'): return k
    for pre in ('/api/v1', '/api/v1/auth'):
        if f'{m} {pre}{p}' in known: return f'{m} {pre}{p}'
    return k
for f in files:
    for k, v in json.loads(Path(f).read_text(encoding='utf-8')).items():
        o = ops.setdefault(norm(k), {'responses': {}, 'contentTypes': []})
        for w in ('body', 'query', 'params'):
            if v.get(w): o[w] = v[w]
        for st, sch in v.get('responses', {}).items(): o['responses'][st] = merge(o['responses'].get(st), sch)
        o['contentTypes'] = sorted(set(o['contentTypes']) | set(v.get('contentTypes', [])))

def label(s):
    t = s.get('type'); f = s.get('format')
    if 'enum' in s: return 'one of ' + ', '.join(map(str, s['enum']))[:60]
    if f == 'uuid': return 'id'
    if f in ('date', 'date-time'): return 'date'
    if t in ('number', 'integer'): return 'number'
    if t == 'boolean': return 'yes/no'
    if t == 'array': return 'list'
    if t == 'object': return 'object'
    if 'anyOf' in s: return label(s['anyOf'][0])
    return 'text'

def fields(sch):
    if not sch or sch.get('type') != 'object': return []
    req = set(sch.get('required', []))
    return [{'name': k, 'type': label(v), 'optional': k not in req} for k, v in sch.get('properties', {}).items()]

def resp_text(st, sch):
    if st == '204' or not sch: return 'no content'
    props = sch.get('properties', {})
    if 'items' in props: return 'list: { items[]' + (', nextCursor?' if 'nextCursor' in props else '') + (', total' if 'total' in props else '') + ' }'
    return 'object { ' + ', '.join(list(props)[:8]) + (' …' if len(props) > 8 else '') + ' }'

paths, captured = {}, 0
for r in routes:
    key = f"{r['method']} {r['path']}"
    o = ops.get(key)
    oa_path = re.sub(r':(\w+)', r'{\1}', r['path'])
    op = {
        'operationId': re.sub(r'[^a-zA-Z0-9]+', '_', f"{r['method'].lower()}{r['path'][7:]}").strip('_'),
        'tags': [r['module']],
        'x-permissions': r['perms'], 'x-source': r['file'],
        'security': [{'bearer': []}] if r['auth'] else [],
        'parameters': [{'name': p, 'in': 'path', 'required': True, 'schema': {'type': 'string'}} for p in re.findall(r':(\w+)', r['path'])],
        'responses': {},
    }
    if r['idem']: op['parameters'].append({'name': 'Idempotency-Key', 'in': 'header', 'required': False, 'schema': {'type': 'string'}})
    if o:
        captured += 1
        op['x-contract'] = 'captured'
        if o.get('params'):
            for p in op['parameters']:
                if p['in'] == 'path' and p['name'] in o['params'].get('properties', {}): p['schema'] = o['params']['properties'][p['name']]
        if o.get('query'):
            req = set(o['query'].get('required', []))
            op['parameters'] += [{'name': k, 'in': 'query', 'required': k in req, 'schema': v} for k, v in o['query'].get('properties', {}).items()]
        if o.get('body'): op['requestBody'] = {'required': True, 'content': {'application/json': {'schema': o['body']}}}
        for st, sch in sorted(o['responses'].items()):
            ct = 'application/problem+json' if st.startswith(('4', '5')) else 'application/json'
            op['responses'][st] = {'description': st, **({'content': {ct: {'schema': sch}}} if sch else {})}
        ok = sorted(s for s in o['responses'] if s.startswith('2'))
        if o.get('body') is not None: r['body'] = fields(o['body'])
        if o.get('query'): r['query'] = fields(o['query'])
        if ok:
            r['status'] = ok[0]
            r['resp'] = resp_text(ok[0], o['responses'][ok[0]])
            sch = o['responses'][ok[0]] or {}
            props = sch.get('properties', {})
            if 'items' in props:
                it = (props['items'].get('items') or {}).get('properties', {})
                r['respShape'] = {'list': True, 'fields': list(it)[:14], 'extra': [k for k in props if k != 'items']}
            elif props:
                r['respShape'] = {'list': False, 'fields': list(props)[:14], 'extra': []}
            if not o['responses'][ok[0]] and any(c not in ('application/json', 'application/problem+json') for c in o['contentTypes']): r['resp'] = 'file / download'
        r['contract'] = 'captured'
    else:
        op['x-contract'] = 'static'
        op['responses'][r['status']] = {'description': r['resp'] or r['status']}
        r['contract'] = 'static'
    paths.setdefault(oa_path, {})[r['method'].lower()] = op

openapi = {
    'openapi': '3.1.0',
    'info': {'title': 'GM HRMS API', 'version': '0.4.0',
             'description': 'Generated from the zod schemas and responses the code enforces (S-06). Errors are RFC 9457 problem details (D-07).'},
    'servers': [{'url': '/'}],
    'components': {
        'securitySchemes': {'bearer': {'type': 'http', 'scheme': 'bearer'}},
        'schemas': {'Problem': {'type': 'object', 'required': ['type', 'title', 'status', 'detail', 'code'], 'properties': {
            'type': {'type': 'string', 'format': 'uri'}, 'title': {'type': 'string'}, 'status': {'type': 'integer'}, 'detail': {'type': 'string'},
            'instance': {'type': 'string'}, 'requestId': {'type': 'string'}, 'code': {'type': 'string'}, 'message': {'type': 'string'},
            'fields': {'type': 'array', 'items': {'type': 'object', 'properties': {'path': {'type': 'string'}, 'message': {'type': 'string'}}}},
        }}},
    },
    'paths': paths,
}
# A list the tests only ever saw empty has no item shape. Keep the shape from the baseline for that case only,
# so an empty sample is not reported (or recorded) as removed fields; a field that really disappears is still caught.
def fill_unseen(new, old):
    if not isinstance(new, dict) or not isinstance(old, dict): return new
    if new.get('type') == 'array' and old.get('type') == 'array':
        it = new.get('items')
        if not it or (isinstance(it, dict) and not it.get('properties') and not it.get('type')): return {**new, 'items': old.get('items')}
        return {**new, 'items': fill_unseen(it, old.get('items'))}
    if new.get('type') == 'object' and old.get('type') == 'object':
        op = old.get('properties', {})
        return {**new, 'properties': {k: fill_unseen(v, op.get(k)) for k, v in new.get('properties', {}).items()}}
    return new
BASE = Path(os.environ.get('CONTRACT_BASELINE', str(DOCS / 'api/openapi.json')))
if BASE.exists():
    old_paths = json.loads(BASE.read_text()).get('paths', {})
    for pth, methods in paths.items():
        for m, op in methods.items():
            oop = old_paths.get(pth, {}).get(m, {})
            for st, r in op.get('responses', {}).items():
                o = oop.get('responses', {}).get(st, {}).get('content', {}).get('application/json', {}).get('schema')
                c = r.get('content', {}).get('application/json')
                if o and c and 'schema' in c: c['schema'] = fill_unseen(c['schema'], o)
(DOCS / 'api').mkdir(exist_ok=True)
OPENAPI_OUT = Path(os.environ.get('OPENAPI_OUT', str(DOCS / 'api/openapi.json')))
OPENAPI_OUT.write_text(json.dumps(openapi, indent=1))
if 'OPENAPI_OUT' not in os.environ: ROUTES_JSON.write_text(json.dumps(routes, indent=1), encoding='utf-8')
print(f'openapi: {len(routes)} operations, {captured} captured from tests, {len(routes) - captured} static')
