import { useCallback, useEffect, useRef, useState } from 'react'
import poster from '../assets/beedazzle/film-poster.webp'

// The homepage's film: our own poster and controls over a YouTube embed. Nothing loads from YouTube until the
// person presses play, and the player is driven by its postMessage protocol, so the CSP needs no YouTube script.
const VIDEO = '13FRU7EFRRs'
const HOST = 'https://www.youtube-nocookie.com'
const TITLE = 'BeeDazzle — Mod Anything'
const ENDED = 0, PLAYING = 1, PAUSED = 2

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export function Film() {
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null), seeking = useRef(0)
  const [open, setOpen] = useState(false)
  const [state, setState] = useState(-1)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(0)
  const [muted, setMuted] = useState(false)
  const [full, setFull] = useState(false)
  const started = state === PLAYING || state === PAUSED || time > 0
  const playing = state === PLAYING

  const command = useCallback((func: string, ...args: unknown[]) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' }), HOST)
  }, [])

  const close = useCallback(() => {
    if (document.fullscreenElement === box.current) void document.exitFullscreen()
    setOpen(false); setState(-1); setTime(0); setMuted(false)
  }, [])

  useEffect(() => {
    if (!open) return
    let heard = false
    const hello = () => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), HOST)
    const greet = window.setInterval(() => { if (heard) window.clearInterval(greet); else hello() }, 250)
    const listen = (event: MessageEvent) => {
      if (event.origin !== HOST || event.source !== frame.current?.contentWindow) return
      let data
      try { data = JSON.parse(event.data) } catch { return }
      heard = true
      const info = data?.info
      if (!info || typeof info !== 'object') return
      if (info.duration > 0) setLength(info.duration)
      if (typeof info.muted === 'boolean') setMuted(info.muted)
      if (typeof info.currentTime === 'number' && Date.now() > seeking.current) setTime(info.currentTime)
      if (info.playerState === ENDED) close()
      else if (typeof info.playerState === 'number') setState(info.playerState)
    }
    window.addEventListener('message', listen)
    return () => { window.clearInterval(greet); window.removeEventListener('message', listen) }
  }, [open, close])

  useEffect(() => {
    const changed = () => setFull(document.fullscreenElement === box.current)
    document.addEventListener('fullscreenchange', changed)
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])

  const toggle = () => command(playing ? 'pauseVideo' : 'playVideo')
  const seek = (to: number) => { seeking.current = Date.now() + 600; setTime(to); command('seekTo', to, true) }

  return (
    <section className="film section-wrap" id="film" aria-label="BeeDazzle film">
      <div ref={box} className={`film-box${started ? ' has-started' : ''}`}>
        {open ? (
          <>
            <div className="film-stage"><iframe
              ref={frame} title={TITLE} allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin"
              src={`${HOST}/embed/${VIDEO}?autoplay=1&controls=0&disablekb=1&fs=0&rel=0&playsinline=1&iv_load_policy=3&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`}
            />
            {/* Until it plays, taps go to YouTube's own button: some phones refuse to start a video any other way. */}
            {started ? <div className="film-tap" onClick={toggle} /> : null}</div>
            <div className="film-bar">
              <button onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}><svg viewBox="0 0 16 16" aria-hidden="true">{playing ? <path d="M4 2.5h3v11H4zM9 2.5h3v11H9z" /> : <path d="M4 2v12l9.5-6z" />}</svg></button>
              <input
                type="range" min={0} max={length || 1} step={0.1} value={Math.min(time, length || 1)} aria-label="Position" aria-valuetext={`${clock(time)} of ${clock(length)}`}
                style={{ '--p': `${length ? (time / length) * 100 : 0}%` } as React.CSSProperties} onChange={(event) => seek(Number(event.target.value))}
              />
              <span className="film-time">{clock(time)} <span>/ {clock(length)}</span></span>
              <button onClick={() => { command(muted ? 'unMute' : 'mute'); setMuted(!muted) }} aria-label={muted ? 'Turn sound on' : 'Mute'}>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 5.5H4L8 2.2v11.6L4 10.5H1.5z" />{muted ? <path d="m10 6 4 4m0-4-4 4" className="line" /> : <path d="M10.3 5.6a3.4 3.4 0 0 1 0 4.8M12.2 3.6a6.2 6.2 0 0 1 0 8.8" className="line" />}</svg>
              </button>
              {document.fullscreenEnabled ? (
                <button onClick={() => { if (full) void document.exitFullscreen(); else void box.current?.requestFullscreen() }} aria-label={full ? 'Exit full screen' : 'Full screen'}>
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path className="line" d={full ? 'M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4' : 'M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4'} /></svg>
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <button className="film-stage film-poster" onClick={() => setOpen(true)} aria-label={`Play ${TITLE}`}>
            <img src={poster} alt="" width={1280} height={720} />
            <span className="film-play"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2v12l9.5-6z" /></svg>Watch</span>
          </button>
        )}
      </div>
    </section>
  )
}
