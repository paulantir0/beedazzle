import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, ApiError, type OAuthRequest } from '../api'
import { Icon } from '../components/Icon'
import { PixelLoader } from '../components/Loader'
import { Solo } from '../components/Solo'
import { track } from '../lib/analytics'
import { SCOPE_TEXT } from '../lib/labels'
import { setTitle } from '../lib/title'
import { useSignedIn } from './LinkBrowser'

/** Only follow http(s) redirects (absolute, or relative to this site). */
function safeRedirect(raw: string): string | null {
  try {
    const url = new URL(raw, window.location.href)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null
  } catch {
    return null
  }
}

type State = { kind: 'loading' } | { kind: 'ask'; req: OAuthRequest } | { kind: 'gone'; message: string } | { kind: 'error'; message: string } | { kind: 'leaving'; host: string; allowed: boolean }

export function Consent() {
  const [params] = useSearchParams()
  const id = params.get('request') ?? ''
  const { me, error: meError, retry } = useSignedIn()
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [busy, setBusy] = useState<'allow' | 'deny' | null>(null)
  const [actionError, setActionError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => setTitle('Connect an agent'), [])

  useEffect(() => {
    if (!me) return
    if (!id) {
      setState({ kind: 'gone', message: 'This page needs a request from the agent you are connecting.' })
      return
    }
    let alive = true
    setState({ kind: 'loading' })
    api
      .oauthRequest(id)
      .then((req) => alive && setState({ kind: 'ask', req }))
      .catch((e) => {
        if (!alive) return
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) setState({ kind: 'gone', message: e.message })
        else setState({ kind: 'error', message: e instanceof Error ? e.message : 'Could not load the request.' })
      })
    return () => {
      alive = false
    }
  }, [me, id, attempt])

  const decide = async (allow: boolean, req: OAuthRequest) => {
    setBusy(allow ? 'allow' : 'deny')
    setActionError('')
    try {
      const { redirect } = allow ? await api.approveOAuth(req.id) : await api.denyOAuth(req.id)
      const target = safeRedirect(redirect)
      if (!target) throw new Error('The agent sent an address BeeDazzle will not open.')
      track(allow ? 'connector_approved' : 'connector_denied', { scope_count: req.scopes.length })
      setState({ kind: 'leaving', host: req.client.redirect_host, allowed: allow })
      window.location.assign(target)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'That did not go through. Try again.')
      setBusy(null)
    }
  }

  if (meError) {
    return (
      <Solo>
        <h1 className="solo-title">Could not reach BeeDazzle</h1>
        <p className="solo-body">{meError}</p>
        <div className="solo-actions">
          <button className="btn btn-primary" onClick={retry}>
            Retry
          </button>
        </div>
      </Solo>
    )
  }
  if (!me || state.kind === 'loading') {
    return (
      <Solo>
        <PixelLoader label="Loading" />
      </Solo>
    )
  }

  const foot = (
    <>
      Signed in as <span className="solo-email">{me.user.email}</span>
    </>
  )

  if (state.kind === 'leaving') {
    return (
      <Solo foot={foot}>
        <h1 className="solo-title">{state.allowed ? 'Connected' : 'Request denied'}</h1>
        <p className="solo-body" role="status">
          Taking you back to <span className="mono">{state.host}</span>…
        </p>
      </Solo>
    )
  }

  if (state.kind === 'gone' || state.kind === 'error') {
    return (
      <Solo foot={foot}>
        <h1 className="solo-title">{state.kind === 'gone' ? 'This request has expired' : 'Could not load this request'}</h1>
        <p className="solo-body">{state.kind === 'gone' ? 'Go back to the agent you were connecting and add BeeDazzle again.' : state.message}</p>
        <div className="solo-actions">
          {state.kind === 'error' ? (
            <button className="btn btn-primary" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
          ) : (
            <Link className="btn" to="/dashboard/connect">
              Connect instructions
            </Link>
          )}
        </div>
      </Solo>
    )
  }

  const { req } = state
  return (
    <Solo foot={foot}>
      <h1 className="solo-title">Allow {req.client.name} to use BeeDazzle?</h1>
      <p className="solo-body">
        {req.client.name} will act as an agent in the browsers linked to your account. It will be able to:
      </p>
      <ul className="consent-scopes">
        {req.scopes.map((s) => (
          <li key={s}>
            <Icon name="check" size={14} />
            <span>{SCOPE_TEXT[s]?.text ?? s}</span>
          </li>
        ))}
      </ul>
      <dl className="facts">
        <div>
          <dt>Returns to</dt>
          <dd className="mono">{req.client.redirect_host}</dd>
        </div>
        <div>
          <dt>Client</dt>
          <dd className="mono">{req.client.id}</dd>
        </div>
      </dl>
      <p className="solo-meta">Disconnect it any time in Security.</p>
      <div className="solo-actions">
        <button className="btn btn-primary" onClick={() => void decide(true, req)} disabled={Boolean(busy)}>
          {busy === 'allow' ? 'Allowing…' : 'Allow'}
        </button>
        <button className="btn" onClick={() => void decide(false, req)} disabled={Boolean(busy)}>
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
