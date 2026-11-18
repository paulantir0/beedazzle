import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api, ApiError, type Me } from '../api'
import { BeforeAfter } from '../components/BeforeAfter'
import { Wordmark } from '../components/Brand'
import { nextQuery, safeNext } from '../lib/next'
import { setTitle } from '../lib/title'
import '../styles/landing.css'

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
      setError(err instanceof ApiError && err.status === 429 ? 'too many tries. wait a few minutes.' : err instanceof ApiError && err.status === 400 ? 'that email does not look right.' : 'could not send the code. try again.')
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
            dashboard
          </Link>
        ) : null}
      </header>

      <div className="landing-sky">
        <h1 className="landing-title">change any website by asking.</h1>
        <p className="landing-sub">tell your agent what bugs you about a page. the fix sticks, every visit.</p>
        <p className="landing-body">
          tamperagent is a chrome extension and a hosted mcp endpoint. claude code, codex, gemini cli, cursor, claude.ai or chatgpt can read the page
          you're on, click and type, check its network and console, and save small css and js mods that load every time you come back. the dashboard
          shows every site you've changed and every action taken, with its ip.
        </p>
        {me ? (
          <div className="landing-row">
            <Link className="btn btn-primary btn-hero" to={next}>
              open dashboard
            </Link>
            <span className="landing-signed">
              signed in as <span className="landing-email">{me.user.email}</span>
            </span>
          </div>
        ) : (
          <form className="landing-row" onSubmit={submit}>
            <label htmlFor="email" className="visually-hidden">
              Email
            </label>
            <input
              id="email"
              className="field field-hero"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@example.com"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button className="btn btn-primary btn-hero" type="submit" disabled={sending}>
              {sending ? 'sending…' : 'continue'}
            </button>
          </form>
        )}
        <p className="landing-error error-text" role="alert">
          {error}
        </p>
        <p className="landing-agents">
          agents connect to <span className="landing-url">api.tamperagent.com/mcp</span>: a token for cli agents, oauth for claude.ai and chatgpt.
        </p>
      </div>

      <figure className="landing-art">
        <BeforeAfter />
        <figcaption className="art-caption">
          <span className="art-ask">&gt; hide the sidebar and make the text wider. add a dark mode switch.</span>
          <span className="art-done">saved as a mod on news.example.com · css + js</span>
        </figcaption>
      </figure>
    </main>
  )
}
