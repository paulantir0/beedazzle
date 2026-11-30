import { useEffect, useRef } from 'react'
import modelUrl from '../assets/beedazzle/bee.glb?url'
import { mountBees, type BeeController } from './bees/scene'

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
    fetch(modelUrl, { signal: request.signal })
      .then((response) => {
        if (!response.ok) throw new Error('Bee model could not load')
        return response.arrayBuffer()
      })
      .then((model) => {
        if (request.signal.aborted) return
        scene.current = mountBees(surface, model, pausedNow.current)
        onReady(scene.current)
      })
      .catch(() => {
        if (!request.signal.aborted) surface.hidden = true
      })
    return () => {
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
