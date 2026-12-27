"""Split the full project graph into a backend-only and a frontend-only graph, each with its own
graph.html, and write docs/project-graph/index.html: one page with tabs (Full, Backend, Frontend).
Called by scripts/project-graph.sh after build-graph.py. No LLM calls."""
import json, subprocess, shutil
from pathlib import Path
from networkx.readwrite import json_graph
from graphify.cluster import cluster
from graphify.export import to_json

BE = Path(__file__).resolve().parent.parent
PUB = BE / 'docs/project-graph'
full = json.loads((BE / 'graphify-out/graph.json').read_text())
CODE_DIRS = ('src/', 'prisma/', 'tests/', 'scripts/')


def side(n):
    if n['id'].startswith('fe_'): return 'frontend'
    if str(n.get('source_file', '')).startswith(CODE_DIRS): return 'backend'
    return None


def tidy(out):
    import sys
    subprocess.run([sys.executable, str(BE / 'scripts/tidy-graph.py'), str(out / 'graph.json'), str(out / 'graph.html')], check=True)


def build(name):
    keep = {n['id'] for n in full['nodes'] if side(n) == name}
    data = dict(full, nodes=[dict(n) for n in full['nodes'] if n['id'] in keep],
                links=[l for l in full['links'] if l['source'] in keep and l['target'] in keep], hyperedges=[])
    G = json_graph.node_link_graph(data, edges='links')
    comms = cluster(G)
    out = PUB / name / 'graphify-out'
    out.mkdir(parents=True, exist_ok=True)
    # Derived only from the main graph, which has its own shrink guard; a smaller side graph is legitimate.
    to_json(G, comms, str(out / 'graph.json'), force=True)
    labels = {str(c): G.nodes[max(m, key=G.degree)].get('label', str(c))[:60] for c, m in comms.items()}
    (out / '.graphify_labels.json').write_text(json.dumps(labels))
    subprocess.run(['graphify', 'export', 'html'], cwd=PUB / name, check=True, stdout=subprocess.DEVNULL)
    tidy(out)
    return {'nodes': G.number_of_nodes(), 'edges': G.number_of_edges(), 'groups': len(comms)}


stats = {'full': {'nodes': len(full['nodes']), 'edges': len(full['links']), 'groups': len({n.get('community') for n in full['nodes']})}}
for s in ('backend', 'frontend'): stats[s] = build(s)
tidy(PUB / 'graphify-out')
tpl = (BE / 'scripts/graph-index.tpl').read_text()
(PUB / 'index.html').write_text(tpl.replace('/*STATS*/{}', json.dumps(stats)))
print('split graphs:', ', '.join(f"{k} {v['nodes']} nodes" for k, v in stats.items()))
print('Open', PUB / 'index.html')
