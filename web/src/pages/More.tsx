import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { Agents } from '../components/Agents'
import { Examples } from '../components/Examples'
import { BeeSky } from '../components/BeeSky'
import { DashboardButton } from '../components/DashboardButton'
import type { BeeController } from '../components/bees/scene'
import { ThemeToggle } from '../components/ThemeToggle'
import { useBillingAvailable } from '../lib/billing'
import { safeNext } from '../lib/next'
import { DocsContent } from './Docs'
import { PrivacyContent } from './Privacy'
import '../styles/beedazzle.css'

const REPO = 'https://github.com/paulantir0/beedazzle'

export function More() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const location = useLocation()
  const navigate = useNavigate()
  const billing = useBillingAvailable()
  const [menuOpen, setMenuOpen] = useState(false)
  const [scrollTarget, setScrollTarget] = useState<{ id: string } | null>(null)
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const controller = useRef<BeeController | null>(null)
  const onBeesReady = useCallback((scene: BeeController | null) => { controller.current = scene }, [])
  const installDialog = useRef<HTMLDialogElement>(null)
  const creditsDialog = useRef<HTMLDialogElement>(null)
  const privacyDialog = useRef<HTMLDialogElement>(null)
  const scrollFrame = useRef(0)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    document.title = 'BeeDazzle — Bee the change you want to see'
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const changed = () => setPaused(motion.matches)
    motion.addEventListener('change', changed)
    return () => {
      motion.removeEventListener('change', changed)
      cancelAnimationFrame(scrollFrame.current)
    }
  }, [])

  const reveal = useCallback((id: string) => setScrollTarget({ id }), [])

  useLayoutEffect(() => {
    if (!scrollTarget) return
    cancelAnimationFrame(scrollFrame.current)
    scrollFrame.current = requestAnimationFrame(() => {
      document.getElementById(scrollTarget.id)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
    })
    return () => cancelAnimationFrame(scrollFrame.current)
  }, [scrollTarget])

  useEffect(() => {
    if (!location.hash) return
    try { reveal(decodeURIComponent(location.hash.slice(1))) } catch { /* Ignore a malformed bookmark. */ }
  }, [location.hash, reveal])

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.nav-bar')) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuOpen])

  function followAnchor(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const anchor = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]')
    if (!anchor || !root.current?.contains(anchor)) return
    const hash = anchor.getAttribute('href')!
    event.preventDefault()
    setMenuOpen(false)
    if (hash === location.hash) reveal(decodeURIComponent(hash.slice(1)))
    else navigate({ pathname: location.pathname, search: location.search, hash })
  }

  function closeBackdrop(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return
    const dialog = event.currentTarget, box = dialog.getBoundingClientRect()
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close()
  }

  return (
    <div className="beedazzle" ref={root} onClick={followAnchor} onKeyDown={(event) => { if (event.key === 'Escape') setMenuOpen(false) }}>
      <a className="skip-link" href="#use-cases">Skip to content</a>
      <header className="site-header">
        <nav className="nav-bar" aria-label="Main navigation">
          <button className="mobile-menu" aria-expanded={menuOpen} aria-controls="nav-links" onClick={() => setMenuOpen(!menuOpen)}>Explore <span aria-hidden="true">{menuOpen ? '−' : '＋'}</span></button>
          <div className={`nav-links ${menuOpen ? 'open' : ''}`} id="nav-links">
            <Link to="/">Home</Link><a href="#use-cases">Use cases</a><a href="#agents">Agents</a><a href="#docs">Setup</a><Link to="/mods">Mods</Link>{billing ? <Link to="/pricing">Pricing</Link> : null}
            <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
            <ThemeToggle className="nav-theme nav-theme-menu" />
          </div>
          <ThemeToggle className="nav-theme nav-theme-bar" />
          <DashboardButton next={next} className="nav-dashboard" />
          <button className="button button-yellow get-now" onClick={() => { setMenuOpen(false); installDialog.current?.showModal() }}>Download</button>
        </nav>
      </header>
      <BeeSky paused={paused} onReady={onBeesReady} />
      <main>
        <section className="hero" aria-labelledby="hero-title"><h1 id="hero-title">BeeDazzle</h1><p className="hero-subtitle">Bee the change you want to see</p></section>
        <section className="use-cases" id="use-cases" aria-labelledby="examples-title">
          <div className="section-wrap carousel-heading"><h2 id="examples-title">What do you want to change?</h2><p>Drag or swipe.</p></div>
          <Examples />
        </section>
        <section className="agents section-wrap" id="agents" aria-labelledby="agents-title">
          <h2 id="agents-title">Works with the agent you already use</h2><Agents />
          <p className="works-foot"><a href="#connect">How to connect</a><span>Names and marks belong to their owners.</span></p>
        </section>
        <section className="source-docs section-wrap" id="docs" aria-labelledby="install-title">
          <div className="docs-one"><DocsContent /></div>
        </section>
      </main>
      <footer className="site-footer section-wrap">
        <div><a className="footer-brand" href="#hero-title">BeeDazzle</a></div>
        <div className="footer-links"><a href="#docs">Setup</a><Link to={next}>Dashboard</Link><a href={REPO} target="_blank" rel="noreferrer">GitHub</a><button onClick={() => privacyDialog.current?.showModal()}>Privacy</button><Link to="/terms">Terms</Link><button aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? 'Play bee-cats' : 'Pause bee-cats'}</button><button onClick={() => controller.current?.reset()}>Reset bee-cats</button><button onClick={() => creditsDialog.current?.showModal()}>Credits</button></div>
      </footer>
      <dialog ref={installDialog} aria-labelledby="install-dialog-title" onClick={closeBackdrop}>
        <button className="dialog-close" onClick={() => installDialog.current?.close()} aria-label="Close installation dialog">×</button><p className="eyebrow">Free and open source</p><h2 id="install-dialog-title">Get BeeDazzle</h2><p>On a Mac, the BeeDazzle app changes Safari and Chrome directly. On Windows and Linux, add the Chrome extension for websites.</p><Link className="button button-yellow" to="/#install" onClick={() => installDialog.current?.close()}>Get the app</Link><button className="dialog-guide" onClick={() => { installDialog.current?.close(); reveal('extension') }}>Get the extension</button><p className="dialog-note">Uses your signed-in Claude Code or Codex. No account needed.</p>
      </dialog>
      <dialog ref={privacyDialog} className="privacy-dialog" aria-labelledby="privacy-title" onClick={closeBackdrop}><button className="dialog-close" onClick={() => privacyDialog.current?.close()} aria-label="Close privacy policy">×</button><PrivacyContent embedded /></dialog>
      <dialog ref={creditsDialog} aria-labelledby="credits-title" onClick={closeBackdrop}>
        <button className="dialog-close" onClick={() => creditsDialog.current?.close()} aria-label="Close credits">×</button><h2 id="credits-title">Credits</h2><p>BeeDazzle is free and open source. The code is on <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>.</p><p>The earlier 3D bee in the source archive was recreated from <a href="https://sketchfab.com/3d-models/cute-minecraft-bee-8c084ec12ae64a48993e3b285d6b659e" target="_blank" rel="noreferrer">Astral Star’s reference</a>, under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, and adapted for this site.</p><p>Type: Fraunces by Undercase Type, under the SIL Open Font License. Agent names and marks belong to their owners.</p>
      </dialog>
    </div>
  )
}
