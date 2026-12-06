import { useEffect, useRef } from 'react'
import mascotUrl from '../assets/beedazzle/bee-cat.png'
import type { BeeController } from './bees/scene'
import { afterLoadIdle } from '../lib/idle'

/** Owns the floating mascots and their listeners, including StrictMode's mount/cleanup cycle. */
export function BeeSky({ paused, onReady }: { paused: boolean; onReady: (controller: BeeController | null) => void }) {
  const layer = useRef<HTMLDivElement>(null)
  const scene = useRef<BeeController | null>(null)
  const pausedNow = useRef(paused)
  pausedNow.current = paused

  useEffect(() => {
    let disposed = false
    // Decoration starts after the first paint. All three mascots share one cached transparent image.
    const cancel = afterLoadIdle(() =>
      import('./bees/scene')
        .then(({ mountBees }) => {
          if (disposed) return
          scene.current = mountBees(layer.current!, mascotUrl, pausedNow.current)
          onReady(scene.current)
        })
        .catch(() => { /* Decoration must never prevent the page from working. */ }),
    )
    return () => {
      cancel()
      disposed = true
      scene.current?.dispose()
      scene.current = null
      onReady(null)
    }
  }, [onReady])

  useEffect(() => {
    if (scene.current) scene.current.paused = paused
  }, [paused])

  return <div ref={layer} className="bee-layer" role="group" aria-label="Interactive bee-cats" />
}
