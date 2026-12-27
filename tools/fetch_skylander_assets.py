#!/usr/bin/env python3
"""Build the portal's image assets and manifest.

  python3 tools/fetch_skylander_assets.py [--db FILE ...] [--import-dir DIR ...] [--size 256]

What it does
  1. Reads the figure catalog (public/library.json by default; extra --db JSON dumps are
     merged by id) -> id, name, element, category, half.
  2. Writes original element icons (assets/images/elements/<element>.png) and category icons
     (assets/images/types/<category>.png), drawn here, no downloads.
  3. For every figure writes assets/images/characters/<id>.png (+ <slug>.png alias when it
     differs). Source of each portrait, in priority order:
        a. an image you supplied via --import-dir whose file stem matches the figure's id,
           slug, or hex id (e.g. spyro.png, 0x0000.png). It is centre-cropped and masked to a
           circle, so you can drop in art you own/have licence for.
        b. a generated placeholder: element-coloured badge with the figure's initials and
           category glyph. The UI therefore never shows a broken image.
  4. Writes assets/manifest.json mapping every id -> image, alias, element icon, category icon,
     display name, and whether the portrait is 'imported' or 'placeholder'.

Network use: none by default. (Remote fetching of third-party artwork is intentionally not
included; use --import-dir with files you are entitled to use.)
"""
import argparse, json, math, re, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
IMG = ROOT / 'assets' / 'images'
SS = 4  # supersampling factor for smooth edges

ELEMENTS = {  # element -> (light, dark)
    'magic': ('#b58cff', '#5b2bb0'), 'tech': ('#ffcf5a', '#b36b00'), 'water': ('#6fd0ff', '#0a5fb0'),
    'fire': ('#ff9a5a', '#c0260f'), 'earth': ('#c9a06a', '#6b4519'), 'air': ('#d8f0ff', '#5f9ccf'),
    'life': ('#8be36b', '#237a2a'), 'undead': ('#b9c9b0', '#4a5a52'), 'light': ('#fff3a0', '#d9a400'),
    'dark': ('#8a7aa8', '#1c1230'),
}
CATEGORIES = ['skylander', 'giant', 'swapforce', 'trapmaster', 'supercharger', 'sensei', 'trap', 'vehicle', 'item']
NEUTRAL = ('#9aa7b8', '#3a4556')
FONT_CANDIDATES = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
                   '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf']


def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')


def font(px):
    for p in FONT_CANDIDATES:
        if Path(p).exists():
            return ImageFont.truetype(p, px)
    return ImageFont.load_default(px)


def hexrgb(h):
    h = h.lstrip('#'); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def gradient(size, c1, c2):
    """Diagonal gradient, c1 top-left -> c2 bottom-right."""
    g = Image.linear_gradient('L').resize((size, size)).rotate(45, resample=Image.BICUBIC, expand=False)
    g = ImageOps.autocontrast(g)
    return Image.composite(Image.new('RGB', (size, size), hexrgb(c2)), Image.new('RGB', (size, size), hexrgb(c1)), g)


def circle_mask(size):
    m = Image.new('L', (size * SS, size * SS), 0)
    ImageDraw.Draw(m).ellipse((0, 0, size * SS - 1, size * SS - 1), fill=255)
    return m.resize((size, size), Image.LANCZOS)


def glyph(d, kind, cx, cy, r, fill):
    """Original simple pictograms, drawn on an ImageDraw at supersampled coordinates."""
    P = lambda pts: d.polygon([(cx + x * r, cy + y * r) for x, y in pts], fill=fill)
    if kind == 'magic':      # four-point star
        P([(0, -1), (.28, -.28), (1, 0), (.28, .28), (0, 1), (-.28, .28), (-1, 0), (-.28, -.28)])
    elif kind == 'tech':     # gear
        d.ellipse((cx - .72 * r, cy - .72 * r, cx + .72 * r, cy + .72 * r), fill=fill)
        for i in range(8):
            a = i * math.pi / 4; x, y = cx + math.cos(a) * .85 * r, cy + math.sin(a) * .85 * r
            d.ellipse((x - .22 * r, y - .22 * r, x + .22 * r, y + .22 * r), fill=fill)
        d.ellipse((cx - .3 * r, cy - .3 * r, cx + .3 * r, cy + .3 * r), fill=(0, 0, 0, 0))
    elif kind == 'water':    # droplet
        P([(0, -1), (.55, -.1), (.7, .35), (.4, .85), (0, 1), (-.4, .85), (-.7, .35), (-.55, -.1)])
    elif kind == 'fire':     # flame
        P([(0, -1), (.35, -.45), (.75, .05), (.65, .65), (.2, 1), (-.2, 1), (-.65, .65), (-.75, .05), (-.3, -.2), (-.2, -.55)])
    elif kind == 'earth':    # mountain
        P([(-1, .8), (-.35, -.5), (0, .1), (.35, -.8), (1, .8)])
    elif kind == 'air':      # swirl of 3 arcs
        for k, y in enumerate((-.5, 0, .5)):
            w = int(max(2, r * .16))
            d.arc((cx - r + k * .15 * r, cy + (y - .35) * r, cx + .7 * r, cy + (y + .35) * r), 200, 20, fill=fill, width=w)
    elif kind == 'life':     # leaf
        P([(-.9, .9), (-.7, -.2), (-.1, -.85), (.9, -.9), (.8, .05), (.2, .7), (-.4, .8)])
    elif kind == 'undead':   # skull-ish
        d.ellipse((cx - .8 * r, cy - 1 * r, cx + .8 * r, cy + .5 * r), fill=fill)
        d.rectangle((cx - .45 * r, cy + .2 * r, cx + .45 * r, cy + .95 * r), fill=fill)
        for sx in (-.35, .35):
            d.ellipse((cx + sx * r - .2 * r, cy - .35 * r, cx + sx * r + .2 * r, cy + .05 * r), fill=(0, 0, 0, 0))
    elif kind == 'light':    # sun
        d.ellipse((cx - .45 * r, cy - .45 * r, cx + .45 * r, cy + .45 * r), fill=fill)
        for i in range(8):
            a = i * math.pi / 4
            d.line((cx + math.cos(a) * .65 * r, cy + math.sin(a) * .65 * r, cx + math.cos(a) * 1 * r, cy + math.sin(a) * 1 * r), fill=fill, width=int(max(2, r * .14)))
    elif kind == 'dark':     # crescent
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=fill)
        d.ellipse((cx - .35 * r, cy - 1.05 * r, cx + 1.25 * r, cy + .95 * r), fill=(0, 0, 0, 0))
    # categories
    elif kind == 'skylander':  # shield
        P([(-.8, -.8), (.8, -.8), (.8, .1), (0, 1), (-.8, .1)])
    elif kind == 'giant':      # tall figure
        d.ellipse((cx - .35 * r, cy - 1 * r, cx + .35 * r, cy - .3 * r), fill=fill); P([(-.7, -.2), (.7, -.2), (.5, 1), (-.5, 1)])
    elif kind == 'swapforce':  # two halves with swap arrows
        P([(-1, -.9), (1, -.9), (1, -.1), (-1, -.1)]); P([(-1, .1), (1, .1), (1, .9), (-1, .9)])
    elif kind == 'trapmaster': # crystal
        P([(0, -1), (.7, -.2), (.45, 1), (-.45, 1), (-.7, -.2)])
    elif kind == 'supercharger':  # bolt
        P([(.2, -1), (-.7, .15), (-.05, .15), (-.25, 1), (.7, -.2), (.05, -.2)])
    elif kind == 'sensei':     # diamond
        P([(0, -1), (1, 0), (0, 1), (-1, 0)])
    elif kind == 'trap':       # hexagon
        P([(math.cos(a) , math.sin(a)) for a in [i * math.pi / 3 for i in range(6)]])
    elif kind == 'vehicle':    # wheel
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=fill); d.ellipse((cx - .55 * r, cy - .55 * r, cx + .55 * r, cy + .55 * r), fill=(0, 0, 0, 0))
    else:                      # item: square gem
        P([(-.8, -.8), (.8, -.8), (.8, .8), (-.8, .8)])


def badge(size, colors, kind, text=None, sub=None):
    """Circular gradient badge; glyph centred (or small corner glyph with initials)."""
    S = size * SS
    base = gradient(S, *colors).convert('RGBA')
    ov = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    d.ellipse((S * .04, S * .04, S * .96, S * .96), outline=(255, 255, 255, 200), width=int(S * .03))
    if text:
        f = font(int(S * (.36 if len(text) < 3 else .3)))
        d.text((S / 2, S * .46), text, font=f, fill=(255, 255, 255, 255), anchor='mm', stroke_width=int(S * .012), stroke_fill=(0, 0, 0, 90))
        if sub:
            glyph(d, sub, S / 2, S * .78, S * .09, (255, 255, 255, 220))
    else:
        glyph(d, kind, S / 2, S / 2, S * .27, (255, 255, 255, 235))
    # glyph holes use (0,0,0,0) fill -> need to punch through; composite via alpha_composite handles overlay only,
    # so punch holes by re-applying where overlay alpha==0 inside glyph: simple approach, draw holes on base tint
    out = Image.alpha_composite(base, ov)
    out.putalpha(circle_mask(size).resize((S, S), Image.LANCZOS))
    return out.resize((size, size), Image.LANCZOS)


def initials(name):
    words = [w for w in re.split(r'[\s\-]+', re.sub(r'\(.*?\)', '', name)) if w and w.lower() not in ('jr', 'sf')]
    if len(words) == 1:
        return words[0][:2].capitalize()
    return (words[0][0] + words[1][0]).upper()


def normalize_import(path, size):
    im = ImageOps.exif_transpose(Image.open(path)).convert('RGBA')
    im = ImageOps.fit(im, (size, size), Image.LANCZOS, centering=(.5, .35))  # portrait bias: keep the head
    im.putalpha(circle_mask(size))
    return im


def load_catalog(paths):
    figs = {}
    for p in paths:
        data = json.load(open(p))
        if isinstance(data, dict):
            data = data.get('figures') or next((v for v in data.values() if isinstance(v, list)), [])
        for f in data:
            if not isinstance(f, dict) or 'id' not in f:
                continue
            fid = str(f['id'])
            if not re.fullmatch(r'[a-z0-9][a-z0-9._-]*', fid, re.I):
                print(f'skip unsafe id {fid!r}', file=sys.stderr); continue
            figs.setdefault(fid, {}).update(f)
    return figs


def index_imports(dirs):
    idx = {}
    for d in dirs:
        for p in sorted(Path(d).rglob('*')):
            if p.suffix.lower() in ('.png', '.jpg', '.jpeg', '.webp'):
                idx.setdefault(p.stem.lower(), p); idx.setdefault(slug(p.stem), p)
    return idx


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--db', action='append', default=[], help='extra JSON dump(s) merged by id')
    ap.add_argument('--import-dir', action='append', default=[], help='dir of portraits you supply (named by id/slug/hex id)')
    ap.add_argument('--size', type=int, default=256)
    a = ap.parse_args()

    figs = load_catalog([ROOT / 'public' / 'library.json'] + [Path(p) for p in a.db])
    imports = index_imports(a.import_dir)
    for sub in ('characters', 'elements', 'types'):
        (IMG / sub).mkdir(parents=True, exist_ok=True)

    for el, cols in ELEMENTS.items():
        badge(a.size, cols, el).save(IMG / 'elements' / f'{el}.png', optimize=True)
    for cat in CATEGORIES:
        badge(a.size, NEUTRAL, cat).save(IMG / 'types' / f'{cat}.png', optimize=True)
    badge(a.size, NEUTRAL, 'item').save(IMG / 'characters' / '_placeholder.png', optimize=True)

    manifest = {'version': 1, 'placeholder': 'images/characters/_placeholder.png', 'figures': {}}
    for fid, f in figs.items():
        el = (f.get('element') or '').lower(); cat = (f.get('category') or '').lower()
        name = f.get('name') or fid
        if f.get('half'):
            name_disp = f"{name} ({f['half']})"
        else:
            name_disp = name
        s = slug(fid); src = imports.get(fid.lower()) or imports.get(s)
        if src:
            img, kind = normalize_import(src, a.size), 'imported'
        else:
            img = badge(a.size, ELEMENTS.get(el, NEUTRAL), el or 'item', initials(name), cat if cat in CATEGORIES else None)
            kind = 'placeholder'
        img.save(IMG / 'characters' / f'{fid}.png', optimize=True)
        alias = slug(name)
        if alias != fid and not f.get('half'):
            img.save(IMG / 'characters' / f'{alias}.png', optimize=True)
        else:
            alias = None
        manifest['figures'][fid] = {
            'name': name_disp, 'element': el or None, 'category': cat or None,
            'image': f'images/characters/{fid}.png', 'alias': f'images/characters/{alias}.png' if alias else None,
            'element_icon': f'images/elements/{el}.png' if el in ELEMENTS else None,
            'type_icon': f'images/types/{cat}.png' if cat in CATEGORIES else None,
            'source': kind,
        }
    (ROOT / 'assets' / 'manifest.json').write_text(json.dumps(manifest, indent=1))
    n_imp = sum(1 for v in manifest['figures'].values() if v['source'] == 'imported')
    print(f"{len(figs)} figures: {n_imp} imported, {len(figs) - n_imp} placeholder; {len(ELEMENTS)} element icons, {len(CATEGORIES)} type icons")


if __name__ == '__main__':
    main()
