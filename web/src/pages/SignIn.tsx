import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api, ApiError } from '../api'
import { GoogleButton } from '../components/GoogleButton'
import { Solo } from '../components/Solo'
import { signedIn, track } from '../lib/analytics'
import { googleProblem } from '../lib/google'
import { nextQuery, safeNext } from '../lib/next'
import { rememberSignedIn } from '../lib/session'
import { setTitle } from '../lib/title'

/**
 * /signin: three ways in.
 * - ?token=… (the email's magic link): POSTed to /api/auth/verify from here, never verified on GET.
 * - ?email=…: type the 6-digit code from the email.
 * - neither: ask for the email first, with "Continue with Google" above it while the server has Google on.
 *   A Google sign-in that didn't finish comes back here as ?google=<reason>.
 * `next` survives all of them and is where you land afterwards.
 */
export function SignIn() {
  const [params, setParams] = useSearchParams()
  const token = params.get('token')
  const email = params.get('email')?.trim() ?? ''
  const nextRaw = params.get('next')
  const next = safeNext(nextRaw)

  useEffect(() => setTitle('Sign in'), [])

  if (token) return <MagicLink token={token} next={next} />
  if (email) return <CodeEntry key={email} email={email} next={next} />
  return (
    <SignedInGate next={next}>
      {(google) => (
        <EmailEntry
          google={google}
          next={next}
          problem={googleProblem(params.get('google'))}
          onSent={(addr) => {
            const p: Record<string, string> = { email: addr }
            if (nextRaw) p.next = next
            setParams(p)
          }}
        />
      )}
    </SignedInGate>
  )
}

/**
 * Already signed in (an old sign-in link, a bookmark, the address bar's suggestion): go straight on
 * to `next` instead of asking for an email again. The form shows once /api/me says you're signed out
 * and the server has said whether Google sign-in is on (asked at the same time, so nothing jumps).
 */
function SignedInGate({ next, children }: { next: string; children: (google: boolean) => ReactNode }) {
  const navigate = useNavigate()
  const [signedOut, setSignedOut] = useState(false)
  const [google, setGoogle] = useState<boolean | null>(null)

  useEffect(() => {
    let live = true
    api.me().then(
      () => {
        rememberSignedIn(true)
        if (live) navigate(next, { replace: true })
      },
      () => live && setSignedOut(true),
    )
    api.providers().then(
      (p) => live && setGoogle(p.google === true),
      () => live && setGoogle(false),
    )
    return () => {
      live = false
    }
  }, [next, navigate])

  return signedOut && google !== null ? children(google) : null
}

function errorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    if (err.status === 429 || err.code === 'rate_limited') return 'Too many tries. Wait a few minutes and try again.'
    if (err.code === 'invalid_code') return "That code isn't right."
    if (err.code === 'expired') return 'That code has expired. Send a new one.'
    return err.message
  }
  return fallback
}

function EmailEntry({ google, next, problem, onSent }: { google: boolean; next: string; problem: string; onSent: (email: string) => void }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    const addr = email.trim()
    setBusy(true)
    setError('')
    try {
      await api.start(addr)
      track('sign_in_started', { method: 'email' })
      onSent(addr)
    } catch (err) {
      setError(errorText(err, 'Could not send the code. Try again.'))
      setBusy(false)
    }
  }

  return (
    <Solo foot={<Link to="/privacy">Privacy policy</Link>}>
      <h1 className="solo-title">Sign in to BeeDazzle</h1>
      <p className="solo-body">
        {google ? "Use Google, or we'll email you a 6-digit code and a sign-in link." : "We'll email you a 6-digit code and a sign-in link."}
      </p>
      {google ? (
        <div className="solo-google">
          <GoogleButton next={next} />
          {problem && !error ? (
            <p className="error-text" role="alert">
              {problem}
            </p>
          ) : null}
          <p className="solo-or">or</p>
        </div>
      ) : problem && !error ? (
        <p className="error-text" role="alert">
          {problem}
        </p>
      ) : null}
      <form className="solo-form" onSubmit={submit}>
        <div className="field-group">
          <label className="label" htmlFor="signin-email">
            Email
          </label>
          <input
            id="signin-email"
            className="field"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            required
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="solo-actions">
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Continue'}
          </button>
        </div>
        {error ? (
          <p className="error-text" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Solo>
  )
}

const RESEND_AFTER_S = 30

function CodeEntry({ email, next }: { email: string; next: string }) {
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [wait, setWait] = useState(RESEND_AFTER_S)
  const tried = useRef('')
  const inputRef = useRef<HTMLInputElement>(null)

  // "Send a new code" unlocks after a short wait, counted down in place.
  useEffect(() => {
    if (wait <= 0) return
    const id = window.setTimeout(() => setWait((w) => w - 1), 1000)
    return () => window.clearTimeout(id)
  }, [wait])

  const verify = useCallback(
    async (value: string) => {
      if (busy || value.length !== 6) return
      tried.current = value
      setBusy(true)
      setError('')
      setNote('')
      try {
        await api.verifyCode(email, value)
        rememberSignedIn(true)
        signedIn('code')
        navigate(next, { replace: true })
      } catch (err) {
        setError(errorText(err, 'Could not sign you in. Try again.'))
        setBusy(false)
        inputRef.current?.select()
      }
    },
    [busy, email, navigate, next],
  )

  // Six digits in (typed or pasted): try them once, without waiting for the button.
  useEffect(() => {
    if (code.length === 6 && code !== tried.current) void verify(code)
  }, [code, verify])

  const onChange = (raw: string) => setCode(raw.replace(/\D/g, '').slice(0, 6))

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const digits = e.clipboardData.getData('text').replace(/\D/g, '')
    if (digits.length >= 6) {
      e.preventDefault()
      onChange(digits)
    }
  }

  const resend = async () => {
    setError('')
    setNote('')
    try {
      await api.start(email)
      setNote('New code sent.')
      setCode('')
      tried.current = ''
      setWait(RESEND_AFTER_S)
      inputRef.current?.focus()
    } catch (err) {
      setError(errorText(err, 'Could not send a new code. Try again.'))
    }
  }

  return (
    <Solo foot={<Link to={`/signin${nextQuery(next)}`}>Use a different email</Link>}>
      <h1 className="solo-title">Check your email</h1>
      <p className="solo-body">
        We sent a 6-digit code to <strong className="solo-email">{email}</strong>. It expires in 15 minutes. The link in the email also signs you in.
      </p>
      <form
        className="solo-form"
        onSubmit={(e) => {
          e.preventDefault()
          tried.current = ''
          void verify(code)
        }}
      >
        <div className="field-group">
          <label className="label" htmlFor="signin-code">
            Code
          </label>
          <input
            ref={inputRef}
            id="signin-code"
            className="field code-field mono"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            placeholder="123456"
            autoFocus
            required
            aria-invalid={Boolean(error) || undefined}
            aria-describedby="signin-code-note"
            value={code}
            onChange={(e) => onChange(e.target.value)}
            onPaste={onPaste}
          />
        </div>
        <div className="solo-actions">
          <button className="btn btn-primary" type="submit" disabled={busy || code.length !== 6}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <button className="btn" type="button" onClick={() => void resend()} disabled={wait > 0}>
            {wait > 0 ? (
              <>
                Send a new code <span className="tnum muted">{wait}s</span>
              </>
            ) : (
              'Send a new code'
            )}
          </button>
        </div>
        <p id="signin-code-note" className={`form-note ${error ? 'bad' : note ? 'ok' : ''}`} role={error ? 'alert' : 'status'}>
          {error || note}
        </p>
      </form>
    </Solo>
  )
}

type Failure = 'expired' | 'failed'

const FAILURE: Record<Failure, { title: string; body: string }> = {
  expired: { title: 'Sign-in link expired or already used', body: 'Send yourself a new code.' },
  failed: { title: 'Could not sign you in', body: 'Check your connection and try again.' },
}

function MagicLink({ token, next }: { token: string; next: string }) {
  const navigate = useNavigate()
  const [failure, setFailure] = useState<Failure | null>(null)
  const once = useRef(false)

  const verify = useCallback(() => {
    setFailure(null)
    api
      .verifyToken(token)
      .then(() => {
        rememberSignedIn(true)
        signedIn('link')
        navigate(next, { replace: true })
      })
      .catch((err) => setFailure(err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 429 ? 'expired' : 'failed'))
  }, [token, next, navigate])

  useEffect(() => {
    if (once.current) return
    once.current = true
    verify()
  }, [verify])

  const fresh = `/signin${nextQuery(next)}`
  return (
    <Solo>
      {failure ? (
        <>
          <h1 className="solo-title">{FAILURE[failure].title}</h1>
          <p className="solo-body">{FAILURE[failure].body}</p>
          <div className="solo-actions">
            {failure === 'failed' ? (
              <>
                <button className="btn btn-primary" onClick={verify}>
                  Retry
                </button>
                <Link className="btn" to={fresh}>
                  Send a new code
                </Link>
              </>
            ) : (
              <Link className="btn btn-primary" to={fresh}>
                Send a new code
              </Link>
            )}
          </div>
        </>
      ) : (
        <p className="solo-body" role="status">
          Signing you in…
        </p>
      )}
    </Solo>
  )
}
