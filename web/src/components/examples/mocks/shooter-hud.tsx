// Example mock: Voxel Arena, an invented blocky browser shooter, seen through the player's eyes.
// Before, the game's own crosshair is a faint white dot; after, a sharp green crosshair and an
// FPS and ping readout in the corner. Nothing else moves. The game and the names are made up.
//
// The world is a handful of boxes measured in blocks, projected once when this module loads: the
// camera stands 1.62 blocks above the grass and looks straight down the path, so the horizon and
// the crosshair share the middle of the frame. Each face is shaded by the way it faces (the sun is
// high, ahead and to the right) and fades into the haze with distance. The floor and the hills are
// one SVG; the haze over them is the background of the second, which holds everything standing up.

import type { ExampleMeta } from '../types'
import './shooter-hud.css'

export const meta: ExampleMeta = {
  id: 'shooter-hud',
  order: 11,
  site: 'voxelarena.example',
  ask: 'give me a custom crosshair and an fps counter',
  what: 'A sharp green crosshair, with FPS and ping in the corner.',
  kind: ['CSS', 'JS'],
}

type V = [number, number, number]
/** A flat rectangle in the world: corner `o`, edges `u` and `v`, light `k`, distance `z`. */
type Face = { o: V; u: V; v: V; k: number; z: number; top?: boolean }
/** One SVG path: outline, fill, and an optional stroke for seams. */
type Path = [d: string, fill: string, stroke?: string]

const F = 280 // focal length in px, about 80 degrees across
const EYE = 1.62 // eye height in blocks
const HAZE = [214, 232, 244]

const add = (a: V, b: V, t = 1): V => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t]
const len = (u: V) => Math.abs(u[0]) + Math.abs(u[1]) + Math.abs(u[2])
const sx = (x: number, z: number) => +(240 + (F * x) / z).toFixed(1)
const sy = (y: number, z: number) => +(150 - (F * (y - EYE)) / z).toFixed(1)
const pt = ([x, y, z]: V) => `${sx(x, z)} ${sy(y, z)}`
const poly = (ps: V[]) => `M${ps.map(pt).join('L')}Z`
const line = (a: V, b: V) => `M${pt(a)}L${pt(b)}`
/** A steady pseudo-random number from 0 to 99 for a spot on a face. */
function hash(a: number, b: number) {
  let h = Math.imul(Math.round(a * 2) + 1013, 0x27d4eb2d) ^ Math.imul(Math.round(b * 2) + 7919, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  return ((h ^ (h >>> 12)) >>> 0) % 100
}

/** The point `a` blocks along a face's u edge and `b` along its v edge. */
const at = (f: Face, a: number, b: number) => add(add(f.o, f.u, a / len(f.u)), f.v, b / len(f.v))
const sub = (f: Face, a: number, b: number, w: number, h: number) =>
  poly([at(f, a, b), at(f, a + w, b), at(f, a + w, b + h), at(f, a, b + h)])
const outline = (f: Face) => sub(f, 0, 0, len(f.u), len(f.v))
const lit = (hex: number, f: Face) => tone(hex, f.k, f.z)

/** A colour: `hex` in light `k`, mixed into the haze by distance `z`. */
function tone(hex: number, k: number, z: number) {
  const h = Math.min(0.62, Math.max(0, (z - 8) / 42))
  const c = [hex >> 16, (hex >> 8) & 255, hex & 255].map((n, i) => Math.round(n * k * (1 - h) + HAZE[i] * h))
  return `rgb(${c.join(' ')})`
}

/** The faces of a box that the camera sees: the one towards it, the top or the bottom, and one side. */
function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Face[] {
  const w = x1 - x0
  const h = y1 - y0
  const d = z1 - z0
  const m = z0 + d / 2
  const out: Face[] = []
  if (x0 > 0) out.push({ o: [x0, y0, z0], u: [0, 0, d], v: [0, h, 0], k: 0.6, z: m })
  if (x1 < 0) out.push({ o: [x1, y0, z0], u: [0, 0, d], v: [0, h, 0], k: 0.9, z: m })
  if (y1 < EYE) out.push({ o: [x0, y1, z0], u: [w, 0, 0], v: [0, 0, d], k: 1, z: m, top: true })
  if (y0 > EYE) out.push({ o: [x0, y0, z0], u: [w, 0, 0], v: [0, 0, d], k: 0.5, z: m })
  out.push({ o: [x0, y0, z0], u: [w, 0, 0], v: [0, h, 0], k: 0.74, z: z0 })
  return out
}

/** Bricks `bw` x `bh` across a face, every other row shifted half a brick: the seams between them,
    and the bricks a little lighter or darker than the rest. */
function bricks(f: Face, bw: number, bh: number, shift = true) {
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
      const r = hash(a0 + f.o[0] * 3, b + f.o[2] * 5)
      if (r < 22) light += sub(f, a0, b, w, h)
      else if (r > 76) dark += sub(f, a0, b, w, h)
    }
  }
  return { seams, light, dark }
}

/** Where a box's shadow falls on the grass, from its footprint and the heights it spans. */
function shadow(x0: number, x1: number, z0: number, z1: number, lo: number, hi: number) {
  const a = -0.42 * lo
  const b = -0.36 * lo
  const da = -0.42 * (hi - lo)
  const db = -0.36 * (hi - lo)
  const p = (x: number, z: number): V => [x + a, 0, Math.max(0.6, z + b)]
  return poly([p(x0 + da, z0 + db), p(x1 + da, z0 + db), p(x1, z0), p(x1, z1), p(x0, z1), p(x0 + da, z1 + db)])
}

/** A blocky ridge far off: columns `w` blocks wide whose heights wander between `lo` and `hi`. */
function ridge(z: number, w: number, lo: number, hi: number, seed: number) {
  let d = 'M-10 190'
  let h = (lo + hi) / 2
  for (let x = -z; x < z; x += w) {
    h = Math.min(hi, Math.max(lo, h + (hash(seed, x) % 5) - 2))
    d += `L${pt([x, h, z])}L${pt([x + w, h, z])}`
  }
  return `${d}L490 190Z`
}

// ---- far: hills, then the grass and the stone path, with their blocks, seams and shadows ----

const GRASS: Face = { o: [-30, 0, 1.4], u: [60, 0, 0], v: [0, 0, 28], k: 1, z: 0 }
const PATHWAY: Face = { o: [-1, 0, 1.4], u: [2, 0, 0], v: [0, 0, 27], k: 1, z: 0 }

function floorBlocks() {
  let light = ''
  let dark = ''
  let seams = ''
  for (let x = -8; x < 8; x++) {
    for (let z = 2; z < 17; z++) {
      const r = hash(x, z)
      const q = poly([[x, 0, z], [x + 1, 0, z], [x + 1, 0, z + 1], [x, 0, z + 1]])
      if (r < 24) light += q
      else if (r > 72) dark += q
    }
  }
  for (let x = -14; x <= 14; x++) seams += line([x, 0, 1.4], [x, 0, 28])
  for (let z = 2; z <= 22; z++) seams += line([-30, 0, z], [30, 0, z])
  // the path's cobbles are half blocks
  for (let x = -0.5; x < 1; x += 1) seams += line([x, 0, 1.4], [x, 0, 24])
  for (let z = 2.5; z < 16; z += 1) seams += line([-1, 0, z], [1, 0, z])
  return { light, dark, seams }
}

const FLOOR = floorBlocks()

// The enemy, a red player standing on the path, and the crates in front of the left wall.
const EX = 1.4
const EZ = 10
const CRATES = [box(-1.25, -0.25, 0, 1, 8.3, 9.3), box(-1.95, -0.95, 0, 1, 6.4, 7.4)]

const SHADOWS = [
  // contact shade along the foot of the left wall
  poly([[-2.2, 0, 1.4], [-1.85, 0, 1.4], [-1.85, 0, 9], [-2.2, 0, 9]]),
  shadow(-1.25, -0.25, 8.3, 9.3, 0, 1),
  shadow(-1.95, -0.95, 6.4, 7.4, 0, 1),
  shadow(EX - 0.25, EX + 0.25, EZ, EZ + 0.25, 0, 1.92),
  shadow(4.4, 4.9, 11.2, 11.7, 0, 2.2),
  shadow(3.2, 6.2, 9.9, 12.9, 2.2, 4.8),
].join('')

const CLOUDS = 'M150 60h96v8h-96zM172 53h44v7h-44zM262 84h44v5h-44zM418 86h66v6h-66zM432 81h30v5h-30z'

const FAR: Path[] = [
  [CLOUDS, 'rgba(255,255,255,.9)'],
  [ridge(110, 8, 10, 24, 3), '#85a8bf'],
  [ridge(60, 4, 4, 11, 7), '#6a9a78'],
  [outline(GRASS), '#79b94c'],
  [outline(PATHWAY), '#b6b0a0'],
  [FLOOR.light, 'rgba(255,255,240,.09)'],
  [FLOOR.dark, 'rgba(20,40,0,.08)'],
  [FLOOR.seams, 'none', 'rgba(20,40,10,.16)'],
  [SHADOWS, 'rgba(18,36,24,.24)'],
]

// ---- near: the arena wall, a tower, the tree, the left wall, the crates, the enemy, the gun ----

const NEAR: Path[] = []

/** A face filled in its colour, with seams drawn over it. */
function solid(f: Face, hex: number, seams = '', stroke = 'rgba(30,24,16,.2)') {
  NEAR.push([outline(f) + seams, lit(hex, f), seams ? stroke : undefined])
}

// The arena's outer wall, far down the path, with its merlons and a dark gate.
{
  const wall: Face = { o: [-26, 0, 28], u: [52, 0, 0], v: [0, 3, 0], k: 0.74, z: 28 }
  let d = outline(wall)
  for (let x = -26; x < 26; x += 2) d += poly([[x, 3, 28], [x + 1, 3, 28], [x + 1, 3.7, 28], [x, 3.7, 28]])
  NEAR.push([d + bricks(wall, 1.5, 0.75).seams, lit(0xa7adb5, wall), 'rgba(40,50,60,.16)'])
  NEAR.push([poly([[-1.5, 0, 28], [1.5, 0, 28], [1.5, 2.4, 28], [-1.5, 2.4, 28]]), tone(0x3a4350, 1, 28)])
}

// A watchtower on the wall, left of the gate.
for (const f of box(-5.6, -2.6, 0, 6.6, 26, 29)) {
  let d = outline(f) + bricks(f, 1, 0.75).seams
  if (f.k === 0.74) {
    for (let x = -5.6; x < -2.6; x += 1) d += poly([[x, 6.6, 26], [x + 0.5, 6.6, 26], [x + 0.5, 7.2, 26], [x, 7.2, 26]])
    d += poly([[-4.4, 4.4, 26], [-3.8, 4.4, 26], [-3.8, 5.4, 26], [-4.4, 5.4, 26]])
  }
  NEAR.push([d, lit(0x9fa6ae, f), 'rgba(40,50,60,.14)'])
}

// The tree: a trunk and a cube of leaves.
for (const f of box(4.4, 4.9, 0, 2.4, 11.2, 11.7)) solid(f, 0x7a5532, bricks(f, 0.5, 0.25, false).seams)
{
  const leaves = box(3.2, 6.2, 2.2, 4.8, 9.9, 12.9)
  let dark = ''
  let light = ''
  for (const f of leaves) {
    const b = bricks(f, 0.5, 0.5, false)
    NEAR.push([outline(f), lit(0x4f9a35, f)])
    dark += b.dark
    light += b.light
  }
  NEAR.push([dark, 'rgba(10,40,10,.22)'])
  NEAR.push([light, 'rgba(200,255,140,.14)'])
}

// The sandstone wall on the left, in full sun, with a doorway and a window cut into it.
{
  const side = box(-6, -2.2, 0, 3.6, 1.2, 9)[0]
  const b = bricks(side, 1, 0.5)
  NEAR.push([outline(side), lit(0xeed9a6, side)])
  NEAR.push([b.light, 'rgba(255,250,230,.2)'])
  NEAR.push([b.dark, 'rgba(120,80,20,.1)'])
  // the cut-stone band along the top
  NEAR.push([sub(side, 0, 3.1, 7.8, 0.5) + b.seams, 'rgba(150,110,50,.16)', 'rgba(110,80,40,.28)'])
  // openings, and the far jamb of each, which catches the light
  NEAR.push([
    sub(side, 3.6, 0, 1.2, 2.2) + sub(side, 1.3, 1.5, 1.1, 1),
    '#3b2f25',
  ])
  NEAR.push([
    poly([[-2.2, 0, 6], [-2.5, 0, 6], [-2.5, 2.2, 6], [-2.2, 2.2, 6]]) +
      poly([[-2.2, 1.5, 3.6], [-2.5, 1.5, 3.6], [-2.5, 2.5, 3.6], [-2.2, 2.5, 3.6]]),
    tone(0xeed9a6, 0.72, 4),
  ])
}

// Two crates, the far one first, each face framed and braced.
for (const crate of CRATES) {
  for (const f of crate) {
    const s = len(f.u)
    const t = len(f.v)
    const i = 0.11
    let d = sub(f, i, i, s - 2 * i, t - 2 * i)
    d += f.top
      ? line(at(f, i, t / 3), at(f, s - i, t / 3)) + line(at(f, i, (2 * t) / 3), at(f, s - i, (2 * t) / 3))
      : line(at(f, i, i), at(f, s - i, t - i)) + line(at(f, s - i, i), at(f, i, t - i))
    NEAR.push([outline(f) + d, lit(0xc89452, f), 'rgba(90,52,18,.75)'])
  }
}

// The enemy: a red player facing us on the path, rifle across the chest.
{
  const q = (x0: number, x1: number, y0: number, y1: number) => poly([[EX + x0, y0, EZ], [EX + x1, y0, EZ], [EX + x1, y1, EZ], [EX + x0, y1, EZ]])
  const edge = 'rgba(40,10,10,.35)'
  NEAR.push([q(-0.25, -0.01, 0, 0.78) + q(0.01, 0.25, 0, 0.78), tone(0x34405e, 0.8, EZ), edge])
  NEAR.push([q(-0.25, 0.25, 0.78, 1.44) + q(-0.5, -0.26, 0.92, 1.44) + q(0.26, 0.5, 0.92, 1.44), tone(0xd23b30, 0.82, EZ), edge])
  NEAR.push([q(-0.25, 0.25, 1.44, 1.9) + q(-0.5, -0.26, 0.8, 0.92) + q(0.26, 0.5, 0.8, 0.92), tone(0xe2ad80, 0.82, EZ)])
  NEAR.push([
    q(-0.26, 0.26, 1.78, 1.94) + q(-0.26, -0.2, 1.6, 1.78) + q(0.2, 0.26, 1.6, 1.78) +
      q(-0.15, -0.07, 1.6, 1.67) + q(0.07, 0.15, 1.6, 1.67) + q(-0.42, 0.4, 1.06, 1.16),
    '#2a2c31',
  ])
}

// The player's rifle and hand, low on the right, pointing down the path. Parts are grouped
// by colour and drawn far to near: barrel, wooden handguard, magazine, receiver, sight, hand.
{
  // A part as a box: x across, y down from the eye, z ahead. Its end towards us is kept only when asked.
  const G = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, end = false) =>
    box(x0, x1, EYE - y1, EYE - y0, z0, z1).filter((f) => f.k !== 0.74 || end)
  const group = (faces: Face[], hex: number) => {
    for (const k of [1, 0.6, 0.74]) {
      const fs = faces.filter((f) => f.k === k)
      if (fs.length) NEAR.push([fs.map(outline).join(''), tone(hex, k, 0), 'rgba(8,10,14,.6)'])
    }
  }
  const one = (faces: Face[], hex: number) => NEAR.push([faces.map(outline).join(''), tone(hex, 0.7, 0), 'rgba(8,10,14,.6)'])
  one(G(0.264, 0.282, 0.206, 0.224, 1.1, 1.44), 0x5a606a)
  group(G(0.25, 0.294, 0.198, 0.25, 0.8, 1.1), 0xc8925a)
  one(G(0.255, 0.29, 0.25, 0.36, 0.62, 0.72, true), 0x3a3e45)
  group(G(0.244, 0.302, 0.196, 0.262, 0.46, 0.8), 0x5f6672)
  one(G(0.259, 0.285, 0.172, 0.196, 0.54, 0.7, true), 0x30343b)
  group(G(0.256, 0.336, 0.244, 0.33, 0.42, 0.58), 0xe0aa7c)
}

// The enemy's name tag floats just above the head.
const TAG = { left: sx(EX, EZ), top: sy(2.32, EZ) }

const FEED = [
  { who: 'mossy_brick', team: 'blue', hit: 'player_0917', hitTeam: 'red', you: true },
  { who: 'cube_goblin', team: 'red', hit: 'tin_lantern', hitTeam: 'blue' },
  { who: 'blocky_fox', team: 'blue', hit: 'pixel_moth', hitTeam: 'red' },
]

const draw = (paths: Path[]) => paths.map(([d, fill, stroke], i) => <path key={i} d={d} fill={fill} stroke={stroke} />)

export default function ShooterHud({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-shooter-hud ${after ? 'on' : ''}`}>
      <svg className="xm-shooter-hud-far" viewBox="0 0 480 300">
        {draw(FAR)}
      </svg>
      <svg className="xm-shooter-hud-near" viewBox="0 0 480 300">
        {draw(NEAR)}
      </svg>

      <span className="xm-shooter-hud-tag" style={TAG}>
        cube_goblin
      </span>

      {after && <span className="xm-shooter-hud-fps">144 FPS  23 ms</span>}

      <div className="xm-shooter-hud-score">
        <span className="xm-shooter-hud-red">12</span>
        <span className="xm-shooter-hud-clock">4:32</span>
        <span className="xm-shooter-hud-blue">15</span>
      </div>

      <div className="xm-shooter-hud-feed">
        {FEED.map((f) => (
          <div key={f.who} className={`xm-shooter-hud-kill xm-shooter-hud-${f.hitTeam} ${f.you ? 'xm-shooter-hud-you' : ''}`}>
            <span className={`xm-shooter-hud-${f.team}`}>{f.who}</span>
            {f.hit}
          </div>
        ))}
      </div>

      {after ? (
        <svg className="xm-shooter-hud-cross" viewBox="0 0 44 44">
          <path d="M20.5 4h3v12h-3zM20.5 28h3v12h-3zM4 20.5h12v3H4zM28 20.5h12v3H28zM20.5 20.5h3v3h-3z" />
        </svg>
      ) : (
        <span className="xm-shooter-hud-dot" />
      )}

      <div className="xm-shooter-hud-vitals">
        <b>100</b>
        <i />
      </div>
      <div className="xm-shooter-hud-ammo">
        <small>VX-9 Carbine</small>
        <b>24</b>
        <span>/ 90</span>
      </div>
    </div>
  )
}
