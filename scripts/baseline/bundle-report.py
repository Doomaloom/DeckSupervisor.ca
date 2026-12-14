#!/usr/bin/env python3
"""Read-only bundle report. Usage: bundle-report.py <dist-dir> [<manifest-dist-dir>] -> JSON on stdout.
gzip sizes use zlib level 9 (comparable between runs, not byte-identical to any CDN)."""
import gzip, hashlib, json, os, sys

def files(root):
    out = {}
    for d, _, names in os.walk(root):
        for n in names:
            p = os.path.join(d, n)
            rel = os.path.relpath(p, root)
            if rel.startswith('.vite'):
                continue
            b = open(p, 'rb').read()
            out[rel] = {'raw': len(b), 'gzip': len(gzip.compress(b, 9, mtime=0)), 'sha256': hashlib.sha256(b).hexdigest()[:16]}
    return out

dist = sys.argv[1]
fs = files(dist)
res = {'files': dict(sorted(fs.items()))}
tot = {}
for ext in ('js', 'css'):
    sel = [v for k, v in fs.items() if k.endswith('.' + ext)]
    tot[ext] = {'count': len(sel), 'raw': sum(v['raw'] for v in sel), 'gzip': sum(v['gzip'] for v in sel)}
tot['all'] = {'count': len(fs), 'raw': sum(v['raw'] for v in fs.values()), 'gzip': sum(v['gzip'] for v in fs.values())}
res['totals'] = tot
if len(sys.argv) > 2:
    m = json.load(open(os.path.join(sys.argv[2], '.vite', 'manifest.json')))
    entries = [v['file'] for v in m.values() if v.get('isEntry')]
    dyn = []
    importers = {}
    for k, v in m.items():
        for d in v.get('dynamicImports', []):
            importers.setdefault(d, set()).add(v.get('src') or k)
    for k, v in m.items():
        if v.get('isDynamicEntry'):
            dyn.append({'chunk': v['file'], 'src': v.get('src'), 'imported_dynamically_from_chunks': sorted(importers.get(k, []))})
    res['entry_chunks'] = entries
    res['dynamic_chunks'] = sorted(dyn, key=lambda x: x['chunk'])
    res['entry_static_imports'] = sorted({i for v in m.values() if v.get('isEntry') for i in v.get('imports', [])})
print(json.dumps(res, indent=1))
