#!/usr/bin/env python3
"""Generate public/figure-meta.json (QoL pass). Never touches library.json or dumps.
gen = earliest game (1-6) the figure is usable in; zone = Swap Force movement; tm = Trap Master.
Plain generation numbers only: game titles live in the front-end label table, so a public export can swap them."""
import json, re, collections
L = json.load(open('public/library.json'))
E = {f['id']: f for f in json.load(open('data/catalog_expanded.json'))}
R = json.load(open('data/ref_entries.json'))
G = {'ssa': 1, 'giants': 2, 'swapforce': 3, 'trapteam': 4, 'supercharger': 5, 'imaginators': 6}
slug = lambda s: re.sub(r'[^a-z0-9]+', '-', re.sub(r'\s*-\s*series\s*\d+\s*$', '', s.lower().replace('’', '').replace("'", ''))).strip('-')
_old = lambda s: re.sub(r'[^a-z0-9]+', '-', s.lower().replace('’', '').replace("'", '')).strip('-')
pages = collections.defaultdict(set)          # slug(name) -> games listing it (non-variant sections only)
for page, ents in R.items():
    for e in ents:
        if not re.search(r'Variant|Chase|LightCore|Magic Item|Crystal', e['section'], re.I): pages[slug(e['name'])].add(G[page])
ZONES = {'rocket': ['blast-zone', 'boom-jet'], 'spin': ['free-ranger', 'doom-stone'], 'speed': ['freeze-blade', 'magna-charge'],
         'teleport': ['hoot-loop', 'night-shift'], 'climb': ['wash-buckler', 'spy-rise'], 'dig': ['grilla-drilla', 'rubble-rouser'],
         'bounce': ['fire-kraken', 'rattle-shake'], 'stealth': ['trap-shadow', 'stink-bomb']}
Z = {b: z for z, bs in ZONES.items() for b in bs}
def zone(i):
    b = re.sub(r'-(top|bottom)$', '', i).replace('-sf', '')
    for k in sorted(Z, key=len, reverse=True):
        if b == k or b.endswith('-' + k): return Z[k]
BC = {re.sub(r'[^a-z0-9]', '', nm.lower()): k for k, names in json.load(open('tools/battle-classes.json')).items() for nm in names}
meta = {}
for f in L:
    i, c = f['id'], f['category']; ref = E.get(i, {}).get('ref')
    g = G.get(ref)
    if c == 'trap': g = 4
    elif c == 'trapmaster': g = 4
    elif c == 'swapforce': g = 3
    elif c in ('supercharger',) or (c == 'vehicle'): g = 5
    elif c == 'sensei': g = 6
    elif c == 'skylander' and g: g = min(pages.get(slug(f['name']), {g}) | {g})   # reposes work back to their Series 1 game
    if i.startswith('eon') or 'eon-s-elite' in i or 'eons-elite' in i: g = 0      # 0 = all games
    m = {}
    if g is not None: m['gen'] = g
    if c == 'swapforce': m['zone'] = zone(i)
    if c == 'trapmaster': m['tm'] = 1
    if c == 'item' and i.endswith('creation-crystal'): m['gen'] = 6
    if c == 'sensei':   # Imaginators Battle Class (bc); variants inherit from the base Sensei named inside theirs
        n = re.sub(r'[^a-z0-9]', '', f['name'].lower()); hit = [(len(b), k) for b, k in BC.items() if b in n]
        if hit: m['bc'] = max(hit)[1]
    meta[i] = m
json.dump(meta, open('public/figure-meta.json', 'w'), separators=(',', ':'), sort_keys=True)
print(len(meta), collections.Counter(m.get('gen') for m in meta.values()), collections.Counter(m.get('zone') for m in meta.values() if 'zone' in m))
