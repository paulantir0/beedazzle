// The owner's "New version": edit the newest files in the browser, describe the change, publish.
// Publishing names the version it started from; if the mod moved on meanwhile (another tab, the app),
// the server says so (409) and the page reloads the mod and keeps your edits.

import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ApiError } from '../../api'
import { hub, type Files } from '../api'
import { useRepo } from './context'
import { checkFiles, EditPreview, FilesEditor } from './Editor'
import { errorText } from './words'

export function NewVersion() {
  const { repo, head, data, handle, slug, base, reload, setRepo, loadVersions } = useRepo()
  const navigate = useNavigate()
  const [files, setFiles] = useState<Files>(() => ({ ...(head.files ?? {}) }))
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  if (!data.viewer.owner) {
    return (
      <div className="rp-empty">
        <p className="rp-empty-title">Only @{repo.handle} can publish versions of this mod.</p>
        <p className="rp-empty-hint">
          {data.viewer.signed_in ? (
            <>
              You can <Link to={`${base}/suggestions/new`}>suggest a change</Link> instead.
            </>
          ) : (
            <>
              <Link to={`/signin?next=${encodeURIComponent(`${base}/suggestions/new`)}`}>Sign in to suggest a change</Link> instead.
            </>
          )}
        </p>
      </div>
    )
  }

  const problem = checkFiles(repo.kind, files)

  const publish = async () => {
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const r = await hub.newVersion(handle, slug, { files, message: message.trim(), base: head.n })
      setRepo(r.repo)
      await reload()
      void loadVersions(true).catch(() => {})
      navigate(`${base}/history/${r.version.n}`)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.code === 'stale_base') {
        await reload()
        setNotice(
          'This mod got a newer version while you were editing (from another tab or the BeeDazzle app). The page now compares your edits with it: check the changes below, then publish again.',
        )
      } else {
        setError(errorText(e))
      }
      setBusy(false)
    }
  }

  return (
    <form
      className="rp-form"
      onSubmit={(e) => {
        e.preventDefault()
        void publish()
      }}
    >
      <div className="rp-section-bar">
        <h2 className="rp-h2">New version</h2>
      </div>
      <p className="rp-section-hint">
        Starts from version {head.n}. Publishing makes version {head.n + 1}: everyone who installed it is offered the update, and version {head.n} stays in the
        history.
      </p>

      {notice ? (
        <div className="rp-banner rp-banner-warn" role="alert">
          <div>
            <p>{notice}</p>
          </div>
        </div>
      ) : null}

      <FilesEditor kind={repo.kind} files={files} onChange={setFiles} label="Files of the new version" />
      {problem ? (
        <p className="error-text" role="alert">
          {problem}
        </p>
      ) : null}
      <EditPreview base={head.files ?? {}} files={files} title={`What changes since version ${head.n}`} />

      <div className="rp-field">
        <label className="label" htmlFor="rp-version-msg">
          What changed, in a line
        </label>
        <input
          id="rp-version-msg"
          className="field"
          maxLength={200}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Hide the Shorts tab on phones too"
        />
        <p className="help-text">People see this in the history and in the update. Left empty, it’s “Version {head.n + 1}”.</p>
      </div>

      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      <div className="rp-form-actions">
        <button type="submit" className="hub-cta" disabled={busy}>
          {busy ? 'Publishing…' : `Publish version ${head.n + 1}`}
        </button>
        <Link className="btn" to={base}>
          Cancel
        </Link>
      </div>
    </form>
  )
}
