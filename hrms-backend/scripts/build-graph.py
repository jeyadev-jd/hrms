"""Rebuild the project knowledge graph: backend code + frontend code + SRS + docs.

No LLM calls. Code is parsed (AST). Docs (SRS, AGENTS.md, README...) reuse the semantic
extraction Claude produced via `/graphify`, stored in graphify-out/cache/semantic. A doc that
changed since then has no cache entry: it is listed as STALE and left out until you run
`/graphify hrms-backend --update` (run from the repo root) in Claude Code.

Run with the graphify interpreter:  $(cat graphify-out/.graphify_python) scripts/build-graph.py
"""
import json, re, subprocess, sys
from pathlib import Path

from graphify.detect import detect
from graphify.extract import collect_files, extract
from graphify.cache import check_semantic_cache
from graphify.build import build_from_json
from graphify.cluster import cluster, score_all
from graphify.analyze import god_nodes, surprising_connections, suggest_questions
from graphify.report import generate
from graphify.export import to_json

BE = Path(__file__).resolve().parent.parent
FE = BE.parent / 'hrms-frontend'
OUT = BE / 'graphify-out'


def code_extract(root: Path):
    d = detect(root)
    files = []
    for f in d['files'].get('code', []):
        p = Path(f)
        files.extend(collect_files(p) if p.is_dir() else [p])
    return d, extract(files, cache_root=root)


def main():
    import os
    os.chdir(BE)
    det, ast = code_extract(BE)
    nodes, edges = list(ast['nodes']), list(ast['edges'])
    ids = {n['id'] for n in nodes}

    # SRS requirement + area nodes, implemented_by edges from FR-IDs cited in backend code
    subprocess.run([sys.executable, str(BE / 'scripts/srs_graph.py')], check=True, stdout=subprocess.DEVNULL)
    srs = json.loads((BE / 'docs/srs-graph/srs-graph.json').read_text())
    for n in srs['nodes']:
        if n['id'] not in ids: nodes.append(n); ids.add(n['id'])
    edges += srs['links']

    # Claude's doc extraction from cache
    docs = [f for k in ('document', 'paper') for f in det['files'].get(k, []) if not f.endswith('.pdf')]
    docs.append(str(FE / 'AGENTS.md'))
    c_nodes, c_edges, c_hyper, stale = check_semantic_cache(docs)
    for n in c_nodes:
        if n['id'] not in ids: nodes.append(n); ids.add(n['id'])
    edges += c_edges

    # Frontend code, ids prefixed fe_
    fe_det, fe = code_extract(FE)
    for n in fe['nodes']:
        n = dict(n, id='fe_' + n['id'], source_file='../hrms-frontend/' + n.get('source_file', ''))
        if n['id'] not in ids: nodes.append(n); ids.add(n['id'])
    for e in fe['edges']:
        edges.append(dict(e, source='fe_' + e['source'], target='fe_' + e['target'], source_file='../hrms-frontend/' + e.get('source_file', '')))
    fe_files = {n['source_file'][len('../hrms-frontend/'):]: n['id'] for n in nodes
                if n['id'].startswith('fe_') and n.get('source_location') == 'L1' and n['label'] == Path(n['source_file']).name}
    grep = subprocess.run(['grep', '-rnoE', r'FR-[A-Z]+-[0-9]{3}', 'src'], cwd=FE, capture_output=True, text=True).stdout
    for row in grep.splitlines():
        f, _, ref = row.split(':', 2)
        s = 'srs_' + ref.lower().replace('-', '_')
        if f in fe_files and s in ids:
            edges.append({'source': s, 'target': fe_files[f], 'relation': 'implemented_by', 'confidence': 'EXTRACTED', 'confidence_score': 1.0, 'weight': 1.0, 'source_file': '../hrms-frontend/' + f})

    ex = {'nodes': nodes, 'edges': edges, 'hyperedges': c_hyper, 'input_tokens': 0, 'output_tokens': 0}
    G = build_from_json(ex)
    comms = cluster(G)
    coh = score_all(G, comms)
    # Name each community after its best-connected node (Claude-chosen names are replaced on a script rebuild).
    labels = {cid: G.nodes[max(m, key=G.degree)].get('label', str(cid))[:60] for cid, m in comms.items()}
    gods, surprises = god_nodes(G), surprising_connections(G, comms)
    det['files']['code'] = det['files'].get('code', []) + fe_det['files'].get('code', [])
    report = generate(G, comms, coh, labels, gods, surprises, det, {'input': 0, 'output': 0}, '.', suggested_questions=suggest_questions(G, comms, labels))
    OUT.mkdir(exist_ok=True)
    (OUT / 'GRAPH_REPORT.md').write_text(report)
    (OUT / '.graphify_labels.json').write_text(json.dumps({str(k): v for k, v in labels.items()}))
    to_json(G, comms, str(OUT / 'graph.json'))
    subprocess.run(['graphify', 'export', 'html'], cwd=BE, check=True, stdout=subprocess.DEVNULL)
    pub = BE / 'docs/project-graph/graphify-out'
    pub.mkdir(parents=True, exist_ok=True)
    for f in ('graph.json', 'graph.html', 'GRAPH_REPORT.md'):
        (pub / f).write_bytes((OUT / f).read_bytes())
    (BE / 'docs/SRS_COVERAGE.md').write_text(subprocess.run([sys.executable, str(BE / 'scripts/srs_graph.py'), '--coverage'], capture_output=True, text=True, check=True).stdout)
    print(f'graph: {G.number_of_nodes()} nodes, {G.number_of_edges()} edges, {len(comms)} communities')
    if stale:
        print('STALE docs (changed since last /graphify, left out):', *[Path(s).name for s in stale])


if __name__ == '__main__':
    main()
