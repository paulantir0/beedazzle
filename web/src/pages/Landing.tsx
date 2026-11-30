import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { Agents } from '../components/Agents'
import { BeeSky } from '../components/BeeSky'
import type { BeeController } from '../components/bees/scene'
import { Examples } from '../components/Examples'
import { safeNext } from '../lib/next'
import { DOC_TOC, DocsContent } from './Docs'
import { PrivacyContent } from './Privacy'
import '../styles/beedazzle.css'

const REPO = 'https://github.com/paulantir0/tamperagent'
const TOPICS = DOC_TOC.filter((topic) => !topic.sub)
const STEPS = [
  ['Add the extension', 'Load it in Chrome and it opens a page to link itself to your account. One click to approve.'],
  ['Paste one prompt into your agent', 'The dashboard writes a setup prompt with your token in it. Your agent adds TamperAgent to its own config and checks the connection.'],
  ['Ask for a change', 'Press Ctrl Shift K on any page, or tell your agent. Each change is saved as a mod that runs every time you visit.'],
]
const CAN = [
  ['Read and see', 'The page you are on, any tab in any window, screenshots of the visible part, the full page or one element.'],
  ['Act', 'Click, type, fill forms, pick options and scroll with real input events, in your signed-in browser.'],
  ['Change for good', 'Small CSS and JavaScript mods per site, with a name and a description, switched on and off from the menu.'],
  ['Debug', 'Network requests, console errors and any DevTools protocol command, so “why is this button dead” has an answer.'],
]

export function Landing() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'), '/dashboard/setup')
  const location = useLocation()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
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
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    const oldTheme = theme?.content
    if (theme) theme.content = '#ffffff'
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const changed = () => setPaused(motion.matches)
    motion.addEventListener('change', changed)
    return () => {
      motion.removeEventListener('change', changed)
      cancelAnimationFrame(scrollFrame.current)
      if (theme && oldTheme !== undefined) theme.content = oldTheme
    }
  }, [])

  const reveal = useCallback((id: string) => {
    const topic = DOC_TOC.find((item) => item.id === id)
    if (topic) setActiveDoc(topic.sub ? 'connect' : topic.id)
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
    else navigate({ pathname: '/', search: location.search, hash })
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
      <a className="skip-link" href="#use-cases">Skip to use cases</a>
      <header className="site-header">
        <nav className="nav-bar" aria-label="Main navigation">
          <button className="mobile-menu" aria-expanded={menuOpen} aria-controls="nav-links" onClick={() => setMenuOpen(!menuOpen)}>Explore <span aria-hidden="true">{menuOpen ? '−' : '＋'}</span></button>
          <div className={`nav-links ${menuOpen ? 'open' : ''}`} id="nav-links">
            <a href="#use-cases">Use cases</a><a href="#agents">Agents</a><a href="#how-it-works">How it works</a><a href="#install">Setup</a><a href="#docs">Docs</a>
            <a href={REPO} target="_blank" rel="noreferrer">GitHub</a>
          </div>
          <button className="button button-yellow get-now" onClick={() => { setMenuOpen(false); installDialog.current?.showModal() }}>Get now</button>
        </nav>
      </header>
      <BeeSky paused={paused} onReady={onBeesReady} />
      <main>
        <section className="hero" aria-labelledby="hero-title"><h1 id="hero-title">BeeDazzle</h1><p className="hero-subtitle">Bee the change you want to see</p></section>
        <section className="use-cases" id="use-cases" aria-labelledby="use-cases-title">
          <div className="section-wrap carousel-heading"><h2 id="use-cases-title">What you can ask for</h2><p>Each one is a mod: a few lines of CSS or JavaScript your agent writes and saves for that site.</p></div>
          <Examples />
          <div className="market section-wrap"><span className="market-badge">Coming soon</span><h3>A marketplace for mods</h3><p>Post the ones you make. Pick up the ones other people made.</p></div>
        </section>
        <section className="agents section-wrap" id="agents" aria-labelledby="agents-title">
          <h2 id="agents-title">Works with the agent you already use</h2><Agents />
          <p className="works-foot"><a href="#connect">How to connect each one</a><span>Names and marks belong to their owners.</span></p>
        </section>
        <section className="how section-wrap" id="how-it-works" aria-labelledby="how-title">
          <h2 id="how-title">Set up in three steps</h2><ol className="steps">{STEPS.map(([title, text], i) => <li key={title}><span className="step-number" aria-hidden="true">0{i + 1}</span><h3>{title}</h3><p>{text}</p></li>)}</ol><a className="understated-link" href="#install">Read the full setup guide</a>
        </section>
        <section className="capabilities section-wrap" aria-labelledby="can-title"><h2 id="can-title">What your agent can do</h2><ul>{CAN.map(([title, text]) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}</ul></section>
        <section className="source-docs section-wrap" id="docs" aria-labelledby="docs-title">
          <div className="docs-intro"><span className="eyebrow">Docs</span><h2 id="docs-title">Get set up</h2><p>TamperAgent is a Chrome extension and a small hosted service that let your AI agent read, operate and restyle the pages you use, in your own signed-in browser. By the end of this page the extension is in Chrome, your agent is connected to it, and you can change a page by asking.</p></div>
          <div className="docs-layout"><div className="docs-tabs" role="tablist" aria-label="Documentation topics" aria-orientation="vertical">{TOPICS.map((topic, i) => <button key={topic.id} role="tab" id={`tab-${topic.id}`} aria-controls={topic.id} aria-selected={activeDoc === topic.id} tabIndex={activeDoc === topic.id ? 0 : -1} onClick={() => setActiveDoc(topic.id)} onKeyDown={(event) => tabKey(event, i)}>{topic.label}</button>)}</div><div className="docs-panels"><DocsContent activeSection={activeDoc} /></div></div>
        </section>
      </main>
      <footer className="site-footer section-wrap">
        <div><a className="footer-brand" href="#hero-title">BeeDazzle</a><p>Your browser, your changes. Agents get in only with a token or connector you approved.</p></div>
        <div className="footer-links"><a href="#docs">Docs</a><Link to="/dashboard">Dashboard</Link><a href={REPO} target="_blank" rel="noreferrer">GitHub</a><button onClick={() => privacyDialog.current?.showModal()}>Privacy</button><button aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? 'Let the bees buzz' : 'Pause the bees'}</button><button onClick={() => controller.current?.reset()}>Reset the bees</button><button onClick={() => creditsDialog.current?.showModal()}>Credits</button></div>
      </footer>
      <dialog ref={installDialog} aria-labelledby="install-dialog-title" onClick={closeBackdrop}>
        <button className="dialog-close" onClick={() => installDialog.current?.close()} aria-label="Close installation dialog">×</button><p className="eyebrow">Free and open source, for Chrome</p><h2 id="install-dialog-title">Change any website by asking</h2><p>Tell your AI agent what bugs you about a page. It fixes it in your own Chrome, and the fix sticks on every visit.</p><Link className="button button-yellow" to={next}>Get the extension</Link><button className="dialog-guide" onClick={() => { installDialog.current?.close(); reveal('install') }}>Read the setup guide</button><p className="dialog-note">Sign in with a code sent to your email. No password.</p>
      </dialog>
      <dialog ref={privacyDialog} className="privacy-dialog" aria-labelledby="privacy-title" onClick={closeBackdrop}><button className="dialog-close" onClick={() => privacyDialog.current?.close()} aria-label="Close privacy policy">×</button><PrivacyContent embedded /></dialog>
      <dialog ref={creditsDialog} aria-labelledby="credits-title" onClick={closeBackdrop}>
        <button className="dialog-close" onClick={() => creditsDialog.current?.close()} aria-label="Close credits">×</button><h2 id="credits-title">A little credit.</h2><p>BeeDazzle is the landing page for <a href={REPO} target="_blank" rel="noreferrer">TamperAgent</a>. Installation and agent connections use the same service.</p><p>The reconstructed 3D bee is based on <a href="https://sketchfab.com/3d-models/cute-minecraft-bee-8c084ec12ae64a48993e3b285d6b659e" target="_blank" rel="noreferrer">Astral Star’s Cute Minecraft Bee!</a>, under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. Geometry, pixel colours and animation were recreated.</p><p>Type: Fraunces by Undercase Type, under the SIL Open Font License. Agent names and marks belong to their owners.</p>
      </dialog>
    </div>
  )
}
