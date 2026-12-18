import { useEffect, useRef } from 'react'
// bee-cat.png (Diana's artwork, 1254px, 870 KB) at the largest size a bee is drawn, 130px, at 2.5x:
// `convert bee-cat.png -filter Lanczos -resize 320x320 -quality 90 -define webp:alpha-quality=100 bee-cat.webp`.
import mascotUrl from './bees/bee-cat.webp'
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
          const hero = layer.current!.parentElement?.querySelector('.hero') ?? null
          scene.current = mountBees(layer.current!, mascotUrl, pausedNow.current, hero)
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
