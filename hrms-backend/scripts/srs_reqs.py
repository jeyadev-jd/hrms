"""Parse requirement rows (ID, text, priority, phase) from docs/HRMS_SRS_v0.2.txt."""
import json, re, sys
from pathlib import Path

def parse(path):
    lines = Path(path).read_text().splitlines()
    reqs, cur, section = {}, None, ''
    for ln in lines:
        m = re.match(r'^(6\.\d+) (.+?) ([A-Z]{2,4})\s*$', ln)
        if m: section = f'{m.group(1)} {m.group(2)}'; cur = None; continue
        m = re.match(r'^\s{1,4}((?:FR|NFR)-[A-Z]+-\d{3})\s{2,}(.*)$', ln)
        if m:
            rid, rest = m.groups()
            pm = re.search(r'\s{2,}([MSC])\s{2,}(\w+)\s*$', rest)
            text = rest[:pm.start()] if pm else rest
            if rid in reqs: cur = None; continue
            cur = reqs[rid] = {'id': rid, 'section': section, 'text': re.sub(r'\s{2,}', ' ', text.strip()), 'priority': pm.group(1) if pm else '', 'phase': pm.group(2) if pm else ''}
            continue
        if cur and re.match(r'^\s{20,}\S', ln) and not re.search(r'Page \d+ of', ln):
            t = ln.strip()
            pm = re.search(r'\s{2,}([MSC])\s{2,}(\w+)\s*$', t)
            if pm and not cur['priority']: cur['priority'], cur['phase'] = pm.group(1), pm.group(2); t = t[:pm.start()]
            cur['text'] += ' ' + re.sub(r'\s{2,}', ' ', t)
        elif not ln.strip() or 'Confidential' in ln or 'Specification' in ln:
            pass
        else:
            cur = None
    return reqs

if __name__ == '__main__':
    r = parse(sys.argv[1] if len(sys.argv) > 1 else 'docs/HRMS_SRS_v0.2.txt')
    json.dump(r, sys.stdout, indent=1)
