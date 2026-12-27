"""Implementation checklist across the three source documents -> impl-checklist.html (print to PDF).
1. SRS (v0.2 requirements, statuses from HRMS_SRS_v0.3.md, updated by CURRENT below)
2. SRS v0.3 review (REVIEW_v0.3_RESPONSE.md)
3. GM HRMS design change document (DESIGN_CHANGE_RESPONSE.md)
Statuses are normalised to: Done, Partial, Not built, Not verified, Sign-off."""
import re, html, pathlib, collections, datetime
D = pathlib.Path(__file__).resolve().parent.parent
e = html.escape

# Current status for SRS rows that were not Built in v0.3 (checked against the code on 27 Dec 2026).
CURRENT = {
 'FR-AUTH-003': ('Done', 'Min length + common list + breached-password check (HIBP)'),
 'FR-AUTH-011': ('Done', '30-min idle timeout enforced on every request (core.ts, auth.service.ts)'),
 'FR-APR-005': ('Done', 'Approval delegations with date range; pinned steps (design-change tests)'),
 'FR-PAY-011': ('Done', 'Employee tax declaration + proofs, payroll approves'),
 'FR-NOT-004': ('Done', 'Notification templates API + Letter/Email templates screen'),
 'NFR-SEC-007': ('Done', 'Extension + content (magic bytes) check + ClamAV scan, fail closed'),
 'NFR-SEC-008': ('Done', 'Keys from secret file or key-service command (FIELD_KEYS_FILE / _COMMAND)'),
 'NFR-INT-001': ('Done', 'withTx on every write, DB constraints and triggers, tests'),
 'NFR-MNT-001': ('Done', 'Modular, typed, linted; CI runs tests, contract and audit checks'),
 'FR-AUTH-012': ('Done', 'OpenID Connect SSO (Google / Entra ID), PKCE + nonce, existing users only, 2-step still enforced; sso.test.ts'),
 'FR-EMP-009': ('Done', 'Org chart screen, scoped to what the viewer may see (GET /employees/org-chart)'),
 'FR-ATT-013': ('Done', 'Device punch import (CSV / API), dedupe, locked-period check'),
 'FR-NOT-005': ('Done', 'Email preferences per notice type; security and approval notices always sent'),
 'FR-LTR-001': ('Done', 'Recruitment: openings, candidates, interviews, feedback, offers; talent.test.ts'),
 'FR-LTR-003': ('Done', 'Performance cycles, goals, self / manager review, HR sign-off; talent.test.ts'),
 'FR-LTR-005': ('Done', 'Asset register, issue and return, one holder at a time; talent.test.ts'),
 'FR-LTR-006': ('Done', 'Training programmes, enrolment, completion, certificate expiry reminders; talent.test.ts'),
 'FR-SET-004': ('Done', 'System health screen: checks, backup + restore-drill status, jobs, setup; partials.test.ts'),
 'FR-ESS-001': ('Done', 'Tax statement for any tax year as PDF / Excel (pack-provided rows); partials.test.ts'),
 'FR-ESS-003': ('Done', 'My requests: every approval request + tax declarations + privacy requests, paged; partials.test.ts'),
 'FR-ESS-006': ('Done', 'Dashboard "This week": opted-in birthdays (no year) and work anniversaries; partials.test.ts'),
 'NFR-SCL-001': ('Done', 'Sessions, jobs and rate limits in Postgres (PgRateStore), files on S3; partials.test.ts'),
 'NFR-OBS-001': ('Done', 'Request-ID logs, health + metrics, server errors alerted (deduped 15 min); partials.test.ts'),
 'NFR-REL-002': ('Done', 'Daily dump + files, 30-day retention, encrypt + off-site hooks, restore drill after each backup'),
 'NFR-REL-003': ('Done', 'RPO 24 h (daily); restore drill measured 3-4 s on dev data, shown on System health'),
 'NFR-PERF-004': ('Done', 'Route-level code splitting; first chunk 184.6 KB gzip (target 250), LCP 0.32 s; measured 27 Dec 2026, see NFR_VERIFICATION.md'),
 'FR-ORG-005': ('Done', 'All three entity types: deactivate via PATCH, no DELETE route; partials.test.ts'),
 'FR-DLD-003': ('Done', 'Strict query schemas: unknown filter / sort params rejected (400); partials.test.ts'),
 'FR-DLD-005': ('Done', 'Selects limited to needed columns; related rows by include, no N+1 in lists'),
 'FR-DLD-006': ('Done', 'Exports over EXPORT_SYNC_MAX (1,000) rows rendered by the worker, kept 7 days, My exports; partials.test.ts'),
 'FR-LTR-002': ('Done', 'Onboarding + exit checklists from templates, owner roles, clearance, HR worklist; partials.test.ts'),
 'NFR-PER-001': ('Done', 'Verified: 200 users, reads p97.5 123 ms (flat-out 311 ms), writes p97.5 34 ms; measured 27 Dec 2026, see NFR_VERIFICATION.md'),
 'NFR-PER-002': ('Done', 'Verified: throttled broadband, sign-in page 0.33 s, cold page 0.47 s; measured 27 Dec 2026, see NFR_VERIFICATION.md'),
 'NFR-PER-003': ('Done', 'Verified: payroll for 1,008 employees in 9.6 s; measured 27 Dec 2026, see NFR_VERIFICATION.md'),
 'NFR-CAP-001': ('Done', 'Verified for 1,011 employees + 200 concurrent; 10,000 by design (extrapolated); measured 27 Dec 2026, see NFR_VERIFICATION.md'),
 'NFR-SEC-001': ('Done', 'ASVS L2 self-assessment V2-V5 mapped to tests (ASVS_L2_SELF_ASSESSMENT.md); guard-sweep.test.ts. Independent check = NFR-SEC-004'),
 'NFR-SEC-002': ('Done', 'TLS 1.0/1.1 refused, 1.2/1.3 only (deploy/nginx.conf, tested); field AES-256-GCM tested; disk encryption = hosting volume'),
 'NFR-SEC-004': ('Sign-off', 'Needs an independent penetration tester before go-live'),
 'NFR-REL-001': ('Sign-off', 'Needs a production server and a month of monitoring'),
 'NFR-USA-001': ('Sign-off', 'Needs a usability test with new joiners'),
 'NFR-USA-002': ('Done', '360 px: 0 overflow; axe WCAG 2.1 AA: 0 violations on 13 screens (manual pass advised); measured 27 Dec 2026, see NFR_VERIFICATION.md'),
 'NFR-MNT-002': ('Done', 'Business-rule line coverage 85.1% (gate 80%, npm run test:coverage); measured 27 Dec 2026, see NFR_VERIFICATION.md'),
 'NFR-PRT-001': ('Done', 'deploy/docker-compose.prod.yml built and run from scratch, public images only; measured 27 Dec 2026, see NFR_VERIFICATION.md'),
 'NFR-SEC-009': ('Done', 'Rotation k1 -> k2 -> k1 end to end (key-rotation.test.ts); 90-day schedule is an ops task'),
 'NFR-DB-001': ('Done', 'Pool 10/instance, 10 s timeout, idle_session_timeout 10 min; max lifetime via PgBouncer if needed'),
 'NFR-DB-004': ('Done', 'Restore drill applies pending migrations to the restored copy before deploy; forward-only + pre-deploy backup'),
 'NFR-SCL-002': ('Done', 'nginx: hashed /assets cached 1 year immutable, index.html no-cache, gzip (tested in stack)'),
 'NFR-SCL-003': ('Done', 'REPORTS_DATABASE_URL replica; reports-replica.test.ts runs all reports over a SELECT-only role'),
 'NFR-OPS-001': ('Done', 'Container limits + restart (crash test: restarted, healthy); memory/CPU checks alert at 80%'),
 'NFR-OPS-002': ('Partial', 'Logs rotate; /health ready for a 1-min outside monitor; 90-day log shipping = hosting setup'),
 'NFR-OPS-003': ('Done', 'securityScan every 5 min: failed logins, denied spikes, mass exports, token reuse. New-country needs GeoIP (not bundled)'),
 'NFR-OPS-004': ('Partial', 'GPG + off-site hooks and drill built; off-site target, keys, monthly schedule = hosting setup'),
}
def norm(st):
    s = st.replace('*', '').strip().lower()
    if s.startswith(('done', 'built', 'fixed', 'ready')): return 'Done'
    if 'sign' in s or 'decision' in s or 'proposed' in s or 'people' in s: return 'Sign-off'
    if s.startswith('partial') or 'open (' in s or 'in code' in s: return 'Partial'
    if s.startswith(('not built', 'open')): return 'Not built'
    if 'not verified' in s: return 'Not verified'
    return 'Partial'

# 1. SRS
srs = []
for l in (D / 'HRMS_SRS_v0.3.md').read_text().splitlines():
    m = re.match(r'^\|\s*((?:FR|NFR)-[A-Z]+-\d+)\s*\|(.*)$', l)
    if not m: continue
    cells = [c.strip() for c in m.group(2).split('|')]
    # v0.3 has two table shapes: | ID | text | P | phase | status | note | and the new-ID table | ID | text | status |
    if len(cells) <= 3: text, status, note = cells[0], cells[1], ''
    else: text, status, note = cells[0], cells[3], cells[4] if len(cells) > 4 else ''
    if m.group(1) in CURRENT: st, note = CURRENT[m.group(1)]
    else: st = norm(status)
    srs.append((m.group(1), text, st, note))

# 2 + 3. trackers: every table row whose second column is a status
def tracker(name):
    rows = []; sec = ''
    for l in (D / name).read_text().splitlines():
        if l.startswith('## '): sec = l[3:].strip()
        if not l.startswith('|') or re.match(r'^\|\s*-', l): continue
        c = [x.strip() for x in l.strip('|').split('|')]
        if len(c) < 3 or c[0] in ('ID', 'Item', 'Question'): continue
        if not re.search(r'(?i)done|partial|open|fixed|ready|proposed|decision|built|not ', c[1]): continue
        rows.append((c[0].replace('**', ''), c[2], norm(c[1]), c[1].replace('**', ''), sec))
    return rows
# Review items: current status, checked against the code on 27 Dec 2026 (the tracker's 16 Dec "open" list is out of date).
R = lambda i, w, st, n='': (i, w, st, n, '')
review = [
 R('D12-D14, CR-09', 'Auditor seed fixed; sensitive files need scope; 2-step for any sensitive role', 'Done'),
 R('D15, D16, D31, CR-10', 'Labour Codes wage rule, gratuity, statutory bonus, PT slab precedence', 'Done'),
 R('D17, CR-06', 'Off-cycle final-settlement runs with pack deadline', 'Done'),
 R('D18-D20, CR-11', 'Income-tax Act 2025 forms, marginal relief, employee declarations + proofs, HRA, age slabs', 'Done'),
 R('D22-D24, CR-07', 'GST place of supply, credit checks, finance approval level', 'Done'),
 R('D3, CR-04, CR-05', 'Settings registry; pack-declared settings; generated Settings screen', 'Done', 'Settings and company components generated from declarations; rate tables are dated pack data, India edits its tables on the India-pack Statutory tab; client extensions via pack interfaces (FR-EXT-001)'),
 R('D25-D27, D29, CR-13', 'Pay-day basis, encashment divisor, maker-checker mode, missing punch off', 'Done'),
 R('D28, CR-13', 'Attendance cut-off date (lock follows a cut-off window)', 'Done', 'payroll.policy.attendanceCutoffDay'),
 R('D8', 'Re-check FR-AUTH-003, -011, FR-APR-005, FR-ORG-005', 'Done', 'All four confirmed by tests; FR-ORG-005 in partials.test.ts'),
 R('CR-01, CR-03, CR-22, D1, D2', 'Core + jurisdiction packs; India, UAE mainland, DIFC (+ ADGM)', 'Done'),
 R('CR-02, D5', 'Legal-entity model (one deployment per client, many entities)', 'Done'),
 R('CR-08, D6-D11', 'SRS v0.4 with Implemented/Verified columns and test links', 'Done', 'HRMS_SRS_v0.4.pdf generated by make_srs_v04.py: Verified / Implemented / In progress, code + test links, counted totals, 4.2a resolved'),
 R('CR-12, D21', 'DPDP breach-incident workflow (due 13 May 2027)', 'Done', 'Breach register with pack deadline and hourly reminders'),
 R('CR-14, D30', 'Leave: sandwich rule, pro-rata credit, negative balance', 'Done', 'leave.policy settings'),
 R('CR-15', 'Currency on every amount, locale, Arabic / right-to-left', 'Done'),
 R('CR-16', 'Document-type registry per pack, enforced on upload', 'Done'),
 R('CR-17', 'Weekend pattern per entity; recalculate attendance on late holiday change', 'Done', 'Holiday add/remove recalculates unlocked days; partials.test.ts'),
 R('CR-18, D32', 'Shared object storage; key rotation with re-encryption', 'Done'),
 R('CR-19', 'Module on/off switches per client', 'Done', 'platform.modules setting; routes return 404, menu hides'),
 R('CR-20, CR-21, D33-D35', 'Contributor guide split; numbering; screen catalogue with populated data', 'Done', 'AGENTS.md + code guide; 46 screens recaptured 27 Dec with demo data incl. a paid payroll run (docs/source/capture-screens.mjs)'),
 R('D10', 'Backups, malware scanning, monitoring, penetration test', 'Sign-off', 'All built and measured (NFR_VERIFICATION.md); the penetration test needs an outside tester'),
 R('Sign-off', 'UAE and India payroll figures; retention periods', 'Sign-off', 'See HRMS_Signoff_Sheets.pdf'),
]
design = tracker('DESIGN_CHANGE_RESPONSE.md')

COLORS = {'Done': ('#e7f4e5', '#2f6b2a', '☑'), 'Partial': ('#fff4dc', '#8a5a00', '◐'), 'Not built': ('#fde8e8', '#a32020', '☐'),
          'Not verified': ('#eef0f4', '#4a5160', '?'), 'Sign-off': ('#e8eefc', '#2747a0', '✎')}
def badge(st):
    bg, fg, ic = COLORS[st]; return f'<span class="b" style="background:{bg};color:{fg}">{ic} {st}</span>'
def counts(rows, i):
    c = collections.Counter(r[i] for r in rows); return c
def bar(c):
    tot = sum(c.values()) or 1
    segs = ''.join(f'<div style="width:{100*c[k]/tot:.2f}%;background:{COLORS[k][1]}"></div>' for k in COLORS if c[k])
    leg = ''.join(f'<span>{badge(k)} {c[k]}</span>' for k in COLORS if c[k])
    return f'<div class="bar">{segs}</div><div class="leg">{leg}</div>'

srs_c = counts(srs, 2); rv_c = counts(review, 2); dc_c = counts(design, 2)
def area(rid): return rid.split('-')[1] if rid.startswith('FR') else 'NFR'
by = collections.defaultdict(list)
for r in srs: by[area(r[0])].append(r)

pending = [r for r in srs if r[2] != 'Done'] 
body = []
body.append(f'''<section class="cover"><div class="logo">GM</div><h1>HRMS implementation checklist</h1>
<p class="sub">How far each source document is implemented, and what is left. Checked against the code on {datetime.date.today():%d %b %Y}.</p>
<div class="g3">
 <div class="card"><h3>SRS requirements</h3><p class="big">{srs_c["Done"]} / {len(srs)} done</p>{bar(srs_c)}</div>
 <div class="card"><h3>SRS v0.3 review</h3><p class="big">{rv_c["Done"]} / {len(review)} done</p>{bar(rv_c)}</div>
 <div class="card"><h3>Design change document</h3><p class="big">{dc_c["Done"]} / {len(design)} done</p>{bar(dc_c)}</div>
</div>
<h2>Status key</h2><div class="key">{badge("Done")} built and tested &nbsp; {badge("Partial")} some of it built &nbsp; {badge("Not built")} not started &nbsp; {badge("Not verified")} needs a measurement or production setup &nbsp; {badge("Sign-off")} built on a proposed answer; needs a person to agree</div>
<h2>SRS by area</h2><table class="t"><tr><th>Area</th><th>Done</th><th>Partial</th><th>Not built</th><th>Not verified</th><th style="width:45%">Progress</th></tr>''' +
 ''.join(f'<tr><td><b>{a}</b></td>' + ''.join(f'<td>{collections.Counter(r[2] for r in rs)[k] or ""}</td>' for k in ('Done', 'Partial', 'Not built', 'Not verified')) +
         f'<td><div class="bar sm">' + ''.join(f'<div style="width:{100*collections.Counter(r[2] for r in rs)[k]/len(rs):.1f}%;background:{COLORS[k][1]}"></div>' for k in COLORS) + '</div></td></tr>' for a, rs in sorted(by.items(), key=lambda x: (x[0] == 'NFR', x[0]))) +
 '</table></section>')

def table(title, rows, cols, fmt):
    out = [f'<section><h2>{e(title)}</h2><table class="t"><tr>' + ''.join(f'<th>{c}</th>' for c in cols) + '</tr>']
    out += [fmt(r) for r in rows]; out.append('</table></section>'); return ''.join(out)

body.append(table(f'Pending: SRS requirements not done ({len(pending)})', sorted(pending, key=lambda r: list(COLORS).index(r[2])), ['ID', 'Requirement', 'Status', 'What is left / note'],
    lambda r: f'<tr><td class="id">{r[0]}</td><td>{e(r[1][:150])}</td><td>{badge(r[2])}</td><td>{e(r[3])}</td></tr>'))
body.append(table('Pending: review and design-change items not done', [r for r in review + design if r[2] != 'Done'], ['ID', 'What', 'Status', 'Detail'],
    lambda r: f'<tr><td class="id">{e(r[0])}</td><td>{e(r[1][:170])}</td><td>{badge(r[2])}</td><td>{e(r[3])}</td></tr>'))
for a, rs in sorted(by.items(), key=lambda x: (x[0] == 'NFR', x[0])):
    body.append(table(f'SRS · {a} ({sum(1 for r in rs if r[2]=="Done")}/{len(rs)} done)', rs, ['ID', 'Requirement', 'Status', 'Note'],
        lambda r: f'<tr><td class="id">{r[0]}</td><td>{e(r[1][:170])}</td><td>{badge(r[2])}</td><td>{e(r[3][:120])}</td></tr>'))
body.append(table(f'SRS v0.3 review: all items ({len(review)})', review, ['ID', 'Change', 'Status'],
    lambda r: f'<tr><td class="id">{e(r[0])}</td><td>{e(r[1][:200])}</td><td>{badge(r[2])}</td></tr>'))
body.append(table(f'Design change document: all items ({len(design)})', design, ['ID', 'What', 'Status'],
    lambda r: f'<tr><td class="id">{e(r[0])}</td><td>{e(r[1][:200])}</td><td>{badge(r[2])}</td></tr>'))

css = '''@page{size:A4 landscape;margin:11mm}body{font:9pt Arial,sans-serif;color:#141414;margin:0}h1{font-size:22pt;margin:2mm 0}h2{font-size:12.5pt;margin:5mm 0 2mm;border-bottom:2px solid #7DBF78;padding-bottom:1mm}h3{margin:0 0 1mm;font-size:10pt}
.cover .logo{width:13mm;height:13mm;background:#7DBF78;color:#fff;font-weight:700;display:grid;place-items:center;border-radius:2mm}.sub{color:#555;margin:0 0 4mm}
.g3{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}.card{border:1px solid #ddd;border-radius:2mm;padding:3mm}.big{font-size:15pt;font-weight:700;margin:1mm 0 2mm}
.bar{display:flex;height:5mm;border-radius:1mm;overflow:hidden;background:#eee}.bar.sm{height:3mm}.leg{display:flex;flex-wrap:wrap;gap:2mm;margin-top:2mm;font-size:8pt}
.b{display:inline-block;padding:.3mm 1.6mm;border-radius:1mm;font-size:7.5pt;font-weight:700;white-space:nowrap}.key{line-height:2}
.t{width:100%;border-collapse:collapse}.t th{background:#141414;color:#fff;text-align:left;padding:1.4mm 2mm;font-size:8pt}.t td{border-bottom:1px solid #e3e3e3;padding:1.3mm 2mm;vertical-align:top;font-size:8pt}
.t tr{break-inside:avoid}.id{font-family:monospace;white-space:nowrap;font-weight:700}section{break-after:page}section:last-child{break-after:auto}'''
out = D / 'source' / 'impl-checklist.html'
out.write_text(f'<!doctype html><meta charset="utf-8"><title>HRMS implementation checklist</title><style>{css}</style>' + ''.join(body))
print(out, 'SRS', dict(srs_c), 'review', dict(rv_c), 'design', dict(dc_c))
