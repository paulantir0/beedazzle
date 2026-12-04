// Example mock: Voxel Arena, an invented blocky browser shooter, mid-match, seen through the player's
// eyes. Before, the game's own crosshair is a tiny white dot; after, a bright green crosshair and an
// FPS counter with a frame-time graph in the free top-left corner. Nothing else changes. The game,
// its map and every name are made up.
//
// The world is a set of boxes measured in blocks, projected once when this module loads: the camera
// stands 1.62 blocks above the grass looking straight down the path, so the horizon and the
// crosshair share the middle of the frame. Each face is shaded by the way it faces (the sun is high,
// ahead and to the right) and fades into the haze with distance. Faces of one colour are merged into
// one SVG path, so the whole picture is a few dozen elements. The held carbine and the hands are
// boxes too, in the camera's own space.

import type { ExampleMeta } from '../types'
import './shooter-hud.css'

export const meta: ExampleMeta = {
  id: 'shooter-hud',
  order: 11,
  site: 'voxelarena.example',
  ask: 'give me a custom crosshair and an fps counter',
  what: 'A sharp green crosshair, and an FPS counter in the corner.',
  kind: ['CSS', 'JS'],
}

type V = [number, number, number]
/** A flat rectangle in the world: corner `o`, edges `u` and `v`, light `k`, distance `z`. */
type Face = { o: V; u: V; v: V; k: number; z: number; top?: boolean }
/** One SVG path: outline, fill, and an optional stroke for seams. */
type Path = [d: string, fill: string, stroke?: string, width?: number]

const F = 400 // focal length in px: about 84 degrees across 720
const EYE = 1.62 // eye height in blocks
const HAZE = [206, 226, 240]

const add = (a: V, b: V, t = 1): V => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t]
const len = (u: V) => Math.abs(u[0]) + Math.abs(u[1]) + Math.abs(u[2])
const sx = (x: number, z: number) => +(360 + (F * x) / z).toFixed(1)
const sy = (y: number, z: number) => +(225 - (F * (y - EYE)) / z).toFixed(1)
const pt = ([x, y, z]: V) => `${sx(x, z)} ${sy(y, z)}`
const poly = (ps: V[]) => `M${ps.map(pt).join('L')}Z`
const line = (a: V, b: V) => `M${pt(a)}L${pt(b)}`

/** A steady pseudo-random number from 0 to 99 for a spot in the world. */
function hash(a: number, b: number) {
  let h = Math.imul(Math.round(a * 4) + 1013, 0x27d4eb2d) ^ Math.imul(Math.round(b * 4) + 7919, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  return ((h ^ (h >>> 12)) >>> 0) % 100
}

/** The point `a` blocks along a face's u edge and `b` along its v edge. */
const at = (f: Face, a: number, b: number) => add(add(f.o, f.u, a / len(f.u)), f.v, b / len(f.v))
const sub = (f: Face, a: number, b: number, w: number, h: number) =>
  poly([at(f, a, b), at(f, a + w, b), at(f, a + w, b + h), at(f, a, b + h)])
const outline = (f: Face) => sub(f, 0, 0, len(f.u), len(f.v))

/** A colour: `hex` in light `k`, mixed into the haze by distance `z`. */
function tone(hex: number, k: number, z: number) {
  const h = Math.min(0.6, Math.max(0, (z - 9) / 40))
  const c = [hex >> 16, (hex >> 8) & 255, hex & 255].map((n, i) => Math.round(Math.min(255, n * k) * (1 - h) + HAZE[i] * h))
  return `rgb(${c.join(' ')})`
}
const lit = (hex: number, f: Face) => tone(hex, f.k, f.z)

/** The faces of a box that the camera sees: the one towards it, the top or the bottom, and one side. */
function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Face[] {
  const w = x1 - x0
  const h = y1 - y0
  const d = z1 - z0
  const m = z0 + d / 2
  const out: Face[] = []
  if (x0 > 0) out.push({ o: [x0, y0, z0], u: [0, 0, d], v: [0, h, 0], k: 0.62, z: m })
  if (x1 < 0) out.push({ o: [x1, y0, z0], u: [0, 0, d], v: [0, h, 0], k: 0.95, z: m })
  if (y1 < EYE) out.push({ o: [x0, y1, z0], u: [w, 0, 0], v: [0, 0, d], k: 1, z: m, top: true })
  if (y0 > EYE) out.push({ o: [x0, y0, z0], u: [w, 0, 0], v: [0, 0, d], k: 0.5, z: m })
  out.push({ o: [x0, y0, z0], u: [w, 0, 0], v: [0, h, 0], k: 0.76, z: z0 })
  return out
}

/** Blocks `bw` x `bh` across a face, every other row shifted half a block when `shift`: the seams
    between them, and the ones a little lighter or darker than the rest. `cut` splits each block into
    texels that vary on their own, for the faces near the camera. */
function bricks(f: Face, bw: number, bh: number, shift = true, cut = 1) {
  const lu = len(f.u)
  const lv = len(f.v)
  let seams = ''
  let light = ''
  let dark = ''
  for (let j = 0, b = 0; b < lv - 1e-6; j++, b += bh) {
    const h = Math.min(bh, lv - b)
    if (b > 0) seams += line(at(f, 0, b), at(f, lu, b))
    for (let a = shift && j % 2 ? -bw / 2 : 0; a < lu - 1e-6; a += bw) {
      const a0 = Math.max(0, a)
      const w = Math.min(lu, a + bw) - a0
      if (a0 > 0) seams += line(at(f, a0, b), at(f, a0, b + h))
      for (let p = 0; p < cut; p++) {
        for (let q = 0; q < cut; q++) {
          const tw = w / cut
          const th = h / cut
          const r = hash(a0 + p * tw + f.o[0] * 3 + f.o[1] * 7, b + q * th + f.o[2] * 5)
          if (r < 24) light += sub(f, a0 + p * tw, b + q * th, tw, th)
          else if (r > 74) dark += sub(f, a0 + p * tw, b + q * th, tw, th)
        }
      }
    }
  }
  return { seams, light, dark }
}

/** Where a box's shadow falls on ground at height `g`, from its footprint and the heights it spans. */
function shadow(x0: number, x1: number, z0: number, z1: number, lo: number, hi: number, g = 0) {
  const a = -0.42 * (lo - g)
  const b = -0.34 * (lo - g)
  const da = -0.42 * (hi - lo)
  const db = -0.34 * (hi - lo)
  const p = (x: number, z: number): V => [x + a, g, Math.max(0.8, z + b)]
  return poly([p(x0 + da, z0 + db), p(x1 + da, z0 + db), p(x1, z0), p(x1, z1), p(x0, z1), p(x0 + da, z1 + db)])
}

/** A blocky ridge far off: columns `w` blocks wide whose heights wander between `lo` and `hi`. */
function ridge(z: number, w: number, lo: number, hi: number, seed: number) {
  let d = 'M-10 300'
  let h = (lo + hi) / 2
  for (let x = -z * 1.1; x < z * 1.1; x += w) {
    h = Math.min(hi, Math.max(lo, h + (hash(seed, x) % 5) - 2))
    d += `L${pt([x, h, z])}L${pt([x + w, h, z])}`
  }
  return `${d}L730 300Z`
}

const P: Path[] = []
// ---- sky: clouds and the hills behind the arena ----

P.push([
  'M96 52h120v12H96zM120 42h60v10h-60zM250 78h70v7h-70zM470 36h150v14H470zM500 26h80v10h-80zM650 70h70v8h-70z',
  'rgba(255,255,255,.92)',
])
P.push(['M96 62h120v2H96zM470 47h150v3H470zM250 83h70v2h-70zM650 76h70v2h-70z', 'rgba(170,196,222,.55)'])
P.push([ridge(140, 10, 12, 30, 3), '#9bb9d0'])
P.push([ridge(90, 6, 6, 16, 7), '#86ab9c'])

// ---- the arena's outer wall far down the path, a gate in it and a tower each side ----

{
  const wall: Face = { o: [-46, 0, 32], u: [92, 0, 0], v: [0, 4, 0], k: 0.76, z: 32 }
  let d = outline(wall)
  for (let x = -46; x < 46; x += 2) d += poly([[x, 4, 32], [x + 1, 4, 32], [x + 1, 4.8, 32], [x, 4.8, 32]])
  const b = bricks(wall, 2, 1)
  P.push([d, lit(0xa9b0b8, wall)])
  P.push([b.seams, 'none', 'rgba(60,70,84,.2)', 0.7])
  // the gate: dark inside, the light at its far end, the bars of the portcullis
  P.push([poly([[-1.6, 0, 32], [1.6, 0, 32], [1.6, 3, 32], [-1.6, 3, 32]]), tone(0x262c35, 1, 22)])
  P.push([poly([[-1.6, 0, 32], [1.6, 0, 32], [1.6, 0.5, 32], [-1.6, 0.5, 32]]), tone(0x6a7a62, 1, 26)])
  let bars = ''
  for (let x = -1.2; x < 1.6; x += 0.4) bars += line([x, 1.1, 32], [x, 3, 32])
  bars += line([-1.6, 2.2, 32], [1.6, 2.2, 32])
  P.push([bars, 'none', tone(0x4a525d, 1, 24), 1.2])
}

{
  let seams = ''
  let windows = ''
  for (const x0 of [-6, 2.8]) {
    for (const f of box(x0, x0 + 3.2, 0, 7.4, 30.6, 33.8)) {
      let d = outline(f)
      if (f.k === 0.76) {
        for (let x = x0; x < x0 + 3.2; x += 0.8) d += poly([[x, 7.4, 30.6], [x + 0.4, 7.4, 30.6], [x + 0.4, 8.1, 30.6], [x, 8.1, 30.6]])
      }
      P.push([d, lit(0xa1a9b2, f)])
      seams += bricks(f, 1, 0.8).seams
    }
    windows += poly([[x0 + 1.3, 4.6, 30.6], [x0 + 1.9, 4.6, 30.6], [x0 + 1.9, 5.8, 30.6], [x0 + 1.3, 5.8, 30.6]])
  }
  P.push([seams, 'none', 'rgba(60,70,84,.2)', 0.6])
  P.push([windows, tone(0x2a2f37, 1, 24)])
}
// the red team's banner on the right tower
P.push([poly([[4.0, 8.1, 30.6], [4.06, 8.1, 30.6], [4.06, 10.4, 30.6], [4.0, 10.4, 30.6]]), tone(0x3a3a3a, 1, 22)])
P.push([poly([[4.06, 9.3, 30.6], [5.3, 9.5, 30.6], [5.3, 10.4, 30.6], [4.06, 10.4, 30.6]]), tone(0xd8402f, 1, 18)])

// ---- the ground: grass, the gravel path, their blocks and texels, and shadows ----

const GRASS: Face = { o: [-40, 0, 0.9], u: [80, 0, 0], v: [0, 0, 31.1], k: 1, z: 0 }
const PATHWAY: Face = { o: [-1.5, 0, 0.9], u: [3, 0, 0], v: [0, 0, 31.1], k: 1, z: 0 }
{
  let light = ''
  let dark = ''
  let seams = ''
  let plight = ''
  let pdark = ''
  for (let x = -12; x < 12; x++) {
    for (let z = 1; z < 24; z++) {
      const onPath = x >= -2 && x < 2
      // near blocks split into 4 x 4 texels, then 2 x 2, then whole blocks
      const n = z < 5 ? 4 : z < 10 ? 2 : 1
      const step = 1 / n
      for (let p = 0; p < n; p++) {
        for (let q = 0; q < n; q++) {
          const xa = x + p * step
          const za = z + q * step
          const inPath = xa >= -1.5 && xa + step <= 1.5
          if (onPath && !inPath && (xa < -1.5 ? xa + step > -1.5 : xa < 1.5)) continue
          const r = hash(xa * 3 + 1, za * 3 + 2)
          const q4 = poly([[xa, 0, za], [xa + step, 0, za], [xa + step, 0, za + step], [xa, 0, za + step]])
          if (inPath) {
            if (r < 30) plight += q4
            else if (r > 66) pdark += q4
          } else if (r < 26) light += q4
          else if (r > 70) dark += q4
        }
      }
    }
  }
  for (let x = -16; x <= 16; x++) if (x < -1 || x > 1) seams += line([x, 0, 0.9], [x, 0, 30])
  for (let z = 1; z <= 26; z++) seams += line([-40, 0, z], [40, 0, z])
  let pseams = ''
  for (let x = -1; x <= 1; x += 1) pseams += line([x, 0, 0.9], [x, 0, 30])
  for (let z = 1.5; z < 26; z += 1) pseams += line([-1.5, 0, z], [1.5, 0, z])
  P.push([outline(GRASS), '#6fae46'])
  P.push([light, 'rgba(220,255,150,.13)'])
  P.push([dark, 'rgba(20,60,0,.13)'])
  P.push([seams, 'none', 'rgba(20,50,10,.12)', 0.8])
  P.push([outline(PATHWAY), '#b3ad9f'])
  P.push([plight, 'rgba(255,255,245,.18)'])
  P.push([pdark, 'rgba(60,50,40,.14)'])
  P.push([pseams, 'none', 'rgba(70,60,50,.22)', 0.8])
}

// ---- the right: two grass terraces stepping up, a low stone wall, a tree ----

/** A terrace of grass blocks: its dirt faces with the grass lip along the top, and its top; then
    the texels and seams of all its faces, one path each. */
function terrace(x0: number, x1: number, h: number, z0: number, z1: number, cut: number) {
  let light = ''
  let dark = ''
  let seams = ''
  let lips = ''
  for (const f of box(x0, x1, 0, h, z0, z1)) {
    const b = bricks(f, 1, 1, false, f.top ? cut : cut * 2)
    P.push([outline(f), lit(f.top ? 0x74b44a : 0x8a6240, f)])
    if (!f.top) lips += sub(f, 0, h - 0.22, len(f.u), 0.22)
    light += b.light
    dark += b.dark
    seams += b.seams
  }
  P.push([lips, '#5f9c3a'])
  P.push([light, 'rgba(240,255,190,.13)'])
  P.push([dark, 'rgba(30,30,0,.16)'])
  P.push([seams, 'none', 'rgba(40,40,10,.22)', 0.8])
}

terrace(4, 22, 2, 14, 26, 1)
P.push([shadow(4, 22, 14, 26, 0, 2), 'rgba(18,40,20,.22)'])
terrace(3, 22, 1, 4, 14, 2)
P.push([shadow(3, 22, 4, 14, 0, 1), 'rgba(18,40,20,.24)'])
// the tree on the upper terrace: its shadow, the trunk, a cube of leaves
P.push([shadow(4.6, 7.8, 16.6, 19.8, 3.6, 6.4, 2) + shadow(6, 6.6, 18, 18.6, 2, 3.8, 2), 'rgba(18,40,20,.22)'])
for (const f of box(6, 6.6, 2, 3.8, 18, 18.6)) P.push([outline(f), lit(0x7a5532, f)])
{
  let dark = ''
  let light = ''
  for (const f of box(4.6, 7.8, 3.6, 6.4, 16.6, 19.8)) {
    const b = bricks(f, 0.4, 0.4, false)
    P.push([outline(f), lit(0x3f8c2e, f)])
    dark += b.dark
    light += b.light
  }
  P.push([dark, 'rgba(10,40,10,.28)'])
  P.push([light, 'rgba(200,255,140,.16)'])
}

// ---- the enemy: a red player on the path, rifle across the chest ----

const EX = 0.95
const EZ = 12
{
  const q = (x0: number, x1: number, y0: number, y1: number) =>
    poly([[EX + x0, y0, EZ], [EX + x1, y0, EZ], [EX + x1, y1, EZ], [EX + x0, y1, EZ]])
  P.push([shadow(EX - 0.25, EX + 0.25, EZ, EZ + 0.25, 0, 1.9), 'rgba(40,40,30,.22)'])
  const edge = 'rgba(40,10,10,.35)'
  P.push([q(-0.25, -0.01, 0, 0.78) + q(0.01, 0.25, 0, 0.78), tone(0x34405e, 0.8, EZ), edge])
  P.push([q(-0.25, 0.25, 0.78, 1.44) + q(-0.5, -0.26, 0.92, 1.44) + q(0.26, 0.5, 0.92, 1.44), tone(0xd23b30, 0.84, EZ), edge])
  P.push([q(-0.25, 0.25, 1.44, 1.9) + q(-0.5, -0.26, 0.8, 0.92) + q(0.26, 0.5, 0.8, 0.92), tone(0xe2ad80, 0.84, EZ)])
  P.push([
    q(-0.27, 0.27, 1.78, 1.96) + q(-0.27, -0.2, 1.58, 1.78) + q(0.2, 0.27, 1.58, 1.78) +
      q(-0.15, -0.07, 1.6, 1.67) + q(0.07, 0.15, 1.6, 1.67) + q(-0.44, 0.42, 1.04, 1.15),
    '#2a2c31',
  ])
}

// ---- the left: a sandstone house along the path, a doorway and a window, crates by its wall ----

{
  const side = box(-7, -2.6, 0, 4.4, 0.9, 11)[0]
  const b = bricks(side, 1, 0.5, true, 2)
  P.push([outline(side), lit(0xe9d3a0, side)])
  P.push([b.light, 'rgba(255,250,230,.2)'])
  P.push([b.dark, 'rgba(120,80,20,.1)'])
  P.push([sub(side, 0, 3.9, 10.1, 0.5), 'rgba(150,110,50,.18)'])
  P.push([b.seams, 'none', 'rgba(110,80,40,.3)', 0.8])
  // openings, and the far jamb of each, which catches the light
  P.push([sub(side, 4.2, 0, 1.2, 2.2) + sub(side, 7.4, 1.5, 1, 1.1), '#3b2f25'])
  P.push([
    poly([[-2.6, 0, 5.1], [-3, 0, 5.1], [-3, 2.2, 5.1], [-2.6, 2.2, 5.1]]) +
      poly([[-2.6, 1.5, 8.3], [-2.9, 1.5, 8.3], [-2.9, 2.6, 8.3], [-2.6, 2.6, 8.3]]),
    tone(0xe9d3a0, 0.7, 6),
  ])
  // the roof's eave, seen from below, and the shade at the foot of the wall
  P.push([poly([[-2.6, 4.4, 0.9], [-2.25, 4.4, 0.9], [-2.25, 4.4, 11], [-2.6, 4.4, 11]]), '#6b4a2e'])
  P.push([poly([[-2.6, 0, 0.9], [-2.2, 0, 0.9], [-2.2, 0, 11], [-2.6, 0, 11]]), 'rgba(18,36,24,.3)'])
}

const CRATES = [box(-1.3, -0.3, 0, 1, 8.4, 9.4), box(-1.95, -0.95, 0, 1, 6.2, 7.2), box(-1.95, -0.95, 1, 2, 6.2, 7.2)]
P.push([shadow(-1.3, -0.3, 8.4, 9.4, 0, 1) + shadow(-1.95, -0.95, 6.2, 7.2, 0, 2), 'rgba(18,36,24,.26)'])
{
  // fronts, then tops, then the sides facing the path: in that order no face covers a nearer one
  const groups: Record<number, string> = { 0.76: '', 1: '', 0.95: '' }
  for (const crate of CRATES) {
    for (const f of crate) {
      const w = len(f.u)
      const t = len(f.v)
      const i = 0.1
      let d = outline(f) + sub(f, i, i, w - 2 * i, t - 2 * i)
      d += f.top
        ? line(at(f, i, t / 3), at(f, w - i, t / 3)) + line(at(f, i, (2 * t) / 3), at(f, w - i, (2 * t) / 3))
        : line(at(f, i, i), at(f, w - i, t - i)) + line(at(f, w - i, i), at(f, i, t - i))
      groups[f.k] += d
    }
  }
  for (const k of [0.76, 1, 0.95]) P.push([groups[k], tone(0xc89452, k, 8), 'rgba(90,52,18,.7)', 1])
}

// ---- the player's carbine and hands ----
// Each part is a box in the gun's own frame (across, up, along the barrel), turned a little towards
// the crosshair. A face is drawn when it faces the camera, shaded by how squarely it meets the sun.

const G: Path[] = []
{
  const norm = (v: V): V => {
    const l = Math.hypot(...v)
    return [v[0] / l, v[1] / l, v[2] / l]
  }
  const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const scale = (v: V, t: number): V => [v[0] * t, v[1] * t, v[2] * t]
  // games light the held weapon from above and behind the player, so its near side reads
  const SUN = norm([-0.55, 0.75, -0.35])
  const FWD = norm([-0.075, 0.035, 1])
  const RIGHT = norm([FWD[2], 0, -FWD[0]])
  const UP: V = [
    FWD[1] * RIGHT[2] - FWD[2] * RIGHT[1],
    FWD[2] * RIGHT[0] - FWD[0] * RIGHT[2],
    FWD[0] * RIGHT[1] - FWD[1] * RIGHT[0],
  ]
  const ORIGIN: V = [0.215, EYE - 0.215, 0.5]
  /** A point of the gun's frame in the camera's space. */
  const g = (a: number, b: number, c: number): V => add(add(add(ORIGIN, RIGHT, a), UP, b), FWD, c)
  type Quad = { pts: V[]; n: V }
  /** The six faces of a box from corner `o` along edges `ex`, `ey`, `ez`. */
  const faces = (o: V, ex: V, ey: V, ez: V): Quad[] => {
    const p = (i: number, j: number, k: number) => add(add(add(o, ex, i), ey, j), ez, k)
    const nx = norm(ex)
    const ny = norm(ey)
    const nz = norm(ez)
    return [
      { pts: [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)], n: scale(nx, -1) },
      { pts: [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)], n: nx },
      { pts: [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)], n: scale(ny, -1) },
      { pts: [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)], n: ny },
      { pts: [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)], n: scale(nz, -1) },
      { pts: [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)], n: nz },
    ]
  }
  const centre = (q: Quad) => scale(q.pts.reduce((s, v) => add(s, v), [0, 0, 0] as V), 0.25)
  const seen = (qs: Quad[]) => qs.filter((q) => dot(q.n, add(centre(q), [0, -EYE, 0])) < 0)
  const light = (q: Quad) => 0.5 + 0.55 * Math.max(0, dot(q.n, SUN))
  const edge = 'rgba(6,8,12,.5)'
  /** A part of the gun: across a0..a1, up b0..b1, along c0..c1. Returns the faces it shows. */
  const part = (a0: number, a1: number, b0: number, b1: number, c0: number, c1: number, hex: number, stroke = edge) => {
    const o = g(a0, b0, c0)
    const qs = seen(faces(o, scale(RIGHT, a1 - a0), scale(UP, b1 - b0), scale(FWD, c1 - c0)))
    for (const q of qs) G.push([poly(q.pts), tone(hex, light(q), 0), stroke, 0.7])
    return qs
  }
  /** A detail on the left side of a part: across is fixed at a, a rectangle in up and along. */
  const decal = (a: number, b0: number, b1: number, c0: number, c1: number, fill: string) =>
    G.push([poly([g(a, b0, c0), g(a, b0, c1), g(a, b1, c1), g(a, b1, c0)]), fill])

  // the left arm, from below the frame up to the hand under the handguard, turned on its axis so
  // two of its sides show
  {
    const hand = g(-0.012, -0.07, 0.6)
    const axis: V = [-0.16, -0.46, -0.4]
    const ax = norm(axis)
    const s0 = norm([ax[2], 0, -ax[0]])
    const u0: V = [ax[1] * s0[2] - ax[2] * s0[1], ax[2] * s0[0] - ax[0] * s0[2], ax[0] * s0[1] - ax[1] * s0[0]]
    const side = norm(add(s0, u0))
    const up = norm(add(u0, s0, -1))
    const o = add(add(hand, side, -0.055), up, -0.05)
    for (const q of seen(faces(o, scale(side, 0.11), scale(up, 0.1), axis)))
      G.push([poly(q.pts), tone(0x2f6fd1, light(q), 0), 'rgba(10,20,40,.45)', 0.7])
  }
  // barrel and muzzle brake
  part(-0.008, 0.008, -0.008, 0.008, 0.74, 1.02, 0x3a3f47)
  part(-0.013, 0.013, -0.013, 0.013, 0.98, 1.07, 0x2c3036)
  // handguard with vents, and the left glove round it
  part(-0.027, 0.027, -0.03, 0.028, 0.4, 0.76, 0x8a8f5e)
  for (let c = 0.43; c < 0.72; c += 0.06) decal(-0.0275, -0.012, 0.012, c, c + 0.03, 'rgba(30,32,16,.7)')
  part(-0.038, 0.03, -0.074, -0.014, 0.54, 0.65, 0x3a3a3d)
  // magazine, a little raked forward
  part(-0.017, 0.017, -0.16, -0.035, 0.22, 0.31, 0x3a3f47)
  // receiver, with the team stripe and the ejection port on its side
  part(-0.03, 0.03, -0.036, 0.036, 0, 0.4, 0x5c6372)
  decal(-0.0305, 0.006, 0.013, 0.04, 0.37, '#3d86e8')
  decal(-0.0305, -0.022, -0.006, 0.2, 0.3, 'rgba(14,16,20,.85)')
  // the red-dot sight
  const sight = part(-0.015, 0.015, 0.036, 0.068, 0.15, 0.25, 0x40454e)
  const back = sight.find((q) => dot(q.n, FWD) < -0.9)
  if (back) {
    const [p0, p1, p2, p3] = back.pts
    const mid = (u: V, v: V, t: number): V => add(u, add(v, scale(u, -1)), t)
    const at2 = (a: number, b: number) => mid(mid(p0, p1, a), mid(p3, p2, a), b)
    G.push([poly([at2(0.22, 0.22), at2(0.78, 0.22), at2(0.78, 0.78), at2(0.22, 0.78)]), '#7fc4e0'])
  }
  // the right hand's sleeve going out of the frame, and the hand on the grip
  part(-0.03, 0.046, -0.34, -0.1, -0.2, 0.04, 0x2f6fd1, 'rgba(10,20,40,.45)')
  part(-0.03, 0.034, -0.115, -0.034, 0.03, 0.12, 0x3a3a3d)
}

// The enemy's name tag floats just above the head.
const TAG = { left: sx(EX, EZ), top: sy(2.3, EZ) }

const FEED = [
  { who: 'brisk_otter', team: 'blue', hit: 'pixel_moth', hitTeam: 'red', you: true, gun: 'rifle', head: true },
  { who: 'cube_goblin', team: 'red', hit: 'tin_lantern', hitTeam: 'blue', gun: 'shotgun' },
  { who: 'mossy_brick', team: 'blue', hit: 'rust_beetle', hitTeam: 'red', gun: 'grenade' },
]


/** The last 45 frame times, in ms, for the counter's graph. */
const FRAMES = [7, 6.8, 7.1, 6.9, 7, 7.3, 6.8, 6.9, 7, 8.6, 7.1, 6.9, 6.8, 7, 7.2, 6.9, 7, 6.8, 7.4, 7, 6.9, 7.1, 10.2, 7.3, 7, 6.9, 6.8, 7, 7.1, 6.9, 7.2, 7, 6.8, 6.9, 7, 7.6, 7, 6.9, 7.1, 6.9, 7, 6.8, 7.2, 6.9, 7]
const GRAPH = FRAMES.map((ms, i) => `${i ? 'L' : 'M'}${i * 2.5} ${(22 - (ms - 5) * 2.6).toFixed(1)}`).join('')

/** Paths in order, with neighbours of the same style joined into one. */
function merge(paths: Path[]) {
  const out: Path[] = []
  for (const p of paths) {
    const last = out[out.length - 1]
    if (last && last[1] === p[1] && last[2] === p[2] && last[3] === p[3]) last[0] += p[0]
    else out.push([...p])
  }
  return out
}
const WORLD = merge(P.filter((p) => p[0]))
const GUN = merge(G.filter((p) => p[0]))

const render = (paths: Path[]) =>
  paths.map(([d, fill, stroke, width], i) => <path key={i} d={d} fill={fill} stroke={stroke} strokeWidth={width} />)

export default function ShooterHud({ after }: { after: boolean }) {
  const c = 'xm-shooter-hud'
  return (
    <div className={`xm ${c} ${after ? 'on' : ''}`}>
      <svg className={`${c}-world`} viewBox="0 0 720 450">
        {render(WORLD)}
      </svg>

      <span className={`${c}-tag`} style={TAG}>
        cube_goblin
        <i />
      </span>

      <svg className={`${c}-gun`} viewBox="0 0 720 450">
        {render(GUN)}
      </svg>

      <div className={`${c}-score`}>
        <span className={`${c}-blue`}>15</span>
        <span className={`${c}-clock`}>
          4:32
          <small>FIRST TO 30</small>
        </span>
        <span className={`${c}-red`}>12</span>
      </div>

      <div className={`${c}-map`}>
        <b>N</b>
      </div>

      <div className={`${c}-feed`}>
        {FEED.map((f) => (
          <div key={f.who} className={`${c}-kill ${f.you ? `${c}-you` : ''}`}>
            <span className={`${c}-${f.team}`}>{f.who}</span>
            <i className={`${c}-${f.gun}`} />
            {f.head && <i className={`${c}-head`} />}
            <span className={`${c}-${f.hitTeam}`}>{f.hit}</span>
          </div>
        ))}
      </div>

      {after ? (
        <i className={`${c}-cross`} />
      ) : (
        <i className={`${c}-dot`} />
      )}

      {after && (
        <div className={`${c}-fps`}>
          <b>144</b> FPS
          <span>6.9 ms · 1% low 118</span>
          <svg viewBox="0 0 110 24" preserveAspectRatio="none">
            <path d={GRAPH} />
          </svg>
        </div>
      )}

      <div className={`${c}-vitals`}>
        <i className={`${c}-plus`} />
        <b>100</b>
        <span className={`${c}-hp`} />
        <i className={`${c}-shield`} />
        <em>50</em>
      </div>

      <div className={`${c}-slots`}>
        <span className={`${c}-sel`}>1</span>
        <span>2</span>
        <span>
          3<small>32</small>
        </span>
        <span>
          4<small>2</small>
        </span>
      </div>

      <div className={`${c}-ammo`}>
        <small>VX-9 CARBINE · AUTO</small>
        <b>24</b>
        <span>/ 90</span>
      </div>
    </div>
  )
}
