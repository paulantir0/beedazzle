// Settings → "Public profile": the name people see on the mods you share and the suggestions you
// make (/u/<handle>). Your email never appears on the hub.

import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { hub } from './api'
import { setHubHandle } from './session'

const HANDLE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/

function problem(handle: string): string {
  if (!handle) return 'Type a name.'
  if (handle.length < 3) return 'Use at least 3 characters.'
  if (handle.length > 32) return 'Use at most 32 characters.'
  if (!HANDLE.test(handle)) return 'Use lowercase letters, numbers and dashes, starting and ending with a letter or number.'
  return ''
}

export function PublicProfileCard() {
  const [handle, setHandle] = useState<string | null>(null)
  const [hasPublic, setHasPublic] = useState(false)
  const [typed, setTyped] = useState('')
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let live = true
    hub
      .me()
      .then((r) => {
        if (!live) return
        setHandle(r.handle)
        setTyped(r.handle)
        setHasPublic(r.mods.some((m) => m.visibility === 'public' && !m.removed))
      })
      .catch((e) => live && setLoadError(e instanceof Error ? e.message : 'Could not load your public name.'))
    return () => {
      live = false
    }
  }, [])

  const want = typed.trim().toLowerCase()
  const bad = problem(want)
  const changed = handle !== null && want !== handle

  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (bad || !changed) return
    setBusy(true)
    setNote(null)
    try {
      const r = await hub.setHandle(want)
      setHandle(r.handle)
      setTyped(r.handle)
      setHubHandle(r.handle)
      setNote({ ok: true, text: 'Saved. Links to your old name stop working.' })
    } catch (err) {
      setNote({ ok: false, text: err instanceof Error ? err.message : 'Could not save. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="public-title" className="connect-step">
      <div className="section-head">
        <h2 id="public-title" className="section-title">
          Public profile
        </h2>
        <p className="section-lede">Your email is never shown. People see this name on mods you share and suggestions you make.</p>
      </div>
      {loadError ? (
        <p className="form-note bad" role="alert">
          {loadError}
        </p>
      ) : (
        <form onSubmit={(e) => void save(e)}>
          <div className="field-group settings-field">
            <label className="label" htmlFor="public-handle">
              Public name
            </label>
            <div className="inline-form">
              <input
                id="public-handle"
                className="field mono"
                value={typed}
                disabled={handle === null}
                placeholder={handle === null ? 'Loading…' : 'your-name'}
                onChange={(e) => {
                  setTyped(e.target.value)
                  setNote(null)
                }}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={32}
                aria-invalid={changed && !!bad}
                aria-describedby="public-handle-note"
              />
              <button className="btn btn-primary" type="submit" disabled={busy || !changed || !!bad}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            </div>
            <p id="public-handle-note" className={`form-note ${note ? (note.ok ? 'ok' : 'bad') : changed && bad ? 'bad' : ''}`} role="status" aria-live="polite">
              {note?.text ?? (changed && bad ? bad : '')}
            </p>
          </div>
        </form>
      )}
      {handle ? (
        <p className="section-lede">
          {hasPublic ? (
            <>
              Your profile: <Link to={`/u/${encodeURIComponent(handle)}`}>beedazzle.app/u/{handle}</Link>
            </>
          ) : (
            <>
              Your profile page appears once you <Link to="/mods/new">share a mod</Link>.
            </>
          )}
        </p>
      ) : null}
    </section>
  )
}
