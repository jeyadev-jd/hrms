"""HRMS activity diagram (UML style) on a fixed grid -> activity.svg.

Every node has a column and a row; every line is orthogonal and routed by an explicit rule,
so alignment is exact. Each step was checked against the code (routes and services).
"""
from pathlib import Path

CW, RH, PAD = 138, 80, 40           # column pitch, row pitch, margin
AW, AH = 120, 42                    # action box
DW, DH = 48, 31                     # diamond half width / height
MINT, MINT_D, ORANGE, RED, INK, LINE = '#7DBF78', '#5FA85A', '#F6A93B', '#EF5A3C', '#111412', '#7A847D'
X = lambda c: PAD + c * CW + CW / 2
Y = lambda r: PAD + r * RH + RH / 2

NODES, EDGES = [], []
def n(i, k, c, r, l=''): NODES.append((i, k, c, r, l))
def e(a, b, l='', route='v', g=None): EDGES.append((a, b, l, route, g))

# ---------------- sign-in (centre column 14)
C = 14
n('start', 'start', C, 0); n('open', 'act', C, 1, 'Open portal'); n('fp', 'dec', C, 2, 'Forgot|password?')
n('mail', 'act', C - 1, 2, 'Email reset|link'); n('reset', 'act', C - 1, 3, 'New password|breach check')
n('signin', 'act', C, 3, 'Sign in|email + password'); n('ok', 'dec', C, 4, 'Valid?')
n('err', 'act', C + 1, 4, 'Show error|count failure'); n('lock', 'dec', C + 1, 5, '5 fails?'); n('wait', 'act', C + 1, 6, 'Locked|15 min')
n('mfa', 'dec', C, 5, '2-step|needed?'); n('setup', 'dec', C, 6, 'Set up|before?'); n('qr', 'act', C - 1, 6, 'Scan QR|set up app')
n('code', 'act', C, 7, 'Enter 6-digit|code'); n('cok', 'dec', C, 8, 'Code ok?')
n('first', 'dec', C, 9, 'First|sign-in?'); n('chpw', 'act', C + 1, 9, 'Change pw|breach check'); n('home', 'act', C, 10, 'Dashboard|menu by role')
n('sso', 'act', C + 1, 1, 'Or: Google /|Microsoft SSO')
n('fork', 'bar', C, 11, (-0.4, 29.95))
e('start', 'open'); e('open', 'sso', '', 'side'); e('sso', 'mfa', '', 'join'); e('open', 'fp'); e('fp', 'mail', 'Yes', 'side'); e('mail', 'reset'); e('reset', 'signin', '', 'h')
e('fp', 'signin', 'No'); e('signin', 'ok'); e('ok', 'err', 'No', 'side'); e('err', 'lock'); e('lock', 'wait', 'Yes')
e('lock', 'signin', 'No', 'loop', C + 1.62); e('wait', 'signin', '', 'loop', C + 1.62)
e('ok', 'mfa', 'Yes'); e('mfa', 'first', 'No', 'sideL', C - 1.62); e('mfa', 'setup', 'Yes')
e('setup', 'qr', 'No', 'side'); e('qr', 'code', '', 'join'); e('setup', 'code', 'Yes')
e('code', 'cok'); e('cok', 'code', 'No', 'loopL', C - 0.62); e('cok', 'first', 'Yes')
e('first', 'chpw', 'Yes', 'side'); e('chpw', 'home', '', 'join'); e('first', 'home', 'No'); e('home', 'fork')

LANES = []      # (label id, title, first col, last col)
R0 = 13.6       # first step row inside lanes
def lane(i, title, c0, c1, starts, at=None):
    """lane title under the main fork, then its own bar feeding each sub-flow's first step."""
    LANES.append((i, title, c0, c1))
    mid = at if at is not None else (min(starts) + max(starts)) / 2
    n(i, 'lane', mid, 12, title); e('fork', i, '', 'bar')
    if len(starts) > 1:
        n(i + 'b', 'bar', mid, 12.75, (min(starts) - 0.35, max(starts) + 0.35)); e(i, i + 'b')
        return i + 'b'
    return i
def sub(bar, first): e(bar, first, '', 'bar')
def menu(bar, vid, col, r0, items, out=None):
    """vertical split bar: each item is a separate thing the role can do."""
    n(vid, 'vbar', col, r0, (r0 - 0.3, r0 + len(items) - 0.7))
    for k, a1 in enumerate(items):
        n(f'{vid}{k}', 'act', col + 0.65, r0 + k, a1); e(vid, f'{vid}{k}', '', 'vbar')
        if out: n(f'{vid}{k}o', 'act', col + 1.65, r0 + k, out[k]); e(f'{vid}{k}', f'{vid}{k}o', '', 'h')
    e(bar, vid, '', 'barv')

# ---------------- employee
L, A, CL, SS = 0, 2.6, 5.2, 7.45
b = lane('lE', 'EMPLOYEE', L, SS + 1.65, [L, A, CL, SS])
n('lv1', 'act', L, R0, 'Apply leave'); n('lv2', 'dec', L, R0 + 1, 'Paid & bal.|enough?')
n('lv3', 'act', L + 1, R0 + 1, 'Show balance|error'); n('lv3e', 'end', L + 1, R0 + 2)
n('lv4', 'act', L, R0 + 2, 'Send for|approval'); n('lv5', 'end', L, R0 + 3)
sub(b, 'lv1'); e('lv1', 'lv2'); e('lv2', 'lv3', 'No', 'side'); e('lv3', 'lv3e'); e('lv2', 'lv4', 'Yes'); e('lv4', 'lv5')
n('at1', 'act', A, R0, 'Check in / out'); n('at2', 'dec', A, R0 + 1, 'Missed|punch?')
n('at3', 'act', A + 1, R0 + 1, 'Request|regularisation'); n('at4', 'dec', A, R0 + 2, 'Extra|hours?')
n('at5', 'act', A + 1, R0 + 2, 'Overtime /|comp-off request'); n('at6', 'act', A + 1, R0 + 3, 'Send for|approval'); n('at6e', 'end', A + 1, R0 + 4)
n('at7', 'end', A, R0 + 3)
sub(b, 'at1'); e('at1', 'at2'); e('at2', 'at3', 'Yes', 'side'); e('at3', 'at6', '', 'loop', A + 1.6); e('at2', 'at4', 'No')
e('at4', 'at5', 'Yes', 'side'); e('at5', 'at6'); e('at6', 'at6e'); e('at4', 'at7', 'No')
n('cl1', 'act', CL, R0, 'Submit claim|+ bill'); n('cl2', 'dec', CL, R0 + 1, 'Tax ID|valid?')
n('cl3', 'act', CL + 1, R0 + 1, 'Fix GSTIN /|TRN'); n('cl4', 'act', CL, R0 + 2, 'Manager|approves')
n('cl5', 'act', CL, R0 + 3, 'Finance approves|+ tax credit'); n('cl6', 'act', CL, R0 + 4, 'Paid with|next salary'); n('cl7', 'end', CL, R0 + 5)
sub(b, 'cl1'); e('cl1', 'cl2'); e('cl2', 'cl3', 'No', 'side'); e('cl3', 'cl1', '', 'loop', CL + 1.6); e('cl2', 'cl4', 'Yes')
e('cl4', 'cl5'); e('cl5', 'cl6'); e('cl6', 'cl7')
menu(b, 'ss', SS, R0, ['View payslip|download PDF', 'Submit tax|declaration', 'Request profile|change', 'Read policy|acknowledge', 'Privacy: consent|/ my data', 'Ask for|erasure', 'Resign|last day', 'Encash|leave', 'Language|EN / Arabic'],
     ['Only finalised|runs', 'Payroll|approves', 'HR|approves', 'Saved +|audit', 'Data file|ready', 'HR|decides', 'Manager, then|HR approve', 'HR|approves', 'Right-to-left|on reload'])

# ---------------- manager
M = 11.6
b = lane('lM', 'MANAGER', M - 1, M + 2.6, [M, M + 2.6])
n('m1', 'act', M, R0, 'Open approvals'); n('m2', 'act', M, R0 + 1, 'Review request'); n('m3', 'dec', M, R0 + 2, 'Approve?')
n('m4', 'act', M - 1, R0 + 2, 'Reject|with reason'); n('m5', 'dec', M, R0 + 3, 'Next|level?'); n('m6', 'act', M + 1, R0 + 3, 'Pass to next|approver')
n('m7', 'act', M, R0 + 4, 'Apply change|+ audit'); n('m8', 'act', M, R0 + 5, 'Email employee|(worker)'); n('me', 'end', M, R0 + 6)
sub(b, 'm1'); e('m1', 'm2'); e('m2', 'm3'); e('m3', 'm4', 'No', 'side'); e('m4', 'm8', '', 'join'); e('m3', 'm5', 'Yes')
e('m5', 'm6', 'Yes', 'side'); e('m6', 'm2', '', 'loop', M + 1.6); e('m5', 'm7', 'No'); e('m7', 'm8'); e('m8', 'me')
P = M + 2.6
n('pb1', 'act', P, R0, 'Probation due|reminder'); n('pb2', 'act', P, R0 + 1, 'Propose confirm /|extend / end')
n('pb3', 'act', P, R0 + 2, 'HR approves'); n('pb4', 'end', P, R0 + 3)
sub(b, 'pb1'); e('pb1', 'pb2'); e('pb2', 'pb3'); e('pb3', 'pb4')
menu(b, 'mg', P - 0.65, R0 + 4.4, ['Delegate|approvals', 'Delegate|acts for me', 'Goals +|reviews', 'Interview|feedback'])

# ---------------- HR admin
H, I, XS, HV = 15.6, 18.2, 20.8, 21.6
b = lane('lH', 'HR ADMIN', H, HV + 0.65, [H, I, XS, HV])
n('h1', 'act', H, R0, 'Add employee'); n('h2', 'act', H, R0 + 1, 'Set salary|structure'); n('h3', 'act', H, R0 + 2, 'Upload|document')
n('h4', 'dec', H, R0 + 3, 'Type ok +|virus-free?'); n('h5', 'act', H + 1, R0 + 3, 'Reject|upload'); n('h6', 'act', H, R0 + 4, 'Store file|signed link')
n('h7', 'act', H, R0 + 5, 'Generate|letter PDF'); n('he', 'end', H, R0 + 6)
sub(b, 'h1'); e('h1', 'h2'); e('h2', 'h3'); e('h3', 'h4'); e('h4', 'h5', 'No', 'side'); e('h5', 'h3', '', 'loop', H + 1.6)
e('h4', 'h6', 'Yes'); e('h6', 'h7'); e('h7', 'he')
n('i1', 'act', I, R0, 'Upload Excel|import'); n('i2', 'act', I, R0 + 1, 'Dry run'); n('i3', 'dec', I, R0 + 2, 'Row|errors?')
n('i4', 'act', I + 1, R0 + 2, 'Fix rows'); n('i5', 'act', I, R0 + 3, 'Commit'); n('ie', 'end', I, R0 + 4)
sub(b, 'i1'); e('i1', 'i2'); e('i2', 'i3'); e('i3', 'i4', 'Yes', 'side'); e('i4', 'i1', '', 'loop', I + 1.6); e('i3', 'i5', 'No'); e('i5', 'ie')
n('x1', 'act', XS, R0, 'Record|separation'); n('x2', 'act', XS, R0 + 1, 'Off-cycle run|final settlement'); n('x3', 'act', XS, R0 + 2, 'Encash|unused leave')
n('x4', 'end', XS, R0 + 3)
sub(b, 'x1'); e('x1', 'x2'); e('x2', 'x3'); e('x3', 'x4')
menu(b, 'hr', HV, R0 + 4.2, ['Review|anomalies', 'Decide profile|changes', 'Decide erasure|(8-year rule)', 'Reports +|Excel / PDF', 'Document expiry|reminders', 'Recruitment|offer → hire', 'Assets +|training'])

# ---------------- payroll
Q = 23.8
b = lane('lP', 'PAYROLL', Q, Q + 3.25, [Q, Q + 2.6])
n('p1', 'act', Q, R0, 'Create run|entity + month'); n('p2', 'act', Q, R0 + 1, 'Process|lock attendance')
n('p3', 'act', Q, R0 + 2, 'Pack calculators|PF ESI TDS / WPS'); n('p4', 'dec', Q, R0 + 3, 'Changes|needed?')
n('p5', 'act', Q + 1, R0 + 3, 'Override|LOP days'); n('p6', 'act', Q, R0 + 4, 'Finalise'); n('p7', 'dec', Q, R0 + 5, 'Same|officer?')
n('p7s', 'dec', Q + 1, R0 + 5, 'Strict|mode?'); n('p8', 'act', Q + 1, R0 + 6, 'Blocked: other|officer finalises'); n('p8e', 'end', Q + 1, R0 + 7)
n('p8r', 'act', Q + 2, R0 + 5, 'Allow with|reason')
n('p9', 'act', Q, R0 + 8, 'Lock run|+ payslips'); n('p10', 'act', Q, R0 + 9, 'Bank / PF /|WPS files'); n('p11', 'act', Q, R0 + 10, 'Mark paid')
n('pe', 'end', Q, R0 + 11)
sub(b, 'p1'); e('p1', 'p2'); e('p2', 'p3'); e('p3', 'p4'); e('p4', 'p5', 'Yes', 'side'); e('p5', 'p2', '', 'loop', Q + 1.6)
e('p4', 'p6', 'No'); e('p6', 'p7'); e('p7', 'p7s', 'Yes', 'side'); e('p7s', 'p8', 'Yes'); e('p8', 'p8e')
e('p7s', 'p8r', 'No', 'side'); e('p8r', 'p9', '', 'join'); e('p7', 'p9', 'No'); e('p9', 'p10'); e('p10', 'p11'); e('p11', 'pe')
menu(b, 'pv', Q + 2.6, R0, ['Revise salary', 'Arrears for|back-dated rise', 'Adjustments|bonus / recovery', 'Approve tax|declarations', 'Off-cycle run|settlement', 'Salary formulas|+ preview'])

# ---------------- super admin
S = 28.6
b = lane('lA', 'SUPER ADMIN', S, S + 1.6, [S], at=S)
n('a1', 'act', S, R0, 'Add legal entity'); n('a2', 'act', S, R0 + 1, 'Country pack|IN AE DIFC ADGM'); n('a2b', 'act', S, R0 + 2, 'Statutory rates')
n('a2c', 'act', S, R0 + 3, 'Approval flows'); n('a3', 'act', S, R0 + 4, 'Roles +|settings'); n('a4', 'dec', S, R0 + 5, 'Valid|value?')
n('a5', 'act', S + 1, R0 + 5, 'Show|field error'); n('a6', 'act', S, R0 + 6, 'Save + audit|row'); n('a7', 'act', S, R0 + 7, 'Read audit log')
n('ae', 'end', S, R0 + 8)
e(b, 'a1'); e('a1', 'a2'); e('a2', 'a2b'); e('a2b', 'a2c'); e('a2c', 'a3'); e('a3', 'a4'); e('a4', 'a5', 'No', 'side')
e('a5', 'a3', '', 'loop', S + 1.6); e('a4', 'a6', 'Yes'); e('a6', 'a7'); e('a7', 'ae')

# ================= drawing
N = {x[0]: x for x in NODES}
def box(i):
    k = N[i][1]
    return {'act': (AW / 2, AH / 2), 'dec': (DW, DH), 'start': (13, 13), 'end': (14, 14), 'lane': (AW * 0.75, 14), 'bar': (0, 4), 'vbar': (4, 0)}[k]

def text(x, y, s, size=11.5, color=INK, weight='400', anchor='middle'):
    lines = s.split('|'); y0 = y - (len(lines) - 1) * (size + 2) / 2 + size * 0.36
    return ''.join(f'<text x="{x:.1f}" y="{y0 + j * (size + 2):.1f}" font-size="{size}" font-weight="{weight}" fill="{color}" text-anchor="{anchor}">{t.replace("&", "&amp;").replace("<", "&lt;")}</text>' for j, t in enumerate(lines))

paths, tags = [], []
def path(pts, arrow=True):
    d = 'M' + ' L'.join(f'{x:.1f},{y:.1f}' for x, y in pts)
    paths.append(f'<path d="{d}" fill="none" stroke="{LINE}" stroke-width="1.4"{" marker-end=\"url(#ah)\"" if arrow else ""}/>')
def tag(x, y, l, anchor='start'):
    c = '#2f6b2c' if l == 'Yes' else '#b42318'; w = 26 if l == 'Yes' else 22; bx = x if anchor == 'start' else x - w
    tags.append(f'<rect x="{bx:.1f}" y="{y - 8:.1f}" width="{w}" height="15" rx="7.5" fill="#fff" stroke="{c}"/>' + text(bx + w / 2, y, l, 9.5, c, '700'))

for a, b_, l, r, g in EDGES:
    ax, ay, bx, by = X(N[a][2]), Y(N[a][3]), X(N[b_][2]), Y(N[b_][3])
    (aw, ah), (bw, bh) = box(a), box(b_)
    if r == 'bar':     path([(bx, ay + 4), (bx, by - bh - 2)])
    elif r == 'barv':  path([(bx, ay + 4), (bx, Y(N[b_][4][0]) - 2)])
    elif r == 'vbar':  path([(ax + 4, by), (bx - bw - 2, by)])
    elif r == 'h':     path([(ax + aw, ay), (bx - bw - 2, by)] if bx > ax else [(ax - aw, ay), (bx + bw + 2, by)])
    elif r == 'v':
        if ax == bx: path([(ax, ay + ah), (bx, by - bh - 2)])
        else: my = (ay + ah + by - bh) / 2; path([(ax, ay + ah), (ax, my), (bx, my), (bx, by - bh - 2)])
        if l: tag(ax + 6, ay + ah + 11, l)
    elif r == 'side':
        if ay == by and bx < ax: sx = ax - aw; path([(sx, ay), (bx + bw + 2, by)]); tag(sx - 8, ay - 12, l, 'end')
        elif ay == by: sx = ax + aw; path([(sx, ay), (bx - bw - 2, by)]); tag(sx + 8, ay - 12, l)
        else: sx = ax + aw; path([(sx, ay), (bx, ay), (bx, by - bh - 2)]); tag(sx + 8, ay - 12, l)
    elif r == 'sideL':
        sx = ax - aw; gx = X(g); path([(sx, ay), (gx, ay), (gx, by), (bx - bw - 2, by)]); tag(sx - 8, ay - 12, l, 'end')
    elif r in ('loop', 'loopL'):
        s = 1 if r == 'loop' else -1; gx = X(g)
        path([(ax + s * aw, ay), (gx, ay), (gx, by), (bx + s * (bw + 2), by)])
        if l: tag(ax + s * aw + s * 8, ay - 12, l, 'start' if s > 0 else 'end')
    elif r == 'join':
        path([(ax, ay + ah), (ax, by), (bx + (bw + 2) * (1 if ax > bx else -1), by)])

import json
REG = [{'title': 'Sign-in', 'x': X(C - 1.75) - CW / 2, 'y': PAD, 'w': X(C + 1.75) - X(C - 1.75) + CW, 'h': Y(10.6) - PAD}]
bg = []
for i, t, c0, c1 in LANES:
    rows = [x[3] for x in NODES if c0 - 0.1 <= x[2] <= c1 + 0.1 and x[3] >= 12]
    x0 = X(c0) - CW / 2 + 4; w = X(c1) + CW / 2 - 4 - x0
    bh = Y(max(rows)) - Y(12) + 58
    bg.append(f'<rect x="{x0}" y="{Y(12) - 26}" width="{w}" height="{bh}" rx="12" fill="#F4F8F4" stroke="#E3EAE3"/>')
    REG.append({'title': t.title(), 'x': x0 - 14, 'y': Y(12) - 40, 'w': w + 28, 'h': bh + 28})

shapes = []
for i, k, c, r, l in NODES:
    x, y = X(c), Y(r)
    if k == 'start': shapes.append(f'<circle cx="{x}" cy="{y}" r="13" fill="{RED}"/>')
    elif k == 'end': shapes.append(f'<circle cx="{x}" cy="{y}" r="14" fill="#fff" stroke="{RED}" stroke-width="2"/><circle cx="{x}" cy="{y}" r="9" fill="{RED}"/>')
    elif k == 'act': shapes.append(f'<rect x="{x - AW / 2}" y="{y - AH / 2}" width="{AW}" height="{AH}" rx="21" fill="{MINT}" stroke="{MINT_D}"/>' + text(x, y, l))
    elif k == 'dec': shapes.append(f'<path d="M{x},{y - DH} L{x + DW},{y} L{x},{y + DH} L{x - DW},{y} Z" fill="{ORANGE}" stroke="#E2922A"/>' + text(x, y, l, 10, '#3b2a00', '600'))
    elif k == 'bar': shapes.append(f'<rect x="{X(l[0])}" y="{y - 4}" width="{X(l[1]) - X(l[0])}" height="8" rx="2" fill="{INK}"/>')
    elif k == 'vbar': shapes.append(f'<rect x="{x - 4}" y="{Y(l[0])}" width="8" height="{Y(l[1]) - Y(l[0])}" rx="2" fill="{INK}"/>')
    elif k == 'lane': shapes.append(f'<rect x="{x - AW * 0.75}" y="{y - 14}" width="{AW * 1.5}" height="28" rx="6" fill="{INK}"/>' + text(x, y, l, 12, '#fff', '700'))

leg = [f'<rect x="{PAD}" y="{PAD}" width="360" height="176" rx="10" fill="#fff" stroke="#E3EAE3"/>', text(PAD + 16, PAD + 24, 'Legend', 13, INK, '700', 'start')]
for j, (k, t) in enumerate([('start', 'Start'), ('act', 'Step the user or system does'), ('dec', 'Decision with Yes / No branch'),
                             ('bar', 'Split: each branch is separate'), ('end', 'End of that flow'), ('loop', 'Line going back = try again')]):
    x, y = PAD + 36, PAD + 50 + j * 21
    if k == 'start': leg.append(f'<circle cx="{x}" cy="{y}" r="7" fill="{RED}"/>')
    if k == 'end': leg.append(f'<circle cx="{x}" cy="{y}" r="8" fill="#fff" stroke="{RED}" stroke-width="1.6"/><circle cx="{x}" cy="{y}" r="5" fill="{RED}"/>')
    if k == 'act': leg.append(f'<rect x="{x - 16}" y="{y - 8}" width="32" height="16" rx="8" fill="{MINT}" stroke="{MINT_D}"/>')
    if k == 'dec': leg.append(f'<path d="M{x},{y - 9} L{x + 13},{y} L{x},{y + 9} L{x - 13},{y} Z" fill="{ORANGE}"/>')
    if k == 'bar': leg.append(f'<rect x="{x - 16}" y="{y - 3}" width="32" height="6" fill="{INK}"/>')
    if k == 'loop': leg.append(f'<path d="M{x - 14},{y + 6} L{x + 12},{y + 6} L{x + 12},{y - 6} L{x - 10},{y - 6}" fill="none" stroke="{LINE}" stroke-width="1.4" marker-end="url(#ah)"/>')
    leg.append(text(x + 28, y, t, 11.5, '#3d4440', '400', 'start'))

maxr = max(x[3] for x in NODES)
W = PAD * 2 + 31.4 * CW; H = PAD * 2 + (maxr + 1.4) * RH
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" font-family="Arial, Helvetica, sans-serif">
<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 Z" fill="{LINE}"/></marker></defs>
<rect width="{W:.0f}" height="{H:.0f}" fill="#fff"/>
{''.join(bg)}{''.join(leg)}{''.join(paths)}{''.join(shapes)}{''.join(tags)}
</svg>'''
(Path(__file__).parent / 'activity.svg').write_text(svg)
(Path(__file__).parent / 'activity.json').write_text(json.dumps([{k: (round(v) if k != 'title' else v) for k, v in r.items()} for r in REG]))
print('activity.svg written', round(W), 'x', round(H), len(NODES), 'nodes', len(EDGES), 'lines')
