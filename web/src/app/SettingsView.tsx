import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '../api'
import { analyticsSignedOut } from '../lib/analytics'
import { useBillingAvailable } from '../lib/billing'
import { rememberSignedIn } from '../lib/session'
import { fullDate, shortDate } from '../lib/time'
import { PublicProfileCard } from '../hub/PublicProfileCard'
import { useShell } from './context'
import { TLink } from './motion'
import { ViewHeader } from './ViewHeader'

export function SettingsView() {
  const { me, signOut } = useShell()
  const [signingOut, setSigningOut] = useState(false)

  return (
    <div className="view">
      <ViewHeader title="Settings" />
      <div className="page">
        <PublicProfileCard />
        <AnalyticsSetting />

        <section aria-labelledby="account-title" className="connect-step">
          <h2 id="account-title" className="section-title">
            Account
          </h2>
          <dl className="facts">
            <div>
              <dt>Email</dt>
              <dd>{me.user.email}</dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd title={fullDate(me.user.created_at)}>{shortDate(me.user.created_at)}</dd>
            </div>
          </dl>
          <p className="section-lede settings-moved">
            Email alerts and the IP addresses your account was used from are in <TLink to="/dashboard/security#alerts">Security</TLink>.
          </p>
          <div className="form-actions">
            <button
              className="btn btn-sm"
              disabled={signingOut}
              onClick={() => {
                setSigningOut(true)
                void signOut()
              }}
            >
              {signingOut ? 'Signing out…' : 'Sign out'}
            </button>
          </div>
        </section>

        <DeleteAccount email={me.user.email} />
      </div>
    </div>
  )
}

/** "Share usage analytics": PostHog on this website and our server's usage counts, for this account. */
function AnalyticsSetting() {
  const { me, setSettings } = useShell()
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const on = me.settings.share_analytics !== false

  const update = async (value: boolean) => {
    setSaving(true)
    setNote(null)
    try {
      const res = await api.updateSettings({ share_analytics: value })
      setSettings(res.settings)
      setNote({ ok: true, text: value ? 'Saved. Thank you!' : 'Saved. Nothing more is sent.' })
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'Could not save. Try again.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-labelledby="analytics-title" className="connect-step">
      <div className="section-head">
        <h2 id="analytics-title" className="section-title">
          Usage analytics
        </h2>
        <p className="section-lede">Shows us which parts of BeeDazzle people use and where they get stuck, so we know what to fix first.</p>
      </div>
      <div className="scopes">
        <label className="check-row">
          <input type="checkbox" checked={on} disabled={saving} onChange={(e) => void update(e.target.checked)} />
          <span className="check-text">
            <span className="check-label">Share usage analytics</span>
            <span className="check-help">
              Pages you open and buttons you click on beedazzle.app, a screen recording of them with everything you type hidden, and counts such as sign-ins
              and agent tool calls. Never the pages you change, your prompts, keys or what agents read. We use PostHog for this. See the{' '}
              <Link to="/privacy">privacy policy</Link>.
            </span>
          </span>
        </label>
      </div>
      <p className={`form-note ${note ? (note.ok ? 'ok' : 'bad') : ''}`} role="status" aria-live="polite">
        {note?.text ?? ''}
      </p>
    </section>
  )
}

function DeleteAccount({ email }: { email: string }) {
  const navigate = useNavigate()
  const billing = useBillingAvailable()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const matches = typed.trim().toLowerCase() === email.toLowerCase()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!matches) return
    setBusy(true)
    setError('')
    try {
      await api.deleteAccount(typed)
      rememberSignedIn(false)
      analyticsSignedOut()
      navigate('/', { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the account. Try again.')
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="delete-title" className="connect-step">
      <h2 id="delete-title" className="section-title">
        Delete account
      </h2>
      <div className="danger-row">
        <div className="danger-text">
          <p className="section-lede">
            Deletes your account, linked browsers, agent tokens, connectors, synced changes, BeeDazzle AI chats and activity log from our servers. Changes saved in Chrome stay until you
            remove the extension.{billing ? ' It also cancels your plan at once, and your prepaid credits are lost.' : null} See the <Link to="/privacy">privacy policy</Link>.
          </p>
        </div>
        {open ? null : (
          <div className="danger-action">
            <button className="btn btn-sm btn-danger" onClick={() => setOpen(true)}>
              Delete account…
            </button>
          </div>
        )}
      </div>
      {open ? (
        <form className="solo-form" onSubmit={(e) => void submit(e)}>
          <div className="field-group">
            <label className="label" htmlFor="delete-confirm">
              Type <span className="solo-email">{email}</span> to confirm
            </label>
            <input
              id="delete-confirm"
              className="field"
              type="email"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          <div className="form-actions">
            <button className="btn btn-sm btn-danger-solid" type="submit" disabled={!matches || busy}>
              {busy ? 'Deleting…' : 'Delete my account'}
            </button>
            <button
              className="btn btn-sm btn-ghost"
              type="button"
              onClick={() => {
                setOpen(false)
                setTyped('')
                setError('')
              }}
            >
              Cancel
            </button>
          </div>
          {error ? (
            <p className="form-note bad" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}
    </section>
  )
}
