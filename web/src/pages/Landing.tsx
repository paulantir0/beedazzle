import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api, ApiError, type Me } from '../api'
import { Wordmark } from '../components/Brand'
import { CrewScene } from '../components/CrewScene'
import { nextQuery, safeNext } from '../lib/next'
import { setTitle } from '../lib/title'
import '../styles/landing.css'

const AGENTS = ['Claude Code', 'Codex', 'Gemini CLI', 'Cursor', 'Claude.ai', 'ChatGPT']

const STEPS = [
  {
    title: 'Add the extension',
    text: 'Load it in Chrome and it opens a page to link itself to your account. One click to approve.',
  },
  {
    title: 'Paste one prompt into your agent',
    text: 'The dashboard writes a setup prompt with your token in it. Your agent adds TamperAgent to its own config and checks the connection.',
  },
  {
    title: 'Ask for a change',
    text: 'Press Ctrl Shift K on any page, or tell your agent. Each change is saved as a mod that runs every time you visit.',
  },
]

const CAN = [
  ['Read and see', 'The page you are on, any tab in any window, screenshots of the visible part, the full page or one element.'],
  ['Act', 'Click, type, fill forms, pick options and scroll with real input events, in your signed-in browser.'],
  ['Change for good', 'Small CSS and JavaScript mods per site, with a name and a description, switched on and off from the menu.'],
  ['Debug', 'Network requests, console errors and any DevTools protocol command, so “why is this button dead” has an answer.'],
]

const SAFE = [
  ['Every action logged', 'Each tool call with the tab it touched, the agent that made it and the address it came from.'],
  ['Alerts from new addresses', 'An email the first time a token is used from somewhere new, with a link to revoke it.'],
  ['Permissions per token', 'Read only, or read and click, or everything. Revoke one token, one browser or all of them at once.'],
]

export function Landing() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [me, setMe] = useState<Me | null>(null)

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
    <main className="landing">
      <header className="landing-top">
        <Link to="/" className="landing-logo" aria-label="TamperAgent home">
          <Wordmark />
        </Link>
        {me ? (
          <Link className="landing-link" to={next}>
            Dashboard
          </Link>
        ) : (
          <a className="landing-link" href="#start">
            Sign in
          </a>
        )}
      </header>

      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <h1 id="hero-title" className="hero-title">
            change any website by asking
          </h1>
          <p className="hero-sub">Tell your AI agent what bugs you about a page. It fixes it in your own Chrome, and the fix sticks on every visit.</p>
          {me ? (
            <div className="hero-row">
              <Link className="btn btn-primary btn-hero" to={next}>
                Open dashboard
              </Link>
              <span className="hero-signed">
                Signed in as <span className="hero-email">{me.user.email}</span>
              </span>
            </div>
          ) : (
            <form className="hero-row" id="start" onSubmit={submit}>
              <label htmlFor="email" className="visually-hidden">
                Email
              </label>
              <input
                id="email"
                name="email"
                className="field field-hero"
                type="email"
                inputMode="email"
                autoComplete="email"
                spellCheck={false}
                placeholder="you@example.com"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <button className="btn btn-primary btn-hero" type="submit" disabled={sending}>
                {sending ? 'Sending code…' : 'Get started'}
              </button>
            </form>
          )}
          <p className="hero-error error-text" role="alert">
            {error}
          </p>
          <p className="hero-note">
            {me ? 'Setup and every change you’ve made are in the dashboard.' : 'Sign in with a code sent to your email. No password.'}
          </p>
          <p className="hero-agents">
            Works with <span translate="no">{AGENTS.slice(0, -1).join(', ')}</span> and <span translate="no">{AGENTS[AGENTS.length - 1]}</span>.
          </p>
        </div>
        <figure className="hero-scene">
          <CrewScene />
        </figure>
      </section>

      <section className="how" aria-labelledby="how-title">
        <h2 id="how-title" className="landing-h2">
          Set up in three steps
        </h2>
        <ol className="how-steps">
          {STEPS.map((s, i) => (
            <li key={s.title} className="how-step">
              <span className="how-n" aria-hidden="true">
                {i + 1}
              </span>
              <h3 className="how-title">{s.title}</h3>
              <p className="how-text">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="facts" aria-label="What agents can do, and what you can see">
        <div className="facts-col">
          <h2 className="landing-h2">What your agent can do</h2>
          <dl className="facts-list">
            {CAN.map(([k, v]) => (
              <div key={k} className="fact">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="facts-col">
          <h2 className="landing-h2">What you can see</h2>
          <dl className="facts-list">
            {SAFE.map(([k, v]) => (
              <div key={k} className="fact">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="facts-url">
            Agents connect to <code translate="no">api.tamperagent.com/mcp</code> with a token, or with OAuth from Claude.ai and ChatGPT.
          </p>
        </div>
      </section>

      <footer className="landing-foot">
        <Wordmark size={16} className="landing-foot-mark" />
        <span className="landing-foot-text">Your browser, your changes. Agents get in only with a token or connector you approved.</span>
      </footer>
    </main>
  )
}
