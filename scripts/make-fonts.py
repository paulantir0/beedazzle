#!/usr/bin/env python3
"""Cut the website's fonts in web/public/fonts. Needs fontTools and brotli (pip install fonttools brotli).

    python3 scripts/make-fonts.py /path/to/Inter.ttf

- fraunces-N.woff2: web/src/assets/beedazzle/Fraunces.ttf, all axes kept, weights 400-700, Latin.
- fraunces-italic-N.woff2: the italic pinned to one style (opsz 16, wght 400, SOFT 30, WONK 0), Latin.
- inter-N.woff2: Inter 4 variable (the argument), optical size pinned to 14, weights 400-700, Latin.
Caddy caches /fonts/* for a year, so bump N (and the names in tokens.css and index.html) for a new cut.
"""
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

N = 1
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'web/src/assets/beedazzle')
OUT = os.path.join(ROOT, 'web/public/fonts')
LATIN = ('U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,'
         'U+2074,U+20AC,U+2122,U+2190-2193,U+2212,U+2215,U+2318,U+2605,U+FEFF,U+FFFD')


def cut(src, limits, out, features='*'):
    font = instancer.instantiateVariableFont(TTFont(src), limits)
    tmp = out + '.tmp.ttf'
    font.save(tmp)
    subset.main([tmp, f'--unicodes={LATIN}', f'--layout-features={features}', '--flavor=woff2', f'--output-file={out}'])
    os.remove(tmp)
    print(os.path.basename(out), os.path.getsize(out), 'bytes')


cut(os.path.join(SRC, 'Fraunces.ttf'), {'wght': (400, 700)}, os.path.join(OUT, f'fraunces-{N}.woff2'))
cut(os.path.join(SRC, 'Fraunces-Italic.ttf'), {'opsz': 16, 'wght': 400, 'SOFT': 30, 'WONK': 0}, os.path.join(OUT, f'fraunces-italic-{N}.woff2'))
if len(sys.argv) > 1:
    cut(sys.argv[1], {'opsz': 14, 'wght': (400, 700)}, os.path.join(OUT, f'inter-{N}.woff2'),
        'kern,liga,calt,ccmp,locl,mark,mkmk,tnum,case,frac,sups,ss01,cv11')
