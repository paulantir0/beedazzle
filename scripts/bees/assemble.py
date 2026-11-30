#!/usr/bin/env python3
"""Renders the five crew sheets in headless Chrome (render.html) and writes sheets/*.webp plus preview.png.
Run: python3 make_crew.py && python3 assemble.py"""
import base64, io, os, re, subprocess, sys
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
CREW = ['captain', 'flag', 'bow', 'headphones', 'lookout']
FRAMES = [12, 6, 12, 12, 6, 12]
ROWS = ['idle', 'blink', 'look', 'wave', 'squash', 'cheer']

def render(name):
    return subprocess.Popen(['google-chrome', '--headless=new', '--no-sandbox', '--disable-gpu-sandbox', '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--allow-file-access-from-files',
        '--user-data-dir=' + os.path.join(HERE, 'work', 'profile-' + name), '--virtual-time-budget=20000',
        '--dump-dom', 'file://' + os.path.join(HERE, 'render.html') + '?char=' + name],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

procs = {n: render(n) for n in CREW}
big = {}
for n, pr in procs.items():
    dom = pr.communicate()[0].decode()
    m = re.search(r'<pre id="out">([^<]*)</pre>', dom)
    if not m or not m.group(1).startswith('data:image/png;base64,'):
        sys.exit('render failed for %s: %s' % (n, (m.group(1) if m else dom)[:600]))
    im = Image.open(io.BytesIO(base64.b64decode(m.group(1).split(',', 1)[1]))).convert('RGBA')
    assert im.size == (3072, 1536), im.size
    big[n] = im
    im.save(os.path.join(HERE, 'work', n + '@2x.png'))
    small = im.resize((1536, 768), Image.LANCZOS)
    small.save(os.path.join(HERE, 'sheets', n + '.webp'), 'WEBP', quality=90, method=6)
    # clipping and framing report
    worst, feet = 99, []
    for r, nf in enumerate(FRAMES):
        for f in range(nf):
            cell = small.crop((f * 128, r * 128, f * 128 + 128, r * 128 + 128))
            box = cell.getchannel('A').point(lambda a: 255 if a > 12 else 0).getbbox()
            margin = min(box[0], box[1], 128 - box[2], 128 - box[3])
            if margin < worst: worst, where = margin, (ROWS[r], f, box)
            if r == 0: feet.append(box[3])
    print('%-10s %6d bytes  smallest margin %dpx at %s  idle bottom y=%d..%d' % (
        n, os.path.getsize(os.path.join(HERE, 'sheets', n + '.webp')), worst, where, min(feet), max(feet)))

# contact image: for each bee, idle 0 then three frames of every row, on white and on near-black
picks = [(0, 0), (0, 3), (0, 6), (1, 1), (1, 2), (1, 4), (2, 3), (2, 6), (2, 8), (3, 1), (3, 4), (3, 7),
         (4, 0), (4, 1), (4, 3), (5, 2), (5, 4), (5, 9)]
C = 128
W, Hh = len(picks) * C, len(CREW) * C
prev = Image.new('RGB', (W, Hh * 2), (255, 255, 255))
for k, bg in enumerate([(255, 255, 255), (10, 10, 12)]):
    panel = Image.new('RGBA', (W, Hh), bg + (255,))
    for j, n in enumerate(CREW):
        sm = Image.open(os.path.join(HERE, 'sheets', n + '.webp')).convert('RGBA')
        for i, (r, f) in enumerate(picks):
            panel.alpha_composite(sm.crop((f * C, r * C, f * C + C, r * C + C)), (i * C, j * C))
    prev.paste(panel.convert('RGB'), (0, k * Hh))
prev.save(os.path.join(HERE, 'preview.png'))
# a closer look for checking the accessories: 2x cells
close = Image.new('RGBA', (5 * 256, 4 * 256), (255, 255, 255, 255))
for j, n in enumerate(CREW):
    for i, (r, f) in enumerate([(0, 0), (3, 4), (5, 4), (2, 3)]):
        if i == 3: close.paste((10, 10, 12, 255), (j * 256, i * 256, j * 256 + 256, i * 256 + 256))
        close.alpha_composite(big[n].crop((f * 256, r * 256, f * 256 + 256, r * 256 + 256)), (j * 256, i * 256))
close.convert('RGB').save(os.path.join(HERE, 'work', 'closeup.png'))
