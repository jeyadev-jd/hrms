"""S-06 drift check: fail when the API contract breaks for the frontend.

  python3 contract_drift.py <baseline openapi.json> <new openapi.json>

Breaking (exit 1):
  - an operation in the baseline is gone
  - a response field the baseline had (2xx, top level or list items) is gone, for captured operations
  - a request field became required, or a new required field appeared
Allowed: new operations, new optional fields, new response fields.
Only operations captured from tests on both sides are compared field by field; static ones only by existence.
Update the baseline (docs/api/openapi.json) in the same change as the frontend when a break is intended.
"""
import json, sys

def ops(doc):
    out = {}
    for path, item in doc.get('paths', {}).items():
        for m, o in item.items():
            if isinstance(o, dict) and 'responses' in o:
                out[f'{m.upper()} {path}'] = o
    return out

def resp_fields(o):
    for code, r in (o.get('responses') or {}).items():
        if str(code).startswith('2') and isinstance(r, dict):
            sch = r.get('content', {}).get('application/json', {}).get('schema', r)
            props = sch.get('properties', {}) or {}
            f = set(props)
            it = ((props.get('items') or {}).get('items') or {}).get('properties') or {}
            f |= {f'items[].{k}' for k in it}
            return f
    return set()

def req_required(o):
    sch = ((o.get('requestBody') or {}).get('content', {}).get('application/json', {}) or {}).get('schema') or {}
    q = {f'query.{p["name"]}' for p in o.get('parameters', []) if p.get('in') == 'query' and p.get('required')}
    return set(sch.get('required') or []) | q

def captured(o):
    return o.get('x-contract') != 'static'

def main(a, b):
    base, new = ops(json.load(open(a))), ops(json.load(open(b)))
    errs = []
    for k, o in base.items():
        if k not in new:
            errs.append(f'removed operation {k}'); continue
        n = new[k]
        if captured(o) and captured(n):
            gone = resp_fields(o) - resp_fields(n)
            if gone: errs.append(f'{k}: response lost {sorted(gone)}')
        if captured(o):  # a static baseline op never recorded its inputs, so nothing to compare
            added_req = req_required(n) - req_required(o)
            if added_req: errs.append(f'{k}: request now requires {sorted(added_req)}')
    added = sorted(set(new) - set(base))
    print(f'contract: {len(base)} baseline ops, {len(new)} now, {len(added)} added, {len(errs)} breaking')
    for e in errs: print('  BREAKING', e)
    return 1 if errs else 0

if __name__ == '__main__':
    sys.exit(main(sys.argv[1], sys.argv[2]))
