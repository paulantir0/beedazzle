// The landing scene: a browser window on news.example.com, the TamperAgent menu above it with an
// ask being typed, and five painted Clawds who carry it out. Two hop onto the sidebar ad and stomp
// it off the page, the text column widens, a dark-mode switch drops into the header and the
// captain lands on it, turning the page dark. Then a "saved as a mod" note, a cheer, and a reset.
//
// One clock drives everything: a requestAnimationFrame loop writes transforms and sprite frames
// straight to the DOM (no React renders per frame). It stops when paused, off screen or in a
// hidden tab. Under reduced motion the finished state is drawn once and nothing moves.
//
// Sprites are the ClaudeAnimationBase sheets (MIT, see public/crew/LICENSE-ClaudeAnimationBase.txt):
// 12 frames by 6 rows of 128px cells, rows idle, blink, look, wave, squash, cheer, played at 12 fps.

import { useEffect, useRef, useState } from 'react'
import { Mark } from './Brand'
import '../styles/scene.css'

const W = 960
const FLOOR = 504
const S = 96 // a sprite cell, in stage pixels
const FEET_Y = (120 / 128) * S
const FPS = 12
const LOOP = 14.6
const STILL = 10.6 // the moment drawn under reduced motion

type Anim = 'idle' | 'blink' | 'look' | 'wave' | 'squash' | 'cheer'
const ROW: Record<Anim, number> = {
  idle: 0,
  blink: 1,
  look: 2,
  wave: 3,
  squash: 4,
  cheer: 5,
}
const FRAMES: Record<Anim, number> = {
  idle: 12,
  blink: 6,
  look: 12,
  wave: 12,
  squash: 6,
  cheer: 12,
}
const LOOPS: Record<Anim, boolean> = {
  idle: true,
  blink: false,
  look: false,
  wave: true,
  squash: false,
  cheer: false,
}

type Pt = [number, number]
interface Hop {
  t0: number
  t1: number
  to: Pt
  /** Arc height above the straight path. */
  h: number
}
interface Cue {
  t: number
  anim: Anim
  dur: number
}
interface Actor {
  sheet: string
  home: Pt
  hops: Hop[]
  cues: Cue[]
  /** Offset of this one's idle blinks, so they don't blink in unison. */
  blink: number
}

const ACTORS: Actor[] = [
  {
    sheet: 'headphones',
    home: [700, 64],
    blink: 1.7,
    hops: [],
    cues: [
      { t: 2.6, anim: 'wave', dur: 2.2 },
      { t: 10.2, anim: 'cheer', dur: 1 },
    ],
  },
  {
    sheet: 'captain',
    home: [196, FLOOR],
    blink: 0.4,
    hops: [
      { t0: 6.7, t1: 7.8, to: [858, 118], h: 150 },
      { t0: 9.0, t1: 9.7, to: [712, FLOOR], h: 60 },
      { t0: 11.4, t1: 12.5, to: [196, FLOOR], h: 90 },
    ],
    cues: [
      { t: 1.0, anim: 'look', dur: 1 },
      { t: 2.0, anim: 'wave', dur: 1.2 },
      { t: 9.9, anim: 'cheer', dur: 1 },
    ],
  },
  {
    sheet: 'flag',
    home: [470, FLOOR],
    blink: 2.3,
    hops: [
      { t0: 2.4, t1: 3.2, to: [680, 172], h: 70 },
      { t0: 3.6, t1: 3.95, to: [680, 172], h: 26 },
      { t0: 4.0, t1: 4.8, to: [470, FLOOR], h: 50 },
    ],
    cues: [
      { t: 5.1, anim: 'cheer', dur: 1 },
      { t: 10.0, anim: 'cheer', dur: 1 },
    ],
  },
  {
    sheet: 'bow',
    home: [566, FLOOR],
    blink: 3.1,
    hops: [
      { t0: 2.6, t1: 3.4, to: [800, 172], h: 70 },
      { t0: 3.62, t1: 3.97, to: [800, 172], h: 26 },
      { t0: 4.06, t1: 4.86, to: [566, FLOOR], h: 50 },
    ],
    cues: [
      { t: 5.2, anim: 'cheer', dur: 1 },
      { t: 10.1, anim: 'cheer', dur: 1 },
    ],
  },
  {
    sheet: 'lookout',
    home: [902, FLOOR],
    blink: 0.9,
    hops: [],
    cues: [
      { t: 1.2, anim: 'wave', dur: 2.0 },
      { t: 6.3, anim: 'look', dur: 1 },
      { t: 10.15, anim: 'cheer', dur: 1 },
    ],
  },
]

export const CREW_SHEETS = ACTORS.map((a) => `/crew/${a.sheet}.webp`)

// The page: line widths before and after the sidebar goes.
const LINES_BEFORE = [470, 452, 476, 430, 300, 0, 468, 480, 440, 284]
const LINES_AFTER = [796, 770, 808, 730, 512, 0, 792, 812, 748, 480]
const HEAD_BEFORE = [400, 300]
const HEAD_AFTER = [560, 420]
const lineY = (i: number) => 244 + i * 22
const ASK = 'hide the sidebar and make it dark'

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))
const easeOut = (p: number) => 1 - (1 - p) ** 3
const easeInOut = (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2)
const easeOutBack = (p: number) => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a))

/** Where an actor's feet are at time t, and which way it faces. */
function placeOf(a: Actor, t: number): { x: number; y: number; flip: boolean; landedAt: number | null } {
  let at: Pt = a.home
  let landedAt: number | null = null
  for (const hop of a.hops) {
    if (t < hop.t0) break
    if (t < hop.t1) {
      const p = (t - hop.t0) / (hop.t1 - hop.t0)
      const x = at[0] + (hop.to[0] - at[0]) * p
      const y = at[1] + (hop.to[1] - at[1]) * p - hop.h * 4 * p * (1 - p)
      return { x, y, flip: hop.to[0] < at[0] - 1, landedAt: null }
    }
    at = hop.to
    landedAt = hop.t1
  }
  return { x: at[0], y: at[1], flip: false, landedAt }
}

/** The sprite cell (column, row) for an actor at time t. */
function frameOf(a: Actor, t: number, landedAt: number | null, airborne: boolean): [number, number] {
  const play = (anim: Anim, since: number): [number, number] => {
    const n = Math.floor((t - since) * FPS)
    return [LOOPS[anim] ? n % FRAMES[anim] : Math.min(n, FRAMES[anim] - 1), ROW[anim]]
  }
  if (airborne) return [2, ROW.squash]
  if (landedAt !== null && t - landedAt < FRAMES.squash / FPS) return play('squash', landedAt)
  for (const c of a.cues) if (t >= c.t && t < c.t + c.dur) return play(c.anim, c.t)
  const cycle = 3.4
  const since = (t + a.blink) % cycle
  if (since < FRAMES.blink / FPS) return play('blink', t - since)
  return play('idle', 0)
}

export function CrewScene() {
  const box = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [paused, setPaused] = useState(false)
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduced(q.matches)
    q.addEventListener('change', on)
    return () => q.removeEventListener('change', on)
  }, [])

  // Scale the fixed-size stage to the width it has.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => el.style.setProperty('--k', String(el.clientWidth / W)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const root = stage.current
    if (!root) return
    const q = <T extends HTMLElement | SVGElement>(sel: string) => root.querySelector<T>(sel)!
    const qa = <T extends HTMLElement | SVGElement>(sel: string) => [...root.querySelectorAll<T>(sel)]
    const actors = qa<HTMLElement>('.crew-actor')
    const sprites = qa<HTMLElement>('.crew-sprite')
    const lines = qa<HTMLElement>('.pg-line')
    const heads = qa<HTMLElement>('.pg-head')
    const ad = q<HTMLElement>('.pg-ad')
    const trend = q<HTMLElement>('.pg-trend')
    const toggle = q<HTMLElement>('.pg-toggle')
    const dark = q<HTMLElement>('.pg-dark')
    const typed = q<HTMLElement>('.ask-typed')
    const ask = q<HTMLElement>('.ask')
    const note = q<HTMLElement>('.scene-note')
    const page = q<HTMLElement>('.pg')

    const draw = (time: number) => {
      // Crew.
      ACTORS.forEach((a, i) => {
        const p = placeOf(a, time)
        const airborne = a.hops.some((h) => time >= h.t0 && time < h.t1)
        const [col, row] = frameOf(a, time, p.landedAt, airborne)
        actors[i].style.transform = `translate(${(p.x - S / 2).toFixed(1)}px, ${(p.y - FEET_Y).toFixed(1)}px)`
        sprites[i].style.backgroundPosition = `${-col * S}px ${-row * S}px`
        sprites[i].style.transform = p.flip ? 'scaleX(-1)' : ''
      })

      // The page resets out of sight between loops: fade out, put everything back, fade in.
      const t = time < 13.6 ? time : 0
      page.style.opacity = String(time < 13.3 ? 1 : time < 13.6 ? 1 - span(time, 13.3, 13.6) : span(time, 13.6, 14.0))

      // The ask types itself into the menu.
      const n = Math.round(span(t, 0.3, 1.6) * ASK.length)
      typed.textContent = ASK.slice(0, n)
      ask.style.opacity = String(time < 13.3 ? 1 : 1 - span(time, 13.3, 13.6) + span(time, 13.9, 14.2))
      ask.classList.toggle('sent', t > 1.9 && t < 13.3)

      // The ad gives way under the stomp and falls off the page; the trending box slides out.
      const fall = span(t, 3.95, 4.85)
      const shake = t > 3.95 && t < 4.05 ? Math.sin(t * 160) * 2 : 0
      ad.style.transform = `translate(${shake}px, ${(440 * fall * fall).toFixed(1)}px) rotate(${(14 * fall).toFixed(2)}deg)`
      ad.style.opacity = String(1 - span(fall, 0.65, 1))
      const out = easeInOut(span(t, 4.05, 4.65))
      trend.style.transform = `translateX(${(330 * out).toFixed(1)}px)`
      trend.style.opacity = String(1 - out)

      // The text column widens into the space.
      heads.forEach((el, i) => {
        const r = HEAD_BEFORE[i] / HEAD_AFTER[i]
        el.style.transform = `scaleX(${r + (1 - r) * easeOut(span(t, 4.95 + i * 0.04, 5.6 + i * 0.04))})`
      })
      lines.forEach((el, i) => {
        const r = Number(el.dataset.r)
        el.style.transform = `scaleX(${r + (1 - r) * easeOut(span(t, 5.0 + i * 0.03, 5.65 + i * 0.03))})`
      })

      // A switch drops into the header; the captain lands on it and the page goes dark from there.
      const drop = span(t, 6.2, 6.62)
      toggle.style.opacity = t < 6.2 ? '0' : '1'
      toggle.style.transform = `translateY(${(-64 * (1 - easeOutBack(drop))).toFixed(1)}px)`
      toggle.classList.toggle('on', t >= 7.85)
      const r = 1150 * easeInOut(span(t, 7.9, 8.9))
      dark.style.clipPath = `circle(${r.toFixed(1)}px at 816px 22px)`

      // Saved.
      const shown = span(t, 10.0, 10.3) * (1 - span(time, 13.3, 13.6))
      note.style.opacity = String(shown)
      note.style.transform = `translateY(${(6 * (1 - shown)).toFixed(1)}px)`
    }

    // #scene=7.9 in the URL freezes the scene at that second (for screenshots and reviews).
    const fixed = /(?:^|[#&])scene=([\d.]+)/.exec(window.location.hash)?.[1]
    if (reduced || fixed) {
      draw(fixed ? Math.min(Number(fixed), LOOP - 0.01) : STILL)
      root.classList.add('ready')
      return
    }

    // Wait for the sheets (briefly) so the crew don't pop in mid-story.
    let started = false
    let raf = 0
    let last = 0
    let clock = 0
    let visible = true
    const tick = (now: number) => {
      raf = 0
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0
      last = now
      if (!pausedRef.current) clock = (clock + dt) % LOOP
      draw(clock)
      schedule()
    }
    const schedule = () => {
      if (!raf && started && visible && !document.hidden && !pausedRef.current) raf = requestAnimationFrame(tick)
      if (pausedRef.current || !visible || document.hidden) last = 0
    }
    draw(0)
    const go = () => {
      if (started) return
      started = true
      root.classList.add('ready')
      schedule()
    }
    const timer = window.setTimeout(go, 2500)
    Promise.all(
      CREW_SHEETS.map(
        (src) =>
          new Promise<void>((res) => {
            const img = new Image()
            img.onload = img.onerror = () => res()
            img.src = src
          }),
      ),
    ).then(go)
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      schedule()
    })
    io.observe(root)
    const onVis = () => schedule()
    document.addEventListener('visibilitychange', onVis)
    const kick = () => schedule()
    root.addEventListener('scene-kick', kick)
    return () => {
      window.clearTimeout(timer)
      if (raf) cancelAnimationFrame(raf)
      io.disconnect()
      document.removeEventListener('visibilitychange', onVis)
      root.removeEventListener('scene-kick', kick)
    }
  }, [reduced])

  // Resume the loop after unpausing.
  useEffect(() => {
    stage.current?.dispatchEvent(new Event('scene-kick'))
  }, [paused])

  return (
    <div className="scene" ref={box}>
      <div className={`scene-stage ${reduced ? 'still ready' : ''}`} ref={stage} aria-hidden="true">
        <div className="ask">
          <Mark size={18} className="ask-mark" />
          <span className="ask-text">
            <span className="ask-typed" />
            <span className="ask-caret" />
          </span>
          <span className="ask-keys">
            <kbd>Ctrl</kbd>
            <kbd>Shift</kbd>
            <kbd>K</kbd>
          </span>
        </div>

        <div className="win">
          <div className="win-bar">
            <span className="win-dots">
              <i />
              <i />
              <i />
            </span>
            <span className="win-url">news.example.com</span>
          </div>
          <div className="pg">
            <div className="pg-light">
              <div className="pg-top">
                <span className="pg-logo" />
                <span className="pg-nav" />
                <span className="pg-nav" />
                <span className="pg-nav" />
              </div>
              {HEAD_AFTER.map((w, i) => (
                <span key={i} className="pg-head" style={{ top: 72 + i * 30, width: w }} />
              ))}
              {LINES_AFTER.map((w, i) =>
                w ? <span key={i} className="pg-line" data-r={LINES_BEFORE[i] / w} style={{ top: lineY(i) - 104, width: w }} /> : null,
              )}
              <div className="pg-ad">
                <span className="pg-ad-tag">Ad</span>
                <span className="pg-ad-x">×</span>
                <span className="pg-ad-big" />
                <span className="pg-ad-small" />
                <span className="pg-ad-btn" />
              </div>
              <div className="pg-trend">
                <span className="pg-trend-title" />
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} className="pg-trend-row">
                    <i />
                    <b />
                  </span>
                ))}
              </div>
            </div>
            <div className="pg-dark">
              <div className="pg-top">
                <span className="pg-logo" />
                <span className="pg-nav" />
                <span className="pg-nav" />
                <span className="pg-nav" />
              </div>
              {HEAD_AFTER.map((w, i) => (
                <span key={i} className="pg-head-d" style={{ top: 72 + i * 30, width: w }} />
              ))}
              {LINES_AFTER.map((w, i) => (w ? <span key={i} className="pg-line-d" style={{ top: lineY(i) - 104, width: w }} /> : null))}
            </div>
            <span className="pg-toggle">
              <i />
            </span>
          </div>
        </div>

        {ACTORS.map((a) => (
          <div key={a.sheet} className="crew-actor">
            <div className="crew-sprite" style={{ backgroundImage: `url(/crew/${a.sheet}.webp)` }} />
          </div>
        ))}

        <p className="scene-note">
          <svg viewBox="0 0 16 16" width="14" height="14">
            <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Saved as a mod on news.example.com. It runs on every visit.
        </p>
      </div>
      {reduced ? null : (
        <button
          type="button"
          className="scene-pause"
          aria-label={paused ? 'Play the animation' : 'Pause the animation'}
          aria-pressed={paused}
          onClick={() => setPaused((p) => !p)}
        >
          {paused ? (
            <svg viewBox="0 0 16 16" width="12" height="12">
              <path d="M5 3.5v9l7.5-4.5z" fill="currentColor" />
            </svg>
          ) : (
            <svg viewBox="0 0 16 16" width="12" height="12">
              <path d="M5 3.5h2v9H5zM9.5 3.5h2v9h-2z" fill="currentColor" />
            </svg>
          )}
        </button>
      )}
      <span className="visually-hidden">
        An animation: someone asks TamperAgent to hide a news site's sidebar and make it dark, and a crew of small Claude characters stomp the sidebar off the
        page, widen the text and flip a dark mode switch. The change is saved as a mod that runs on every visit.
      </span>
    </div>
  )
}
