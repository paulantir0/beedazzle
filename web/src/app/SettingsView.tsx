import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, type Settings } from '../api'
import { fullDate, shortDate } from '../lib/time'
import { useShell } from './context'
import { ViewHeader } from './ViewHeader'

const ALERTS: { key: keyof Settings; label: string; help: string }[] = [
  { key: 'alert_new_ip', label: 'Email me when a new IP uses my account', help: 'The first sign-in, agent call or browser connection from an address you have not marked as known.' },
  { key: 'alert_new_browser', label: 'Email me when a browser is linked', help: 'Each time a Chrome profile is linked to this account.' },
]

export function SettingsView() {
  const { me, setSettings, signOut } = useShell()
  const [saving, setSaving] = useState<keyof Settings | null>(null)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [signingOut, setSigningOut] = useState(false)

  const update = async (key: keyof Settings, value: boolean) => {
    setSaving(key)
    setNote(null)
    try {
      const res = await api.updateSettings({ [key]: value })
      setSettings(res.settings)
      setNote({ ok: true, text: 'Saved.' })
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'Could not save. Try again.' })
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="view">
      <ViewHeader title="Settings" />
      <div className="page">
        <section aria-labelledby="alerts-title" className="connect-step">
          <div className="section-head">
            <h2 id="alerts-title" className="section-title">
              Email alerts
            </h2>
            <p className="section-lede">
              Sent to <span className="solo-email">{me.user.email}</span>.
            </p>
          </div>
          <div className="scopes">
            {ALERTS.map((a) => (
              <label key={a.key} className="check-row">
                <input type="checkbox" checked={me.settings[a.key]} disabled={saving === a.key} onChange={(e) => void update(a.key, e.target.checked)} />
                <span className="check-text">
                  <span className="check-label">{a.label}</span>
                  <span className="check-help">{a.help}</span>
                </span>
              </label>
            ))}
          </div>
          <p className={`form-note ${note ? (note.ok ? 'ok' : 'bad') : ''}`} role="status" aria-live="polite">
            {note?.text ?? ''}
          </p>
        </section>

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

function DeleteAccount({ email }: { email: string }) {
  const navigate = useNavigate()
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
            Deletes your account, linked browsers, agent tokens, connectors, synced mods and activity log from our servers, and disconnects every browser. Mods saved in
            Chrome stay there until you remove the extension. See the <Link to="/privacy">privacy policy</Link>.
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
