import { useState } from 'react'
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
      </div>
    </div>
  )
}
