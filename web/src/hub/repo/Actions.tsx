// The small actions beside Install: star, remix (a private copy of your own) and report.

import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { hub } from '../api'
import { Num, repoPath } from '../RepoCard'
import { useRepo } from './context'
import { Dialog } from './Dialog'
import { HubIcon } from './icons'
import { errorText, signInHref } from './words'

export function StarButton() {
  const { repo, data, handle, slug, setRepo } = useRepo()
  const [starred, setStarred] = useState(data.viewer.starred)
  const [stars, setStars] = useState(repo.stars)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!data.viewer.signed_in) {
    return (
      <Link className="btn btn-sm rp-star" to={signInHref()} title="Sign in to star this mod">
        <HubIcon name="star" size={14} />
        Star
        <span className="rp-star-count">
          <Num n={stars} />
        </span>
      </Link>
    )
  }

  const toggle = async () => {
    const on = !starred
    setBusy(true)
    setError('')
    setStarred(on)
    setStars((n) => n + (on ? 1 : -1))
    try {
      const r = await hub.star(handle, slug, on)
      setStarred(r.starred)
      setStars(r.stars)
      setRepo({ ...repo, stars: r.stars })
    } catch (e) {
      setStarred(!on)
      setStars((n) => n - (on ? 1 : -1))
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className={`btn btn-sm rp-star ${starred ? 'on' : ''}`}
        aria-pressed={starred}
        disabled={busy || !!repo.removed}
        onClick={toggle}
        title={starred ? 'Remove your star' : 'Star this mod'}
      >
        <HubIcon name="star" size={14} filled={starred} />
        {starred ? 'Starred' : 'Star'}
        <span className="rp-star-count">
          <Num n={stars} />
        </span>
      </button>
      {error ? (
        <span className="rp-inline-error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  )
}

export function RemixButton() {
  const { repo, data, handle, slug } = useRepo()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (data.viewer.owner || repo.removed) return null

  if (!data.viewer.signed_in) {
    return (
      <Link className="btn btn-sm" to={signInHref()} title="Sign in to make your own copy">
        <HubIcon name="fork" size={14} />
        Remix
      </Link>
    )
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy}
        title="Make your own private copy to change"
        onClick={async () => {
          setBusy(true)
          setError('')
          try {
            const r = await hub.remix(handle, slug)
            navigate(repoPath(r.repo), { state: { remixed: true } })
          } catch (e) {
            setError(errorText(e))
            setBusy(false)
          }
        }}
      >
        <HubIcon name="fork" size={14} />
        {busy ? 'Copying…' : 'Remix'}
      </button>
      {error ? (
        <span className="rp-inline-error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  )
}

const REASONS = ['Harmful or malicious code', 'Steals data', 'Spam', 'Copied without credit', 'Something else'] as const

export function ReportButton() {
  const { data } = useRepo()
  const [open, setOpen] = useState(false)
  if (data.viewer.owner) return null
  if (!data.viewer.signed_in) {
    return (
      <Link className="rp-report" to={signInHref()} title="Sign in to report this mod">
        <HubIcon name="flag" size={13} />
        Report this mod
      </Link>
    )
  }
  return (
    <>
      <button type="button" className="rp-report" onClick={() => setOpen(true)}>
        <HubIcon name="flag" size={13} />
        Report this mod
      </button>
      {open ? <ReportDialog onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function ReportDialog({ onClose }: { onClose: () => void }) {
  const { repo, handle, slug } = useRepo()
  const [reason, setReason] = useState<string>('')
  const [details, setDetails] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const [error, setError] = useState('')

  const send = async () => {
    if (!reason) {
      setError('Pick what is wrong first.')
      return
    }
    setState('busy')
    setError('')
    try {
      await hub.report(handle, slug, reason, details.trim())
      setState('done')
    } catch (e) {
      setError(errorText(e))
      setState('idle')
    }
  }

  if (state === 'done') {
    return (
      <Dialog
        title="Thanks"
        onClose={onClose}
        footer={
          <button type="button" className="hub-cta" onClick={onClose} data-autofocus>
            Done
          </button>
        }
      >
        <p className="rp-dialog-text">Thanks. BeeDazzle will look at it.</p>
      </Dialog>
    )
  }

  return (
    <Dialog
      title={`Report ${repo.name}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="hub-cta" disabled={state === 'busy'} onClick={send}>
            {state === 'busy' ? 'Sending…' : 'Send report'}
          </button>
        </>
      }
    >
      <form
        className="rp-report-form"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <fieldset className="rp-reasons">
          <legend className="label">What’s wrong with it?</legend>
          {REASONS.map((r) => (
            <label key={r} className={`rp-reason ${reason === r ? 'on' : ''}`}>
              <input type="radio" name="reason" value={r} checked={reason === r} onChange={() => setReason(r)} />
              {r}
            </label>
          ))}
        </fieldset>
        <label className="label" htmlFor="rp-report-details">
          Anything else BeeDazzle should know? <span className="muted">(optional)</span>
        </label>
        <textarea
          id="rp-report-details"
          className="textarea"
          rows={4}
          maxLength={2000}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          placeholder="Which file or line, and what it does."
        />
        <p className="help-text">Only BeeDazzle sees reports.</p>
        {error ? (
          <p className="error-text" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  )
}
