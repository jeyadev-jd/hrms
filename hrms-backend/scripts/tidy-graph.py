"""Tidy a graphify graph.html: each community gets its own area (packed in rows, biggest first),
nodes laid out inside it, thin faint links, labels only on hubs, community names drawn on the canvas.
Usage: tidy-graph.py <graph.json> <graph.html>. Called by split-graphs.py. No LLM calls."""
import json, math, re, sys
from pathlib import Path
import networkx as nx
from networkx.readwrite import json_graph

gj, gh = Path(sys.argv[1]), Path(sys.argv[2])
data = json.loads(gj.read_text())
G = json_graph.node_link_graph(data, edges='links')
U = nx.Graph(G)
comms = {}
for n, d in G.nodes(data=True): comms.setdefault(d.get('community', -1), []).append(n)

pos, centers = {}, {}
blocks = []
for cid, members in comms.items():
    sub = U.subgraph(members)
    r = 60 + 34 * math.sqrt(len(members))
    if len(members) == 1: p = {members[0]: (0.0, 0.0)}
    else: p = nx.kamada_kawai_layout(sub) if len(members) <= 120 and nx.is_connected(sub) else nx.spring_layout(sub, seed=7, k=1.6 / math.sqrt(len(members)), iterations=150)
    blocks.append((cid, members, r, p))
blocks.sort(key=lambda b: -len(b[1]))

# shelf packing: rows of blocks, wide canvas
area = sum((2 * b[2] + 70) ** 2 for b in blocks)
width = max(4 * blocks[0][2], 1.35 * math.sqrt(area))  # roughly 4:3 block
x = y = 0.0; row_h = 0.0; gap = 70
for cid, members, r, p in blocks:
    d = 2 * r
    if x > 0 and x + d > width: x = 0; y += row_h + gap; row_h = 0
    cx, cy = x + r, y + r
    xs = [v[0] for v in p.values()]; ys = [v[1] for v in p.values()]
    span = max(max(xs) - min(xs), max(ys) - min(ys), 1e-9)
    mx, my = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
    for n, (px, py) in p.items(): pos[n] = (cx + (px - mx) / span * (d - 50), cy + (py - my) / span * (d - 50))
    centers[cid] = (cx, y - 14, r)
    x += d + gap; row_h = max(row_h, d)

deg = dict(U.degree())
cut = sorted(deg.values(), reverse=True)[max(0, len(deg) // 25)] if deg else 0  # top ~4% get labels
html = gh.read_text()
m = re.search(r'const LEGEND = (\[.*?\]);', html)
names = {c['cid']: c['label'] for c in json.loads(m.group(1))} if m else {}
inject = {'pos': {str(k): [round(v[0], 1), round(v[1], 1)] for k, v in pos.items()}, 'hub': cut,
          'groups': [{'x': round(c[0], 1), 'y': round(c[1], 1), 'r': round(c[2], 1), 'name': names.get(cid, str(cid)), 'n': len(comms[cid])} for cid, c in centers.items()]}

html = html.replace('const nodesDS = new vis.DataSet(RAW_NODES.map(n => ({\n  id: n.id, label: n.label,',
    'const TIDY = ' + json.dumps(inject) + ';\nconst nodesDS = new vis.DataSet(RAW_NODES.map(n => ({\n  id: n.id, label: (n.degree >= TIDY.hub ? n.label : ""), _label: n.label,\n  x: (TIDY.pos[n.id] || [0, 0])[0], y: (TIDY.pos[n.id] || [0, 0])[1],', 1)
html = html.replace("arrows: { to: { enabled: true, scaleFactor: 0.5 } },", "arrows: { to: { enabled: false } },", 1)
html = html.replace("const edgesDS = new vis.DataSet(RAW_EDGES.map((e, i) => ({",
    "const COMM = Object.fromEntries(RAW_NODES.map(n => [n.id, n.community]));\n"
    "const COL = Object.fromEntries(RAW_NODES.map(n => [n.id, (n.color && n.color.background) || '#888']));\n"
    "const tint = (hex, a) => { const h = hex.replace('#', ''); return `rgba(${parseInt(h.slice(0,2),16)},${parseInt(h.slice(2,4),16)},${parseInt(h.slice(4,6),16)},${a})`; };\n"
    "const edgesDS = new vis.DataSet(RAW_EDGES.map((e, i) => ({", 1)
html = html.replace("  width: e.width,\n  color: e.color,",
    "  width: COMM[e.from] === COMM[e.to] ? 0.6 : 0.4,\n"
    "  color: COMM[e.from] === COMM[e.to] ? { color: tint(COL[e.from], 0.35), highlight: '#7DBF78', hover: '#7DBF78' } : { color: 'rgba(170,170,200,0.035)', highlight: '#7DBF78', hover: 'rgba(125,191,120,0.6)' },", 1)
html = re.sub(r"physics: \{\n    enabled: true,.*?stabilization: \{ iterations: 200, fit: true \},\n  \},",
              "physics: { enabled: false },\n  layout: { improvedLayout: false },", html, count=1, flags=re.S)
html = html.replace("nodes: { shape: 'dot', borderWidth: 1.5 },",
    "nodes: { shape: 'dot', borderWidth: 1, font: { color: '#e0e0e0', size: 13, strokeWidth: 3, strokeColor: '#0f0f1a' }, scaling: { min: 4, max: 22 } },", 1)
html = html.replace("edges: { smooth: { type: 'continuous', roundness: 0.2 }, selectionWidth: 3 },",
    "edges: { smooth: false, selectionWidth: 2.5, hoverWidth: 1 },", 1)
html = html.replace("network.once('stabilizationIterationsDone', () => {\n  network.setOptions({ physics: { enabled: false } });\n});",
    """network.once('afterDrawing', () => { network.fit({ animation: false }); const c = network.getViewPosition(); network.moveTo({ position: c, scale: network.getScale() * 0.9 }); });
// group frames + names, drawn under the nodes
network.on('beforeDrawing', (ctx) => {
  for (const g of TIDY.groups) {
    ctx.beginPath(); ctx.arc(g.x, g.y + 14 + g.r, g.r + 8, 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(125,191,120,0.035)'; ctx.fill();
    ctx.strokeStyle = 'rgba(125,191,120,0.18)'; ctx.lineWidth = 1; ctx.stroke();
    if (g.n < 3) continue;
    ctx.font = '700 26px -apple-system, Segoe UI, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(224,224,224,0.75)'; ctx.fillText(g.name + '  ·  ' + g.n, g.x, g.y - 8);
  }
});
// show a node's name on hover even when it is not a hub
network.on('hoverNode', (p) => { const n = nodesDS.get(p.node); if (n && !n.label) nodesDS.update({ id: n.id, label: n._label }); });
network.on('blurNode', (p) => { const n = nodesDS.get(p.node); if (n && n._label && (n._degree || 0) < TIDY.hub) nodesDS.update({ id: n.id, label: '' }); });""", 1)
# shared-concept areas span far-apart groups in this layout: draw one only when a member node is selected
html = html.replace("network.on('afterDrawing', function(ctx) {\n    hyperedges.forEach(h => {",
    "network.on('afterDrawing', function(ctx) {\n    const _sel = new Set(network.getSelectedNodes());\n    hyperedges.filter(h => h.nodes.some(n => _sel.has(n))).forEach(h => {", 1)
assert 'const COMM' in html and 'tint(COL' in html and 'const TIDY' in html and 'beforeDrawing' in html and "physics: { enabled: false },\n  layout" in html, 'graph.html template changed; update tidy-graph.py'
gh.write_text(html)
print('tidied', gh, len(pos), 'nodes', len(centers), 'groups')
