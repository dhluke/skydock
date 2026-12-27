#!/usr/bin/env python3
"""Render the SkyDock crystal (same geometry as the header SVG) to PWA icons. Pure Pillow, no network/image-gen.
Usage: python3 -I tools/make-pwa-icons.py [outdir=public/icons]"""
import sys, os
from PIL import Image, ImageDraw
out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'public', 'icons')
os.makedirs(out, exist_ok=True)
BG, GOLD = (10, 19, 48), (224, 180, 76)
STOPS = [(0, (226, 200, 255)), (.5, (154, 88, 255)), (1, (58, 20, 120))]
def grad(t):
    for (a, ca), (b, cb) in zip(STOPS, STOPS[1:]):
        if t <= b:
            u = (t - a) / (b - a); return tuple(int(ca[i] + (cb[i] - ca[i]) * u) for i in range(3))
    return STOPS[-1][1]
def render(size, scale):          # scale = crystal height as a fraction of the icon (smaller for maskable safe zone)
    S = size * 4
    im = Image.new('RGB', (S, S), BG); d = ImageDraw.Draw(im)
    h = S * scale; k = h / 48; w = 40 * k
    ox, oy = (S - w) / 2, (S - h) / 2
    P = lambda x, y: (ox + x * k, oy + y * k)
    poly = [P(20, 2), P(34, 16), P(20, 46), P(6, 16)]
    g = Image.new('RGB', (S, S)); gd = ImageDraw.Draw(g)
    for i in range(S):                       # diagonal gradient across the crystal box
        t = i / (S - 1); gd.line([(i, 0), (0, i)], fill=grad(t * .5)); gd.line([(S - 1, i), (i, S - 1)], fill=grad(.5 + t * .5))
    m = Image.new('L', (S, S), 0); ImageDraw.Draw(m).polygon(poly, fill=255)
    im.paste(g, (0, 0), m); d = ImageDraw.Draw(im)
    d.line(poly + [poly[0]], fill=GOLD, width=max(2, int(1.5 * k)), joint='curve')
    lw = max(1, int(.8 * k)); fc = (200, 190, 230)
    d.line([P(6, 16), P(34, 16)], fill=fc, width=lw); d.line([P(20, 2), P(15, 16), P(20, 46)], fill=fc, width=lw); d.line([P(20, 2), P(25, 16), P(20, 46)], fill=fc, width=lw)
    return im.resize((size, size), Image.LANCZOS)
for name, size, sc in [('icon-192.png', 192, .72), ('icon-512.png', 512, .72), ('icon-maskable-512.png', 512, .54), ('apple-touch-icon.png', 180, .72)]:
    render(size, sc).save(os.path.join(out, name), optimize=True)
print('ok', out)
