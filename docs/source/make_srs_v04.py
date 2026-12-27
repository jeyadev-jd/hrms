"""HRMS SRS v0.4 status edition (review CR-08) -> ../HRMS_SRS_v0.4.md and srs-v04.html (print to PDF).

Status rules (review §10):
  Verified     a named automated test cites the requirement ID, or the note names a test file or a dated measurement
  Implemented  built and cited in code, no test names it yet
  In progress  partly built (note says what is missing)
  Not verified needs people or a production server (pen test, uptime, usability)
  Policy       a process rule, not software; outside the count
Totals are counted by this script, never typed. Code and test links come from grepping the repos for the ID."""
import re, html, pathlib, subprocess, collections, datetime, importlib.util, io, contextlib
SRC = pathlib.Path(__file__).resolve().parent; D = SRC.parent; ROOT = D.parent
e = html.escape
spec = importlib.util.spec_from_file_location('chk', SRC / 'impl_checklist.py'); chk = importlib.util.module_from_spec(spec)
with contextlib.redirect_stdout(io.StringIO()): spec.loader.exec_module(chk)

def grep(pat, *dirs):
    r = subprocess.run(['grep', '-rlE', '--include=*.ts', '--include=*.tsx', pat, *[str(ROOT / d) for d in dirs]], capture_output=True, text=True)
    return sorted(str(pathlib.Path(p).relative_to(ROOT)) for p in r.stdout.split())

POLICY = {'FR-PRV-005', 'FR-DEV-001', 'FR-DEV-002', 'NFR-PRV-001'}
def status(rid, st, note):
    if rid in POLICY: return 'Policy'
    if st == 'Sign-off': return 'Not verified'
    if st == 'Partial': return 'In progress'
    if st == 'Not built': return 'Not started'
    tests = grep(rf'\b{rid}\b', 'hrms-backend/tests')
    named = re.findall(r'[\w-]+\.test\.ts', note)
    if tests or named or 'measured' in note.lower(): return 'Verified'
    return 'Implemented'

rows = []
for rid, text, st, note in chk.srs:
    s = status(rid, st, note)
    code = [p for p in grep(rf'\b{rid}\b', 'hrms-backend/src', 'hrms-frontend/src')]
    tests = grep(rf'\b{rid}\b', 'hrms-backend/tests') + [f'hrms-backend/tests/{t}' for t in re.findall(r'[\w-]+\.test\.ts', note)]
    rows.append((rid, re.sub(r'\s{2,}.*$', '', text).strip(), s, note, code, sorted(set(tests))))

# Review §7: new core requirements for v0.4
NEW = [('FR-JUR-001', 'Legal entities with country, registrations and locations'), ('FR-JUR-002', 'Employee jurisdiction from entity, location, nationality'),
       ('FR-JUR-003', 'Versioned packs activated per entity from a date'), ('FR-JUR-004', 'No country rule in core; CI check'),
       ('FR-PEN-001', 'Engine runs ordered pack calculators'), ('FR-PEN-002', 'Calculators get year-to-date and history'),
       ('FR-PEN-003', 'Alternative calculators, chosen per entity'), ('FR-PEN-004', 'Off-cycle runs with pack due date'),
       ('FR-PEN-005', 'Currency on every amount; rounding per currency'), ('FR-CFG-002', 'Packs declare settings; screens generated'),
       ('FR-CFG-003', 'Restricted expression language for company components'), ('FR-CLM-001', 'Claim tax lines from invoice; finance owns credit'),
       ('FR-DOC-008', 'Packs register document types'), ('FR-CAL-001', 'Weekend and holidays per entity; late change recalculates'),
       ('FR-LOC-001', 'Locale: numbers, words, Arabic, right-to-left'), ('FR-PRV-007', 'Breach incidents with pack deadlines'),
       ('FR-MOD-001', 'Modules on/off per client'), ('FR-EXT-001', 'Client extensions through pack interfaces, no fork')]
new_rows = []
for rid, text in NEW:
    code = grep(rf'\b{rid}\b', 'hrms-backend/src', 'hrms-frontend/src'); tests = grep(rf'\b{rid}\b', 'hrms-backend/tests')
    s = 'Verified' if tests else 'Implemented' if code else 'Not started'
    new_rows.append((rid, text, s, '', code, tests))

ORDER = ['Verified', 'Implemented', 'In progress', 'Not verified', 'Not started', 'Deferred']
cnt = collections.Counter(r[2] for r in rows if r[2] != 'Policy'); ncnt = collections.Counter(r[2] for r in new_rows)
counted = sum(cnt.values())
today = datetime.date.today().isoformat()

CONTRA = [
 ('FR-DOC-003 private object storage vs local disk', 'One storage interface, two drivers: local disk (dev) or S3-compatible (STORAGE_DRIVER=s3). Production uses S3.'),
 ('Exports in background vs in the request', 'Up to EXPORT_SYNC_MAX rows in the request; larger exports run in the worker (FR-DLD-006).'),
 ('Transactions Built vs NFR-INT-001 not verified', 'Verified: withTx on every write, constraints and triggers covered by tests.'),
 ('LWF defaults seeded vs empty setting', 'LWF rules seeded in the India pack; the setting shows the seeded rules.'),
 ('Different officer finalises vs flow "HR Admin approves"', 'Maker-checker is a payroll setting (strict by default), separate from approval flows.'),
 ('Salary visible to 4 roles vs Auditor reads all', 'Auditor seed fixed (CR-09); sensitive reads need scope and 2-step sign-in.'),
 ('Password 10 vs 12 characters', 'One setting, security.password.minLength = 12; FR-AUTH-003 text updated to the setting.'),
 ('Stateless API vs local-disk files', 'Files on S3, sessions, jobs and rate limits in Postgres (NFR-SCL-001).'),
]
DOCSET = [('HRMS Core SRS v0.4', 'this document'), ('Jurisdiction packs', 'src/packs/<code>/ with tests; figures in HRMS_Signoff_Sheets.pdf'),
          ('Client configuration sheet', 'Configuration › Settings (generated from declarations)'), ('Contributor guide', 'AGENTS.md (backend, frontend), HRMS_Code_Guide.pdf'),
          ('NFR measurements', 'NFR_VERIFICATION.md'), ('Implementation checklist', 'HRMS_Implementation_Checklist.pdf'), ('Screen catalogue', 'docs/screens/ (46 screens, 27 Dec 2026)')]

# Markdown
md = [f'# HRMS SRS v0.4 — status edition', '', f'Generated {today} by `docs/source/make_srs_v04.py` from the v0.3 requirements, the code and the tests. Totals are counted by the script.', '',
      '## Status rules', '', '| Status | Meaning |', '|---|---|',
      '| Verified | an automated test cites the ID, or a dated measurement is recorded |', '| Implemented | built and cited in code; no test names it yet |',
      '| In progress | partly built; the note says what is missing |', '| Not verified | needs people or a production server |',
      '| Policy | a process rule, outside the count |', '',
      f'## Totals ({counted} requirements, {len(POLICY)} policies outside the count)', '', '| Status | Count |', '|---|---|']
md += [f'| {s} | {cnt[s]} |' for s in ORDER if cnt[s]]
md += ['', '## New core requirements (review §7)', '', '| ID | Requirement | Status | Code | Tests |', '|---|---|---|---|---|']
md += [f'| {r[0]} | {r[1]} | {r[2]} | {", ".join(f"`{c}`" for c in r[4][:3])} | {", ".join(f"`{t.split("/")[-1]}`" for t in r[5][:3])} |' for r in new_rows]
md += ['', '## Contradictions in v0.3 (table 4.2a), resolved', '', '| v0.3 conflict | Resolution |', '|---|---|'] + [f'| {a} | {b} |' for a, b in CONTRA]
md += ['', '## Document set', '', '| Document | Where |', '|---|---|'] + [f'| {a} | {b} |' for a, b in DOCSET]
md += ['', '## Requirements', '', '| ID | Requirement | Status | Note | Code | Tests |', '|---|---|---|---|---|---|']
for r in rows:
    md.append(f'| {r[0]} | {r[1].replace("|", "/")} | **{r[2]}** | {r[3].replace("|", "/")} | {", ".join(f"`{c.split("/")[-1]}`" for c in r[4][:3])} | {", ".join(f"`{t.split("/")[-1]}`" for t in r[5][:3])} |')
(D / 'HRMS_SRS_v0.4.md').write_text('\n'.join(md) + '\n')

# HTML for PDF
TONE = {'Verified': '#2f6b2a', 'Implemented': '#1f5f8b', 'In progress': '#8a5a00', 'Not verified': '#4a5160', 'Not started': '#a32020', 'Policy': '#555'}
def tr(r, full=True):
    b = f'<b style="color:{TONE.get(r[2], "#333")}">{e(r[2])}</b>'
    c = '<br>'.join(e(x.split('/')[-1]) for x in r[4][:3]); t = '<br>'.join(e(x.split('/')[-1]) for x in r[5][:3])
    return f'<tr><td class="id">{e(r[0])}</td><td>{e(r[1])}</td><td>{b}</td>' + (f'<td class="n">{e(r[3])}</td>' if full else '') + f'<td class="f">{c}</td><td class="f">{t}</td></tr>'
H = f'''<!doctype html><meta charset="utf-8"><title>HRMS SRS v0.4</title><style>
@page {{ size: A4 landscape; margin: 12mm }} body {{ font: 9.5pt Arial, sans-serif; color:#111 }}
h1 {{ font-size: 20pt; margin:0 0 4px }} h2 {{ font-size: 12pt; margin: 16px 0 6px; border-bottom: 2px solid #7DBF78; padding-bottom:3px }}
table {{ border-collapse: collapse; width: 100% }} th, td {{ border: 1px solid #ddd; padding: 3px 5px; vertical-align: top; text-align:start }}
th {{ background:#f3f5f3 }} .id {{ white-space:nowrap; font-weight:bold }} .f {{ font-size:7.5pt; color:#444 }} .n {{ font-size:8pt; color:#333; width:24% }}
.tot {{ display:flex; gap:10px; flex-wrap:wrap }} .tot div {{ border:1px solid #ddd; border-radius:6px; padding:6px 12px }} .tot b {{ font-size:15pt; display:block }}
tr {{ break-inside: avoid }}</style>
<h1>HRMS SRS v0.4 — status edition</h1><p>Generated {today} from the v0.3 requirements, the code and the tests (review CR-08). Totals are counted by the script, never typed.</p>
<h2>Totals — {counted} requirements ({len(POLICY)} policies outside the count)</h2><div class="tot">{"".join(f'<div style="color:{TONE[s]}"><b>{cnt[s]}</b>{s}</div>' for s in ORDER if cnt[s])}</div>
<h2>Status rules</h2><table><tr><th>Status</th><th>Meaning</th></tr><tr><td>Verified</td><td>an automated test cites the ID, or a dated measurement is recorded</td></tr><tr><td>Implemented</td><td>built and cited in code; no test names it yet</td></tr><tr><td>In progress</td><td>partly built; the note says what is missing</td></tr><tr><td>Not verified</td><td>needs people or a production server</td></tr><tr><td>Policy</td><td>process rule, outside the count</td></tr></table>
<h2>New core requirements (review §7) — {", ".join(f"{ncnt[s]} {s}" for s in ORDER if ncnt[s])}</h2><table><tr><th>ID</th><th>Requirement</th><th>Status</th><th>Code</th><th>Tests</th></tr>{"".join(tr(r, False) for r in new_rows)}</table>
<h2>v0.3 contradictions (table 4.2a), resolved</h2><table><tr><th>v0.3 conflict</th><th>Resolution</th></tr>{"".join(f"<tr><td>{e(a)}</td><td>{e(b)}</td></tr>" for a, b in CONTRA)}</table>
<h2>Document set</h2><table><tr><th>Document</th><th>Where</th></tr>{"".join(f"<tr><td>{e(a)}</td><td>{e(b)}</td></tr>" for a, b in DOCSET)}</table>
<h2>Requirements</h2><table><tr><th>ID</th><th>Requirement</th><th>Status</th><th>Note</th><th>Code</th><th>Tests</th></tr>{"".join(tr(r) for r in rows)}</table>'''
(SRC / 'srs-v04.html').write_text(H)
print(f'SRS v0.4: {counted} counted', dict(cnt), '| new IDs', dict(ncnt))
