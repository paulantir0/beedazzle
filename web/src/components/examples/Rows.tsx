// "What you can ask for": two rows of small browser windows drifting past, each one a site before
// and after a mod. Every file in ./mocks is one example (see ./README.md), drawn here as two pictures
// that `npm run render:examples` takes of it (./images); a wipe crosses each window from the before
// picture to the after one and back. The rows stop while the pointer is on them, and can be dragged
// (or swiped, or scrolled sideways on a trackpad) and flung; they loop either way. Under reduced motion
// nothing drifts or wipes: the rows scroll by hand and each window shows before on the left, after on
// the right.
//
// Kept light, because this sits under the hero on every visit: the windows are plain <img>s (the live
// mocks run only in /lab/examples), the drift and the wipes are Web Animations of transforms that the
// compositor runs, so once the pictures are in nothing here runs on the main thread, and everything
// stops while the rows are off screen or the tab is in the background. Not CSS animations: React
// listens for animationiteration at its root, and while anything does, Chrome wakes the main thread
// about ten times a second for every CSS animation on the page.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { track as trackEvent } from '../../lib/analytics'
import manifest from './images/manifest.json'
import type { ExampleMeta } from './types'
import '../../styles/examples.css'

/** examples_dragged goes to analytics once a page load, the first time a row is really dragged. */
let draggedOnce = false

const pictures = import.meta.glob<string>('./images/*.webp', { eager: true, query: '?url', import: 'default' })
const WIDTHS = manifest.widths
const picture = (id: string, state: 'before' | 'after', width: number) => pictures[`./images/${id}-${state}-${width}.webp`]

/** Every example with its pictures, in row order. A mock that hasn't been rendered yet waits for them. */
export const EXAMPLES: ExampleMeta[] = Object.values(manifest.mocks as Record<string, { meta: ExampleMeta }>)
  .map((m) => m.meta)
  .filter((meta) => WIDTHS.every((w) => picture(meta.id, 'before', w) && picture(meta.id, 'after', w)))
  .sort((a, b) => a.order - b.order)

/** One picture of the mock, as wide as the card: 520px, or 340px on a phone. */
function Picture({ id, state }: { id: string; state: 'before' | 'after' }) {
  return (
    <img
      className="ex-pic"
      src={picture(id, state, WIDTHS[0])}
      srcSet={WIDTHS.map((w) => `${picture(id, state, w)} ${w}w`).join(', ')}
      sizes="(max-width: 560px) 340px, 520px"
      width={720}
      height={450}
      alt=""
      decoding="async"
      draggable={false}
    />
  )
}

/** The wipe, 8 s: the after picture hidden until 30%, uncovered by 42%, held until 88%, covered again
    by the end. One set of keyframes moves the window, the other the picture inside it the other way. */
const EASE = 'cubic-bezier(0.65, 0, 0.35, 1)'
const wipe = (hidden: string) => [0, 0.3, 0.42, 0.88, 1].map((offset) => ({ offset, easing: EASE, transform: offset > 0.4 && offset < 0.9 ? 'translateX(0)' : hidden }))
const WIPE = wipe('translateX(-100%)')
const WIPE_IN = wipe('translateX(100%)')
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * A card. `delay` (seconds, negative) sets where its wipe starts; it wipes while `moving`. `still`
 * shows before on the left and after on the right, as under reduced motion. `draw` shows the mock
 * itself instead of its pictures (the lab, to check a mock before rendering it).
 */
export function ExampleCard({ meta, delay = 0, moving = true, still = false, draw }: { meta: ExampleMeta; delay?: number; moving?: boolean; still?: boolean; draw?: (after: boolean) => ReactNode }) {
  const after = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const wipes = useRef<Animation[]>([])
  const movingNow = useRef(moving)
  movingNow.current = moving

  useEffect(() => {
    if (!after.current || !inner.current || still || reducedMotion()) return
    const timing = { duration: 8000, delay: delay * 1000, iterations: Infinity }
    const list = [after.current.animate(WIPE, timing), inner.current.animate(WIPE_IN, timing)]
    if (!movingNow.current) list.forEach((a) => a.pause())
    wipes.current = list
    return () => {
      list.forEach((a) => a.cancel())
      wipes.current = []
    }
  }, [delay, still])

  useEffect(() => {
    for (const a of wipes.current) {
      if (moving) a.play()
      else a.pause()
    }
  }, [moving])

  const show = (state: 'before' | 'after') => (draw ? <div className="ex-pic ex-stage">{draw(state === 'after')}</div> : <Picture id={meta.id} state={state} />)
  return (
    <article className={`ex ${still ? 'still' : ''}`}>
      <div className="ex-win">
        <div className="ex-bar" aria-hidden="true">
          <span className="ex-dots">
            <i />
            <i />
            <i />
          </span>
          <span className="ex-url" translate="no">
            {meta.site}
          </span>
        </div>
        <div className="ex-view" aria-hidden="true">
          {show('before')}
          <span className="ex-tag">Before</span>
          {/* The wipe: this window slides in from the left while its content slides the other way, so
              the after picture stays put and is uncovered from its left edge. */}
          <div className="ex-after" ref={after}>
            <div className="ex-after-in" ref={inner}>
              {show('after')}
              <span className="ex-tag ex-tag-after">After</span>
            </div>
          </div>
        </div>
      </div>
      <p className="ex-ask">“{meta.ask}”</p>
      <p className="ex-what">
        {meta.what}
        {meta.kind.map((k) => (
          <span key={k} className="ex-kind">
            {k}
          </span>
        ))}
      </p>
    </article>
  )
}

/** Seconds for one card to drift past, so a longer row moves no faster. */
const DRIFT = 13.3

function Row({ items, reverse, offset, live }: { items: ExampleMeta[]; reverse?: boolean; offset: number; live: boolean }) {
  const rowRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef(live)
  const kick = useRef(() => {})

  useEffect(() => {
    liveRef.current = live
    kick.current()
  }, [live])

  // The drift and the dragging. The drift is one Web Animation on the track, so the compositor runs
  // it and the main thread (and page scrolling) never waits on it; dragging, flinging and the keys
  // move it by setting its time. It plays only while the rows are on screen and nobody holds them.
  // x stays within one copy's width, so the loop has no seam.
  useEffect(() => {
    const row = rowRef.current
    const track = trackRef.current
    if (!row || !track || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const D = DRIFT * items.length * 1000
    let half = track.scrollWidth / 2
    let v = 0
    let raf = 0
    let last = 0
    let hover = false
    let focused = false
    let drag: { id: number; x: number; x0: number; t: number; v: number } | null = null

    const keyframes = () => {
      const ends = ['translate3d(0, 0, 0)', `translate3d(${-half}px, 0, 0)`]
      return (reverse ? ends.reverse() : ends).map((transform) => ({ transform }))
    }
    const anim = track.animate(keyframes(), { duration: D, iterations: Infinity, easing: 'linear' })
    // Where the drift is, as a fraction of one loop, and the x that matches it.
    const progress = () => ((((Number(anim.currentTime) || 0) % D) + D) % D) / D
    const getX = () => (reverse ? -half * (1 - progress()) : -half * progress())
    const setX = (x: number) => {
      if (half <= 0) return
      x = (((x % half) + half) % half) - half
      anim.currentTime = (reverse ? 1 + x / half : -x / half) * D
    }
    const update = () => {
      if (liveRef.current && !hover && !focused && !drag && !v) anim.play()
      else anim.pause()
    }
    kick.current = update
    if (reverse) anim.currentTime = 0.6 * D
    update()

    // A fling slows to a stop over about half a second, then the drift picks up again.
    const fling = (now: number) => {
      raf = 0
      const dt = last ? Math.min(64, now - last) : 0
      last = now
      setX(getX() + v * dt)
      v *= 0.994 ** dt
      if (Math.abs(v) < 0.005) v = 0
      if (v && !drag) raf = requestAnimationFrame(fling)
      else {
        last = 0
        update()
      }
    }

    const sized = new ResizeObserver(() => {
      half = track.scrollWidth / 2
      ;(anim.effect as KeyframeEffect).setKeyframes(keyframes())
    })
    sized.observe(track)

    const down = (e: PointerEvent) => {
      if (e.button !== 0) return
      drag = { id: e.pointerId, x: e.clientX, x0: e.clientX, t: e.timeStamp, v: 0 }
      v = 0
      row.setPointerCapture(e.pointerId)
      row.classList.add('grabbing')
      update()
    }
    const moveTo = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      const dx = e.clientX - drag.x
      const dt = e.timeStamp - drag.t
      if (dt > 0) drag.v = 0.7 * (dx / dt) + 0.3 * drag.v
      drag.x = e.clientX
      drag.t = e.timeStamp
      setX(getX() + dx)
    }
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      // Let go while moving: fling. Let go after holding still: stay.
      v = e.type === 'pointerup' && e.timeStamp - drag.t < 90 ? Math.max(-4, Math.min(4, drag.v)) : 0
      if (!draggedOnce && Math.abs(e.clientX - drag.x0) > 24) {
        draggedOnce = true
        trackEvent('examples_dragged')
      }
      drag = null
      row.classList.remove('grabbing')
      if (v && !raf) raf = requestAnimationFrame(fling)
      else update()
    }
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      hover = e.type === 'pointerenter'
      update()
    }
    // Sideways trackpad scrolling moves the row; up and down still scroll the page.
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      setX(getX() - e.deltaX)
    }
    const focus = () => {
      focused = true
      update()
    }
    const blur = () => {
      focused = false
      update()
    }
    const key = (e: KeyboardEvent) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      v = 0
      if (e.key === 'Home') setX(0)
      else if (e.key === 'End') setX(-half + row.clientWidth)
      else setX(getX() + (e.key === 'ArrowLeft' ? 1 : -1) * 544)
    }
    row.addEventListener('focus', focus)
    row.addEventListener('blur', blur)
    row.addEventListener('keydown', key)
    row.addEventListener('pointerdown', down)
    row.addEventListener('pointermove', moveTo)
    row.addEventListener('pointerup', up)
    row.addEventListener('pointercancel', up)
    row.addEventListener('pointerenter', over)
    row.addEventListener('pointerleave', over)
    row.addEventListener('wheel', wheel, { passive: false })
    return () => {
      if (raf) cancelAnimationFrame(raf)
      kick.current = () => {}
      anim.cancel()
      sized.disconnect()
      row.removeEventListener('focus', focus)
      row.removeEventListener('blur', blur)
      row.removeEventListener('keydown', key)
      row.removeEventListener('pointerdown', down)
      row.removeEventListener('pointermove', moveTo)
      row.removeEventListener('pointerup', up)
      row.removeEventListener('pointercancel', up)
      row.removeEventListener('pointerenter', over)
      row.removeEventListener('pointerleave', over)
      row.removeEventListener('wheel', wheel)
      track.style.transform = ''
    }
  }, [reverse, items.length])

  // The list twice, so the drift can loop without a seam. The second copy is for the eye only.
  return (
    <div className={`ex-row ${reverse ? 'reverse' : ''}`} ref={rowRef} tabIndex={0} aria-label={`Use cases, row ${reverse ? 2 : 1}. Drag, swipe, or use left and right arrow keys.`} onKeyDown={(event) => {
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const row = event.currentTarget
      if (event.key === 'Home') row.scrollLeft = 0
      else if (event.key === 'End') row.scrollLeft = row.scrollWidth
      else row.scrollBy({ left: (event.key === 'ArrowRight' ? 1 : -1) * row.clientWidth * 0.8 })
    }}>
      <div className="ex-track" ref={trackRef}>
        {[0, 1].map((copy) => (
          <div key={copy} className="ex-set" aria-hidden={copy === 1}>
            {items.map((meta, i) => (
              <ExampleCard key={meta.id} meta={meta} delay={-((i + offset) * 1.3)} moving={live} />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/** The rows themselves. components/Examples.tsx loads this module once the page is up and the rows are near. */
export default function Rows() {
  const ref = useRef<HTMLDivElement>(null)
  // On screen and in a visible tab: only then does anything move.
  const [live, setLive] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setLive(true)
      return
    }
    let seen = false
    const update = () => setLive(seen && document.visibilityState === 'visible')
    const watch = new IntersectionObserver(([e]) => {
      seen = !!e?.isIntersecting
      update()
    })
    watch.observe(el)
    document.addEventListener('visibilitychange', update)
    return () => {
      watch.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [])

  if (!EXAMPLES.length) return null
  const half = Math.ceil(EXAMPLES.length / 2)
  return (
    <div className="ex-rows" ref={ref}>
      <Row items={EXAMPLES.slice(0, half)} offset={0} live={live} />
      <Row items={EXAMPLES.slice(half)} offset={2.5} reverse live={live} />
    </div>
  )
}
