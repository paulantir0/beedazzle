import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api, ApiError, type DeviceRequest, type Me } from '../api'
import { Ago, Until } from '../components/Ago'
import { PixelLoader } from '../components/Loader'
import { Clawd } from '../components/Clawd'
import { Solo } from '../components/Solo'
import { setTitle } from '../lib/title'

/** Signed out: sign in first, then come back to this exact page. */
export function useSignedIn(): { me: Me | null; error: string; retry: () => void } {
  const navigate = useNavigate()
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let alive = true
    setError('')
    api
      .me()
      .then((m) => alive && setMe(m))
      .catch((e) => {
        if (!alive) return
        if (e instanceof ApiError && e.status === 401) {
          navigate(`/signin?next=${encodeURIComponent(window.location.pathname + window.location.search)}`, { replace: true })
        } else setError(e instanceof Error ? e.message : 'Could not reach TamperAgent.')
      })
    return () => {
      alive = false
    }
  }, [navigate, attempt])
  return { me, error, retry: () => setAttempt((n) => n + 1) }
}

/** "abcd efgh" or "ABCDEFGH" → "ABCD-EFGH". */
function normalizeCode(raw: string): string {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : raw.trim().toUpperCase()
}

type State = { kind: 'loading' } | { kind: 'ask'; req: DeviceRequest } | { kind: 'gone'; message: string } | { kind: 'error'; message: string } | { kind: 'approved'; name: string } | { kind: 'denied' }

export function LinkBrowser() {
  const [params, setParams] = useSearchParams()
  const raw = params.get('code') ?? ''
  const code = raw ? normalizeCode(raw) : ''
  const { me, error: meError, retry } = useSignedIn()
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null)
  const [actionError, setActionError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => setTitle('Link a browser'), [])

  useEffect(() => {
    if (!me || !code) return
    let alive = true
    setState({ kind: 'loading' })
    api
      .device(code)
      .then((req) => alive && setState({ kind: 'ask', req }))
      .catch((e) => {
        if (!alive) return
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) setState({ kind: 'gone', message: e.message })
        else setState({ kind: 'error', message: e instanceof Error ? e.message : 'Could not load the request.' })
      })
    return () => {
      alive = false
    }
  }, [me, code, attempt])

  const act = async (what: 'approve' | 'deny', req: DeviceRequest) => {
    setBusy(what)
    setActionError('')
    try {
      if (what === 'approve') {
        await api.approveDevice(req.user_code)
        setState({ kind: 'approved', name: req.browser_name })
      } else {
        await api.denyDevice(req.user_code)
        setState({ kind: 'denied' })
      }
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) setState({ kind: 'gone', message: e.message })
      else setActionError(e instanceof Error ? e.message : 'That did not go through. Try again.')
    } finally {
      setBusy(null)
    }
  }

  if (meError) {
    return (
      <Solo>
        <h1 className="solo-title">Could not reach TamperAgent</h1>
        <p className="solo-body">{meError}</p>
        <div className="solo-actions">
          <button className="btn btn-primary" onClick={retry}>
            Retry
          </button>
        </div>
      </Solo>
    )
  }
  if (!me) return <Waiting />

  const foot = (
    <>
      Signed in as <span className="solo-email">{me.user.email}</span>
    </>
  )

  if (!code) return <CodeForm foot={foot} onCode={(c) => setParams({ code: normalizeCode(c) })} />

  if (state.kind === 'loading') return <Waiting />

  if (state.kind === 'approved') {
    return (
      <Solo foot={foot}>
        <Clawd sheet="captain" anim="cheer" size={64} className="solo-clawd" />
        <h1 className="solo-title">Browser linked</h1>
        <p className="solo-body">
          <strong>{state.name}</strong> is connected to your account. Next, turn on Allow User Scripts and connect your agent: setup walks you through both.
        </p>
        <div className="solo-actions">
          <Link className="btn btn-primary" to="/dashboard/setup">
            Continue setup
          </Link>
        </div>
      </Solo>
    )
  }

  if (state.kind === 'denied') {
    return (
      <Solo foot={foot}>
        <h1 className="solo-title">Link request denied</h1>
        <p className="solo-body">That browser was not linked. If you didn't start this yourself, nothing else is needed: the code can't be used again.</p>
        <div className="solo-actions">
          <Link className="btn" to="/dashboard/activity">
            See activity
          </Link>
        </div>
      </Solo>
    )
  }

  if (state.kind === 'gone' || state.kind === 'error') {
    return (
      <Solo foot={foot}>
        <h1 className="solo-title">{state.kind === 'gone' ? 'This link code has expired or was already used' : 'Could not load this request'}</h1>
        <p className="solo-body">
          {state.kind === 'gone' ? (
            <>
              Codes last 15 minutes and work once. Open the extension and choose <strong>Link this browser</strong> again.
            </>
          ) : (
            state.message
          )}
        </p>
        <div className="solo-actions">
          {state.kind === 'error' ? (
            <button className="btn btn-primary" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
          ) : null}
          <button className="btn" onClick={() => setParams({})}>
            Enter a code
          </button>
        </div>
      </Solo>
    )
  }

  const { req } = state
  return (
    <Solo foot={foot}>
      <h1 className="solo-title">Link this browser?</h1>
      <p className="solo-body">Approve only if you just chose Link this browser in the TamperAgent extension and it shows this code.</p>
      <p className="link-code mono" aria-label={`Code ${req.user_code.split('').join(' ')}`}>
        {req.user_code}
      </p>
      <dl className="facts">
        <div>
          <dt>Browser</dt>
          <dd>{req.browser_name}</dd>
        </div>
        <div>
          <dt>IP</dt>
          <dd className="mono">{req.ip}</dd>
        </div>
        <div>
          <dt>Requested</dt>
          <dd>
            <Ago ts={req.created_at} />
          </dd>
        </div>
        <div>
          <dt>Expires</dt>
          <dd>
            <Until ts={req.expires_at} />
          </dd>
        </div>
      </dl>
      <p className="solo-meta">Once linked, agents you connect can read and act on pages in that browser.</p>
      <div className="solo-actions">
        <button className="btn btn-primary" onClick={() => void act('approve', req)} disabled={Boolean(busy)}>
          {busy === 'approve' ? 'Linking…' : 'Approve'}
        </button>
        <button className="btn" onClick={() => void act('deny', req)} disabled={Boolean(busy)}>
          {busy === 'deny' ? 'Denying…' : 'Deny'}
        </button>
      </div>
      {actionError ? (
        <p className="error-text" role="alert">
          {actionError}
        </p>
      ) : null}
    </Solo>
  )
}

function Waiting() {
  return (
    <Solo>
      <PixelLoader label="Loading" />
    </Solo>
  )
}

function CodeForm({ onCode, foot }: { onCode: (code: string) => void; foot: ReactNode }) {
  const [value, setValue] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (value.trim()) onCode(value)
  }
  return (
    <Solo foot={foot}>
      <h1 className="solo-title">Link a browser</h1>
      <p className="solo-body">Enter the code shown in the TamperAgent extension's side panel.</p>
      <form className="solo-form" onSubmit={submit}>
        <div className="field-group">
          <label className="label" htmlFor="link-code">
            Code
          </label>
          <input
            id="link-code"
            className="field mono code-field"
            placeholder="ABCD-EFGH"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            autoFocus
            required
            value={value}
            onChange={(e) => setValue(e.target.value.toUpperCase())}
          />
        </div>
        <div className="solo-actions">
          <button className="btn btn-primary" type="submit">
            Continue
          </button>
        </div>
      </form>
    </Solo>
  )
}
