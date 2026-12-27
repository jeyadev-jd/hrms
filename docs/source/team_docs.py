"""HR team pack: user guide + quick cards (HTML -> PDF via Chrome) and two PPTX decks.
Run: python3 docs/source/team_docs.py  (then print the two HTML files to PDF)."""
import base64, html
from pathlib import Path
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import PP_ALIGN

ROOT = Path('/home/jeyadev/hrms/docs/team'); SH = ROOT / 'shots'
LOGO = Path('/home/jeyadev/hrms/hrms-frontend/public/brand/gm-logo.png')
BLUE, NAVY, GREEN, INK, MUTED = '#2164ab', '#0f1e33', '#5aa347', '#1f2937', '#6b7280'

def img(name):
    return 'data:image/png;base64,' + base64.b64encode((SH / name).read_bytes()).decode()

# ---- content -------------------------------------------------------------
# role -> (title, who, [ (task, shot, [steps]) ])
ROLES = [
 ('employee', 'Employee', 'Everyone with a login', [
  ('Sign in', 'login.png', ['Open the HRMS link and enter your work email and password.', 'First time: you must set a new password.', 'Forgot it? Click “Forgot password?” and use the email link (valid 30 min).']),
  ('Dashboard', 'employee-dashboard.png', ['Check in and check out from the top card.', 'See leave balance and anything waiting for you.']),
  ('Attendance', 'employee-attendance.png', ['Calendar shows each day: present, half day, leave, holiday.', 'Missed a punch? Pick the day and send a regularisation request.', 'Overtime and comp-off claims are on the same page.']),
  ('Apply for leave', 'employee-leave.png', ['Click “Apply for leave”, pick type and dates, add a reason.', 'Your manager approves; you get an email.', 'Cancel a pending request from “My requests”.']),
  ('Payslips', 'employee-payslips.png', ['Pick the month; download the PDF.', 'Tax statement (Form 16 / Form 130) is on the same page.']),
  ('Expense claims', 'employee-reimbursements.png', ['“New claim”: category, amount, upload the bill.', 'For GST bills enter the GST lines as printed.', 'Manager, then Finance approve; paid with next salary.']),
  ('Tax declaration', 'employee-tax-declaration.png', ['Choose old or new regime.', 'Enter investments and upload proofs before the cut-off.']),
  ('My requests', 'employee-my-requests.png', ['Every request you sent, in one list, with its status.']),
  ('Profile', 'employee-profile.png', ['View your details, documents, assets and training.', 'Bank or address change: send a change request; HR approves.', 'Resign from here; it goes to your manager then HR.']),
 ]),
 ('manager', 'Manager', 'People with a team', [
  ('Dashboard', 'manager-dashboard.png', ['Team present today, on leave, and pending approvals.']),
  ('Approvals', 'manager-approvals.png', ['Approve or reject leave, claims, regularisations, overtime.', 'Add a comment when rejecting.', 'Away? Use “Delegate my approvals” to hand over for set dates.']),
  ('Team attendance', 'manager-team-attendance.png', ['Daily view of your team; filter by status.']),
  ('Performance', 'manager-performance.png', ['Set goals, then review each team member at cycle end.']),
  ('Reports', 'manager-reports.png', ['Headcount, attendance and leave for your team; export to Excel or PDF.']),
 ]),
 ('hr', 'HR Admin', 'HR team', [
  ('Dashboard', 'hr-dashboard.png', ['Company-wide counts and everything waiting for HR.']),
  ('Employees', 'hr-employees.png', ['Search, filter, “Add employee”.', 'Open a person for job, salary, documents, letters and history.']),
  ('Employee record', 'hr-employee-detail.png', ['Tabs: overview, salary, payslips, leave, documents, history.', 'ID numbers are masked; only allowed roles see them.']),
  ('HR requests', 'hr-hr-requests.png', ['Approve profile changes, resignations and document checks.']),
  ('Organisation', 'hr-org.png', ['Departments, designations, locations.', 'Org chart shows who reports to whom.']),
  ('Leave', 'hr-leave.png', ['Adjust balances, run year-end carry-forward, view the ledger.']),
  ('Attendance', 'hr-attendance.png', ['Correct a day, import punches, lock the month before payroll.']),
  ('Recruitment', 'hr-recruitment.png', ['Openings, candidates, interviews, offers; hire creates the employee.']),
  ('Assets & training', 'hr-assets.png', ['Issue and take back laptops and cards; plan training and track completion.']),
  ('Announcements', 'hr-announcements.png', ['Post news and policies; see who acknowledged.']),
  ('Imports', 'hr-imports.png', ['Download the template, fill, upload.', 'Always run the dry run first; it shows errors before saving.']),
  ('Anomalies', 'hr-anomalies.png', ['Flags odd attendance (e.g. missing punches). Flags never change pay by themselves.']),
  ('Privacy', 'hr-privacy.png', ['Consent records, data downloads, erasure requests, breach register.']),
  ('Setup', 'hr-config-leave-types.png', ['Configuration: leave types, shifts and holidays, approval flows, letter templates.']),
 ]),
 ('payroll', 'Payroll Officer', 'Payroll and finance', [
  ('Payroll runs', 'payroll-payroll.png', ['“New run” for the month; system pulls attendance and leave.', 'Review, fix loss-of-pay if needed, then submit.', 'A second person finalises (maker-checker). Finalised runs are locked.']),
  ('Run detail', 'payroll-run-detail.png', ['Totals, every payslip, and bank / PF / ESI / PT / TDS files.', 'Corrections go to the next run as adjustments.']),
  ('Claims', 'payroll-reimbursements.png', ['Finance approval owns the GST credit flag.', 'GST summary shows claimable input tax.']),
  ('Salary components', 'payroll-config-components.png', ['Fixed amounts, % of basic, or formulas like min(round(BASIC*0.4),20000).', 'Preview any CTC before saving.']),
  ('Statutory rates', 'payroll-config-statutory.png', ['PF, ESI, PT, LWF and tax tables by effective date. Change only after finance sign-off.']),
  ('Exports', 'payroll-exports.png', ['Big reports build in the background; download here for 7 days.']),
 ]),
 ('admin', 'Super Admin', 'System owners', [
  ('Roles', 'admin-config-roles.png', ['Who can do what, per screen and scope (own, team, all).', 'Roles that see salaries must use 2-step sign-in.']),
  ('Settings', 'admin-config-settings.png', ['Company options: payable days, password rules, attendance ratios.']),
  ('Entities', 'admin-config-entities.png', ['Legal entities and their country pack (India, UAE, DIFC, ADGM).']),
  ('Audit log', 'admin-audit.png', ['Every change: who, what, when. It cannot be edited or deleted.']),
  ('System health', 'admin-system.png', ['Database, worker, storage, virus scan, backups at a glance.']),
 ]),
]

CARDS = {  # role -> top tasks (task, where)
 'employee': [('Check in / out', 'Dashboard'), ('Apply leave', 'Leave › Apply for leave'), ('Fix a missed punch', 'Attendance › pick day'), ('Download payslip', 'Payslips'), ('Claim expense', 'Claims › New claim'), ('Tax proofs', 'Tax declaration'), ('Change bank/address', 'Profile › Change request'), ('Track requests', 'My requests'), ('Reset password', 'Sign-in › Forgot password')],
 'manager': [('Approve / reject', 'Approvals'), ('Hand over approvals', 'Approvals › Delegate'), ('Who is in today', 'Team attendance'), ('Goals & reviews', 'Performance'), ('Team reports', 'Reports › Export'), ('My own leave/pay', 'Same as employee')],
 'hr': [('Add employee', 'Employees › Add'), ('Bulk load', 'Imports › dry run first'), ('Approve changes', 'HR requests'), ('Lock attendance', 'Attendance › Lock month'), ('Adjust leave', 'Leave › Adjust'), ('Year-end carry-forward', 'Leave › Year end'), ('Hire a candidate', 'Recruitment › Offer › Hire'), ('Issue asset', 'Assets'), ('Post policy', 'Announcements'), ('Letters', 'Employee › Letters')],
 'payroll': [('Start run', 'Payroll › New run'), ('Fix LOP', 'Run › Loss of pay'), ('Submit for check', 'Run › Submit'), ('Finalise (2nd person)', 'Run › Finalise'), ('Bank/PF/ESI files', 'Run › Files'), ('Bonus / recovery', 'Payroll › Adjustments'), ('Final settlement', 'Off-cycle run'), ('Edit components', 'Configuration › Salary components')],
 'admin': [('Create role', 'Configuration › Roles'), ('Company settings', 'Configuration › Settings'), ('Add entity', 'Configuration › Entities'), ('Who changed what', 'Audit log'), ('Health check', 'System health'), ('Turn module on/off', 'Settings › Modules')],
}
RULES = {'employee': 'Never share your password. Payslips and IDs are private.',
         'manager': 'Approve on time: requests wait on you. Reject with a reason.',
         'hr': 'Dry-run every import. Lock attendance before payroll.',
         'payroll': 'Two people per run: one prepares, another finalises.',
         'admin': 'Salary-access roles need 2-step sign-in. Audit log is permanent.'}

CSS = f"""
@page {{ size: A4; margin: 14mm 14mm 16mm; }}
* {{ box-sizing: border-box; }} body {{ font-family: Inter, 'Segoe UI', Arial, sans-serif; color: {INK}; font-size: 10.5pt; margin: 0; }}
h1 {{ font-size: 26pt; margin: 0 0 4mm; color: {NAVY}; }} h2 {{ font-size: 17pt; color: {NAVY}; margin: 0 0 1mm; }}
h3 {{ font-size: 12pt; margin: 0 0 2mm; color: {BLUE}; }}
.page {{ page-break-after: always; }} .muted {{ color: {MUTED}; }}
.cover {{ height: 265mm; display: flex; flex-direction: column; justify-content: space-between; }}
.cover .band {{ background: {NAVY}; color: white; padding: 14mm; border-radius: 4mm; }}
.cover .band h1 {{ color: white; font-size: 32pt; }} .bar {{ height: 2mm; width: 40mm; background: {GREEN}; margin: 4mm 0; }}
.role {{ background: {BLUE}; color: white; padding: 6mm 8mm; border-radius: 3mm; margin-bottom: 5mm; }}
.role h2 {{ color: white; }} .task {{ display: grid; grid-template-columns: 105mm 1fr; gap: 6mm; margin-bottom: 6mm; break-inside: avoid; }}
.task img {{ width: 100%; border: 1px solid #d1d5db; border-radius: 2mm; }}
ol {{ margin: 0; padding-left: 5mm; }} li {{ margin-bottom: 1.5mm; }}
table {{ border-collapse: collapse; width: 100%; }} td, th {{ border-bottom: 1px solid #e5e7eb; padding: 2mm; text-align: left; vertical-align: top; }}
th {{ color: {MUTED}; font-weight: 600; font-size: 9pt; }}
.tip {{ border-left: 1.2mm solid {GREEN}; background: #f0f7ee; padding: 3mm 4mm; margin: 3mm 0; }}
"""

def guide():
    e = html.escape
    out = [f"<!doctype html><html><head><meta charset=utf-8><title>HRMS User Guide</title><style>{CSS}</style></head><body>"]
    logo = 'data:image/png;base64,' + base64.b64encode(LOGO.read_bytes()).decode()
    out.append(f"""<div class='page cover'><div><img src='{logo}' style='height:22mm'></div>
<div class='band'><h1>HRMS User Guide</h1><div class='bar'></div><p style='font-size:13pt;margin:0'>Step-by-step for employees, managers, HR, payroll and admins.</p></div>
<table><tr><th>Section</th><th>For</th></tr>{''.join(f"<tr><td>{i+1}. {t}</td><td class=muted>{w}</td></tr>" for i,(k,t,w,_) in enumerate(ROLES))}
<tr><td>6. Help &amp; good practice</td><td class=muted>Everyone</td></tr></table>
<p class=muted>Screens shown with demo data. Version: December 2026.</p></div>""")
    out.append(f"""<div class='page'><h2>Before you start</h2><div class='bar'></div>
<table><tr><th>Topic</th><th>What to know</th></tr>
<tr><td>Login</td><td>Work email + password. HR, payroll and admin roles also need a 6-digit code from an authenticator app.</td></tr>
<tr><td>Password</td><td>At least 10 characters (HR can set more). Common or leaked passwords are refused. Locked after repeated wrong tries.</td></tr>
<tr><td>Session</td><td>Signs you out after inactivity. Sign out on shared computers.</td></tr>
<tr><td>Language</td><td>English or Arabic: switch from the user menu.</td></tr>
<tr><td>Approvals</td><td>Requests move through set steps (e.g. Manager → HR). You get an email at each step.</td></tr>
<tr><td>What you see</td><td>Menus show only what your role allows. Missing a screen? Ask HR.</td></tr></table>
<div class=tip>Status colours: <b>green</b> approved, <b>amber</b> pending, <b>red</b> rejected or overdue.</div></div>""")
    for i, (k, title, who, tasks) in enumerate(ROLES):
        out.append(f"<div class='page'><div class='role'><h2>{i+1}. {e(title)}</h2><div>{e(who)}</div></div>")
        for t, shot, steps in tasks:
            out.append(f"<div class='task'><img src='{img(shot)}'><div><h3>{e(t)}</h3><ol>{''.join(f'<li>{e(s)}</li>' for s in steps)}</ol></div></div>")
        out.append("</div>")
    out.append(f"""<div class='page'><h2>6. Help &amp; good practice</h2><div class='bar'></div>
<table><tr><th>Problem</th><th>Do this</th></tr>
<tr><td>Can't sign in</td><td>Use “Forgot password?”. Still locked: ask HR to unlock.</td></tr>
<tr><td>Lost authenticator phone</td><td>Ask the Super Admin to reset 2-step sign-in.</td></tr>
<tr><td>Wrong attendance</td><td>Send a regularisation before the month is locked.</td></tr>
<tr><td>Wrong payslip</td><td>Tell payroll; fixes come as an adjustment in the next run.</td></tr>
<tr><td>Request stuck</td><td>Check “My requests” for who holds it.</td></tr>
<tr><td>Data privacy</td><td>Profile › Privacy: download your data or ask for erasure.</td></tr></table>
<div class=tip>Never share passwords or codes. HR will never ask for them.</div></div></body></html>""")
    (ROOT / 'user-guide.html').write_text(''.join(out))

def cards():
    e = html.escape
    css = CSS.replace('size: A4;', 'size: A4 landscape;') + f""".card {{ display: grid; grid-template-columns: 1fr 120mm; gap: 8mm; }}
.big td {{ font-size: 12pt; padding: 2.6mm 2mm; }} .big td:first-child {{ font-weight: 600; width: 55%; }}"""
    out = [f"<!doctype html><html><head><meta charset=utf-8><title>HRMS Quick Reference</title><style>{css}</style></head><body>"]
    for k, title, who, tasks in ROLES:
        shot = tasks[0][1] if k != 'employee' else 'employee-dashboard.png'
        out.append(f"""<div class='page'><div class='role'><h2>{e(title)} · quick reference</h2><div>{e(who)}</div></div><div class='card'>
<div><table class='big'><tr><th>I want to…</th><th>Go to</th></tr>{''.join(f'<tr><td>{e(a)}</td><td>{e(b)}</td></tr>' for a,b in CARDS[k])}</table>
<div class=tip><b>Rule:</b> {e(RULES[k])}</div></div><div><img src='{img(shot)}' style='width:100%;border:1px solid #d1d5db;border-radius:2mm'></div></div></div>""")
    out.append('</body></html>'); (ROOT / 'quick-cards.html').write_text(''.join(out))

# ---- PPTX ----------------------------------------------------------------
def rgb(h): return RGBColor.from_string(h.lstrip('#'))
W, H = Inches(13.333), Inches(7.5)

def deck():
    p = Presentation(); p.slide_width, p.slide_height = W, H; return p

def box(s, x, y, w, h, fill=None, line=None):
    sh = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y, w, h)
    if fill: sh.fill.solid(); sh.fill.fore_color.rgb = rgb(fill)
    else: sh.fill.background()
    if line: sh.line.color.rgb = rgb(line)
    else: sh.line.fill.background()
    sh.shadow.inherit = False; return sh

def text(s, x, y, w, h, t, size=18, color=INK, bold=False, align=None):
    tb = s.shapes.add_textbox(x, y, w, h); tf = tb.text_frame; tf.word_wrap = True
    for i, line in enumerate(t.split('\n')):
        para = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        para.text = line; para.font.size = Pt(size); para.font.color.rgb = rgb(color); para.font.bold = bold; para.font.name = 'Calibri'
        if align: para.alignment = align
        para.space_after = Pt(6)
    return tb

def base(p, title, sub=None):
    s = p.slides.add_slide(p.slide_layouts[6])
    box(s, 0, 0, W, Inches(0.12), BLUE); box(s, 0, Inches(0.12), Inches(2), Inches(0.05), GREEN)
    text(s, Inches(0.6), Inches(0.35), Inches(10.5), Inches(0.8), title, 30, NAVY, True)
    if sub: text(s, Inches(0.6), Inches(1.05), Inches(11), Inches(0.5), sub, 15, MUTED)
    s.shapes.add_picture(str(LOGO), W - Inches(1.5), Inches(0.35), height=Inches(0.6))
    return s

def cover(p, title, sub):
    s = p.slides.add_slide(p.slide_layouts[6]); box(s, 0, 0, W, H, NAVY)
    box(s, Inches(0.8), Inches(3.55), Inches(2.2), Inches(0.08), GREEN)
    s.shapes.add_picture(str(LOGO), Inches(0.8), Inches(0.8), height=Inches(1.3))
    text(s, Inches(0.8), Inches(2.4), Inches(11), Inches(1.2), title, 44, '#ffffff', True)
    text(s, Inches(0.8), Inches(3.8), Inches(11), Inches(1), sub, 20, '#cbd5e1')

def shot_slide(p, title, sub, shot, bullets):
    s = base(p, title, sub)
    pic = s.shapes.add_picture(str(SH / shot), Inches(0.6), Inches(1.7), width=Inches(8.2))
    pic.line.color.rgb = rgb('#d1d5db')
    text(s, Inches(9.1), Inches(1.8), Inches(3.8), Inches(5), '\n'.join('• ' + b for b in bullets), 16)

def cards_slide(s, items, y=Inches(1.8), cols=3, color=BLUE):
    w = (W - Inches(1.2) - Inches(0.3) * (cols - 1)) / cols
    for i, (h, b) in enumerate(items):
        x = Inches(0.6) + (w + Inches(0.3)) * (i % cols); yy = y + Inches(1.75) * (i // cols)
        box(s, x, yy, w, Inches(1.55), '#f8fafc', '#e2e8f0'); box(s, x, yy, Inches(0.08), Inches(1.55), color)
        text(s, x + Inches(0.25), yy + Inches(0.12), w - Inches(0.4), Inches(0.5), h, 18, NAVY, True)
        text(s, x + Inches(0.25), yy + Inches(0.6), w - Inches(0.4), Inches(0.9), b, 13, MUTED)

def flow(s, steps, y, color=BLUE):
    n = len(steps); w = (W - Inches(1.2) - Inches(0.35) * (n - 1)) / n
    for i, t in enumerate(steps):
        x = Inches(0.6) + (w + Inches(0.35)) * i
        b = box(s, x, y, w, Inches(0.9), color); tf = b.text_frame; tf.word_wrap = True
        tf.paragraphs[0].text = t; tf.paragraphs[0].font.size = Pt(14); tf.paragraphs[0].font.bold = True
        tf.paragraphs[0].font.color.rgb = rgb('#ffffff'); tf.paragraphs[0].alignment = PP_ALIGN.CENTER
        if i < n - 1:
            a = s.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW, x + w + Inches(0.05), y + Inches(0.3), Inches(0.25), Inches(0.3))
            a.fill.solid(); a.fill.fore_color.rgb = rgb(GREEN); a.line.fill.background()

def training():
    p = deck(); cover(p, 'HRMS training', 'How to use the new HR system · by role')
    s = base(p, 'What HRMS does', 'One place for people, time, leave and pay')
    cards_slide(s, [('People', 'Employee records, documents, letters, org chart'), ('Time', 'Check-in, attendance, shifts, overtime'), ('Leave', 'Apply, approve, balances, year end'),
                    ('Pay', 'Payroll runs, payslips, PF/ESI/PT/TDS, claims'), ('Talent', 'Recruitment, performance, training, assets'), ('Control', 'Roles, approvals, audit, privacy')])
    s = base(p, 'Who does what', 'Your menu shows only your role’s screens')
    cards_slide(s, [('Employee', 'Leave, attendance, payslips, claims, profile'), ('Manager', 'Approvals, team attendance, reviews'), ('HR Admin', 'Employees, requests, setup, imports'),
                    ('Payroll Officer', 'Runs, files, components, claims'), ('Super Admin', 'Roles, settings, entities, audit'), ('Auditor', 'Read-only, with 2-step sign-in')], color=GREEN)
    s = base(p, 'Signing in', 'Safe by default')
    flow(s, ['Email + password', '6-digit code (HR/payroll)', 'Set new password (first time)', 'Dashboard'], Inches(2.2))
    text(s, Inches(0.6), Inches(3.7), Inches(12), Inches(3), '• Passwords: 10+ characters; leaked passwords refused\n• Forgot password: email link valid 30 minutes\n• Locked after repeated wrong tries; HR can unlock\n• Switch English / Arabic from the user menu', 18)
    s = base(p, 'How a request moves', 'Leave, claims, regularisation, overtime, resignation')
    flow(s, ['Employee sends', 'Manager approves', 'HR / Finance (if set)', 'Done + email'], Inches(2.2), GREEN)
    text(s, Inches(0.6), Inches(3.7), Inches(12), Inches(3), '• Every step is emailed and recorded in the audit log\n• Managers can delegate approvals while away\n• Track everything in “My requests”', 18)
    for k, title, who, tasks in ROLES:
        for t, shot, steps in tasks[: (4 if k != 'hr' else 6)]:
            shot_slide(p, f'{title}: {t}', who, shot, steps)
    s = base(p, 'Monthly payroll cycle', 'Two people, locked results')
    flow(s, ['Lock attendance (HR)', 'New run', 'Review + fix LOP', 'Submit', 'Finalise (2nd person)', 'Files + payslips'], Inches(2.2))
    text(s, Inches(0.6), Inches(3.7), Inches(12), Inches(3), '• Finalised runs cannot be edited\n• Mistakes are fixed as adjustments in the next run\n• Final settlements use an off-cycle run', 18)
    s = base(p, 'Good habits')
    cards_slide(s, [('Never share', 'Passwords or 6-digit codes. HR never asks.'), ('Dry-run imports', 'Check errors before saving.'), ('Lock before pay', 'Attendance locked, then payroll.'),
                    ('Reason on reject', 'Helps the employee fix it.'), ('Sign out', 'On shared computers.'), ('Ask HR', 'If a screen is missing for your job.')])
    s = base(p, 'Questions?', 'User guide and quick-reference cards are shared with this deck')
    text(s, Inches(0.6), Inches(2.2), Inches(12), Inches(2), 'HRMS_User_Guide.pdf · HRMS_Quick_Reference_Cards.pdf', 22, BLUE, True)
    p.save(ROOT / 'HRMS_Training.pptx')

def rollout():
    p = deck(); cover(p, 'HRMS go-live plan', 'Where we are · what is left · what we need from you')
    s = base(p, 'Where we are', 'Checked against the code and tests, December 2026')
    cards_slide(s, [('210 / 215', 'SRS requirements done'), ('20 / 22', 'Review changes done'), ('67 / 73', 'Design changes done'),
                    ('213 tests', 'Automated tests passing'), ('4 countries', 'India, UAE, DIFC, ADGM packs'), ('EN / AR', 'English and Arabic interface')], color=GREEN)
    s = base(p, 'What is built', 'Modules ready to use')
    cards_slide(s, [('Core HR', 'Employees, org, documents, letters, privacy'), ('Time & leave', 'Attendance, shifts, overtime, leave ledger'), ('Payroll', 'Runs, statutory files, claims with GST/VAT'),
                    ('Talent', 'Recruitment, performance, training, assets'), ('Self-service', 'Payslips, tax declaration, requests'), ('Control', 'Roles, approvals, audit, system health')])
    s = base(p, 'How it is built', 'Same core for every client; country rules are add-on packs')
    for i, (t, d, c) in enumerate([('Company setup', 'Components, policies, approval chains, roles', GREEN), ('Country packs', 'India · UAE mainland · DIFC · ADGM · next country', BLUE), ('Core', 'People, attendance, leave, payroll engine, approvals, audit', NAVY)]):
        b = box(s, Inches(1.5), Inches(1.9) + Inches(1.6) * i, Inches(10.3), Inches(1.35), c)
        tf = b.text_frame; tf.paragraphs[0].text = t; tf.paragraphs[0].font.size = Pt(22); tf.paragraphs[0].font.bold = True; tf.paragraphs[0].font.color.rgb = rgb('#ffffff')
        q = tf.add_paragraph(); q.text = d; q.font.size = Pt(15); q.font.color.rgb = rgb('#e2e8f0')
    s = base(p, 'Safety built in')
    cards_slide(s, [('2-step sign-in', 'For HR, payroll, admin and salary viewers'), ('Encrypted data', 'Bank and ID numbers encrypted at rest'), ('Audit log', 'Every change recorded; cannot be edited'),
                    ('Maker-checker', 'Two people per payroll run'), ('Virus scan', 'Every upload checked'), ('Backups', 'Daily, with tested restore')], color=GREEN)
    s = base(p, 'What we need from you', 'Sign-offs only people can give: HRMS_Signoff_Sheets.pdf')
    cards_slide(s, [('Design decisions', 'D-01 to D-08 and paging rule: client + GM IT'), ('Payroll figures', 'Test cases per country: payroll professional'), ('Retention periods', 'IN 8 · AE 5 · DIFC 6 · ADGM 6 years: counsel'),
                    ('Arabic wording', 'Native speaker review'), ('Company data', 'Employees, salaries, leave balances via imports'), ('Policies', 'Leave rules, approval chains, payable days')], color='#c2410c')
    s = base(p, 'Before go-live', 'Production checklist')
    flow(s, ['Server + domain', 'Shared storage (S3)', 'Off-site backups', 'Monitoring + logs', 'Penetration test', 'Go live'], Inches(2.2))
    text(s, Inches(0.6), Inches(3.7), Inches(12), Inches(3), '• Choose a key service for encryption keys\n• Measure speed and uptime on the real server\n• Short usability test with new joiners', 18)
    s = base(p, 'Rollout steps')
    flow(s, ['1. Sign-offs', '2. Load data (dry run)', '3. Train HR + managers', '4. Parallel payroll 1 month', '5. Employees go live'], Inches(2.2), GREEN)
    text(s, Inches(0.6), Inches(3.7), Inches(12), Inches(3), '• Parallel run: old and new payroll side by side; compare every payslip\n• Go live for employees only after payroll matches\n• Keep the old system read-only for one quarter', 18)
    s = base(p, 'Decisions today')
    text(s, Inches(0.6), Inches(1.9), Inches(12), Inches(4), '1. Who signs each sign-off sheet, and by when\n2. Hosting: where the server lives (data residency)\n3. Parallel-run month\n4. Training dates for HR and managers', 22)
    p.save(ROOT / 'HRMS_Rollout_Plan.pptx')

guide(); cards(); training(); rollout(); print('ok')
