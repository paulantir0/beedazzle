import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { Agents } from '../components/Agents'
import { Examples } from '../components/Examples'
import { BeeSky } from '../components/BeeSky'
import type { BeeController } from '../components/bees/scene'
import { ThemeToggle } from '../components/ThemeToggle'
import { safeNext } from '../lib/next'
import { DOC_TOC, DocsContent } from './Docs'
import { PrivacyContent } from './Privacy'
import '../styles/beedazzle.css'

const REPO = 'https://github.com/paulantir0/beedazzle'
const TOPICS = DOC_TOC.filter((topic) => !topic.sub)
const APP_STEPS = [
  ['Download the app', 'Choose BeeDazzle for macOS, Windows or Linux.'],
  ['Unzip & open', 'Extract the download and open BeeDazzle. On Mac, move it to Applications first.'],
  ['Get started', 'Use your signed-in Claude Code or Codex. Choose an open app, enable its bee panel, and ask for a change.'],
]
const EXTENSION_STEPS = [
  ['Get the extension', 'Download the Chrome extension and unzip it. Keep the folder somewhere permanent.'],
  ['Enable it in Chrome', 'Open chrome://extensions, turn on Developer mode, choose Load unpacked, and select the unzipped folder.'],
  ['Connect & get started', 'Keep BeeDazzle open. In the extension, choose Connect to my agent and approve the matching code in the app.'],
]

export function More() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'), '/dashboard/setup')
  const location = useLocation()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [setupPath, setSetupPath] = useState<'app' | 'extension'>('app')
  const [activeDoc, setActiveDoc] = useState('install')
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

  const reveal = useCallback((id: string) => {
    const topic = DOC_TOC.find((item) => item.id === id)
    if (id === 'extension' || id === 'macos' || id === 'mac-opening') setActiveDoc('install')
    else if (topic) setActiveDoc(topic.sub ? 'connect' : topic.id)
    setScrollTarget({ id })
  }, [])

  // Scroll only after React has revealed the destination tab.
  useLayoutEffect(() => {
    if (!scrollTarget) return
    cancelAnimationFrame(scrollFrame.current)
    scrollFrame.current = requestAnimationFrame(() => {
      document.getElementById(scrollTarget.id)?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
    })
    return () => cancelAnimationFrame(scrollFrame.current)
  }, [activeDoc, scrollTarget])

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

  function tabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let to = index
    if (['ArrowDown', 'ArrowRight'].includes(event.key)) to = (index + 1) % TOPICS.length
    else if (['ArrowUp', 'ArrowLeft'].includes(event.key)) to = (index + TOPICS.length - 1) % TOPICS.length
    else if (event.key === 'Home') to = 0
    else if (event.key === 'End') to = TOPICS.length - 1
    else return
    event.preventDefault()
    setActiveDoc(TOPICS[to].id)
    document.getElementById(`tab-${TOPICS[to].id}`)?.focus({ preventScroll: true })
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
            <Link to="/">Home</Link><a href="#use-cases">Use cases</a><a href="#agents">Agents</a><a href="#how-it-works">How it works</a><a href="#install">Setup</a><a href="#docs">Docs</a>
            <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
          </div>
          <ThemeToggle className="nav-theme" />
          <button className="button button-yellow get-now" onClick={() => { setMenuOpen(false); installDialog.current?.showModal() }}>Get now</button>
        </nav>
      </header>
      <BeeSky paused={paused} onReady={onBeesReady} />
      <main>
        <section className="hero" aria-labelledby="hero-title"><h1 id="hero-title">BeeDazzle</h1><p className="hero-subtitle">Bee the change you want to see</p></section>
        <section className="use-cases" id="use-cases" aria-labelledby="examples-title">
          <div className="section-wrap carousel-heading"><h2 id="examples-title">What do you want to change?</h2><p>Drag or swipe to explore.</p></div>
          <Examples />
        </section>
        <section className="agents section-wrap" id="agents" aria-labelledby="agents-title">
          <h2 id="agents-title">Works with the agent you already use</h2><Agents />
          <p className="works-foot"><a href="#connect">How to connect each one</a><span>Names and marks belong to their owners.</span></p>
        </section>
        <section className="how section-wrap" id="how-it-works" aria-labelledby="how-title">
          <h2 id="how-title">Set up in three steps</h2>
          <div className="setup-choice" role="group" aria-label="Choose a setup guide">
            <button aria-pressed={setupPath === 'app'} aria-controls="setup-steps" onClick={() => setSetupPath('app')}>Desktop app</button>
            <button aria-pressed={setupPath === 'extension'} aria-controls="setup-steps" onClick={() => setSetupPath('extension')}>Browser extension</button>
          </div>
          <div id="setup-steps" role="region" aria-label={setupPath === 'app' ? 'Desktop app setup' : 'Chrome extension setup'} aria-live="polite">
            <ol className="steps">{(setupPath === 'app' ? APP_STEPS : EXTENSION_STEPS).map(([title, text], i) => <li key={title}><span className="step-number" aria-hidden="true">0{i + 1}</span><h3>{title}</h3><p>{text}</p></li>)}</ol>
            {setupPath === 'extension' && <p className="setup-note">For JavaScript changes, also enable <strong>Allow User Scripts</strong> in the extension’s Details. The Safari extension is not available yet.</p>}
          </div>
          <a className="understated-link" href={setupPath === 'app' ? '#install' : '#extension'}>{setupPath === 'app' ? 'Get the app & see the full guide' : 'Get the extension & see the full guide'}</a>
        </section>
        <section className="source-docs section-wrap" id="docs" aria-labelledby="docs-title">
          <div className="docs-intro"><span className="eyebrow">Docs</span><h2 id="docs-title">Get set up</h2><p>BeeDazzle connects your signed-in Claude Code or Codex to supported desktop apps and, with the Chrome extension, the websites you use. By the end of this page the extension is in Chrome, your agent is connected to it, and you can change a page by asking.</p></div>
          <div className="docs-layout"><div className="docs-tabs" role="tablist" aria-label="Documentation topics" aria-orientation="vertical">{TOPICS.map((topic, i) => <button key={topic.id} role="tab" id={`tab-${topic.id}`} aria-controls={topic.id} aria-selected={activeDoc === topic.id} tabIndex={activeDoc === topic.id ? 0 : -1} onClick={() => setActiveDoc(topic.id)} onKeyDown={(event) => tabKey(event, i)}>{topic.label}</button>)}</div><div className="docs-panels"><DocsContent activeSection={activeDoc} /></div></div>
        </section>
      </main>
      <footer className="site-footer section-wrap">
        <div><a className="footer-brand" href="#hero-title">BeeDazzle</a><p>Your apps, your changes. Connect the agent you already use.</p></div>
        <div className="footer-links"><a href="#docs">Docs</a><Link to={next}>Dashboard</Link><a href={REPO} target="_blank" rel="noreferrer">GitHub</a><button onClick={() => privacyDialog.current?.showModal()}>Privacy</button><button aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? 'Let the bee-cats buzz' : 'Pause the bee-cats'}</button><button onClick={() => controller.current?.reset()}>Reset the bee-cats</button><button onClick={() => creditsDialog.current?.showModal()}>Credits</button></div>
      </footer>
      <dialog ref={installDialog} aria-labelledby="install-dialog-title" onClick={closeBackdrop}>
        <button className="dialog-close" onClick={() => installDialog.current?.close()} aria-label="Close installation dialog">×</button><p className="eyebrow">Free and open source</p><h2 id="install-dialog-title">Make it yours</h2><p>Download and open the BeeDazzle app to get started. Add the Chrome extension to change websites too.</p><Link className="button button-yellow" to="/#install" onClick={() => installDialog.current?.close()}>Get the app</Link><button className="dialog-guide" onClick={() => { installDialog.current?.close(); reveal('extension') }}>Get & enable the extension</button><p className="dialog-note">Use your signed-in Claude Code or Codex. No BeeDazzle account needed.</p>
      </dialog>
      <dialog ref={privacyDialog} className="privacy-dialog" aria-labelledby="privacy-title" onClick={closeBackdrop}><button className="dialog-close" onClick={() => privacyDialog.current?.close()} aria-label="Close privacy policy">×</button><PrivacyContent embedded /></dialog>
      <dialog ref={creditsDialog} aria-labelledby="credits-title" onClick={closeBackdrop}>
        <button className="dialog-close" onClick={() => creditsDialog.current?.close()} aria-label="Close credits">×</button><h2 id="credits-title">A little credit.</h2><p>BeeDazzle is free and open source. The code is on <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>.</p><p>The earlier 3D bee, retained in the source archive, was recreated from <a href="https://sketchfab.com/3d-models/cute-minecraft-bee-8c084ec12ae64a48993e3b285d6b659e" target="_blank" rel="noreferrer">Astral Star’s reference</a>, under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>, and adapted for this site.</p><p>Type: Fraunces by Undercase Type, under the SIL Open Font License. Agent names and marks belong to their owners.</p>
      </dialog>
    </div>
  )
}
