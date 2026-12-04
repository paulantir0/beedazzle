// "What you can ask for": two rows of small browser windows drifting past, each one a site before
// and after a mod. Every file in ./mocks is one example (see ./README.md); a wipe
// crosses each window from the before picture to the after one and back. The rows stop while the
// pointer is on them, and can be dragged (or swiped, or scrolled sideways on a trackpad) and flung;
// they loop either way. Under reduced motion nothing drifts or wipes: the rows scroll by hand and
// each window shows before on the left, after on the right.
//
// Kept light, because this is most of the landing's elements: this module (with every mock and its
// CSS) is its own chunk, loaded by components/Examples.tsx after the first paint; the mocks are drawn
// a row at a time while the main thread is free, every animation stops while the rows are off screen,
// cards outside the window skip rendering (content-visibility), and everything that moves is a
// transform, so the wipe never repaints a mock.

import { startTransition, useEffect, useRef, useState } from 'react'
import { afterLoadIdle } from '../../lib/idle'
import type { ExampleMeta, ExampleMock } from './types'
import '../../styles/examples.css'

const files = import.meta.glob<{ default?: ExampleMock; meta?: ExampleMeta }>('./mocks/*.tsx', { eager: true })

export const EXAMPLES = Object.values(files)
  .filter((m): m is { default: ExampleMock; meta: ExampleMeta } => !!m.default && !!m.meta)
  .sort((a, b) => a.meta.order - b.meta.order)

export function ExampleCard({ mock: Mock, meta, delay = 0, drawn = true }: { mock: ExampleMock; meta: ExampleMeta; delay?: number; drawn?: boolean }) {
  return (
    <article className="ex" style={{ ['--d' as string]: `${delay}s` }}>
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
          {drawn ? (
            <div className="ex-stage">
              <div className="ex-layer">
                <Mock after={false} />
                <span className="ex-tag">Before</span>
              </div>
              {/* The wipe: this window slides in from the left while its content slides the other
                  way, so the after picture stays put and is uncovered from its left edge. */}
              <div className="ex-after">
                <div className="ex-after-in">
                  <Mock after />
                  <span className="ex-tag ex-tag-after">After</span>
                </div>
              </div>
            </div>
          ) : null}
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

/** Seconds for one copy of a row to drift past. */
const DRIFT = 80

function Row({ items, reverse, offset, drawn, drawnCopy, live }: { items: typeof EXAMPLES; reverse?: boolean; offset: number; drawn: boolean; drawnCopy: boolean; live: boolean }) {
  const rowRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef(live)
  const kick = useRef(() => {})

  useEffect(() => {
    liveRef.current = live
    if (live) kick.current()
  }, [live])

  // The drift and the dragging. One transform per frame on the track, only while the rows are on
  // screen or still moving from a fling. x stays within one copy's width, so the loop has no seam.
  useEffect(() => {
    const row = rowRef.current
    const track = trackRef.current
    if (!row || !track || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let half = track.scrollWidth / 2
    let x = reverse ? -half * 0.4 : 0
    let v = 0
    let raf = 0
    let last = 0
    let hover = false
    let focused = false
    let drag: { id: number; x: number; t: number; v: number } | null = null

    const place = () => {
      if (half > 0) x = (((x % half) + half) % half) - half
      track.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`
    }
    const frame = (now: number) => {
      raf = 0
      const dt = last ? Math.min(64, now - last) : 0
      last = now
      if (!drag) {
        if (!hover && !focused) x += ((reverse ? 1 : -1) * half * dt) / (DRIFT * 1000)
        // A fling slows to a stop over about half a second.
        x += v * dt
        v *= 0.994 ** dt
        if (Math.abs(v) < 0.005) v = 0
      }
      place()
      if (liveRef.current || drag || v) raf = requestAnimationFrame(frame)
      else last = 0
    }
    const go = () => {
      if (!raf) raf = requestAnimationFrame(frame)
    }
    kick.current = go
    place()
    if (liveRef.current) go()

    const sized = new ResizeObserver(() => {
      const was = half
      half = track.scrollWidth / 2
      if (was > 0) x = (x / was) * half
      place()
    })
    sized.observe(track)

    const down = (e: PointerEvent) => {
      if (e.button !== 0) return
      drag = { id: e.pointerId, x: e.clientX, t: e.timeStamp, v: 0 }
      v = 0
      row.setPointerCapture(e.pointerId)
      row.classList.add('grabbing')
      go()
    }
    const moveTo = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      const dx = e.clientX - drag.x
      const dt = e.timeStamp - drag.t
      if (dt > 0) drag.v = 0.7 * (dx / dt) + 0.3 * drag.v
      drag.x = e.clientX
      drag.t = e.timeStamp
      x += dx
      place()
    }
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      // Let go while moving: fling. Let go after holding still: stay.
      v = e.type === 'pointerup' && e.timeStamp - drag.t < 90 ? Math.max(-4, Math.min(4, drag.v)) : 0
      drag = null
      row.classList.remove('grabbing')
      go()
    }
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') hover = e.type === 'pointerenter'
    }
    // Sideways trackpad scrolling moves the row; up and down still scroll the page.
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      x -= e.deltaX
      place()
    }
    const focus = () => { focused = true }
    const blur = () => { focused = false }
    const key = (e: KeyboardEvent) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      v = 0
      if (e.key === 'Home') x = 0
      else if (e.key === 'End') x = -half + row.clientWidth
      else x += (e.key === 'ArrowLeft' ? 1 : -1) * 544
      place()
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
  }, [reverse])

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
            {items.map((e, i) => (
              <ExampleCard key={e.meta.id} mock={e.default} meta={e.meta} delay={-((i + offset) * 1.3)} drawn={copy === 0 ? drawn : drawnCopy} />
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/** How much of the rows is drawn: nothing, the first row, both rows, then the copies that make the loop. */
type Stage = 0 | 1 | 2 | 3

/** The rows themselves. components/Examples.tsx loads this module once the page is up and the rows are near. */
export default function Rows() {
  const ref = useRef<HTMLDivElement>(null)
  // `stage`: how much is drawn. It grows a step at a time while the main thread is free, as a
  // transition, so React builds the mocks in small slices and the page stays responsive.
  // `live`: the rows are on screen now, so things move.
  const [stage, setStage] = useState<Stage>(0)
  const [live, setLive] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setStage(3)
      setLive(true)
      return
    }
    let cancel = () => {}
    const step = (to: Stage) => {
      startTransition(() => setStage(to))
      if (to < 3) cancel = afterLoadIdle(() => step((to + 1) as Stage), 300)
    }
    const near = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return
      near.disconnect()
      step(1)
    }, { rootMargin: '900px 0px' })
    const seen = new IntersectionObserver(([e]) => setLive(!!e?.isIntersecting))
    near.observe(el)
    seen.observe(el)
    return () => {
      cancel()
      near.disconnect()
      seen.disconnect()
    }
  }, [])

  if (!EXAMPLES.length) return null
  const half = Math.ceil(EXAMPLES.length / 2)
  return (
    <div className={`ex-rows ${live ? 'live' : ''}`} ref={ref}>
      <Row items={EXAMPLES.slice(0, half)} offset={0} drawn={stage >= 1} drawnCopy={stage >= 3} live={live} />
      <Row items={EXAMPLES.slice(half)} offset={2.5} reverse drawn={stage >= 2} drawnCopy={stage >= 3} live={live} />
    </div>
  )
}
