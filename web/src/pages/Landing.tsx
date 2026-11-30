import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api, ApiError, type Me } from '../api'
import { Agents } from '../components/Agents'
import { Wordmark } from '../components/Brand'
import { Clawd, type ClawdAnim, type ClawdSheet } from '../components/Clawd'
import { Examples } from '../components/Examples'
import { CREW, crewSize as sizeOfCrew, Makeover } from '../components/Makeover'
import { nextQuery, safeNext } from '../lib/next'
import { setTitle } from '../lib/title'
import '../styles/landing.css'

const REPO = 'https://github.com/paulantir0/tamperagent'

const STEPS: Array<{ title: string; text: string; sheet: ClawdSheet; anim: ClawdAnim }> = [
  {
    title: 'Add the extension',
    text: 'Load it in Chrome and it opens a page to link itself to your account. One click to approve.',
    sheet: 'captain',
    anim: 'wave',
  },
  {
    title: 'Paste one prompt into your agent',
    text: 'The dashboard writes a setup prompt with your token in it. Your agent adds TamperAgent to its own config and checks the connection.',
    sheet: 'headphones',
    anim: 'look',
  },
  {
    title: 'Ask for a change',
    text: 'Press Ctrl Shift K on any page, or tell your agent. Each change is saved as a mod that runs every time you visit.',
    sheet: 'flag',
    anim: 'cheer',
  },
]

const CAN = [
  ['Read and see', 'The page you are on, any tab in any window, screenshots of the visible part, the full page or one element.'],
  ['Act', 'Click, type, fill forms, pick options and scroll with real input events, in your signed-in browser.'],
  ['Change for good', 'Small CSS and JavaScript mods per site, with a name and a description, switched on and off from the menu.'],
  ['Debug', 'Network requests, console errors and any DevTools protocol command, so “why is this button dead” has an answer.'],
]

/** `#intro=5.2` freezes the makeover at that second (for screenshots); `#intro=off` skips it. */
const frozenAt = () => {
  const at = /(?:^|[#&])intro=([\d.]+)/.exec(window.location.hash)?.[1]
  return at ? Number(at) : undefined
}
/** Not for people who asked for less motion, who are partway down the page, or who were sent here to sign in. */
const wantsIntro = () =>
  !/(?:^|[#&])intro=off/.test(window.location.hash) &&
  !new URLSearchParams(window.location.search).has('next') &&
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
  window.scrollY < 4

export function Landing() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [me, setMe] = useState<Me | null>(null)
  // The page opens wearing an old skin and fixes itself (components/Makeover.tsx). The crew end up in
  // the row under the hero, which stays hidden until they get there.
  const [freeze] = useState(frozenAt)
  const [intro, setIntro] = useState(() => freeze !== undefined || wantsIntro())
  const [crewIn, setCrewIn] = useState(!intro)
  const [run, setRun] = useState(0)
  const [crewSize] = useState(sizeOfCrew)
  const replay = () => {
    window.scrollTo(0, 0)
    setCrewIn(false)
    setRun((n) => n + 1)
    setIntro(true)
  }

  useEffect(() => {
    setTitle(null)
    let alive = true
    api
      .me()
      .then((m) => alive && setMe(m))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (sending) return
    const addr = email.trim()
    setError('')
    setSending(true)
    try {
      await api.start(addr)
      navigate(`/signin?email=${encodeURIComponent(addr)}${nextQuery(next, '&')}`)
    } catch (err) {
      setSending(false)
      setError(
        err instanceof ApiError && err.status === 429
          ? 'Too many tries. Wait a few minutes, then try again.'
          : err instanceof ApiError && err.status === 400
            ? 'That email address doesn’t look right.'
            : 'Couldn’t send the code. Try again.',
      )
    }
  }

  return (
    <>
      <main className={`landing ${intro ? 'intro' : ''}`}>
        <header className="lnav">
          <div className="lnav-in">
            <Link to="/" className="lnav-brand" aria-label="TamperAgent home">
              <Wordmark />
            </Link>
            <nav className="lnav-links" aria-label="Site">
              <a className="lnav-link" href="#examples">
                Examples
              </a>
              <a className="lnav-link" href="#how">
                Setup
              </a>
              <Link className="lnav-link" to="/docs">
                Docs
              </Link>
              <a className="lnav-link" href={REPO} target="_blank" rel="noreferrer">
                GitHub
              </a>
            </nav>
            <div className="lnav-acts">
              {me ? (
                <Link className="glass" to={next}>
                  Dashboard
                </Link>
              ) : (
                <>
                  <Link className="lnav-link" to="/signin">
                    Sign in
                  </Link>
                  <a className="glass" href="#start">
                    Get started
                  </a>
                </>
              )}
            </div>
          </div>
        </header>

        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <a className="hero-eyebrow" href={REPO} target="_blank" rel="noreferrer">
              Free and open source, for Chrome
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>
            <h1 id="hero-title" className="hero-title">
              Change any website by asking
            </h1>
            <p className="hero-sub">Tell your AI agent what bugs you about a page. It fixes it in your own Chrome, and the fix sticks on every visit.</p>
            {me ? (
              <div className="hero-row">
                <Link className="pill pill-lg" to={next}>
                  Open dashboard
                </Link>
                <Link className="hero-more" to="/docs">
                  Documentation
                </Link>
              </div>
            ) : (
              <form className="hero-row hero-form" id="start" onSubmit={submit}>
                <label htmlFor="email" className="visually-hidden">
                  Email
                </label>
                <input
                  id="email"
                  name="email"
                  className="hero-field"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  spellCheck={false}
                  placeholder="you@example.com"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <button className="pill pill-lg" type="submit" disabled={sending}>
                  {sending ? 'Sending code…' : 'Get started'}
                </button>
                <Link className="hero-more" to="/docs">
                  Documentation
                </Link>
              </form>
            )}
            <p className="hero-error error-text" role="alert">
              {error}
            </p>
            {me ? null : <p className="hero-note">Sign in with a code sent to your email. No password.</p>}
          </div>

          <div className={`crew ${crewIn ? 'in' : ''}`}>
            <div className="crew-row" aria-hidden="true">
              {CREW.map((sheet) => (
                <Clawd key={sheet} sheet={sheet} size={crewSize} />
              ))}
            </div>
            <i className="crew-beam" aria-hidden="true" />
            <button type="button" className="crew-replay" onClick={replay}>
              <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                <path d="M2.5 8a5.5 5.5 0 1 0 1.7-4M2.3 2v2.4h2.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Watch them fix this page again
            </button>
          </div>
        </section>

        <section className="works" aria-labelledby="works-title">
          <h2 id="works-title" className="works-title">
            Works with the agent you already use
          </h2>
          <Agents />
          <p className="works-foot">
            <Link className="more" to="/docs">
              How to connect each one
            </Link>
            <span>Names and marks belong to their owners.</span>
          </p>
        </section>

        <section className="band band-wide" id="examples" aria-labelledby="examples-title">
          <h2 id="examples-title" className="band-title">
            What you can ask for
          </h2>
          <p className="band-sub">Each one is a mod: a few lines of CSS or JavaScript your agent writes and saves for that site.</p>
          <Examples />
          <div className="market">
            <span className="market-badge">Coming soon</span>
            <h3 className="market-title">A marketplace for mods</h3>
            <p className="market-text">Post the ones you make. Pick up the ones other people made.</p>
          </div>
        </section>

        <section className="band" id="how" aria-labelledby="how-title">
          <h2 id="how-title" className="band-title">
            Set up in three steps
          </h2>
          <ol className="tiles tiles-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="tile tile-step">
                <span className="tile-n" aria-hidden="true">
                  {i + 1}
                </span>
                <h3 className="tile-title">{s.title}</h3>
                <p className="tile-text">{s.text}</p>
                <Clawd sheet={s.sheet} anim={s.anim} size={96} className="tile-clawd" />
              </li>
            ))}
          </ol>
          <p className="band-foot">
            <Link className="more" to="/docs">
              Read the full setup guide
            </Link>
          </p>
        </section>

        <section className="band" aria-labelledby="can-title">
          <h2 id="can-title" className="band-title">
            What your agent can do
          </h2>
          <ul className="tiles tiles-2">
            {CAN.map(([k, v]) => (
              <li key={k} className="tile">
                <h3 className="tile-title">{k}</h3>
                <p className="tile-text">{v}</p>
              </li>
            ))}
          </ul>
        </section>

        <footer className="lfoot">
          <Wordmark size={16} className="lfoot-mark" />
          <span className="lfoot-text">Your browser, your changes. Agents get in only with a token or connector you approved.</span>
          <Link to="/docs" className="lfoot-link">
            Docs
          </Link>
          <a href={REPO} className="lfoot-link" target="_blank" rel="noreferrer">
            GitHub
          </a>
          <Link to="/privacy" className="lfoot-link">
            Privacy
          </Link>
        </footer>
      </main>
      {intro ? <Makeover key={run} freeze={freeze} onCrew={() => setCrewIn(true)} onDone={() => setIntro(false)} /> : null}
    </>
  )
}
