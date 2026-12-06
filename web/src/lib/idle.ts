/**
 * Runs `fn` once the page has finished loading and the main thread is free, so work that isn't
 * needed for the first paint (the floating mascots, the example rows) never competes with it. `timeout` caps
 * the wait for a free moment once loaded. Returns a function that cancels it.
 */
export function afterLoadIdle(fn: () => void, timeout = 1500): () => void {
  let cancelled = false
  let idle = 0
  let timer = 0
  const run = () => {
    if (cancelled) return
    if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(() => !cancelled && fn(), { timeout })
    else timer = window.setTimeout(() => !cancelled && fn(), 120)
  }
  if (document.readyState === 'complete') run()
  else window.addEventListener('load', run, { once: true })
  return () => {
    cancelled = true
    window.removeEventListener('load', run)
    if (idle) window.cancelIdleCallback(idle)
    if (timer) window.clearTimeout(timer)
  }
}
