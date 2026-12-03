// "What you can ask for" on the landing. The rows and their mocks are the heaviest part of the page,
// so they are a chunk of their own (examples/Rows.tsx, with every mock's CSS). Its download starts as
// soon as the rows are near the screen; it is drawn once the page has loaded and is idle. Until then
// this holds their space.

import { lazy, startTransition, Suspense, useEffect, useRef, useState } from 'react'
import { afterLoadIdle } from '../lib/idle'

const loadRows = () => import('./examples/Rows')
const Rows = lazy(loadRows)

export function Examples() {
  const ref = useRef<HTMLDivElement>(null)
  const [load, setLoad] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      setLoad(true)
      return
    }
    let cancel = () => {}
    const near = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return
      near.disconnect()
      void loadRows()
      cancel = afterLoadIdle(() => startTransition(() => setLoad(true)), 200)
    }, { rootMargin: '900px 0px' })
    near.observe(el)
    return () => {
      cancel()
      near.disconnect()
    }
  }, [])

  return (
    <div className="ex-holder" ref={ref}>
      {load ? (
        <Suspense fallback={null}>
          <Rows />
        </Suspense>
      ) : null}
    </div>
  )
}
