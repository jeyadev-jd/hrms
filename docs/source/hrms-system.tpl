<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HRMS · System design & screen flows</title>
<style>
  :root { --mint:#7DBF78; --mint-d:#4E944A; --mint-l:#EEF7ED; --ink:#111412; --grey:#5B635E; --line:#DDE3DE; --bg:#F6F8F6;
          --get:#2f6b2c; --post:#1d4ed8; --patch:#8a5a00; --del:#a12b2b; }
  * { box-sizing:border-box; }
  html, body { margin:0; height:100%; }
  body { font-family:Manrope, Inter, -apple-system, 'Segoe UI', sans-serif; color:var(--ink); background:#fff; display:flex; flex-direction:column; font-size:13px; }
  header { height:56px; flex:none; display:flex; align-items:center; gap:18px; padding:0 20px; background:var(--ink); color:#fff; }
  .brand { display:flex; align-items:center; gap:10px; font-weight:800; font-size:14px; }
  .mark { width:28px; height:28px; border-radius:6px; background:var(--mint); color:var(--ink); display:grid; place-items:center; font-size:12px; font-weight:900; }
  .sep { width:1px; height:24px; background:#2b302c; }
  nav { display:flex; gap:4px; }
  nav button { all:unset; cursor:pointer; height:32px; padding:0 14px; display:flex; align-items:center; border-radius:6px; font-weight:700; color:#b9c4bb; }
  nav button:hover { background:#1e231f; color:#fff; }
  nav button[aria-selected=true] { background:var(--mint); color:var(--ink); }
  .hstats { margin-left:auto; display:flex; gap:18px; color:#9aa59d; font-size:11px; }
  .hstats b { color:#fff; font-size:14px; margin-right:4px; }
  .view { flex:1; min-height:0; display:none; }
  .view.on { display:flex; }

  /* ---------- system design */
  #sys { overflow:auto; background:var(--bg); }
  .wrap { max-width:1280px; margin:0 auto; padding:28px 28px 60px; width:100%; }
  h2 { font-size:18px; margin:30px 0 4px; } h2:first-child { margin-top:0; }
  .lead { color:var(--grey); margin:0 0 14px; }
  .panel { background:#fff; border:1px solid var(--line); border-radius:12px; padding:22px; }
  .row { display:flex; align-items:stretch; }
  .bx { flex:1; border:1.5px solid var(--line); border-radius:10px; padding:12px 10px; text-align:center; background:#fff; }
  .bx b { display:block; font-size:14px; } .bx span { display:block; color:var(--grey); font-size:11.5px; margin-top:3px; }
  .bx.bm { background:var(--mint-l); border-color:var(--mint); } .bx.d { background:var(--ink); border-color:var(--ink); color:#fff; } .bx.d span { color:#c8d6ca; }
  .bx.dash { border-style:dashed; border-color:var(--mint); }
  .ar { width:34px; flex:none; display:grid; place-items:center; color:var(--mint-d); font-weight:900; font-size:18px; }
  .down { text-align:center; color:var(--mint-d); font-weight:700; font-size:12px; line-height:1; padding:6px 0; }
  .grid { display:grid; gap:12px; } .g2 { grid-template-columns:1fr 1fr; } .g3 { grid-template-columns:repeat(3,1fr); } .g4 { grid-template-columns:repeat(4,1fr); }
  .card { background:#fff; border:1px solid var(--line); border-radius:10px; padding:14px; }
  .card h4 { margin:0 0 6px; font-size:13.5px; } .card p { margin:0; color:var(--grey); font-size:12px; line-height:1.5; }
  .chips { display:flex; flex-wrap:wrap; gap:5px; }
  .chip { font-family:'JetBrains Mono','DejaVu Sans Mono',monospace; font-size:10.5px; padding:2px 7px; border-radius:5px; background:#F0F3F1; color:#333a35; white-space:nowrap; }
  .chip.opt { color:#7b847e; background:#fff; border:1px dashed #cfd6d1; }
  .chip.w { background:var(--mint); color:var(--ink); font-weight:700; }
  .chip.r { background:#fff; border:1px solid #9fcd9b; color:#2f6b2c; }
  .chip.perm { background:#111412; color:#cfe8cc; }
  .chip.key { background:#FFF4DD; color:#8a5a00; }
  .num { font-size:26px; font-weight:800; }

  /* ---------- flows */
  #flows { min-height:0; }
  aside { width:270px; flex:none; border-right:1px solid var(--line); display:flex; flex-direction:column; background:#fff; }
  .search { padding:12px; border-bottom:1px solid var(--line); }
  .search input { width:100%; height:36px; border:1px solid var(--line); border-radius:8px; padding:0 12px; font:inherit; outline:none; }
  .search input:focus { border-color:var(--mint); box-shadow:0 0 0 3px rgba(125,191,120,.2); }
  .list { overflow:auto; padding:6px 8px 20px; }
  .gh { font-size:10.5px; letter-spacing:.08em; text-transform:uppercase; color:#8a918c; font-weight:800; padding:12px 8px 4px; }
  .it { all:unset; box-sizing:border-box; width:100%; cursor:pointer; display:flex; justify-content:space-between; align-items:center; padding:7px 10px; border-radius:7px; font-weight:600; }
  .it:hover { background:var(--bg); } .it.on { background:var(--mint-l); color:#2f6b2c; box-shadow:inset 3px 0 0 var(--mint); }
  .it small { color:#8a918c; font-weight:700; font-size:11px; }
  .main { flex:1; min-width:0; overflow:auto; background:var(--bg); position:relative; }
  .fhead { display:flex; align-items:flex-end; gap:16px; padding:22px 28px 6px; }
  .fhead h1 { margin:0; font-size:22px; } .fhead .mono { color:var(--grey); font-family:'JetBrains Mono',monospace; font-size:11px; }
  .legend { margin-left:auto; display:flex; gap:10px; align-items:center; color:var(--grey); font-size:11px; flex-wrap:wrap; }
  .cols { display:grid; grid-template-columns: 170px 1fr 210px 230px; gap:0 34px; padding:8px 28px 4px; color:#8a918c; font-size:10.5px; font-weight:800; letter-spacing:.08em; text-transform:uppercase; }
  .canvas { position:relative; padding:4px 28px 40px; }
  svg.links { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; overflow:visible; }
  .flow { display:grid; grid-template-columns: 170px 1fr 210px 230px; gap:12px 34px; position:relative; }
  .scr { grid-column:1; align-self:start; position:sticky; top:12px; background:var(--ink); color:#fff; border-radius:12px; padding:16px 14px; }
  .scr b { display:block; font-size:15px; } .scr span { display:block; color:#c8d6ca; font-size:11px; margin-top:4px; word-break:break-all; }
  .scr .n { margin-top:12px; font-size:11px; color:var(--mint); font-weight:800; }
  .api, .be, .tb { background:#fff; border:1px solid var(--line); border-radius:10px; padding:10px 12px; transition:box-shadow .15s, border-color .15s; }
  .api { grid-column:2; } .be { grid-column:3; } .tb { grid-column:4; }
  .rowhl .api, .rowhl .be, .rowhl .tb { border-color:var(--mint); box-shadow:0 0 0 3px rgba(125,191,120,.18); }
  .frow { display:contents; }
  .ep { display:flex; align-items:center; gap:8px; margin-bottom:8px; }
  .m { font-weight:900; font-size:10.5px; width:46px; flex:none; text-align:center; border-radius:4px; padding:2px 0; color:#fff; }
  .m.GET { background:var(--get); } .m.POST { background:var(--post); } .m.PATCH, .m.PUT { background:var(--patch); } .m.DELETE { background:var(--del); }
  .ep code { font-family:'JetBrains Mono','DejaVu Sans Mono',monospace; font-size:12px; font-weight:700; word-break:break-all; }
  .io { display:grid; grid-template-columns: 48px 1fr; gap:5px 8px; align-items:start; }
  .io > i { font-style:normal; color:#8a918c; font-size:10.5px; font-weight:800; text-transform:uppercase; letter-spacing:.05em; padding-top:3px; }
  .be b { display:block; font-size:12.5px; } .be .f { color:var(--grey); font-size:10.5px; font-family:'JetBrains Mono',monospace; margin:2px 0 7px; word-break:break-all; }
  .none { color:#9aa39d; font-size:11px; }
  .empty { padding:60px; color:var(--grey); }
  #act { overflow:auto; background:var(--bg); } .actp svg { width:100%; height:auto; display:block; margin:0 auto; } .actp { margin-bottom:16px; } .actp h3 { margin:0 0 8px; font-size:15px; }
  .alegend { display:flex; flex-wrap:wrap; gap:18px; color:var(--grey); font-size:12px; margin:0 0 12px; align-items:center; } .alegend span { display:flex; align-items:center; gap:6px; }
  .lg { display:inline-block; } .lg.s { width:12px; height:12px; border-radius:50%; background:#EF5A3C; } .lg.a { width:26px; height:13px; border-radius:7px; background:#7DBF78; border:1px solid #5FA85A; }
  .lg.d { width:12px; height:12px; background:#F6A93B; transform:rotate(45deg); } .lg.b { width:24px; height:5px; background:#111412; } .lg.e { width:10px; height:10px; border-radius:50%; background:#EF5A3C; box-shadow:0 0 0 2px #fff, 0 0 0 3.5px #EF5A3C; }
  .pin .actpg { height:calc(100% - 92px); padding:14px; display:flex; overflow:hidden; } .pin .actpg svg { width:100%; height:100%; }
  .part { font-size:13px; color:var(--grey); font-weight:600; margin-left:8px; }
  /* print mode */
  @page { size:1500px 1000px; margin:0; }
  body.print { display:block; height:auto; background:#fff; }
  body.print > header, body.print > .view { display:none !important; }
  .pg { width:1500px; height:1000px; position:relative; overflow:hidden; background:var(--bg); break-after:page; }
  .pin { position:absolute; inset:0 0 34px 0; overflow:hidden; padding:26px 40px 0; }
  .pin .fhead, .pin .cols, .pin .canvas { padding-left:0; padding-right:0; }
  .pin .scr { position:static; }
  .pin .sec { margin-bottom:22px; } .pin .sec h2 { margin-top:0; }
  .pf { position:absolute; left:40px; right:40px; bottom:0; height:34px; display:flex; justify-content:space-between; align-items:center; border-top:1px solid var(--line); color:#8a918c; font-size:11px; }
  @page big { size:4200px 2700px; margin:0; }
  .pg.big { page:big; width:4200px; height:2700px; } .pg.big .pin { padding:34px 50px 0; } .pg.big h2 { font-size:34px; margin-bottom:6px; }
  .pg.big .alegend { font-size:20px; gap:30px; } .pg.big .lg { transform-origin:center; zoom:1.6; } .pg.big .lg.d { transform:rotate(45deg); }
  .agrid { display:grid; grid-template-columns:repeat(12, 1fr); grid-template-rows:1fr 1fr; gap:24px; height:calc(100% - 120px); }
  .acell { display:flex; flex-direction:column; padding:16px 18px; min-height:0; } .acell h3 { margin:0 0 6px; font-size:24px; }
  .acell:nth-child(1) { grid-column:span 3; } .acell:nth-child(2) { grid-column:span 6; } .acell:nth-child(3) { grid-column:span 3; }
  .acell:nth-child(4) { grid-column:span 6; } .acell:nth-child(5) { grid-column:span 3; } .acell:nth-child(6) { grid-column:span 3; } .acell svg { flex:1; min-height:0; width:100%; height:100%; }
  .pg.cover { background:#fff; } .pg.cover .pin { padding:70px 90px 0; }
  .cv h1 { font-size:40px; margin:34px 0 10px; letter-spacing:-.01em; } .cv p { color:var(--grey); font-size:15px; max-width:760px; line-height:1.55; margin:0; }
  .cv .brand { font-size:18px; } .cv .mark { width:40px; height:40px; font-size:15px; border-radius:8px; }
  .cvs { display:flex; gap:26px; margin:26px 0 30px; color:var(--grey); font-size:12px; } .cvs b { color:var(--ink); font-size:24px; margin-right:6px; }
  .toc { border-top:3px solid var(--mint); padding-top:14px; } .th { font-weight:800; font-size:13px; margin-bottom:8px; }
  .tl { column-count:3; column-gap:46px; } .tg { font-size:10.5px; letter-spacing:.08em; text-transform:uppercase; color:#8a918c; font-weight:800; margin:10px 0 3px; break-after:avoid; }
  .tr { display:flex; align-items:baseline; gap:6px; font-size:12.5px; padding:2px 0; break-inside:avoid; } .tr i { flex:1; border-bottom:1px dotted #c9d0cb; } .tr b { font-weight:700; }
  @media print { * { -webkit-print-color-adjust:exact; print-color-adjust:exact; } }
  @media screen and (max-width: 1100px) { .flow, .cols { grid-template-columns: 1fr; } .scr { position:static; } .api,.be,.tb { grid-column:1; } svg.links { display:none; } }
</style>
</head>
<body>
<header>
  <div class="brand"><div class="mark">GM</div>HRMS</div>
  <div class="sep"></div>
  <nav role="tablist">
    <button role="tab" data-v="sys" aria-selected="true">System design</button>
    <button role="tab" data-v="act" aria-selected="false">Activity flow</button>
    <button role="tab" data-v="flows" aria-selected="false">Screen flows</button>
  </nav>
  <div class="hstats" id="hstats"></div>
</header>

<section class="view on" id="sys"><div class="wrap">
  <h2>Architecture</h2><p class="lead">One web app, one API, one database. A worker sends emails after each save.</p>
  <div class="panel">
    <div class="row"><div class="bx"><b>Browser</b><span>React 19 · :5173 · EN / AR</span></div><div class="ar">→</div>
      <div class="bx bm"><b>API</b><span>Express 5 · /api/v1 · :4000</span></div><div class="ar">→</div>
      <div class="bx bm"><b>Core modules</b><span>people · leave · payroll · approvals · talent</span></div><div class="ar">→</div>
      <div class="bx dash"><b>Country packs</b><span>India · UAE · DIFC · ADGM</span></div><div class="ar">→</div>
      <div class="bx d"><b>PostgreSQL 16</b><span>all data · triggers · constraints</span></div></div>
    <div class="row" style="margin-top:8px"><div style="flex:2.4"></div><div class="down" style="flex:1">↓ jobs saved in the same transaction</div><div style="flex:2.4"></div></div>
    <div class="row"><div style="flex:1"></div><div class="ar"></div>
      <div class="bx"><b>File storage</b><span>local or S3 · virus scan · 5-min links</span></div><div class="ar">←</div>
      <div class="bx bm"><b>Worker</b><span>outbox · scheduled jobs</span></div><div class="ar">→</div>
      <div class="bx"><b>Email</b><span>SMTP · Mailpit in dev</span></div><div class="ar"></div><div class="bx"><b>Single sign-on</b><span>Google · Microsoft (OIDC)</span></div><div class="ar"></div><div style="flex:1"></div></div>
    <div class="row" style="margin-top:8px"><div style="flex:1"></div><div class="ar"></div>
      <div class="bx"><b>Monitoring</b><span>heartbeats · /health/details · /metrics</span></div><div class="ar">→</div>
      <div class="bx"><b>Alerts</b><span>email · webhook</span></div><div class="ar"></div>
      <div class="bx"><b>Backups</b><span>daily dump · restore drill</span></div><div class="ar"></div><div style="flex:1"></div></div>
  </div>

  <h2>One request</h2><p class="lead">Every call passes the same checks in this order.</p>
  <div class="panel"><div class="row">
    <div class="bx"><b>Request ID</b><span>rate limit</span></div><div class="ar">→</div><div class="bx"><b>Sign-in</b><span>Bearer token</span></div><div class="ar">→</div>
    <div class="bx bm"><b>Permission</b><span>resource:action</span></div><div class="ar">→</div><div class="bx bm"><b>Scope</b><span>own · team · dept · all</span></div><div class="ar">→</div>
    <div class="bx"><b>Validation</b><span>strict zod</span></div><div class="ar">→</div><div class="bx d"><b>Transaction</b><span>change + audit + job</span></div><div class="ar">→</div>
    <div class="bx bm"><b>Reply</b><span>JSON DTO</span></div></div></div>

  <h2>Layers</h2><p class="lead">A client is the core, one or more country packs, and its own settings.</p>
  <div class="panel">
    <div class="bx" style="margin-bottom:8px"><b>Company configuration</b><span>salary components + formulas · policies · approval chains · roles · module on/off · client extensions</span></div>
    <div class="grid g4" style="margin-bottom:8px">
      <div class="bx bm"><b>India</b><span>PF · ESI · PT · LWF · TDS · GST</span></div><div class="bx bm"><b>UAE mainland</b><span>gratuity · GPSSA · WPS · VAT</span></div>
      <div class="bx bm"><b>DIFC</b><span>DEWS · DIFC law</span></div><div class="bx bm"><b>ADGM</b><span>ADPF · gratuity · ADGM law</span></div></div>
    <div class="bx dash" style="margin-bottom:8px"><b>Next country</b><span>new folder in src/packs + one registry line</span></div>
    <div class="bx d"><b>Core: no country rules</b><span>entities · people · attendance · leave ledger · payroll engine · approvals · roles · audit · documents · recruitment · performance · training · assets</span></div>
  </div>

  <h2>Data areas</h2><p class="lead">Tables grouped by schema file. Names as stored in PostgreSQL.</p>
  <div class="grid g3" id="areas"></div>

  <h2>Safety built in</h2>
  <div class="grid g4">
    <div class="card"><h4>Identity</h4><p>argon2id passwords · breached-password check · lockout after 5 · 2-step for sensitive roles · SSO option · 15-min tokens · refresh rotation</p></div>
    <div class="card"><h4>Access</h4><p>permission on every route · scope filter · output DTOs · masked IDs</p></div>
    <div class="card"><h4>Data</h4><p>AES-256-GCM for PAN, Aadhaar, bank · signed file links · file type check + virus scan</p></div>
    <div class="card"><h4>Database</h4><p>append-only audit + ledger · payroll lock · no-overlap leave · forward-only migrations · tested backups</p></div>
  </div>
</div></section>

<section class="view" id="act"><div class="wrap"><h2>Activity flow</h2><p class="lead">Sign-in, then one diagram per role.</p><div class="alegend"><span><i class="lg s"></i>Start</span><span><i class="lg a"></i>Step</span><span><i class="lg d"></i>Decision: Yes / No</span><span><i class="lg b"></i>Split into separate flows</span><span><i class="lg e"></i>End</span><span>Line going back = try again</span></div><div id="actsrc" hidden><!--ACTIVITY--></div><div id="actlist"></div></div></section>
<section class="view" id="flows">
  <aside><div class="search"><input id="q" placeholder="Search screen, API or table…" aria-label="Search"></div><div class="list" id="list"></div></aside>
  <div class="main" id="main"></div>
</section>

<script>
const DATA = /*DATA*/null;
const REGIONS = /*REGIONS*/null;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = DATA.stats;
$('#hstats').innerHTML = `<span><b>${S.screens}</b>screens</span><span><b>${S.endpoints}</b>endpoints</span><span><b>${S.used}</b>used by screens</span><span><b>${S.tables}</b>tables</span>`;
$('#areas').innerHTML = Object.entries(DATA.areas).map(([a, ts]) =>
  `<div class="card"><h4>${esc(a)} <span style="color:#8a918c;font-weight:600">· ${ts.length}</span></h4><div class="chips">${ts.map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div></div>`).join('');

// activity: one cropped copy of the diagram per region
let clipN = 0;
const actSvg = (r) => {
  const NS = 'http://www.w3.org/2000/svg', sv = $('#actsrc svg').cloneNode(true), id = 'clip' + (clipN++);
  sv.setAttribute('viewBox', `${r.x} ${r.y} ${r.w} ${r.h}`); sv.removeAttribute('width'); sv.removeAttribute('height');
  const cp = document.createElementNS(NS, 'clipPath'); cp.id = id; const rc = document.createElementNS(NS, 'rect');
  [['x', r.x], ['y', r.y], ['width', r.w], ['height', r.h]].forEach(([k, v]) => rc.setAttribute(k, v)); cp.appendChild(rc);
  const g = document.createElementNS(NS, 'g'); g.setAttribute('clip-path', `url(#${id})`);
  [...sv.childNodes].filter(c => c.nodeName !== 'defs').forEach(c => g.appendChild(c));
  sv.querySelector('defs').appendChild(cp); sv.appendChild(g); return sv;
};
REGIONS.forEach(r => { const d = document.createElement('div'); d.className = 'panel actp'; d.innerHTML = `<h3>${esc(r.title)}</h3>`; const sv = actSvg(r); sv.style.maxWidth = r.w + 'px'; d.appendChild(sv); $('#actlist').appendChild(d); });
// tabs
function tab(v) {
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v));
  document.querySelectorAll('.view').forEach(x => x.classList.toggle('on', x.id === v));
  if (v === 'flows') draw();

}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => { tab(b.dataset.v); history.replaceState(null, '', '#' + b.dataset.v + (b.dataset.v === 'flows' && cur ? '/' + cur : '')); });

// screen list
let cur = null;
function list(filter = '') {
  const f = filter.toLowerCase();
  const match = (s) => !f || s.name.toLowerCase().includes(f) || s.apis.some(a => a.p.includes(f) || a.tables.some(t => t.t.includes(f)));
  let html = '', g = null;
  for (const s of DATA.screens.filter(match)) {
    if (s.group !== g) { g = s.group; html += `<div class="gh">${esc(g)}</div>`; }
    html += `<button class="it ${s.id === cur ? 'on' : ''}" data-id="${esc(s.id)}">${esc(s.name)}<small>${s.apis.length}</small></button>`;
  }
  $('#list').innerHTML = html || '<div class="empty">No match.</div>';
  $('#list').querySelectorAll('.it').forEach(b => b.onclick = () => show(b.dataset.id));
}
$('#q').oninput = (e) => list(e.target.value);

const chips = (arr, cls = '') => arr.length ? `<div class="chips">${arr.map(x => `<span class="chip ${cls}">${esc(x)}</span>`).join('')}</div>` : '<span class="none">—</span>';
function getsHtml(g) {
  if (g.file) return '<span class="chip key">file download</span>';
  if (g.none) return '<span class="none">no body (204)</span>';
  if (g.list && !g.fields.length && !g.unknown) return '<span class="chip key">items[ ]</span> <span class="none">empty in demo data</span>';
  if (g.unknown) return `<span class="none">${g.list ? 'list of records' : 'one record'} · no sample data yet</span>`;
  if (!g.fields.length) return '<span class="none">the saved record</span>';
  return (g.list ? '<span class="chip key">items[ ]</span> ' : '') + chips(g.fields) + (g.extra.length ? `<div class="chips" style="margin-top:4px">${g.extra.map(x => `<span class="chip opt">${esc(x)}</span>`).join('')}</div>` : '');
}

function show(id) {
  const s = DATA.screens.find(x => x.id === id) || DATA.screens[0];
  cur = s.id; list($('#q').value);
  history.replaceState(null, '', '#flows/' + s.id);
  $('#main').innerHTML = flowHtml(s, s.apis, 0);
  $('#main').scrollTop = 0;
  $('#main').querySelectorAll('.flow .api, .flow .be, .flow .tb').forEach(el => {
    el.onmouseenter = () => hl(el.dataset.i, true); el.onmouseleave = () => hl(el.dataset.i, false);
  });
  requestAnimationFrame(() => draw());
}
function flowHtml(s, apis, off, part = '') {
  const writes = new Set(), reads = new Set();
  s.apis.forEach(a => a.tables.forEach(t => (t.w ? writes : reads).add(t.t)));
  return `
    <div class="fhead"><div><h1>${esc(s.name)}${part ? ` <small class="part">${part}</small>` : ''}</h1><div class="mono">${esc(s.file)}</div></div>
      <div class="legend"><span class="chip">field</span> required <span class="chip opt">field</span> optional <span class="chip w">table</span> writes <span class="chip r">table</span> reads <span class="chip perm">perm</span> permission</div></div>
    <div class="cols"><div>Screen</div><div>API call · sends → gets</div><div>Backend</div><div>Database</div></div>
    <div class="canvas"><svg class="links"></svg><div class="flow">
      <div class="scr" style="grid-row:1 / span ${apis.length}"><b>${esc(s.name)}</b><span>${esc(s.file)}</span>
        <div class="n">${s.apis.length} API calls</div><span>${writes.size} tables written · ${reads.size} read</span></div>
      ${apis.map((a, j) => { const i = j + off; return `
      <div class="frow" data-i="${i}">
        <div class="api" style="grid-row:${j + 1}" data-i="${i}"><div class="ep"><span class="m ${a.m}">${a.m}</span><code>${esc(a.p)}</code>${a.idem ? '<span class="chip key">Idempotency-Key</span>' : ''}</div>
          <div class="io"><i>Sends</i><div>${a.send.length ? `<div class="chips">${a.send.map(x => `<span class="chip ${x.o ? 'opt' : ''}" title="${esc(x.t)}">${esc(x.n)}${x.t === 'query' ? '<span style="opacity:.6"> ?q</span>' : ''}</span>`).join('')}</div>` : '<span class="none">—</span>'}</div>
          <i>Gets</i><div>${getsHtml(a.get)}</div></div></div>
        <div class="be" style="grid-row:${j + 1}" data-i="${i}"><b>${esc(a.mod)}</b><div class="f">${esc(a.file.replace('src/modules/', ''))}</div>${a.perm.length ? chips(a.perm, 'perm') : a.pub ? '<span class="chip perm">public</span>' : '<span class="chip perm">signed in</span>'}${a.ct === 'static' ? '<span class="chip" title="Not exercised by tests: fields read from source">unverified</span>' : ''}</div>
        <div class="tb" style="grid-row:${j + 1}" data-i="${i}">${a.tables.length ? `<div class="chips">${a.tables.map(t => `<span class="chip ${t.w ? 'w' : 'r'}" title="${esc(t.a)}">${esc(t.t)}</span>`).join('')}</div>` : '<span class="none">no table (computed / file)</span>'}</div>
      </div>`; }).join('')}
    </div></div>`;
}
function hl(i, on) {
  $('#main').querySelectorAll(`.flow [data-i="${i}"]`).forEach(el => el.closest('.frow')?.classList.toggle('rowhl', on));
  $('#main').querySelectorAll(`svg.links [data-i="${i}"]`).forEach(p => { p.setAttribute('stroke', on ? '#4E944A' : '#B9D9B6'); p.setAttribute('stroke-width', on ? 2.2 : 1.3); });
}
function draw(root = $('#main')) {
  const svg = root.querySelector('svg.links'), flow = root.querySelector('.flow'); if (!svg || !flow || !flow.offsetParent) return;
  const box = svg.getBoundingClientRect(), scr = root.querySelector('.scr').getBoundingClientRect();
  const rel = (r) => ({ l: r.left - box.left, r: r.right - box.left, t: r.top - box.top, b: r.bottom - box.top, m: (r.top + r.bottom) / 2 - box.top });
  const S0 = rel(scr); let d = '';
  flow.querySelectorAll('.api').forEach(el => {
    const i = el.dataset.i, A = rel(el.getBoundingClientRect()), B = rel(flow.querySelector(`.be[data-i="${i}"]`).getBoundingClientRect()), T = rel(flow.querySelector(`.tb[data-i="${i}"]`).getBoundingClientRect());
    const y0 = Math.min(Math.max(A.m, S0.t + 20), S0.b - 20), x0 = S0.r, x1 = A.l, cx = (x0 + x1) / 2;
    d += `<path data-i="${i}" d="M${x0},${y0} C${cx},${y0} ${cx},${A.m} ${x1},${A.m}" fill="none" stroke="#B9D9B6" stroke-width="1.3"/>`;
    for (const [P, Q] of [[A, B], [B, T]]) {
      d += `<path data-i="${i}" d="M${P.r},${P.m} L${Q.l - 6},${Q.m}" fill="none" stroke="#B9D9B6" stroke-width="1.3"/><path data-i="${i}" d="M${Q.l - 7},${Q.m - 4} L${Q.l - 1},${Q.m} L${Q.l - 7},${Q.m + 4}" fill="none" stroke="#B9D9B6" stroke-width="1.3"/>`;
    }
  });
  svg.innerHTML = d;
}
addEventListener('resize', () => draw());

// ---------- print mode (#print): every section and every screen flow on fixed-size pages
const PH = 1000, PW = 1500;
function buildPrint() {
  document.body.classList.add('print');
  const book = document.createElement('div'); book.id = 'book'; document.body.appendChild(book);
  let n = 0;
  const page = (cls = '') => { const p = document.createElement('div'); p.className = 'pg ' + cls; p.innerHTML = '<div class="pin"></div><div class="pf"><span>HRMS · System design & screen flows</span><span class="pn"></span></div>'; book.appendChild(p); n++; p.querySelector('.pn').textContent = n; return p.querySelector('.pin'); };
  const fits = (el) => el.scrollHeight <= el.clientHeight;
  // cover
  const groups = {}; DATA.screens.forEach(x => (groups[x.group] ||= []).push(x));
  const c = page('cover');
  c.innerHTML = `<div class="cv"><div class="brand"><div class="mark">GM</div>HRMS</div>
    <h1>System design &amp; screen flows</h1><p>How the app is built, and for every screen: the API it calls, the fields it sends and gets, the backend file and permission, and the tables it touches.</p>
    <div class="cvs">${$('#hstats').innerHTML}</div>
    <div class="toc"><div class="th">Contents</div><div class="tl" id="toc"></div></div></div>`;
  const toc = [];
  // system design: pack sections greedily
  const wrap = $('#sys .wrap'); const secs = []; let curSec = null;
  [...wrap.children].forEach(el => { if (el.tagName === 'H2') { curSec = []; secs.push(curSec); } (curSec || (curSec = [], secs.push(curSec), curSec)).push(el); });
  let p = page(); toc.push(['System design', n]);
  for (const sec of secs) {
    const box = document.createElement('div'); box.className = 'sec'; sec.forEach(e => box.appendChild(e)); p.appendChild(box);
    if (!fits(p) && p.children.length > 1) { p = page(); p.appendChild(box); }
  }
  // activity diagram: one page, scaled to fit
  p = page('big'); toc.push(['Activity flow (all roles)', n]);
  p.innerHTML = `<h2>Activity flow</h2>${$('#act .alegend').outerHTML}<div class="agrid"></div>`;
  REGIONS.forEach(r => { const c = document.createElement('div'); c.className = 'panel acell'; c.innerHTML = `<h3>${esc(r.title)}</h3>`; const sv = actSvg(r); sv.setAttribute('preserveAspectRatio', 'xMidYMid meet'); c.appendChild(sv); p.querySelector('.agrid').appendChild(c); });
  // screens: as many API rows per page as fit
  for (const s of DATA.screens) {
    let i = 0, parts = [];
    while (i < s.apis.length) {
      const q = page(); let j = i + 1;
      q.innerHTML = flowHtml(s, s.apis.slice(i, j), i);
      while (j < s.apis.length) { q.innerHTML = flowHtml(s, s.apis.slice(i, j + 1), i); if (!fits(q)) { q.innerHTML = flowHtml(s, s.apis.slice(i, j), i); break; } j++; }
      parts.push([q, i, j]); if (!toc.find(t => t[0] === s.name)) toc.push([s.name, n, s.group]); i = j;
    }
    if (parts.length > 1) parts.forEach(([q, a, b], k) => { q.innerHTML = flowHtml(s, s.apis.slice(a, b), a, `${k + 1} / ${parts.length}`); });
  }
  let g = null;
  $('#toc').innerHTML = toc.map(([t, pg, grp]) => { let h = ''; if (grp && grp !== g) { g = grp; h += `<div class="tg">${esc(grp)}</div>`; } return h + `<div class="tr"><span>${esc(t)}</span><i></i><b>${pg}</b></div>`; }).join('');
  book.querySelectorAll('.pin').forEach(r => { if (r.querySelector('.flow')) draw(r); });
}

list();
const h = location.hash.slice(1).split('/');
if (h[0] === 'print') { buildPrint(); } else {
show(h[1] || 'Dashboard');
tab(['flows', 'act'].includes(h[0]) ? h[0] : 'sys');
}
</script>
</body>
</html>
