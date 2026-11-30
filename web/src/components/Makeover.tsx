// The landing demos TamperAgent on itself. The page loads wearing an "old web" skin: grey wallpaper,
// a marquee, a visitor counter, a flashing ad, Times New Roman and a glitching button. Then the
// TamperAgent menu drops in, "this site is ugly, fix it" types itself, and a crew of Clawds pours out,
// each riding under its own cursor: the five leads and six smaller helpers. Every piece of the page
// that changes is changed by one of them: they box the junk and delete it, retype the headline,
// restyle the bar, the links, the text and the field, catch the button that keeps dodging, and click
// the page: the real site spreads from each click. Each helper cheers its own fix and flies home, and
// the leads walk to their spots on the real page, where Landing's own row of Clawds takes over.
//
// The skin is a fixed layer over the real page. Its headline, text, field and button sit exactly on
// the real ones (measured every frame), so each fix lands where the real element is and the layer can
// simply be wiped away. Everything is one clock: a requestAnimationFrame loop writes to the DOM, no
// React renders per frame. Any scroll, key or click skips to the end; under reduced motion Landing
// doesn't mount this at all.
//
// The idea of a page being built by a flock of cursors comes from Joel Califa's Swarm; the
// choreography, drawing and code here are TamperAgent's own. Sprites are the ClaudeAnimationBase
// sheets (MIT, see public/crew/LICENSE-ClaudeAnimationBase.txt): 12 frames by 6 rows, rows idle,
// blink, look, wave, squash, cheer, played at 12 fps.

import { useLayoutEffect, useRef } from 'react'
import { Mark } from './Brand'
import type { ClawdSheet } from './Clawd'
import '../styles/makeover.css'

export const CREW: ClawdSheet[] = ['captain', 'flag', 'bow', 'headphones', 'lookout']
/** How big a crew sprite is at this window width. The page's row and the walking crew must agree. */
export const crewSize = () => (window.innerWidth < 600 ? 56 : window.innerWidth < 980 ? 80 : 96)

const ASK = 'this site is ugly, fix it'
const FPS = 12
/** Where a lead's sprite hangs from its cursor's hot spot. */
const HANG: Pt = [6, 12]

// The story, in seconds.
const MENU = 0.9
const TYPE: Span = [1.5, 2.6]
const SEND = 2.75
const SELECT: Span = [3.9, 4.3]
const RETYPE: Span = [4.5, 5.7]
const NAV_FIX = 4.4
const LINKS_FIX = 5.05
const SUB_FIX = 4.75
const EYE_FIX = 5.65
const FIELD_FIX = 5.7
const BTN_FIX = 5.85
const NOTE_FIX = 6.2
const PAINT = [6.25, 6.38, 6.5]
const SPREAD = 1.8
const PAINTED = PAINT[2] + SPREAD
const CHEER = 8.4
const HANDOFF = 9.5
const LIFT: Span = [9.4, 9.8]
const END = 9.9

type Pt = [number, number]
type Span = [number, number]
type Tool = 'arrow' | 'cross' | 'text'
type Anim = 'idle' | 'blink' | 'look' | 'wave' | 'squash' | 'cheer'
const ROW: Record<Anim, number> = { idle: 0, blink: 1, look: 2, wave: 3, squash: 4, cheer: 5 }
const FRAMES: Record<Anim, number> = { idle: 12, blink: 6, look: 12, wave: 12, squash: 6, cheer: 12 }

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a))
const lerp = (a: number, b: number, p: number) => a + (b - a) * p
const easeIn = (p: number) => p * p * p
const easeOut = (p: number) => 1 - (1 - p) ** 3
const easeInOut = (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2)
const easeOutBack = (p: number) => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2

interface Box {
  l: number
  t: number
  r: number
  b: number
  w: number
  h: number
  cx: number
  cy: number
}
function boxOf(el: Element | null | undefined): Box | null {
  if (!el) return null
  const q = el.getBoundingClientRect()
  if (!q.width && !q.height) return null
  return { l: q.left, t: q.top, r: q.right, b: q.bottom, w: q.width, h: q.height, cx: q.left + q.width / 2, cy: q.top + q.height / 2 }
}

interface Seg {
  t0: number
  t1: number
  to: Pt
  /** How far the path bows sideways, as a share of its length. */
  bend: number
  /** Go somewhere that can move (the typing caret, a spot on the real page) instead of to `to`. */
  via?: (t: number, from: Pt, p: number) => Pt
}
interface Cursor {
  born: number
  gone: number
  segs: Seg[]
  tools: Array<[number, Tool]>
  clicks: number[]
  phase: number
  /** When its Clawd cheers: a helper right after its own fix, a lead once it has reached its spot. */
  cheer?: number
}
interface Drag {
  cur: number
  from: Pt
  to: Pt
  t0: number
  t1: number
  fade: Span
}
interface Cast {
  cursors: Cursor[]
  drags: Drag[]
  /** The junk that gets deleted, and when each piece goes. */
  junk: Array<{ el: HTMLElement; at: number }>
  paint: Pt[]
  /** How far each hole has to grow to reach the farthest corner. */
  reach: number[]
  /** How far the button has jumped aside at time t. */
  dodge: (t: number) => number
}

const curve = (a: Pt, b: Pt, bend: number, p: number): Pt => {
  const mx = (a[0] + b[0]) / 2 - (b[1] - a[1]) * bend
  const my = (a[1] + b[1]) / 2 + (b[0] - a[0]) * bend
  const q = 1 - p
  return [q * q * a[0] + 2 * q * p * mx + p * p * b[0], q * q * a[1] + 2 * q * p * my + p * p * b[1]]
}
const move = (t0: number, t1: number, to: Pt, bend = 0.14): Seg => ({ t0, t1, to, bend })
const drag = (t0: number, t1: number, to: Pt): Seg => ({ t0, t1, to, bend: 0 })
const glide = (t0: number, t1: number, target: () => Pt, bend = 0.14): Seg => ({ t0, t1, to: [0, 0], bend, via: (_t, from, p) => curve(from, target(), bend, easeInOut(p)) })
const follow = (t0: number, t1: number, target: (t: number) => Pt): Seg => ({ t0, t1, to: [0, 0], bend: 0, via: (t) => target(t) })

function placeOf(c: Cursor, t: number, home: Pt): Pt {
  let at = home
  for (const s of c.segs) {
    if (t < s.t0) break
    const p = (t - s.t0) / (s.t1 - s.t0)
    if (t < s.t1) return s.via ? s.via(t, at, p) : curve(at, s.to, s.bend, easeInOut(p))
    at = s.via ? s.via(s.t1, at, 1) : s.to
  }
  // Nobody holds a mouse perfectly still.
  return [at[0] + Math.sin(t * 1.9 + c.phase) * 1.6, at[1] + Math.cos(t * 1.5 + c.phase * 2) * 1.6]
}

const sizeOf = (c: Cursor, t: number) =>
  t < c.born || t >= c.gone ? 0 : easeOutBack(span(t, c.born, c.born + 0.3)) * (Number.isFinite(c.gone) ? 1 - easeIn(span(t, c.gone - 0.3, c.gone)) : 1)

function toolOf(c: Cursor, t: number): Tool {
  let tool: Tool = 'arrow'
  for (const [at, to] of c.tools) if (t >= at) tool = to
  return tool
}

/** The sprite cell (column, row) for a Clawd at time t: moving at `speed` pixels a second, or `busy` with a job. */
function frameOf(c: Cursor, t: number, speed: number, busy: boolean): [number, number] {
  const play = (anim: Anim, since: number, loop: boolean): [number, number] => {
    const n = Math.floor((t - since) * FPS)
    return [loop ? n % FRAMES[anim] : Math.min(n, FRAMES[anim] - 1), ROW[anim]]
  }
  const cheer = c.cheer ?? Infinity
  if (t >= cheer && t < cheer + 1) return play('cheer', cheer, false)
  if (speed > 240) return [0, ROW.squash]
  if (busy) return play('look', 0, true)
  const since = (t + c.phase) % 3.4
  if (since < FRAMES.blink / FPS) return play('blink', t - since, false)
  return play('idle', 0, true)
}

function rng(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let x = Math.imul(a ^ (a >>> 15), 1 | a)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

const LEAD_COLORS = ['#ff5a6e', '#ff9f43', '#ff7ad9', '#c686ff', '#34c759']
// The helpers, smaller Clawds with one job each: the button, the field, the line above the headline,
// the note, the bar's name and the bar's links.
const HELP_COLORS = ['#7a3cf0', '#1fc8b4', '#f7c531', '#34c759', '#ff9f43', '#c686ff']
const HELP_SHEETS: ClawdSheet[] = ['flag', 'bow', 'captain', 'headphones', 'lookout', 'flag']
const COLORS = [...HELP_COLORS, ...LEAD_COLORS]
const SHEETS = [...HELP_SHEETS, ...CREW]
const [BTN, FIELD, EYE, NOTE, BRAND, LINKS] = [0, 1, 2, 3, 4, 5]
const LEAD = HELP_COLORS.length
/** A helper's Clawd, as a share of a lead's. */
const HELP_SCALE = 0.6
/** At most this many boxes are dragged out: up to four pieces of junk, the paragraph and the bar's name. */
const DRAGS = 6

const OLD_WORDS = ['Change', 'Any', 'Website', 'By', 'Asking!!!']

/** Works out who does what from where things are on screen right now. */
function cast(root: HTMLElement, crewSpot: (i: number) => Pt): Cast {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const q = (sel: string) => root.querySelector<HTMLElement>(sel)
  const idle: Cursor = { born: Infinity, gone: Infinity, segs: [], tools: [], clicks: [], phase: 0 }
  const cursors: Cursor[] = COLORS.map(() => ({ ...idle }))
  const drags: Drag[] = []
  const junk: Cast['junk'] = []
  const nav = boxOf(q('.mk-nav'))
  const floor = (nav?.b ?? 52) + 40

  // The junk on screen, top to bottom: one piece each for the captain, the flag and the bow.
  const pieces = ['.mk-marquee', '.mk-ad', '.mk-counter', '.mk-constr']
    .map((sel) => q(sel))
    .filter((el): el is HTMLElement => {
      const b = boxOf(el)
      return !!b && b.t >= 0 && b.b <= vh
    })
  const boxing = (lead: number, el: HTMLElement, arrive: number): Seg[] => {
    const b = boxOf(el)!
    const left = Math.max(4, b.l - 6)
    const right = Math.min(vw - 4, b.r + 6)
    // Dragged right to left when the Clawd hanging under the cursor would end up off screen.
    const flip = b.r + 100 > vw
    const from: Pt = [flip ? right : left, b.t - 6]
    const to: Pt = [flip ? left : right, b.b + 6]
    drags.push({ cur: LEAD + lead, from, to, t0: arrive + 0.1, t1: arrive + 0.7, fade: [arrive + 0.8, arrive + 1.05] })
    junk.push({ el, at: arrive + 0.8 })
    cursors[LEAD + lead].tools.push([arrive, 'cross'], [arrive + 0.75, 'arrow'])
    cursors[LEAD + lead].clicks.push(arrive + 0.75)
    return [move(arrive - 0.8, arrive, from, lead % 2 ? -0.14 : 0.16), drag(arrive + 0.1, arrive + 0.7, to)]
  }
  const walkOn = (i: number): Seg => glide(7.1 + i * 0.05, 7.9 + i * 0.05, () => crewSpot(i), i % 2 ? 0.16 : -0.16)

  // Three leads clear the junk away. The bow takes a second piece if there is one left.
  for (let i = 0; i < 3; i++) {
    const born = 2.8 + i * 0.07
    const c: Cursor = { born, gone: Infinity, segs: [], tools: [], clicks: [], phase: 0.3 + i * 1.1 }
    cursors[LEAD + i] = c
    const arrive = 3.6 + i * 0.15
    if (pieces[i]) c.segs.push(...boxing(i, pieces[i], arrive))
    else c.segs.push(move(born, arrive, [vw * (0.22 + i * 0.26), floor + 30], 0.14))
    if (i === 2 && pieces[3]) c.segs.push(...boxing(2, pieces[3], 5.6))
    c.segs.push(walkOn(i))
  }
  // The captain makes the last of the three clicks that bring the real page in.
  const paint: Pt[] = [
    [vw / 2, vh / 2],
    [vw * 0.82, Math.max(floor, vh * 0.28)],
    [vw * 0.16, vh * 0.78],
  ]
  cursors[LEAD].segs.splice(-1, 0, move(6.08, 6.45, paint[2], -0.14))
  cursors[LEAD].clicks.push(PAINT[2])

  // Headphones selects the old headline, deletes it and types the real one.
  {
    const born = 3.01
    const line = q('.mk-h1-old .sel')?.getClientRects()[0]
    const end = boxOf(q('.mk-h1-old i'))
    const mark = boxOf(q('.mk-mark'))
    const a: Pt = line ? [line.left, line.top + line.height / 2] : [vw / 2 - 120, vh * 0.3]
    const b: Pt = end ? [end.l, end.cy] : [a[0] + 240, a[1]]
    const caret = (): Pt => {
      const m = boxOf(q('.mk-mark'))
      return m ? [m.l + 2, m.cy] : a
    }
    cursors[LEAD + 3] = {
      born,
      gone: Infinity,
      segs: [
        move(born, 3.8, a, -0.12),
        follow(SELECT[0], SELECT[1], (t) => [lerp(a[0], b[0], easeInOut(span(t, SELECT[0], SELECT[1]))), lerp(a[1], b[1], easeInOut(span(t, SELECT[0], SELECT[1])))]),
        move(4.36, 4.48, mark ? [mark.l + 2, mark.cy] : a, 0),
        follow(4.48, RETYPE[1] + 0.1, caret),
        walkOn(3),
      ],
      tools: [
        [3.8, 'text'],
        [RETYPE[1] + 0.15, 'arrow'],
      ],
      clicks: [],
      phase: 3.1,
    }
  }

  // The lookout boxes the paragraph to restyle it.
  {
    const born = 3.08
    const sub = boxOf(q('.mk-sub'))
    const c: Cursor = { born, gone: Infinity, segs: [], tools: [], clicks: [], phase: 4.4 }
    if (sub) {
      const from: Pt = [Math.max(4, sub.l - 8), sub.t - 6]
      const to: Pt = [Math.min(vw - 4, sub.r + 8), sub.b + 6]
      c.segs.push(move(born, 4.0, from, 0.16), drag(4.1, 4.7, to))
      c.tools.push([4.0, 'cross'], [SUB_FIX, 'arrow'])
      c.clicks.push(SUB_FIX)
      drags.push({ cur: LEAD + 4, from, to, t0: 4.1, t1: 4.7, fade: [SUB_FIX + 0.05, SUB_FIX + 0.3] })
    }
    c.segs.push(walkOn(4))
    cursors[LEAD + 4] = c
  }

  // A helper goes for the glitching button, which jumps aside once before it is caught.
  const btn = boxOf(q('.mk-btn-wrap'))
  const jump = btn ? (btn.r + 150 < vw ? 140 : btn.l - 150 > 0 ? -140 : 0) : 0
  const dodge = (t: number) => jump * easeOut(span(t, 5.15, 5.3)) * (1 - easeInOut(span(t, 5.95, 6.2)))
  if (btn) {
    const at = (t: number): Pt => [btn.cx + dodge(t), btn.cy]
    paint[0] = [btn.cx, btn.cy]
    cursors[BTN] = {
      born: 3.1,
      gone: 7.5,
      segs: [move(3.1, 3.9, [btn.l - 70, btn.b + 46], 0.14), move(4.9, 5.22, [btn.cx, btn.cy], -0.1), glide(5.45, 5.75, () => at(5.75), 0.1), follow(5.75, 6.3, at), move(6.9, 7.5, [0, 0], -0.2)],
      tools: [],
      clicks: [BTN_FIX, PAINT[0]],
      phase: 0.9,
      cheer: PAINT[0] + 0.05,
    }
  }
  // Another fixes the email field (when there is one), then makes the second click.
  {
    const field = boxOf(q('.mk-field'))
    const segs: Seg[] = [move(3.17, 4.0, field ? [field.l + 30, field.t - 34] : [vw * 0.7, floor + 60], -0.14)]
    const clicks: number[] = []
    if (field) {
      segs.push(move(5.3, 5.65, [field.cx, field.cy], 0.1))
      clicks.push(FIELD_FIX)
    }
    segs.push(move(5.95, 6.32, paint[1], 0.16), move(6.95, 7.55, [0, 0], -0.2))
    clicks.push(PAINT[1])
    cursors[FIELD] = { born: 3.17, gone: 7.55, segs, tools: [], clicks, phase: 2.7, cheer: PAINT[1] + 0.05 }
  }

  // The other helpers wait beside their piece, fix it with a click (or a box), cheer, and fly home.
  // A piece that isn't on screen (the note when signed in, the links on a phone) has no helper.
  const r = rng(71)
  const wait = (b: Box): Pt => {
    const right = b.r + 70 < vw
    return [right ? b.r + lerp(24, 56, r()) : b.l - lerp(40, 70, r()), Math.min(vh - 80, b.b + lerp(10, 40, r()))]
  }
  const goHome = (k: number) => move(6.9 + k * 0.07, 7.5 + k * 0.07, [0, 0], -0.2)
  const clicker = (i: number, el: Box | null, born: number, reach: Span, fix: number, k: number) => {
    if (!el) return
    cursors[i] = {
      born,
      gone: 7.5 + k * 0.07,
      segs: [move(born, born + 0.85, wait(el), lerp(-0.18, 0.18, r())), move(reach[0], reach[1], [el.cx, el.cy], 0.12), goHome(k)],
      tools: [],
      clicks: [fix],
      phase: 1.3 + i * 0.9,
      cheer: fix + 0.05,
    }
  }
  clicker(EYE, boxOf(q('.mk-eye')), 3.14, [5.2, 5.6], EYE_FIX, 0)
  clicker(NOTE, boxOf(q('.mk-note')), 3.22, [5.82, 6.15], NOTE_FIX, 1)
  clicker(LINKS, boxOf(q('.mk-nav-links')), 3.2, [4.6, 5.0], LINKS_FIX, 2)
  // The bar's name is boxed, which takes the old bar's grey and ridge away with it.
  const brand = boxOf(q('.mk-nav-brand'))
  if (brand) {
    const from: Pt = [Math.max(4, brand.l - 8), Math.max(4, brand.t - 6)]
    const to: Pt = [Math.min(vw - 4, brand.r + 8), brand.b + 6]
    drags.push({ cur: BRAND, from, to, t0: 3.85, t1: 4.35, fade: [NAV_FIX + 0.05, NAV_FIX + 0.3] })
    cursors[BRAND] = {
      born: 3.05,
      gone: 7.5 + 3 * 0.07,
      segs: [move(3.05, 3.75, from, 0.16), drag(3.85, 4.35, to), move(4.9, 5.4, wait(brand), -0.12), goHome(3)],
      tools: [
        [3.75, 'cross'],
        [NAV_FIX, 'arrow'],
      ],
      clicks: [NAV_FIX],
      phase: 5.2,
      cheer: NAV_FIX + 0.05,
    }
  }
  for (let i = 0; i < CREW.length; i++) cursors[LEAD + i].cheer = CHEER + i * 0.06

  // "Home" is wherever the send button is; [0, 0] above stands for it.
  const send = boxOf(q('.mk-send'))
  const home: Pt = send ? [send.cx, send.cy] : [vw / 2, 42]
  for (const c of cursors) for (const s of c.segs) if (!s.via && s.to[0] === 0 && s.to[1] === 0) s.to = home
  const reach = paint.map((p) => Math.hypot(Math.max(p[0], vw - p[0]), Math.max(p[1], vh - p[1])) + 20)
  return { cursors, drags: drags.slice(0, DRAGS), junk, paint, reach, dodge }
}

const Arrow = () => (
  <svg className="mk-tool mk-arrow" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 2.5v17.2l4.6-4.3 2.9 6.6 2.9-1.3-2.9-6.5h6.2z" />
  </svg>
)
const Cross = () => (
  <svg className="mk-tool mk-cross" viewBox="0 0 24 24" aria-hidden="true">
    <path className="mk-under" d="M12 3v18M3 12h18" />
    <path d="M12 3v18M3 12h18" />
  </svg>
)
const Beam = () => (
  <svg className="mk-tool mk-beam" viewBox="0 0 24 24" aria-hidden="true">
    <path className="mk-under" d="M8 3h3a1 1 0 0 1 1 1 1 1 0 0 1 1-1h3M8 21h3a1 1 0 0 0 1-1 1 1 0 0 0 1 1h3M12 4v16" />
    <path d="M8 3h3a1 1 0 0 1 1 1 1 1 0 0 1 1-1h3M8 21h3a1 1 0 0 0 1-1 1 1 0 0 0 1 1h3M12 4v16" />
  </svg>
)

/**
 * `freeze` draws one moment and stops (for screenshots: `#intro=5.2` in the URL). `onCrew` fires when
 * the crew have reached their spots and Landing's own row should show; `onDone` when it is all over.
 */
export function Makeover({ freeze, onCrew, onDone }: { freeze?: number; onCrew: () => void; onDone: () => void }) {
  const rootRef = useRef<HTMLDivElement>(null)
  const cb = useRef({ onCrew, onDone })
  cb.current = { onCrew, onDone }

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!
    const qa = <T extends HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)]
    const page = (sel: string) => document.querySelector<HTMLElement>(`.landing ${sel}`)

    const old = q('.mk-old')
    const menu = q('.mk-menu')
    const typed = q('.mk-typed')
    const marquee = q('.mk-marquee')
    const junkBox = q('.mk-junk')
    const eye = q('.mk-eye')
    const h1Old = q('.mk-h1-old')
    const h1Sel = q('.mk-h1-old .sel')
    const h1New = q('.mk-h1-new')
    const h1Done = q('.mk-done')
    const h1Rest = q('.mk-rest')
    const caret = q('.mk-caret')
    const sub = q('.mk-sub')
    const field = q('.mk-field')
    const btnWrap = q('.mk-btn-wrap')
    const btn = q('.mk-btn')
    const note = q('.mk-note')
    const navOld = q('.mk-nav')
    const navBrand = q('.mk-nav-brand')
    const navLinks = q('.mk-nav-links')
    const boxes = qa('.mk-box')
    const badges = qa('.mk-box .mk-badge')
    const cursors = qa('.mk-cur')
    const rings = qa('.mk-ring')
    const sprites = qa('.mk-clawd')

    const S = crewSize()
    const s2 = Math.round(S * HELP_SCALE)
    root.style.setProperty('--S', `${S}px`)
    root.style.setProperty('--s2', `${s2}px`)
    const crewSpot = (i: number): Pt => {
      const b = boxOf(document.querySelectorAll('.landing .crew-row .clawd')[i])
      return b ? [b.l - HANG[0], b.t - HANG[1]] : [window.innerWidth * (0.3 + i * 0.1), window.innerHeight * 0.7]
    }

    const put = (el: HTMLElement, b: Box | null, height = true) => {
      el.style.display = b ? '' : 'none'
      if (!b) return
      el.style.left = `${b.l}px`
      el.style.top = `${b.t}px`
      el.style.width = `${b.w}px`
      if (height) el.style.height = `${b.h}px`
    }
    const say = (el: HTMLElement, text: string) => {
      if (el.textContent !== text) el.textContent = text
    }

    let headline = ''
    /** Lays the skin's pieces over the real ones, and copies the real words into their fixed versions. */
    const dress = () => {
      const real = {
        nav: page('.lnav'),
        eye: page('.hero-eyebrow'),
        h1: page('.hero-title'),
        sub: page('.hero-sub'),
        field: page('.hero-field'),
        btn: page('.hero-row .pill'),
        note: page('.hero-note'),
      }
      // Every box is read before anything is written, so the page is laid out once a frame.
      const nav = boxOf(real.nav)
      const eyeBox = boxOf(real.eye)
      const noteBox = boxOf(real.note)
      const h1Box = boxOf(real.h1)
      const subBox = boxOf(real.sub)
      const fieldBox = boxOf(real.field)
      const btnBox = boxOf(real.btn)
      const under = noteBox ?? boxOf(page('.hero-row'))
      put(navOld, nav)
      put(eye, eyeBox, false)
      put(h1Old, h1Box)
      put(h1New, h1Box, false)
      put(sub, subBox, false)
      put(field, fieldBox)
      put(btnWrap, btnBox)
      put(note, noteBox, false)
      headline = real.h1?.textContent ?? ''
      say(q('.mk-eye .new'), real.eye?.textContent ?? '')
      say(q('.mk-sub .new'), real.sub?.textContent ?? '')
      say(q('.mk-sub .old'), real.sub?.textContent ?? '')
      say(q('.mk-note .new'), real.note?.textContent ?? '')
      const label = real.btn?.textContent ?? 'Get started'
      say(q('.mk-btn span'), label)
      if (btn.dataset.label !== label) btn.dataset.label = label
      // The marquee goes between the bar and the first line when there is room for it.
      const room = nav && eyeBox ? eyeBox.t - nav.b : 0
      marquee.style.display = room >= 50 ? '' : 'none'
      if (nav) marquee.style.top = `${nav.b + Math.max(8, (room - 28) / 2)}px`
      // The junk starts under the hero: under the note, or under the button when there is no note.
      junkBox.style.top = `${(under?.b ?? window.innerHeight * 0.62) + 18}px`
    }

    let play: Cast | null = null
    let crewIn = false
    let caretAt: Pt = [0, 0]

    const draw = (t: number) => {
      const painted = t >= PAINTED
      root.classList.toggle('clear', painted)
      // Reads first: where the typing has got to (as of the last frame, which the eye can't tell) and
      // where home is. Then the skin is dressed, and from there on everything is a write.
      const mark = boxOf(q('.mk-mark'))
      const send = boxOf(q('.mk-send'))
      if (!painted) dress()

      // The menu drops in, the ask types itself, and at the end the menu lifts away.
      const lift = span(t, LIFT[0], LIFT[1])
      menu.style.transform = `translate(-50%, ${(-120 * (1 - easeOutBack(span(t, MENU, MENU + 0.5))) - 120 * easeIn(lift)).toFixed(1)}px)`
      menu.style.opacity = String(span(t, MENU, MENU + 0.15) * (1 - lift))
      menu.classList.toggle('lit', t > MENU + 0.2 && t < PAINTED + 0.3)
      menu.classList.toggle('sent', t >= SEND)
      menu.classList.toggle('done', t >= PAINTED)
      say(typed, ASK.slice(0, Math.round(span(t, TYPE[0], TYPE[1]) * ASK.length)))

      if (t < SEND) {
        play = null
        for (const el of cursors) el.style.opacity = '0'
        for (const el of boxes) el.style.opacity = '0'
      } else if (!play) play = cast(root, crewSpot)

      // The headline: selected, deleted, typed again as the real one.
      h1Sel.style.setProperty('--p', String(span(t, SELECT[0], SELECT[1])))
      const retyping = t >= SELECT[1] + 0.05
      h1Old.style.visibility = retyping ? 'hidden' : 'visible'
      h1New.style.visibility = retyping ? 'visible' : 'hidden'
      const n = Math.round(span(t, RETYPE[0], RETYPE[1]) * headline.length)
      say(h1Done, headline.slice(0, n))
      say(h1Rest, headline.slice(n))
      if (mark) caretAt = [mark.l, mark.t]
      caret.style.opacity = retyping && t < RETYPE[1] + 0.35 && !painted ? '1' : '0'
      caret.style.transform = `translate(${caretAt[0].toFixed(1)}px, ${caretAt[1].toFixed(1)}px)`
      if (mark) caret.style.height = `${mark.h.toFixed(1)}px`

      // The rest are restyled where they stand.
      navOld.classList.toggle('fixed', t >= NAV_FIX)
      navBrand.classList.toggle('fixed', t >= NAV_FIX)
      navLinks.classList.toggle('fixed', t >= LINKS_FIX)
      sub.classList.toggle('fixed', t >= SUB_FIX)
      eye.classList.toggle('fixed', t >= EYE_FIX)
      field.classList.toggle('fixed', t >= FIELD_FIX)
      btn.classList.toggle('fixed', t >= BTN_FIX)
      note.classList.toggle('fixed', t >= NOTE_FIX)

      if (!play) return
      btnWrap.style.transform = `translateX(${play.dodge(t).toFixed(1)}px)`
      for (const j of play.junk) {
        const d = span(t, j.at, j.at + 0.25)
        j.el.style.opacity = String(1 - d)
        j.el.style.transform = `scale(${(1 - 0.05 * d).toFixed(3)})`
      }

      // The real page spreads from each click.
      play.paint.forEach((p, i) => {
        old.style.setProperty(`--x${i}`, `${p[0].toFixed(0)}px`)
        old.style.setProperty(`--y${i}`, `${p[1].toFixed(0)}px`)
        old.style.setProperty(`--r${i}`, `${(play!.reach[i] * easeInOut(span(t, PAINT[i], PAINT[i] + SPREAD))).toFixed(0)}px`)
      })

      // The crew.
      const home: Pt = send ? [send.cx, send.cy] : [window.innerWidth / 2, 42]
      const at = play.cursors.map((c) => placeOf(c, t, home))
      play.cursors.forEach((c, i) => {
        const el = cursors[i]
        const k = sizeOf(c, t)
        const handed = i >= LEAD && t >= HANDOFF
        el.style.transform = `translate(${at[i][0].toFixed(1)}px, ${at[i][1].toFixed(1)}px) scale(${k.toFixed(3)})`
        el.style.opacity = k > 0.02 && !handed ? '1' : '0'
        const tool = toolOf(c, t)
        if (el.dataset.tool !== tool) el.dataset.tool = tool
        // A lead's arrow goes before its Clawd is handed over to the page.
        if (i >= LEAD) el.style.setProperty('--tool', String(1 - span(t, HANDOFF - 0.35, HANDOFF - 0.1)))
        let age = 9
        for (const click of c.clicks) if (t >= click) age = t - click
        rings[i].style.opacity = String(age < 0.5 ? 1 - age / 0.5 : 0)
        rings[i].style.transform = `scale(${(0.3 + 1.2 * easeOut(clamp01(age / 0.5))).toFixed(3)})`
      })
      play.cursors.forEach((c, i) => {
        if (t < c.born || t >= c.gone) return
        const was = placeOf(c, t - 0.05, home)
        const now = at[i]
        // Busy: holding a tool, or about to click its piece.
        const busy = toolOf(c, t) !== 'arrow' || c.clicks.some((k) => t > k - 0.45 && t < k)
        const [col, row] = frameOf(c, t, Math.hypot(now[0] - was[0], now[1] - was[1]) / 0.05, busy)
        const size = i >= LEAD ? S : s2
        const pos = `${-col * size}px ${-row * size}px`
        if (sprites[i].style.backgroundPosition !== pos) sprites[i].style.backgroundPosition = pos
      })

      // The boxes they drag out, each with its size.
      boxes.forEach((el, i) => {
        const d = play!.drags[i]
        if (!d || t < d.t0 || t > d.fade[1]) {
          el.style.opacity = '0'
          return
        }
        const corner = t < d.t1 ? at[d.cur] : d.to
        const w = Math.abs(corner[0] - d.from[0])
        const h = Math.abs(corner[1] - d.from[1])
        el.style.setProperty('--c', COLORS[d.cur])
        el.style.opacity = String(1 - span(t, d.fade[0], d.fade[1]))
        el.style.left = `${Math.min(corner[0], d.from[0]).toFixed(1)}px`
        el.style.top = `${Math.min(corner[1], d.from[1]).toFixed(1)}px`
        el.style.width = `${w.toFixed(1)}px`
        el.style.height = `${h.toFixed(1)}px`
        say(badges[i], `${Math.round(w)} × ${Math.round(h)}`)
      })

      if (t >= HANDOFF && !crewIn) {
        crewIn = true
        cb.current.onCrew()
      }
    }

    if (freeze !== undefined) {
      // One moment, drawn again as the page settles (fonts, who is signed in).
      const again = () => {
        play = null
        draw(Math.min(freeze, END - 0.01))
        draw(Math.min(freeze, END - 0.01))
      }
      again()
      const timers = [150, 500, 1100].map((ms) => window.setTimeout(again, ms))
      document.fonts?.ready.then(again).catch(() => {})
      return () => timers.forEach((id) => window.clearTimeout(id))
    }

    let raf = 0
    let nudge = 0
    let last = 0
    let clock = 0
    let over = false
    const finish = () => {
      if (over) return
      over = true
      if (raf) cancelAnimationFrame(raf)
      window.clearTimeout(nudge)
      if (!crewIn) cb.current.onCrew()
      cb.current.onDone()
    }
    const step = (now: number) => {
      const dt = last ? Math.min(0.15, (now - last) / 1000) : 0
      last = now
      clock += dt
      if (clock >= END) return finish()
      draw(clock)
      wait()
    }
    // Frames normally drive it. Where they don't come (a window that is on screen but not being
    // painted), a timer takes over, so the skin can never be left sitting on the page.
    const wait = () => {
      if (over) return
      if (!raf)
        raf = requestAnimationFrame((now) => {
          raf = 0
          step(now)
        })
      window.clearTimeout(nudge)
      nudge = window.setTimeout(() => {
        if (document.hidden) return wait()
        if (raf) cancelAnimationFrame(raf)
        raf = 0
        step(performance.now())
      }, 120)
    }
    draw(0)
    wait()

    // Anything that says "let me get on with it" ends the show.
    const skip = () => finish()
    const onScroll = () => {
      if (window.scrollY > 4 && clock < PAINTED) finish()
    }
    const onResize = () => {
      if (play) finish()
    }
    window.addEventListener('wheel', skip, { passive: true })
    window.addEventListener('touchmove', skip, { passive: true })
    window.addEventListener('keydown', skip)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)
    root.addEventListener('click', skip)
    return () => {
      over = true
      if (raf) cancelAnimationFrame(raf)
      window.clearTimeout(nudge)
      window.removeEventListener('wheel', skip)
      window.removeEventListener('touchmove', skip)
      window.removeEventListener('keydown', skip)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
      root.removeEventListener('click', skip)
    }
  }, [freeze])

  return (
    <div className="mk" ref={rootRef} data-nosnippet="">
      <div className="mk-old" aria-hidden="true">
        <div className="mk-bg" />
        <div className="mk-nav">
          <i className="mk-nav-brand">
            <b className="old">TamperAgent Home Page</b>
            <b className="new">
              <i className="mk-nav-tile" />
              tamperagent
            </b>
          </i>
          <span className="mk-nav-links">
            <span className="old">
              <u>Home</u> | <u>Guestbook</u> | <u>Cool Links</u>
            </span>
            <span className="new">Examples Setup Docs GitHub</span>
          </span>
        </div>
        <div className="mk-marquee">
          <span>*** WELCOME 2 MY HOME PAGE *** CHANGE ANY WEBSITE BY ASKING *** NOW WITH FRAMES *** SIGN MY GUESTBOOK *** BEST VIEWED AT 800x600 ***</span>
        </div>
        <p className="mk-eye">
          <span className="old">~*~ NEW!!! UPDATED DAILY ~*~</span>
          <span className="new hero-eyebrow" />
        </p>
        <p className="mk-h1-old">
          <span className="in">
            <span className="sel">
              {OLD_WORDS.map((w, i) => (
                <b key={w} className={`w${i}`}>
                  {w}{' '}
                </b>
              ))}
            </span>
            <i />
          </span>
        </p>
        <p className="mk-h1-new hero-title">
          <span className="mk-done" />
          <i className="mk-mark" />
          <span className="mk-rest" />
        </p>
        <i className="mk-caret" />
        <div className="mk-sub">
          <p className="old" />
          <p className="new hero-sub" />
        </div>
        <div className="mk-field">
          <span className="old">type ur e-mail here</span>
          <span className="new">you@example.com</span>
        </div>
        <div className="mk-btn-wrap">
          <div className="mk-btn">
            <span />
          </div>
        </div>
        <div className="mk-note">
          <span className="old">Best viewed at 800x600. Last updated 01/03/1999.</span>
          <span className="new hero-note" />
        </div>
        <div className="mk-junk">
          <p className="mk-counter">
            You are visitor number <b>0004207</b>
          </p>
          <p className="mk-ad">
            <b>CONGRATULATIONS!!!</b> You are the 1,000,000th visitor! <u>CLICK HERE</u> to claim your prize!
          </p>
          <p className="mk-constr">
            <b>THIS PAGE IS UNDER CONSTRUCTION</b>
          </p>
        </div>
      </div>

      {Array.from({ length: DRAGS }, (_, i) => (
        <div key={i} className="mk-box" aria-hidden="true">
          <span className="mk-badge" />
        </div>
      ))}

      <div className="mk-menu" aria-hidden="true">
        <div className="mk-aura mk-halo">
          <i />
        </div>
        <div className="mk-aura mk-rim">
          <i />
        </div>
        <div className="mk-sheet">
          <Mark size={28} className="mk-logo" />
          <span className="mk-ask">
            <span className="mk-typed" />
            <span className="mk-ask-caret" />
          </span>
          <span className="mk-keys">
            <kbd>Ctrl</kbd>
            <kbd>Shift</kbd>
            <kbd>K</kbd>
          </span>
          <span className="mk-send">
            <svg className="mk-send-up" viewBox="0 0 16 16">
              <path d="M8 13V3.5M3.75 7.5L8 3.25l4.25 4.25" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <svg className="mk-send-ok" viewBox="0 0 16 16">
              <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </div>
      </div>

      {COLORS.map((color, i) => (
        <div key={i} className={`mk-cur ${i < LEAD ? 'small' : ''}`} data-tool="arrow" style={{ ['--c' as string]: color }} aria-hidden="true">
          <span className="mk-ring" />
          <Arrow />
          <Cross />
          <Beam />
          <span className="mk-clawd" style={{ backgroundImage: `url(/crew/${SHEETS[i]}.webp)` }} />
        </div>
      ))}

      {freeze === undefined ? (
        <button type="button" className="mk-skip">
          Skip
        </button>
      ) : null}
    </div>
  )
}
