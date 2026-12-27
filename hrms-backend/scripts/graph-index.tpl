<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HRMS · Project graph</title>
<style>
  :root { --mint:#7DBF78; --bg:#0f0f1a; --panel:#1a1a2e; --edge:#2a2a4e; --text:#e0e0e0; --mut:#8b8ba7; }
  * { box-sizing:border-box; }
  html, body { margin:0; height:100%; background:var(--bg); color:var(--text); font-family:-apple-system, BlinkMacSystemFont, "Segoe UI", Manrope, sans-serif; }
  body { display:flex; flex-direction:column; }
  header { display:flex; height:56px; flex:none; border-bottom:1px solid var(--edge); }
  .left { flex:1; min-width:0; display:flex; align-items:center; gap:20px; padding:0 16px; }
  .right { width:280px; flex:none; display:flex; align-items:center; justify-content:space-between; padding:0 16px; background:var(--panel); border-left:1px solid var(--edge); }
  .brand { display:flex; align-items:center; gap:10px; font-weight:700; font-size:14px; white-space:nowrap; }
  .mark { width:28px; height:28px; border-radius:6px; background:var(--mint); color:#0f0f1a; display:grid; place-items:center; font-size:12px; font-weight:900; }
  .sep { width:1px; height:24px; background:var(--edge); }
  nav { display:flex; gap:4px; }
  nav button { all:unset; cursor:pointer; height:32px; padding:0 12px; display:flex; align-items:center; border-radius:6px; font-size:13px; font-weight:600; color:var(--mut); }
  nav button:hover { background:var(--panel); color:var(--text); }
  nav button[aria-selected="true"] { background:var(--mint); color:#0f0f1a; }
  nav button:focus-visible { outline:2px solid var(--mint); outline-offset:2px; }
  #desc { font-size:12.5px; color:var(--mut); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .stats { display:flex; gap:14px; font-size:11px; color:var(--mut); }
  .stats div { display:flex; flex-direction:column; line-height:1.2; }
  .stats b { color:var(--text); font-size:14px; font-weight:700; }
  #open { font-size:12px; font-weight:600; color:var(--mint); text-decoration:none; white-space:nowrap; }
  #open:hover { text-decoration:underline; }
  main { flex:1; position:relative; }
  iframe { position:absolute; inset:0; width:100%; height:100%; border:0; }
  .loading { position:absolute; inset:0; display:grid; place-items:center; color:var(--mut); font-size:13px; pointer-events:none; }
  .bar { position:absolute; top:0; left:0; height:2px; background:var(--mint); width:0; z-index:2; transition:width .6s ease; }
</style>
</head>
<body>
<header>
  <div class="left">
    <div class="brand"><div class="mark">GM</div>HRMS graph</div>
    <div class="sep"></div>
    <nav role="tablist" aria-label="Graph">
      <button role="tab" data-k="full" aria-selected="true">Full project</button>
      <button role="tab" data-k="backend" aria-selected="false">Backend</button>
      <button role="tab" data-k="frontend" aria-selected="false">Frontend</button>
    </nav>
    <div class="sep"></div>
    <span id="desc"></span>
  </div>
  <div class="right"><div class="stats" id="stats"></div><a id="open" target="_blank" rel="noopener">Open ↗</a></div>
</header>
<main><div class="bar" id="bar"></div><div class="loading" id="loading">Loading graph…</div><iframe id="f" title="Graph"></iframe></main>
<script>
  const STATS = /*STATS*/{};
  const VIEWS = {
    full: { src: 'graphify-out/graph.html', name: 'Full project', desc: 'Backend + frontend code, SRS requirements and docs, linked together.' },
    backend: { src: 'backend/graphify-out/graph.html', name: 'Backend', desc: 'API modules, packs, database schema, tests and scripts.' },
    frontend: { src: 'frontend/graphify-out/graph.html', name: 'Frontend', desc: 'Screens, layout, UI parts and the API client.' },
  };
  const f = document.getElementById('f'), bar = document.getElementById('bar'), loading = document.getElementById('loading');
  function show(k) {
    const v = VIEWS[k] || VIEWS.full; k = VIEWS[k] ? k : 'full';
    document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-selected', b.dataset.k === k));
        document.getElementById('desc').textContent = v.desc;
    document.getElementById('open').href = v.src;
    const s = STATS[k] || {};
    document.getElementById('stats').innerHTML = s.nodes ? `<div><b>${s.nodes}</b>nodes</div><div><b>${s.edges}</b>links</div><div><b>${s.groups}</b>groups</div>` : '';
    loading.style.display = 'grid'; bar.style.transition = 'none'; bar.style.width = '0'; requestAnimationFrame(() => { bar.style.transition = 'width .6s ease'; bar.style.width = '70%'; });
    f.src = v.src;
    history.replaceState(null, '', '#' + k);
  }
  f.addEventListener('load', () => { loading.style.display = 'none'; bar.style.width = '100%'; setTimeout(() => { bar.style.width = '0'; }, 300); });
  document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.k)));
  show(location.hash.slice(1));
</script>
</body>
</html>
