// The owner's Settings: name, description and license; a screenshot (made smaller in the browser);
// who can see the mod; and deleting it.

import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Icon } from '../../components/Icon'
import { hub, LICENSES } from '../api'
import { userPath } from '../RepoCard'
import { useRepo } from './context'
import { MarkdownField } from './Editor'
import { HubIcon } from './icons'
import { errorText } from './words'

/** The server takes up to 512 KB of image; stay a little under. */
const SHOT_BYTES = 480 * 1024
const SHOT_MAX = 1600

const dataUrlBytes = (url: string) => Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4)

/** A picked image as a WebP (or JPEG) data: URL no wider than 1600 px and under the size limit. */
async function shrinkImage(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type)) throw new Error('Pick a PNG, JPEG or WebP image.')
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    let scale = Math.min(1, SHOT_MAX / Math.max(img.naturalWidth, img.naturalHeight))
    for (let attempt = 0; attempt < 6; attempt++) {
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('This browser could not read the image.')
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      for (const q of [0.88, 0.8, 0.7, 0.6]) {
        let out = canvas.toDataURL('image/webp', q)
        // Browsers without WebP encoding hand back PNG: use JPEG then.
        if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', q)
        if (dataUrlBytes(out) <= SHOT_BYTES) return out
      }
      scale *= 0.75
    }
    throw new Error('This image stays too big even made smaller. Try a smaller one.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function RepoSettings() {
  const { repo, data } = useRepo()
  if (!data.viewer.owner) {
    return (
      <div className="rp-empty">
        <p className="rp-empty-title">Only @{repo.handle} can change this mod’s settings.</p>
      </div>
    )
  }
  return (
    <div className="rp-settings">
      <DetailsForm />
      <ScreenshotSection />
      <VisibilitySection />
      <DeleteSection />
    </div>
  )
}

function DetailsForm() {
  const { repo, handle, slug, setRepo } = useRepo()
  const [name, setName] = useState(repo.name)
  const [description, setDescription] = useState(repo.description ?? '')
  const [license, setLicense] = useState(repo.license)
  const [state, setState] = useState<'idle' | 'busy' | 'saved'>('idle')
  const [error, setError] = useState('')
  const dirty = name !== repo.name || description !== (repo.description ?? '') || license !== repo.license

  return (
    <form
      className="rp-set-card"
      aria-labelledby="rp-set-details"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!name.trim()) {
          setError('Give the mod a name.')
          return
        }
        setState('busy')
        setError('')
        try {
          const r = await hub.edit(handle, slug, { name: name.trim(), description, license })
          setRepo({ ...r.repo, description: r.repo.description ?? description })
          setState('saved')
        } catch (err) {
          setError(errorText(err))
          setState('idle')
        }
      }}
    >
      <h2 id="rp-set-details" className="rp-h3">
        About this mod
      </h2>
      <div className="rp-field">
        <label className="label" htmlFor="rp-set-name">
          Name
        </label>
        <input
          id="rp-set-name"
          className="field"
          maxLength={80}
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setState('idle')
          }}
        />
        <p className="help-text">Its address stays /mods/{repo.handle}/{repo.slug}.</p>
      </div>
      <MarkdownField
        label="Description"
        value={description}
        onChange={(v) => {
          setDescription(v)
          setState('idle')
        }}
        rows={8}
        maxLength={20000}
        hint="Shown on the Code tab. The first lines are the summary on cards. Markdown works."
      />
      <div className="rp-field">
        <label className="label" htmlFor="rp-set-license">
          License
        </label>
        <span className="rp-select">
        <select
          id="rp-set-license"
          className="select rp-select-short"
          value={license}
          onChange={(e) => {
            setLicense(e.target.value)
            setState('idle')
          }}
        >
          {LICENSES.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
        <Icon name="chevronDown" size={14} />
        </span>
        <p className="help-text">What others may do with your code. MIT lets anyone use and change it, as long as they keep your name.</p>
      </div>
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      <div className="rp-form-actions">
        <button type="submit" className="hub-cta" disabled={state === 'busy' || !dirty}>
          {state === 'busy' ? 'Saving…' : 'Save'}
        </button>
        {state === 'saved' && !dirty ? (
          <span className="rp-saved" role="status">
            Saved.
          </span>
        ) : null}
      </div>
    </form>
  )
}

function ScreenshotSection() {
  const { repo, handle, slug, setRepo } = useRepo()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  const save = async (shot: string | null) => {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const r = await hub.edit(handle, slug, { screenshot: shot })
      setRepo({ ...r.repo, description: r.repo.description ?? repo.description })
      setStatus(shot ? 'Screenshot saved.' : 'Screenshot removed.')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rp-set-card" aria-labelledby="rp-set-shot">
      <h2 id="rp-set-shot" className="rp-h3">
        Screenshot
      </h2>
      <p className="rp-set-text">A picture of the page with your mod on. It’s the first thing people see on its card.</p>
      <div className="rp-shot-edit">
        <div className="rp-shot-frame">
          {repo.screenshot ? (
            <img src={repo.screenshot} alt="The current screenshot" />
          ) : (
            <span className="rp-shot-none">
              <HubIcon name="image" size={22} />
              No screenshot
            </span>
          )}
        </div>
        <div className="rp-shot-actions">
          <label className={`btn ${busy ? 'is-busy' : ''}`}>
            <HubIcon name="image" size={14} />
            {repo.screenshot ? 'Choose another image' : 'Choose an image'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="visually-hidden"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                setError('')
                try {
                  setBusy(true)
                  const shot = await shrinkImage(file)
                  await save(shot)
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'This image could not be used.')
                  setBusy(false)
                }
              }}
            />
          </label>
          {repo.screenshot ? (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => save(null)}>
              Remove
            </button>
          ) : null}
          <p className="help-text">PNG, JPEG or WebP. Big images are made smaller here, before they’re sent.</p>
          {busy ? <p className="help-text">Saving…</p> : null}
          {status ? (
            <p className="rp-saved" role="status">
              {status}
            </p>
          ) : null}
          {error ? (
            <p className="error-text" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  )
}

function VisibilitySection() {
  const { repo, handle, slug, setRepo } = useRepo()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isPublic = repo.visibility === 'public'

  const flip = async () => {
    setBusy(true)
    setError('')
    try {
      const r = await hub.edit(handle, slug, { visibility: isPublic ? 'private' : 'public' })
      setRepo({ ...r.repo, description: r.repo.description ?? repo.description })
      setAsking(false)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rp-set-card" aria-labelledby="rp-set-vis">
      <h2 id="rp-set-vis" className="rp-h3">
        Who can see it
      </h2>
      <p className="rp-set-state">
        {isPublic ? (
          <>
            <b>Public.</b> Anyone can find it in Mods, read its code, install it, remix it and suggest changes.
          </>
        ) : (
          <>
            <b>Private.</b> Only you can see it. Its link shows “No mod here” to everyone else, and it isn’t in Mods.
          </>
        )}
      </p>
      {asking ? (
        <div className="rp-confirm" role="group" aria-label="Confirm">
          <p>
            {isPublic
              ? 'Make it private? It leaves Mods and its link stops working for everyone else.'
              : 'Make it public? Anyone will be able to find it, read its code and install it.'}
          </p>
          <div className="rp-form-actions">
            <button type="button" className="hub-cta" disabled={busy} onClick={flip}>
              {busy ? 'Saving…' : isPublic ? 'Make private' : 'Make public'}
            </button>
            <button type="button" className="btn" onClick={() => setAsking(false)} autoFocus>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn" onClick={() => setAsking(true)} disabled={!!repo.removed && !isPublic}>
          {isPublic ? 'Make private' : 'Make public'}
        </button>
      )}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}

function DeleteSection() {
  const { repo, handle, slug } = useRepo()
  const navigate = useNavigate()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const matches = typed.trim().toLowerCase() === repo.slug

  return (
    <section className="rp-set-card rp-set-danger" aria-labelledby="rp-set-del">
      <h2 id="rp-set-del" className="rp-h3">
        Delete this mod
      </h2>
      <p className="rp-set-text">Its page, code, history and suggestions are deleted for good. This can’t be undone.</p>
      <form
        className="rp-delete"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!matches) return
          setBusy(true)
          setError('')
          try {
            await hub.remove(handle, slug, typed.trim())
            navigate(userPath(repo.handle), { replace: true })
          } catch (err) {
            setError(errorText(err))
            setBusy(false)
          }
        }}
      >
        <label className="label" htmlFor="rp-del-confirm">
          Type <b className="mono">{repo.slug}</b> to confirm
        </label>
        <div className="rp-delete-row">
          <input
            id="rp-del-confirm"
            className="field mono"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
          />
          <button type="submit" className="btn btn-danger-solid" disabled={!matches || busy}>
            <HubIcon name="trash" size={14} />
            {busy ? 'Deleting…' : 'Delete'}
          </button>
        </div>
        {error ? (
          <p className="error-text" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </section>
  )
}
