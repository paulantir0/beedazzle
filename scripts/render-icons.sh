#!/usr/bin/env bash
# Renders the extension's icons from the bee-cat (web/src/assets/beedazzle/bee-cat.png) with Python and Pillow:
# icon-16.png is the head and ears only (the whole bee-cat blurs at 16px); icon-32/48/128.png and bee-cat.webp
# (the panel header and setup page, and web/public/bee-cat.webp for the website's small mascots) are the whole bee-cat. icon.svg and icon-small.svg are the earlier "B" mark,
# kept but no longer rendered.
#   bash scripts/render-icons.sh
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
python3 -I - "$root" <<'EOF'
import sys
from PIL import Image
root = sys.argv[1]
icons = f'{root}/extension/icons'
src = Image.open(f'{root}/web/src/assets/beedazzle/bee-cat.png').convert('RGBA')

def square(box):
    im = src.crop(box)
    w, h = im.size
    side = max(w, h)
    out = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    out.paste(im, ((side - w) // 2, (side - h) // 2))
    return out

whole = square(src.getbbox())
head = square((230, 200, 1050, 900))
for size, img in ((16, head), (32, whole), (48, whole), (128, whole)):
    img.resize((size, size), Image.LANCZOS).save(f'{icons}/icon-{size}.png', optimize=True)
    print(f'{icons}/icon-{size}.png')
for out in (f'{icons}/bee-cat.webp', f'{root}/web/public/bee-cat.webp'):
    whole.resize((256, 256), Image.LANCZOS).save(out, quality=88, method=6)
    print(out)
EOF
