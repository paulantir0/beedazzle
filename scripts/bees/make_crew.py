#!/usr/bin/env python3
"""Bee crew meshes: the BeeDazzle bee (make_bee.py) split into animatable nodes, plus one accessory
per crew member. Writes meshes.js (window.BEE) for render.html.  Run: python3 make_crew.py"""
import json, math, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from make_bee import *   # noqa: the original generator's helpers, palette and body

NAVY, NAVY_DK, CAPWHITE, CAPSHADE = srgb('#2B3A67'), srgb('#1A2036'), srgb('#FFFFFF'), srgb('#D5DDEC')
GOLD, GOLD_DK = srgb('#FFC533'), srgb('#D99A12')
BOW, BOW_DEEP = srgb('#FF5C8A'), srgb('#D93668')
HP, HP_DEEP, HP_LIGHT = srgb('#8B5CF6'), srgb('#5B3FC4'), srgb('#CDBDFF')
FLAG, FLAG_DEEP, WOOD = srgb('#FF5A4D'), srgb('#D93A3A'), srgb('#9A6A45')
TEAL, TEAL_DK, LENS = srgb('#2FA8A0'), srgb('#1E7C7A'), srgb('#CFEFFF')
TONGUE = srgb('#FF8FA3')

class Frame:
    def __init__(s, o, x, y, z): s.o, s.x, s.y, s.z = o, x, y, z
    def vec(s, v): return add(add(mul(s.x, v[0]), mul(s.y, v[1])), mul(s.z, v[2]))
    def pt(s, p): return add(s.o, s.vec(p))
    def ell(s, c, r, color, nu=10, nv=16):
        return ellipsoid(s.pt(c), (s.vec((r[0], 0, 0)), s.vec((0, r[1], 0)), s.vec((0, 0, r[2]))), color, nu, nv)
    def tube(s, path, radii, color, n=14): return tube([s.pt(p) for p in path], radii, color, n)
    def tilt(s, a, o=(0, 0, 0)):
        """rotate about local x: positive tips the front (z) down"""
        c, sn = math.cos(a), math.sin(a)
        return Frame(s.pt(o), s.x, s.vec((0, c, sn)), s.vec((0, -sn, c)))

WORLD = Frame((0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1))

def top_point(x, z):
    r, _ = profile(t_of_z(z))
    ph = math.acos(max(-1, min(1, x / r)))
    return (x, r * math.sin(ph) * BODY_YS, z)

def top_frame(x, z):
    e = 1e-3
    p0 = top_point(x, z)
    n = norm(cross(sub(top_point(x, z + e), p0), sub(top_point(x + e, z), p0)))
    if n[1] < 0: n = mul(n, -1)
    sx = norm(sub((1, 0, 0), mul(n, n[0])))
    return Frame(p0, sx, n, cross(sx, n))

def cyl(A, d, t0, t1, r, color, n=14):
    e = 0.006
    return tube([add(A, mul(d, t)) for t in (t0, t0 + e, t1 - e, t1)], [0, r, r, 0], color, n)

# ------------------------------------------------------------ the bee, in pieces
def build_blush(b):
    for sx in (1, -1):
        c, n = face_point(sx * 0.262, -0.070)
        side, up = frame(n)
        b.part(ellipsoid(sub(c, mul(n, 0.004)), (mul(side, 0.058), mul(n, 0.011), mul(up, 0.038)), BLUSH, 6, 16))

def build_smile(b):
    path, radii = [], []
    N = 12
    for i in range(N + 1):
        s = -1 + 2 * i / N
        p, n = face_point(0.060 * s, -0.070 + 0.036 * s * s)
        path.append(add(p, mul(n, 0.002)))
        radii.append(0.012 * math.sqrt(max(0.0, 1 - s ** 6)))
    b.part(tube(path, radii, MOUTH, 8))

def build_mouth_open(b):
    c, n = face_point(0, -0.086)
    side, up = frame(n)
    b.part(ellipsoid(sub(c, mul(n, 0.004)), (mul(side, 0.052), mul(n, 0.014), mul(up, 0.042)), MOUTH, 8, 16))
    c, n = face_point(0, -0.104)
    side, up = frame(n)
    b.part(ellipsoid(add(c, mul(n, 0.004)), (mul(side, 0.030), mul(n, 0.010), mul(up, 0.017)), TONGUE, 6, 12))

def build_eyes(b):
    for sx in (1, -1):
        c, n = face_point(sx * 0.150, 0.045)
        side, up = frame(n)
        ru, rv, rn = 0.082, 0.104, 0.052
        centre = sub(c, mul(n, 0.012))
        b.part(ellipsoid(centre, (mul(side, ru), mul(n, rn), mul(up, rv)),
                         lambda x, y, z: lerp(EYE_RIM, EYE, smooth(0.0, 0.8, y)), 12, 20))
        for (du, dv, r) in ((-0.026, 0.036, 0.027), (0.026, -0.034, 0.012)):
            h = rn * math.sqrt(max(0.0, 1 - (du / ru) ** 2 - (dv / rv) ** 2))
            pc = add(centre, add(add(mul(side, du), mul(up, dv)), mul(n, h - r * 0.25)))
            b.part(ellipsoid(pc, (mul(side, r), mul(n, r * 0.55), mul(up, r)), WHITE, 7, 12))

def build_lids(b, kind):
    for sx in (1, -1):
        path, radii = [], []
        N = 12
        for i in range(N + 1):
            s = -1 + 2 * i / N
            y = 0.012 + 0.072 * (1 - s * s) if kind == 'happy' else 0.052 - 0.026 * (1 - s * s)
            p, n = face_point(sx * 0.150 + 0.074 * s, y)
            path.append(add(p, mul(n, 0.005)))
            radii.append(0.0165 * math.sqrt(max(0.0, 1 - s ** 6)))
        b.part(tube(path, radii, EYE, 8))

def foot(sx, z):
    ang = math.radians(-62)
    p = body_point(t_of_z(z), math.atan2(math.sin(ang), sx * math.cos(ang)))
    out = norm((p[0], p[1] * 0.9, 0.0))
    side = norm(cross(out, (0.0, 0.0, 1.0)))
    return ellipsoid(add(p, mul(out, 0.022)), (mul(side, 0.036), mul(out, 0.062), (0, 0, 0.036)), INK, 8, 12)

def build_rest(b):
    for sx in (1, -1):
        base = sub(body_point(t_of_z(0.21), math.atan2(1.0, sx * 0.26)), (0.0, 0.03, 0.0))
        tip = (sx * 0.215, 0.565, 0.375)
        path = bezier(base, add(base, (sx * 0.02, 0.17, 0.0)), add(tip, (-sx * 0.05, 0.0, -0.12)), tip, 12)
        radii = [0.021 - 0.005 * i / 12 for i in range(13)]
        radii[0] = radii[-1] = 0.0
        b.part(tube(path, radii, INK, 8))
        b.part(ellipsoid(tip, ((0.047, 0, 0), (0, 0.047, 0), (0, 0, 0.047)), HONEY, 9, 14))
        for z in (-0.01, -0.18):
            b.part(foot(sx, z))
    tail_z = BODY_ZC - BODY_A
    b.part(tube([(0, 0.0, tail_z + 0.05 - 0.02 * i) for i in range(8)],
                [0.0, 0.040, 0.046, 0.040, 0.032, 0.022, 0.012, 0.0], INK, 10))

# ------------------------------------------------------------ accessories
def acc_captain(b):
    K = 1.3
    f = top_frame(0.0, 0.125).tilt(-0.02)
    f = Frame(f.pt((0, 0.012, 0)), mul(f.x, K), mul(f.y, K), mul(f.z, K))
    b.part(f.tube([(0, -0.05, 0), (0, -0.04, 0), (0, 0.05, 0), (0, 0.056, 0)], [0, 0.120 * K, 0.120 * K, 0], NAVY, 20))
    crown = f.tilt(-0.16, (0, 0.05, 0))
    b.part(crown.ell((0, 0.038, 0.0), (0.172, 0.052, 0.160),
                     lambda x, y, z: lerp(CAPSHADE, CAPWHITE, smooth(-0.7, 0.1, y)), 10, 22))
    b.part(crown.ell((0, 0.092, 0), (0.03, 0.012, 0.03), CAPSHADE, 5, 10))      # button on top
    visor = f.tilt(0.30, (0, 0.004, 0.085))
    b.part(visor.ell((0, 0, 0.05), (0.112, 0.013, 0.075), NAVY_DK, 8, 20))
    b.part(f.ell((0, 0.028, 0.118), (0.036, 0.034, 0.016), GOLD, 8, 14))        # badge
    b.part(f.ell((0, 0.028, 0.130), (0.017, 0.016, 0.008), GOLD_DK, 6, 10))

def acc_bow(b):
    f = top_frame(-0.115, 0.125)
    f = Frame(f.pt((0, -0.012, 0)), mul(f.x, 1.22), mul(f.y, 1.22), mul(f.z, 1.22)).tilt(-0.25)
    for sg in (1, -1):
        rows = ellipsoid((sg * 0.095, 0.070, 0), ((0.095, 0, 0), (0, 0.082, 0), (0, 0, 0.040)),
                         lambda x, y, z: lerp(BOW_DEEP, BOW, smooth(-0.9, 0.1, sg * x)), 12, 18)
        out = []
        for ring in rows:
            r2 = []
            for p, c in ring:
                s = max(0.0, sg * p[0] / 0.19)
                k = 0.30 + 0.70 * smooth(0.0, 0.75, s)
                r2.append((f.pt((p[0], 0.070 + (p[1] - 0.070) * k + 0.030 * s, p[2] * k)), c))
            out.append(r2)
        b.part(out)
        # ribbon tails
        b.part(f.tilt(0.0).ell((sg * 0.050, 0.020, 0.030), (0.030, 0.050, 0.018), BOW_DEEP, 6, 10))
    b.part(f.ell((0, 0.070, 0.004), (0.040, 0.046, 0.046), BOW_DEEP, 8, 14))

def acc_headphones(b):
    zc, R = 0.095, 0.372
    path = [(R * math.cos(a), R * 0.955 * math.sin(a) + 0.004, zc)
            for a in [math.radians(-6 + 192 * i / 28) for i in range(29)]]
    b.part(tube(path, [0.0] + [0.024] * 27 + [0.0], HP_DEEP, 10))
    for sx in (1, -1):
        b.part(ellipsoid((sx * 0.352, -0.035, zc), ((0.046, 0, 0), (0, 0.118, 0), (0, 0, 0.118)), STRIPE_LIT, 10, 20))
        b.part(ellipsoid((sx * 0.385, -0.035, zc), ((0.050, 0, 0), (0, 0.105, 0), (0, 0, 0.105)), HP, 10, 20))
        b.part(ellipsoid((sx * 0.420, -0.035, zc), ((0.022, 0, 0), (0, 0.055, 0), (0, 0, 0.055)), HP_LIGHT, 8, 16))

FLAG_PIVOT = (0.345, -0.10, 0.24)
def acc_flag(b):
    bot, top = (0.345, -0.27, 0.24), (0.350, 0.50, 0.24)
    d = norm(sub(top, bot)); L = math.sqrt(dot(sub(top, bot), sub(top, bot)))
    b.part(cyl(bot, d, 0, L, 0.017, WOOD, 10))
    b.part(ellipsoid(add(top, mul(d, 0.02)), ((0.032, 0, 0), (0, 0.032, 0), (0, 0, 0.032)), GOLD, 8, 12))
    b.part(ellipsoid(FLAG_PIVOT, ((0.046, 0, 0), (0, 0.040, 0), (0, 0, 0.046)), INK, 8, 12))   # the hand
    # pennant: a wavy triangle flying outward
    NU, NV, LEN = 16, 10, 0.205
    y_mid, half = 0.375, 0.105
    rows = []
    for i in range(-1, NU + 2):
        u = min(1.0, max(0.0, i / NU))
        x = 0.352 + LEN * u
        h = 0.0 if i in (-1, NU + 1) else half * (1 - u) + 0.007
        th = 0.0 if i in (-1, NU + 1) else 0.010
        wz = 0.035 * math.sin(u * math.pi * 1.7) * math.sqrt(u)
        col = lerp(FLAG, FLAG_DEEP, smooth(0.5, 1.0, u))
        rows.append([((x, y_mid + h * math.cos(2 * math.pi * j / NV) + 0.02 * u,
                       0.24 + wz + th * math.sin(2 * math.pi * j / NV)), col) for j in range(NV)])
    b.part(rows)
    # a pale stripe so it reads as a flag
    rows = []
    for i in range(-1, 8):
        u = min(1.0, max(0.0, i / 6)) * 0.42 + 0.12
        h = 0.0 if i in (-1, 7) else 0.022
        wz = 0.035 * math.sin(u * math.pi * 1.7) * math.sqrt(u)
        rows.append([((0.352 + LEN * u, y_mid + h * math.cos(2 * math.pi * j / NV) + 0.02 * u,
                       0.24 + wz + (0.0 if h == 0 else 0.0125) * math.sin(2 * math.pi * j / NV)), CAPWHITE) for j in range(NV)])
    b.part(rows)

def acc_lookout(b):
    A = (0.335, -0.035, 0.235)
    d = norm((0.28, 0.70, 0.66))
    dd = mul(d, 0.86)   # shorter, so it stays inside the cell when the bee squashes
    b.part(cyl(A, dd, 0.00, 0.15, 0.033, TEAL, 14))
    b.part(cyl(A, dd, 0.13, 0.26, 0.043, TEAL_DK, 14))
    b.part(cyl(A, dd, 0.24, 0.36, 0.054, TEAL, 14))
    for t, r in ((-0.012, 0.039), (0.125, 0.049), (0.235, 0.060), (0.345, 0.064)):
        b.part(cyl(A, dd, t, t + 0.026, r, GOLD, 14))
    u = norm(cross((0, 1, 0), d)); v = cross(d, u)
    b.part(ellipsoid(add(A, mul(dd, 0.372)), (mul(u, 0.052), mul(d, 0.012), mul(v, 0.052)), LENS, 8, 16))
    b.part(ellipsoid(add(add(A, mul(dd, 0.075)), (-0.005, -0.030, 0.0)), ((0.046, 0, 0), (0, 0.040, 0), (0, 0, 0.046)), INK, 8, 12))

ARM_HINGE = (-0.335, -0.03, 0.16)

def main():
    meshes = {}
    def put(name, fn, body_space=True):
        b = Builder(); fn(b); m = b.done()
        m.pos = [mul(p, SCALE) for p in m.pos]
        if body_space: m.pos = [add(p, (0.0, LIFT, 0.0)) for p in m.pos]
        meshes[name] = m
    put('body', lambda b: (build_body(b), build_blush(b), build_rest(b)))
    put('foot_px', lambda b: b.part(foot(1, 0.16)))
    put('foot_nx', lambda b: b.part(foot(-1, 0.16)))
    put('eyes', build_eyes)
    put('eyes_shut', lambda b: build_lids(b, 'shut'))
    put('eyes_happy', lambda b: build_lids(b, 'happy'))
    put('mouth', build_smile)
    put('mouth_open', build_mouth_open)
    put('arm', lambda b: b.part(ellipsoid((0, 0.10, 0), ((0.042, 0, 0), (0, 0.135, 0), (0, 0, 0.042)), INK, 10, 12)), False)
    for name, fn in (('captain', acc_captain), ('bow', acc_bow), ('headphones', acc_headphones),
                     ('flag', acc_flag), ('lookout', acc_lookout)):
        put('acc_' + name, fn)
    for name, side in (('wing_r', 1), ('wing_l', -1)):
        m = build_wing(side); m.pos = [mul(p, SCALE) for p in m.pos]; meshes[name] = m
    world = lambda p: add(mul(p, SCALE), (0.0, LIFT, 0.0))
    doc = {'hinge': world(HINGE), 'armHinge': world(ARM_HINGE), 'flagPivot': world(FLAG_PIVOT),
           'eyeY': 0.045 * SCALE + LIFT, 'wingMid': WING_MID, 'wingAmp': WING_AMP, 'meshes': {}}
    for k, m in meshes.items():
        assert len(m.pos) < 65536
        r = lambda vs: [round(x, 4) for v in vs for x in v]
        doc['meshes'][k] = {'p': r(m.pos), 'n': r(m.nrm), 'c': r(m.col), 'i': [i for t in m.idx for i in t]}
    with open(os.path.join(HERE, 'meshes.js'), 'w') as f:
        f.write('window.BEE=' + json.dumps(doc, separators=(',', ':')) + ';')
    print({k: len(m.pos) for k, m in meshes.items()})

if __name__ == '__main__':
    main()
