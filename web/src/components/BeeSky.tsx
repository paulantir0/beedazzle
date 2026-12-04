import { useEffect, useRef } from 'react'
import modelUrl from '../assets/beedazzle/bee.glb?url'
import type { BeeController } from './bees/scene'
import { afterLoadIdle } from '../lib/idle'

/** Owns GPU resources and event listeners, including React StrictMode's mount/cleanup cycle. */
export function BeeSky({ paused, onReady }: { paused: boolean; onReady: (controller: BeeController | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<BeeController | null>(null)
  const pausedNow = useRef(paused)
  pausedNow.current = paused

  useEffect(() => {
    const request = new AbortController()
    const surface = canvas.current!
    surface.hidden = false
    // The bees are decoration: fetch the model and start WebGL only once the page has loaded and the
    // main thread is free, so they never hold up the first paint.
    // The renderer is its own small chunk, fetched alongside the model. The model asks for low priority
    // so the example cards, which load at the same moment, get the bandwidth first.
    const cancel = afterLoadIdle(() =>
      Promise.all([
        import('./bees/scene'),
        fetch(modelUrl, { signal: request.signal, priority: 'low' }).then((response) => {
          if (!response.ok) throw new Error('Bee model could not load')
          return response.arrayBuffer()
        }),
      ])
        .then(([{ mountBees }, model]) => {
          if (request.signal.aborted) return
          scene.current = mountBees(surface, model, pausedNow.current)
          onReady(scene.current)
        })
        .catch(() => {
          if (!request.signal.aborted) surface.hidden = true
        }),
    )
    return () => {
      cancel()
      request.abort()
      scene.current?.dispose()
      scene.current = null
      onReady(null)
    }
  }, [onReady])

  useEffect(() => {
    if (scene.current) scene.current.paused = paused
  }, [paused])

  return <div className="bee-layer" role="group" aria-label="Interactive bees"><canvas ref={canvas} aria-hidden="true" /></div>
}
