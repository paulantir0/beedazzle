#!/usr/bin/env python3
"""Generates bee.glb: the BeeDazzle mascot, a plump rounded toy bee.

Standard library only. Run:  python3 make_bee.py [out.glb]

Layout (what web/src/components/bees/scene.js expects):
  node 0  root (no mesh), animated translation = gentle bob
  node 1  body: every static part merged into one mesh
  node 2  right wings (fore + hind), animated rotation about the hinge
  node 3  left wings
Each mesh has POSITION, NORMAL, COLOR_0 (VEC3 float, linear) and uint16 indices.
"""
import json
import math
import struct
import sys

# ---------------------------------------------------------------- vectors
def add(a, b): return (a[0] + b[0], a[1] + b[1], a[2] + b[2])
def sub(a, b): return (a[0] - b[0], a[1] - b[1], a[2] - b[2])
def mul(a, s): return (a[0] * s, a[1] * s, a[2] * s)
def dot(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
def cross(a, b): return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
def norm(a):
    n = math.sqrt(dot(a, a))
    return (a[0] / n, a[1] / n, a[2] / n) if n > 1e-12 else (0.0, 1.0, 0.0)
def lerp(a, b, t): return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))
def smooth(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)

def srgb(hexcode):
    """'#RRGGBB' -> linear RGB (the shader converts back to sRGB)."""
    h = hexcode.lstrip('#')
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)

# ---------------------------------------------------------------- palette (linear)
HONEY = srgb('#FFD234')       # body
HONEY_DEEP = srgb('#F7A90F')  # underside, a baked warm shadow
HONEY_PALE = srgb('#FFE680')  # face glow
STRIPE = srgb('#2B2730')      # soft charcoal, still visible on a near-black page
STRIPE_LIT = srgb('#3B3641')
INK = srgb('#3A3540')         # antennae, legs, stinger
EYE = srgb('#15131A')
EYE_RIM = srgb('#2C2836')
WHITE = (1.0, 1.0, 1.0)
BLUSH = srgb('#FF7F9C')
MOUTH = srgb('#4A2A2E')
WING = srgb('#B8D6FF')
WING_RIM = srgb('#5E9AEC')
WING_ROOT = srgb('#E2EEFF')

# ---------------------------------------------------------------- mesh
class Mesh:
    def __init__(self):
        self.pos, self.col, self.idx = [], [], []
        self.nrm = None

    def add_grid(self, rows, cols_wrap=True):
        """rows: list of rings, each a list of (position, color). Closed parts get their winding
        fixed from the signed volume, so callers don't care about orientation."""
        base = len(self.pos)
        nr, nc = len(rows), len(rows[0])
        for ring in rows:
            for p, c in ring:
                self.pos.append(p)
                self.col.append(c)
        tris = []
        span = nc if cols_wrap else nc - 1
        for i in range(nr - 1):
            for j in range(span):
                a = base + i * nc + j
                b = base + i * nc + (j + 1) % nc
                c = base + (i + 1) * nc + j
                d = base + (i + 1) * nc + (j + 1) % nc
                tris.append((a, c, b))
                tris.append((b, c, d))
        vol = 0.0
        for a, b, c in tris:
            vol += dot(self.pos[a], cross(self.pos[b], self.pos[c]))
        if vol < 0:
            tris = [(a, c, b) for a, b, c in tris]
        # drop zero-area triangles (collapsed pole rings)
        for a, b, c in tris:
            n = cross(sub(self.pos[b], self.pos[a]), sub(self.pos[c], self.pos[a]))
            if dot(n, n) > 1e-18:
                self.idx.append((a, b, c))

    def finish(self, crease_groups=None):
        """Smooth normals: area-weighted face normals accumulated over vertices welded by position
        (within one part group, so touching parts keep their own shading)."""
        groups = crease_groups or [0] * len(self.pos)
        acc = {}
        key = lambda i: (groups[i], round(self.pos[i][0], 5), round(self.pos[i][1], 5), round(self.pos[i][2], 5))
        for a, b, c in self.idx:
            n = cross(sub(self.pos[b], self.pos[a]), sub(self.pos[c], self.pos[a]))
            for v in (a, b, c):
                k = key(v)
                acc[k] = add(acc.get(k, (0.0, 0.0, 0.0)), n)
        self.nrm = [norm(acc.get(key(i), (0.0, 1.0, 0.0))) for i in range(len(self.pos))]
        return self


class Builder:
    """Collects parts into one mesh, remembering which part each vertex belongs to."""
    def __init__(self):
        self.mesh = Mesh()
        self.groups = []
        self.gid = 0

    def part(self, rows, new_group=True):
        if new_group:
            self.gid += 1
        before = len(self.mesh.pos)
        self.mesh.add_grid(rows)
        self.groups += [self.gid] * (len(self.mesh.pos) - before)

    def done(self):
        return self.mesh.finish(self.groups)


def ellipsoid(center, axes, color, nu=12, nv=18):
    """axes: three vectors (already scaled) spanning the ellipsoid. color: tuple or fn(sx, sy, sz)."""
    rows = []
    for i in range(nu + 1):
        th = math.pi * i / nu
        ring = []
        for j in range(nv):
            ph = 2 * math.pi * j / nv
            s = (math.sin(th) * math.cos(ph), math.cos(th), math.sin(th) * math.sin(ph))
            p = add(center, add(add(mul(axes[0], s[0]), mul(axes[1], s[1])), mul(axes[2], s[2])))
            ring.append((p, color(*s) if callable(color) else color))
        rows.append(ring)
    return rows


def tube(path, radii, color, n=10):
    """A round tube along a polyline; radius 0 at an end closes it."""
    rows = []
    t0 = norm(sub(path[1], path[0]))
    ref = (0.0, 1.0, 0.0) if abs(t0[1]) < 0.9 else (1.0, 0.0, 0.0)
    u = norm(cross(ref, t0))
    for i, p in enumerate(path):
        a = path[max(i - 1, 0)]
        b = path[min(i + 1, len(path) - 1)]
        t = norm(sub(b, a))
        u = norm(sub(u, mul(t, dot(u, t))))  # parallel transport
        v = cross(t, u)
        ring = []
        for j in range(n):
            ph = 2 * math.pi * j / n
            off = add(mul(u, math.cos(ph) * radii[i]), mul(v, math.sin(ph) * radii[i]))
            ring.append((add(p, off), color(i / (len(path) - 1)) if callable(color) else color))
        rows.append(ring)
    return rows


def bezier(p0, p1, p2, p3, n):
    out = []
    for i in range(n + 1):
        t = i / n
        a, b, c, d = (1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3
        out.append(tuple(a * p0[k] + b * p1[k] + c * p2[k] + d * p3[k] for k in range(3)))
    return out

# ---------------------------------------------------------------- the body: a plump egg along Z
BODY_ZC, BODY_A, BODY_R, BODY_YS = -0.03, 0.44, 0.385, 0.94
BODY_DROP = 0.0

def profile(t):
    """t = 0 at the nose (+Z), pi at the tail. Returns (radius, z)."""
    s = math.sin(t)
    back = (1 - math.cos(t)) / 2            # 0 front .. 1 back
    r = BODY_R * (s ** 0.72) * (1 - 0.20 * back ** 1.6)
    return r, BODY_ZC + BODY_A * math.cos(t)

def body_point(t, ph):
    r, z = profile(t)
    return (r * math.cos(ph), r * math.sin(ph) * BODY_YS + BODY_DROP, z)

def t_of_z(z):
    return math.acos(max(-1.0, min(1.0, (z - BODY_ZC) / BODY_A)))

def face_point(x, y):
    """The point on the front of the body above (x, y), with its outward normal."""
    target = math.hypot(x, y / BODY_YS)
    lo, hi = 0.0, math.pi / 2
    for _ in range(40):
        mid = (lo + hi) / 2
        if profile(mid)[0] < target: lo = mid
        else: hi = mid
    t = (lo + hi) / 2
    ph = math.atan2(y / BODY_YS, x)
    p = body_point(t, ph)
    e = 1e-4
    dt = sub(body_point(t + e, ph), body_point(t - e, ph))
    dp = sub(body_point(t, ph + e), body_point(t, ph - e))
    n = norm(cross(dp, dt))
    if dot(n, (p[0], p[1], p[2] - BODY_ZC)) < 0:
        n = mul(n, -1)
    return p, n

def frame(n):
    side = norm(cross((0.0, 1.0, 0.0), n))
    up = cross(n, side)
    return side, up

# stripe layout along z (front to back): face | stripe | honey | stripe | honey tail
STRIPES = [(0.085, -0.075), (-0.215, -0.345)]

def body_color(t, ph, band_dark):
    p = body_point(t, ph)
    down = smooth(0.05, -0.36, p[1])                 # 0 on top .. 1 underneath
    if band_dark:
        return lerp(STRIPE_LIT, STRIPE, down)
    c = lerp(HONEY, HONEY_DEEP, down * 0.75)
    # a soft pale glow on the face so the features sit on a lighter field
    glow = smooth(0.34, 0.02, math.hypot(p[0], p[1] - 0.02)) * smooth(0.10, 0.30, p[2])
    return lerp(c, HONEY_PALE, glow * 0.55)

def build_body(b):
    cuts = [0.0]
    for z0, z1 in STRIPES:
        cuts += [t_of_z(z0), t_of_z(z1)]
    cuts.append(math.pi)
    NV = 44
    first = True
    for k in range(len(cuts) - 1):
        t0, t1 = cuts[k], cuts[k + 1]
        dark = k % 2 == 1
        steps = max(3, int(round((t1 - t0) / (math.pi / 34))))
        rows = []
        for i in range(steps + 1):
            t = t0 + (t1 - t0) * i / steps
            rows.append([(body_point(t, 2 * math.pi * j / NV), body_color(t, 2 * math.pi * j / NV, dark)) for j in range(NV)])
        b.part(rows, new_group=first)   # all bands share a group: one smooth surface
        first = False

# ---------------------------------------------------------------- face
def build_face(b):
    for sx in (1, -1):
        # eye: a big glossy bead sunk into the face
        c, n = face_point(sx * 0.150, 0.045)
        side, up = frame(n)
        ru, rv, rn = 0.082, 0.104, 0.052
        centre = sub(c, mul(n, 0.012))
        eye_col = lambda x, y, z: lerp(EYE_RIM, EYE, smooth(-0.2, 0.7, z))
        # axes order (x, y, z) of the unit sphere -> (side, n, up) so the pole points out of the face
        b.part(ellipsoid(centre, (mul(side, ru), mul(n, rn), mul(up, rv)),
                         lambda x, y, z: lerp(EYE_RIM, EYE, smooth(0.0, 0.8, y)), 12, 20))
        # catchlights: a big one up and to the light side, a small one opposite
        for (du, dv, r) in ((-0.026, 0.036, 0.027), (0.026, -0.034, 0.012)):
            h = rn * math.sqrt(max(0.0, 1 - (du / ru) ** 2 - (dv / rv) ** 2))
            pc = add(centre, add(add(mul(side, du), mul(up, dv)), mul(n, h - r * 0.25)))
            b.part(ellipsoid(pc, (mul(side, r), mul(n, r * 0.55), mul(up, r)), WHITE, 7, 12))
        # blush
        c, n = face_point(sx * 0.262, -0.070)
        side, up = frame(n)
        b.part(ellipsoid(sub(c, mul(n, 0.004)), (mul(side, 0.058), mul(n, 0.011), mul(up, 0.038)), BLUSH, 6, 16))
    # smile: a little "u"
    path, radii = [], []
    N = 12
    for i in range(N + 1):
        s = -1 + 2 * i / N
        p, n = face_point(0.060 * s, -0.070 + 0.036 * s * s)
        path.append(add(p, mul(n, 0.002)))
        radii.append(0.012 * math.sqrt(max(0.0, 1 - s ** 6)))
    b.part(tube(path, radii, MOUTH, 8))

# ---------------------------------------------------------------- antennae, legs, stinger
def build_extras(b):
    for sx in (1, -1):
        base = body_point(t_of_z(0.21), math.atan2(1.0, sx * 0.26))
        base = sub(base, (0.0, 0.03, 0.0))
        tip = (sx * 0.215, 0.565, 0.375)
        path = bezier(base, add(base, (sx * 0.02, 0.17, 0.0)), add(tip, (-sx * 0.05, 0.0, -0.12)), tip, 12)
        radii = [0.021 - 0.005 * i / 12 for i in range(13)]
        radii[0] = 0.0
        radii[-1] = 0.0
        b.part(tube(path, radii, INK, 8))
        b.part(ellipsoid(tip, ((0.047, 0, 0), (0, 0.047, 0), (0, 0, 0.047)), HONEY, 9, 14))
        # six stubby feet
        for z in (0.16, -0.01, -0.18):
            ang = math.radians(-62)
            p = body_point(t_of_z(z), math.atan2(math.sin(ang), sx * math.cos(ang)))
            out = norm((p[0], p[1] * 0.9, 0.0))
            side = norm(cross(out, (0.0, 0.0, 1.0)))
            centre = add(p, mul(out, 0.022))
            b.part(ellipsoid(centre, (mul(side, 0.036), mul(out, 0.062), (0, 0, 0.036)), INK, 8, 12))
    # stinger: a tiny rounded cone
    tail_z = BODY_ZC - BODY_A
    path = [(0, 0.0, tail_z + 0.05 - 0.02 * i) for i in range(8)]
    radii = [0.0, 0.040, 0.046, 0.040, 0.032, 0.022, 0.012, 0.0]
    b.part(tube(path, radii, INK, 10))

# ---------------------------------------------------------------- wings (local space, hinge at origin)
def wing_rows(length, half_width, thickness, sweep_deg, side, nu=14, nv=20):
    """A rounded paddle: narrow at the hinge, round at the tip, lying in the XZ plane."""
    sw = math.radians(sweep_deg)
    rows = []
    for i in range(nu + 1):
        th = math.pi * i / nu
        ring = []
        for j in range(nv):
            ph = 2 * math.pi * j / nv
            sx_, sy_, sz_ = -math.cos(th), math.sin(th) * math.sin(ph), math.sin(th) * math.cos(ph)
            u = (sx_ + 1) / 2
            x = length * (u ** 0.85)
            z = half_width * sz_ * (0.38 + 0.62 * u ** 0.6)
            y = thickness * sy_ * (0.6 + 0.4 * u) + 0.035 * length * (u * u)   # a slight upward curl
            # twist: leading edge up, so the wing shows its face from the front
            y, z = y * math.cos(TWIST) + z * math.sin(TWIST), z * math.cos(TWIST) - y * math.sin(TWIST)
            # sweep back around Y
            px = x * math.cos(sw) - z * math.sin(sw)
            pz = -x * math.sin(sw) - z * math.cos(sw)
            rim = 1 - abs(sy_)                         # 1 on the outline, 0 on the flat faces
            c = lerp(WING, WING_RIM, smooth(0.35, 1.0, rim))
            c = lerp(WING_ROOT, c, smooth(0.0, 0.45, u))
            ring.append(((side * px, y, pz), c))
        rows.append(ring)
    return rows

def build_wing(side):
    b = Builder()
    b.part(wing_rows(0.46, 0.20, 0.030, 14, side))
    hind = wing_rows(0.30, 0.135, 0.024, 58, side, 12, 18)
    hind = [[((p[0], p[1] - 0.012, p[2]), c) for p, c in ring] for ring in hind]
    b.part(hind)
    return b.done()

TWIST = math.radians(24)
HINGE = (0.075, 0.325, -0.045)
SCALE, LIFT = 1.1, -0.07   # overall size, and a nudge down so bee + wings sit centred
FLAPS = 8                 # per 2-second loop
KEYS_PER_FLAP = 10
WING_MID, WING_AMP = math.radians(39), math.radians(24)

# ---------------------------------------------------------------- glb
def write_glb(path, meshes, nodes, anim):
    binary = bytearray()
    views, accessors = [], []

    def push(data, count, ctype, atype, minmax=None):
        while len(binary) % 4:
            binary.append(0)
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(data)})
        binary.extend(data)
        acc = {"bufferView": len(views) - 1, "componentType": ctype, "count": count, "type": atype}
        if minmax:
            acc["min"], acc["max"] = minmax
        accessors.append(acc)
        return len(accessors) - 1

    def vec3(vals):
        flat = [x for v in vals for x in v]
        return struct.pack('<%df' % len(flat), *flat)

    gl_meshes = []
    for m in meshes:
        assert len(m.pos) <= 65535
        mn = [min(p[k] for p in m.pos) for k in range(3)]
        mx = [max(p[k] for p in m.pos) for k in range(3)]
        flat = [i for t in m.idx for i in t]
        prim = {"attributes": {
            "POSITION": push(vec3(m.pos), len(m.pos), 5126, "VEC3", (mn, mx)),
            "NORMAL": push(vec3(m.nrm), len(m.nrm), 5126, "VEC3"),
            "COLOR_0": push(vec3(m.col), len(m.col), 5126, "VEC3")},
            "indices": push(struct.pack('<%dH' % len(flat), *flat), len(flat), 5123, "SCALAR"), "mode": 4}
        gl_meshes.append({"primitives": [prim]})

    samplers, channels = [], []
    for node, pth, times, values in anim:
        flat = [x for v in values for x in v]
        i = push(struct.pack('<%df' % len(times), *times), len(times), 5126, "SCALAR", ([min(times)], [max(times)]))
        o = push(struct.pack('<%df' % len(flat), *flat), len(values), 5126, "VEC4" if pth == "rotation" else "VEC3")
        samplers.append({"input": i, "output": o, "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": node, "path": pth}})

    while len(binary) % 4:
        binary.append(0)
    doc = {"asset": {"version": "2.0", "generator": "BeeDazzle make_bee.py"},
           "scene": 0, "scenes": [{"nodes": [0]}], "nodes": nodes, "meshes": gl_meshes,
           "buffers": [{"byteLength": len(binary)}], "bufferViews": views, "accessors": accessors,
           "animations": [{"name": "fly", "samplers": samplers, "channels": channels}]}
    js = json.dumps(doc, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    total = 12 + 8 + len(js) + 8 + len(binary)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A))
        f.write(js)
        f.write(struct.pack('<II', len(binary), 0x004E4942))
        f.write(binary)
    return total


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else 'bee.glb'
    b = Builder()
    build_body(b)
    build_face(b)
    build_extras(b)
    body = b.done()
    wing_r, wing_l = build_wing(1), build_wing(-1)
    for m in (body, wing_r, wing_l):
        m.pos = [mul(p, SCALE) for p in m.pos]
    body.pos = [add(p, (0.0, LIFT, 0.0)) for p in body.pos]
    hinge = add(mul(HINGE, SCALE), (0.0, LIFT, 0.0))

    def quat_z(a):
        return (0.0, 0.0, math.sin(a / 2), math.cos(a / 2))

    n = FLAPS * KEYS_PER_FLAP
    times = [2.0 * i / n for i in range(n + 1)]
    ang = [WING_MID + WING_AMP * math.sin(2 * math.pi * FLAPS * (i % n) / n) for i in range(n + 1)]
    bob_n = 16
    bob_t = [2.0 * i / bob_n for i in range(bob_n + 1)]
    bob = [(0.0, 0.035 * math.sin(2 * math.pi * (i % bob_n) / bob_n), 0.0) for i in range(bob_n + 1)]

    nodes = [
        {"name": "bee", "children": [1, 2, 3], "translation": [0, 0, 0]},
        {"name": "body", "mesh": 0},
        {"name": "wing_right", "mesh": 1, "translation": list(hinge), "rotation": list(quat_z(ang[0]))},
        {"name": "wing_left", "mesh": 2, "translation": [-hinge[0], hinge[1], hinge[2]], "rotation": list(quat_z(-ang[0]))},
    ]
    anim = [
        (0, "translation", bob_t, bob),
        (2, "rotation", times, [quat_z(a) for a in ang]),
        (3, "rotation", times, [quat_z(-a) for a in ang]),
    ]
    size = write_glb(out, [body, wing_r, wing_l], nodes, anim)
    print('%s: %d bytes; vertices body %d, wing %d + %d; triangles %d' % (
        out, size, len(body.pos), len(wing_r.pos), len(wing_l.pos),
        len(body.idx) + len(wing_r.idx) + len(wing_l.idx)))
    allp = body.pos
    print('body bounds', [round(min(p[k] for p in allp), 3) for k in range(3)], [round(max(p[k] for p in allp), 3) for k in range(3)])


if __name__ == '__main__':
    main()
