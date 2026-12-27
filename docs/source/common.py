import json, base64, html, re, collections
D = '/home/jeyadev/hrms/docs/source/'
LOGO = 'data:image/jpeg;base64,' + base64.b64encode(open('/home/jeyadev/Downloads/greenmonkey_powerhouse_logo.jpeg', 'rb').read()).decode()
e = html.escape

CSS = """
@page { size: A4 landscape; margin: 14mm 14mm 14mm 14mm; }
* { box-sizing: border-box; }
body { font-family: 'Manrope','Inter','Helvetica Neue',Arial,sans-serif; color:#111412; margin:0; font-size:11pt; line-height:1.45; }
.page { page-break-after: always; position: relative; height: 180mm; overflow: hidden; }
.page:last-child { page-break-after: auto; }
.k { color:#4E944A; font-weight:800; font-size:9pt; letter-spacing:.08em; text-transform:uppercase; margin:0 0 2mm; }
h1 { font-size:24pt; margin:0 0 3mm; letter-spacing:-.01em; }
h2 { font-size:13pt; margin:6mm 0 2mm; }
.lead { color:#5B635E; font-size:12pt; margin:0 0 6mm; max-width:230mm; }
.mut { color:#5B635E; }
.logo { position:absolute; top:0; right:0; width:12mm; height:12mm; border-radius:2mm; }
.foot { position:absolute; bottom:0; left:0; right:0; font-size:8pt; color:#8a918c; display:flex; justify-content:space-between; }
.row { display:flex; align-items:stretch; gap:0; }
.b { border:1.2px solid #DDE3DE; border-radius:3mm; padding:3mm 3.5mm; background:#fff; text-align:center; }
.b strong { display:block; font-size:11.5pt; }
.b span { display:block; color:#5B635E; font-size:9pt; margin-top:.6mm; }
.b.m { background:#EEF7ED; border-color:#7DBF78; }
.b.d { background:#111412; border-color:#111412; color:#fff; }
.b.d span { color:#C8D6CA; }
.b.dash { border-style:dashed; border-color:#7DBF78; }
.ar { display:flex; align-items:center; justify-content:center; width:9mm; color:#4E944A; font-size:15pt; font-weight:700; }
.ard { text-align:center; color:#4E944A; font-size:15pt; font-weight:700; line-height:1; margin:1.5mm 0; }
.grid { display:grid; gap:4mm; }
.g2 { grid-template-columns:1fr 1fr; } .g3 { grid-template-columns:repeat(3,1fr); } .g4 { grid-template-columns:repeat(4,1fr); }
.card { border:1.2px solid #DDE3DE; border-radius:3mm; padding:4mm 4.5mm; }
.card h3 { margin:0 0 1.5mm; font-size:11.5pt; }
.card p { margin:0; color:#5B635E; font-size:9.5pt; }
.card.m { background:#EEF7ED; border-color:#7DBF78; }
.pill { display:inline-block; font-size:8pt; font-weight:700; padding:.4mm 2mm; border-radius:10mm; background:#EEF7ED; color:#2f6b2c; }
.pill.r { background:#FDECEC; color:#a12b2b; } .pill.a { background:#FFF4DD; color:#8a5a00; } .pill.g { background:#EEF0EF; color:#5B635E; }
table { width:100%; border-collapse:collapse; font-size:8.6pt; }
th { text-align:left; background:#111412; color:#fff; padding:1.6mm 2mm; font-weight:700; }
td { padding:1.4mm 2mm; border-bottom:1px solid #E8ECE9; vertical-align:top; }
tr:nth-child(even) td { background:#F7F9F7; }
td.mth { font-weight:800; width:13mm; }
.GET{color:#2f6b2c}.POST{color:#1d4ed8}.PATCH{color:#8a5a00}.PUT{color:#8a5a00}.DELETE{color:#a12b2b}
code, .mono { font-family:'JetBrains Mono','DejaVu Sans Mono',monospace; font-size:8.3pt; }
pre { background:#111412; color:#e6efe7; border-radius:3mm; padding:3mm 4mm; font-size:8.2pt; margin:0; white-space:pre-wrap; }
.seq { display:grid; grid-template-columns: 34mm 1fr; gap:2mm 4mm; align-items:center; }
.lane { font-weight:800; font-size:10pt; }
.step { display:flex; align-items:center; gap:3mm; margin:1.6mm 0; }
.num { flex:none; width:7mm; height:7mm; border-radius:50%; background:#7DBF78; color:#fff; font-weight:800; font-size:9pt; display:flex; align-items:center; justify-content:center; }
.num.d { background:#111412; color:#7DBF78; }
.ring { border-radius:5mm; padding:4mm; border:1.5px solid #7DBF78; }
.cover { display:flex; height:178mm; margin:-0mm; }
.cover .l { width:42%; background:#111412; display:flex; align-items:center; justify-content:center; border-radius:4mm; }
.cover .l img { width:70%; }
.cover .r { flex:1; padding:22mm 0 0 14mm; }
.toc li { margin:1.2mm 0; }
"""

def foot(title, n):
    return f'<div class="foot"><span>GM IT Solutions · HRMS · {e(title)}</span><span>{n}</span></div>'

class Doc:
    def __init__(self, title): self.t = title; self.pages = []
    def page(self, kicker, h, lead, body):
        n = len(self.pages) + 1
        self.pages.append(f'<section class="page"><img class="logo" src="{LOGO}"><p class="k">{e(kicker)}</p><h1>{e(h)}</h1>' + (f'<p class="lead">{lead}</p>' if lead else '') + body + foot(self.t, n) + '</section>')
    def cover(self, title, sub, items):
        self.pages.append(f'<section class="page"><div class="cover"><div class="l"><img src="{LOGO}"></div><div class="r"><p class="k">GM IT Solutions · HRMS</p><h1 style="font-size:32pt">{e(title)}</h1><p class="lead">{e(sub)}</p><div style="height:1.5mm;width:22mm;background:#7DBF78;margin:6mm 0"></div><ol class="toc mut">' + ''.join(f'<li>{e(i)}</li>' for i in items) + '</ol><p class="mut" style="margin-top:10mm;font-size:9pt">Version 0.4 · 16 December 2026 · generated from the code</p></div></div></section>')
    def html(self):
        return f'<!doctype html><html><head><meta charset="utf-8"><title>{e(self.t)}</title><style>{CSS}</style></head><body>' + ''.join(self.pages) + '</body></html>'

def flow(items, arrow='→'):
    out = []
    for i, it in enumerate(items):
        if i: out.append(f'<div class="ar">{arrow}</div>')
        t, s, *c = it
        out.append(f'<div class="b {c[0] if c else ""}" style="flex:1"><strong>{e(t)}</strong>' + (f'<span>{e(s)}</span>' if s else '') + '</div>')
    return '<div class="row">' + ''.join(out) + '</div>'

def cards(items, cols=3, cls=''):
    return f'<div class="grid g{cols}">' + ''.join(f'<div class="card {c[2] if len(c) > 2 else cls}"><h3>{e(c[0])}</h3><p>{c[1]}</p></div>' for c in items) + '</div>'

