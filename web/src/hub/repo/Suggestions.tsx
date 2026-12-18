// Suggestions, the hub's pull requests: anyone signed in can propose a change to someone else's mod;
// its owner can accept it (a new version, credited to the person who suggested it) or close it.

import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ApiError } from '../../api'
import { Ago } from '../../components/Ago'
import { hub, type Comment, type Files, type Suggestion } from '../api'
import { Counts, DiffView } from '../CodeView'
import { diffFiles, diffTotals } from '../diff'
import { Markdown } from '../Markdown'
import { userPath } from '../RepoCard'
import { useRepo } from './context'
import { checkFiles, EditPreview, FilesEditor, MarkdownField } from './Editor'
import { HubIcon, type HubIconName } from './icons'
import { errorText, plural, signInHref } from './words'

const STATUS: Record<Suggestion['status'], { label: string; icon: HubIconName }> = {
  open: { label: 'Open', icon: 'open' },
  accepted: { label: 'Accepted', icon: 'accepted' },
  closed: { label: 'Closed', icon: 'closed' },
}

function StatusPill({ s }: { s: Suggestion }) {
  const { label, icon } = STATUS[s.status]
  return (
    <span className={`rp-pill rp-pill-${s.status}`}>
      <HubIcon name={icon} size={13} />
      {s.status === 'accepted' && s.accepted_version ? `Accepted as version ${s.accepted_version}` : label}
    </span>
  )
}

/** The "Suggest a change" button, or why you can't. */
function SuggestAction() {
  const { data, base } = useRepo()
  if (data.repo.removed) return null
  if (!data.viewer.signed_in) {
    return (
      <Link className="btn btn-sm" to={signInHref()}>
        Sign in to suggest a change
      </Link>
    )
  }
  if (data.viewer.owner) {
    return (
      <Link className="btn btn-sm" to={`${base}/edit`}>
        <HubIcon name="pencil" size={14} />
        New version
      </Link>
    )
  }
  return (
    <Link className="hub-cta rp-cta-sm" to={`${base}/suggestions/new`}>
      <HubIcon name="suggestion" size={14} />
      Suggest a change
    </Link>
  )
}

export function SuggestionList() {
  const { handle, slug, base, repo } = useRepo()
  const [params] = useSearchParams()
  const showClosed = params.get('state') === 'closed'
  const [all, setAll] = useState<Suggestion[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    hub.suggestions(handle, slug, 'all').then(
      (list) => live && setAll(list),
      (e) => live && setError(errorText(e, 'The suggestions could not be loaded.')),
    )
    return () => {
      live = false
    }
  }, [handle, slug, repo.head])

  const open = all?.filter((s) => s.status === 'open') ?? []
  const closed = all?.filter((s) => s.status !== 'open') ?? []
  const shown = showClosed ? closed : open

  return (
    <section className="rp-suggestions" aria-labelledby="rp-sugg-h">
      <div className="rp-section-bar">
        <h2 id="rp-sugg-h" className="rp-h2">
          Suggestions
        </h2>
        <span className="cv-spacer" />
        <SuggestAction />
      </div>
      <p className="rp-section-hint rp-sugg-intro">A suggestion is a change someone proposes to this mod. If its owner accepts it, it becomes the next version, with credit.</p>

      <div className="rp-list">
        <div className="rp-list-head">
          <div className="rp-seg" role="tablist" aria-label="Which suggestions">
            <Link to={`${base}/suggestions`} replace role="tab" aria-selected={!showClosed} className="rp-seg-item">
              <HubIcon name="open" size={14} />
              {all ? open.length : '…'} open
            </Link>
            <Link to={`${base}/suggestions?state=closed`} replace role="tab" aria-selected={showClosed} className="rp-seg-item">
              <HubIcon name="accepted" size={14} />
              {all ? closed.length : '…'} closed
            </Link>
          </div>
        </div>
        {error ? (
          <p className="rp-error" role="alert">
            {error}
          </p>
        ) : !all ? (
          <div className="rp-sk rp-sk-rows" aria-busy="true" aria-label="Loading the suggestions" />
        ) : shown.length ? (
          <ul className="rp-rows">
            {shown.map((s) => (
              <li key={s.n} className="rp-row">
                <span className={`rp-row-icon rp-row-${s.status}`} title={STATUS[s.status].label}>
                  <HubIcon name={STATUS[s.status].icon} size={16} />
                </span>
                <div className="rp-row-main">
                  <Link to={`${base}/suggestions/${s.n}`} className="rp-row-title">
                    {s.title}
                  </Link>
                  <p className="rp-row-meta">
                    #{s.n} by <Link to={userPath(s.author.handle)}>@{s.author.handle}</Link> · <Ago ts={s.created_at} /> · on version {s.base}
                    {s.status === 'accepted' && s.accepted_version ? <> · became version {s.accepted_version}</> : null}
                    {s.status === 'closed' ? <> · closed</> : null}
                  </p>
                </div>
                {s.comments ? (
                  <span className="rp-row-comments" title={plural(s.comments, 'comment')}>
                    <HubIcon name="comment" size={14} />
                    {s.comments}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <div className="rp-empty rp-empty-in">
            <p className="rp-empty-title">{showClosed ? 'No closed suggestions.' : 'No open suggestions.'}</p>
            <p className="rp-empty-hint">{showClosed ? 'Accepted and closed suggestions show here.' : 'Ideas for this mod show here when someone suggests one.'}</p>
          </div>
        )}
      </div>
    </section>
  )
}

export function SuggestionPage() {
  const { n: raw } = useParams()
  const n = Number(raw)
  const { handle, slug, base, repo, data, reload } = useRepo()
  const [state, setState] = useState<{ suggestion: Suggestion; comments: Comment[] } | null>(null)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState<'' | 'accept' | 'close'>('')
  const [actionError, setActionError] = useState('')
  const [published, setPublished] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    setState(null)
    setError('')
    setMissing(false)
    hub.suggestion(handle, slug, n).then(
      (r) => live && setState(r),
      (e) => {
        if (!live) return
        if (e instanceof ApiError && e.status === 404) setMissing(true)
        else setError(errorText(e, 'This suggestion could not be loaded.'))
      },
    )
    return () => {
      live = false
    }
  }, [handle, slug, n])

  const s = state?.suggestion
  const diffs = useMemo(() => (s ? diffFiles(s.base_files ?? null, s.files ?? {}) : []), [s])
  const totals = diffTotals(diffs)

  if (missing || !Number.isInteger(n)) {
    return (
      <div className="rp-empty">
        <p className="rp-empty-title">There is no suggestion #{raw}.</p>
        <p className="rp-empty-hint">
          <Link to={`${base}/suggestions`}>See all suggestions</Link>
        </p>
      </div>
    )
  }
  if (error) {
    return (
      <p className="rp-error" role="alert">
        {error}
      </p>
    )
  }
  if (!s || !state) return <div className="rp-sk rp-sk-block" aria-busy="true" aria-label="Loading the suggestion" />

  const viewer = data.viewer
  const mineToClose = viewer.signed_in && !viewer.owner && viewer.handle === s.author.handle
  const stale = s.status === 'open' && s.base < repo.head

  const act = async (what: 'accept' | 'close') => {
    setBusy(what)
    setActionError('')
    try {
      if (what === 'accept') {
        const r = await hub.accept(handle, slug, s.n)
        setState({ ...state, suggestion: { ...s, ...r.suggestion, files: s.files, base_files: s.base_files } })
        setPublished(r.version.n)
        await reload()
      } else {
        const r = await hub.close(handle, slug, s.n)
        setState({ ...state, suggestion: { ...s, ...r.suggestion, files: s.files, base_files: s.base_files } })
        await reload()
      }
    } catch (e) {
      setActionError(errorText(e))
    } finally {
      setBusy('')
    }
  }

  return (
    <article className="rp-sugg" aria-labelledby="rp-sugg-title">
      <nav className="rp-back" aria-label="Suggestions">
        <Link to={`${base}/suggestions${s.status === 'open' ? '' : '?state=closed'}`}>← Suggestions</Link>
      </nav>
      <header className="rp-sugg-head">
        <h2 id="rp-sugg-title" className="rp-title2">
          {s.title} <span className="rp-sugg-n">#{s.n}</span>
        </h2>
        <p className="rp-sugg-meta">
          <StatusPill s={s} />
          <span>
            <Link to={userPath(s.author.handle)}>@{s.author.handle}</Link> suggested a change to {plural(s.changed.length || diffs.length, 'file')} · <Ago ts={s.created_at} />
          </span>
        </p>
      </header>

      {stale ? (
        <div className="rp-banner rp-banner-warn" role="note">
          <HubIcon name="history" />
          <div>
            <p className="rp-banner-title">
              Based on version {s.base}; the mod is now at version {repo.head}.
            </p>
            {viewer.owner ? <p>Accepting puts the files it changed on top of version {repo.head}, so anything changed in those files since version {s.base} is replaced. Check the code below first.</p> : null}
          </div>
        </div>
      ) : null}

      <div className="rp-thread">
        <div className="rp-post">
          <div className="rp-post-head">
            <Link to={userPath(s.author.handle)} className="rp-who">
              @{s.author.handle}
            </Link>
            <Ago ts={s.created_at} />
          </div>
          <div className="rp-post-body">{s.body.trim() ? <Markdown source={s.body} compact /> : <p className="muted">No description.</p>}</div>
        </div>
      </div>

      <section className="rp-sugg-changes" aria-labelledby="rp-sugg-changes-h">
        <div className="rp-section-bar">
          <h3 id="rp-sugg-changes-h" className="rp-h3">
            What it changes
          </h3>
          <p className="rp-section-hint">
            Against version {s.base} · {plural(totals.files, 'file')} <Counts added={totals.added} removed={totals.removed} />
          </p>
        </div>
        <DiffView diffs={diffs} before={s.base_files ?? null} after={s.files ?? {}} empty="This suggestion doesn’t change any files." />
      </section>

      <section className="rp-conversation" aria-labelledby="rp-conv-h">
        <h3 id="rp-conv-h" className="rp-h3">
          {state.comments.length ? plural(state.comments.length, 'comment') : 'Comments'}
        </h3>
        {state.comments.length ? (
          <ol className="rp-comments">
            {state.comments.map((c) => (
              <li key={c.id} className="rp-post">
                <div className="rp-post-head">
                  <Link to={userPath(c.author.handle)} className="rp-who">
                    @{c.author.handle}
                  </Link>
                  {c.author.handle === repo.handle ? <span className="rp-role">Owner</span> : null}
                  <Ago ts={c.created_at} />
                </div>
                <div className="rp-post-body">
                  <Markdown source={c.body} compact />
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted rp-no-comments">No comments yet.</p>
        )}
        {published ? (
          <div className="rp-banner rp-banner-ok" role="status">
            <HubIcon name="accepted" />
            <div>
              <p className="rp-banner-title">Published as version {published}.</p>
              <p>
                <Link to={`${base}/history/${published}`}>See version {published}</Link>, credited to @{s.author.handle}.
              </p>
            </div>
          </div>
        ) : null}

        {s.status === 'open' && (viewer.owner || mineToClose) ? (
          <div className="rp-decide">
            {viewer.owner ? (
              <button type="button" className="hub-cta" disabled={!!busy || !!repo.removed} onClick={() => act('accept')}>
                <HubIcon name="accepted" size={16} />
                {busy === 'accept' ? 'Publishing…' : `Accept and publish as version ${repo.head + 1}, credited to @${s.author.handle}`}
              </button>
            ) : null}
            <button type="button" className="btn" disabled={!!busy} onClick={() => act('close')}>
              {busy === 'close' ? 'Closing…' : viewer.owner ? 'Close without accepting' : 'Close my suggestion'}
            </button>
            {actionError ? (
              <p className="error-text" role="alert">
                {actionError}
              </p>
            ) : null}
          </div>
        ) : null}
        {viewer.signed_in ? (
          <CommentBox onPosted={(c) => setState({ ...state, comments: [...state.comments, c], suggestion: { ...s, comments: s.comments + 1 } })} />
        ) : (
          <p className="rp-signin-line">
            <Link to={signInHref()}>Sign in to comment</Link>
          </p>
        )}
      </section>
    </article>
  )
}

function CommentBox({ onPosted }: { onPosted: (c: Comment) => void }) {
  const { handle, slug } = useRepo()
  const { n } = useParams()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <form
      className="rp-comment-box"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!text.trim()) return
        setBusy(true)
        setError('')
        try {
          const r = await hub.comment(handle, slug, Number(n), text.trim())
          onPosted(r.comment)
          setText('')
        } catch (err) {
          setError(errorText(err))
        } finally {
          setBusy(false)
        }
      }}
    >
      <MarkdownField label="Add a comment" value={text} onChange={setText} rows={4} maxLength={5000} placeholder="Ask a question or say what you think." hint="Text only. Markdown works." />
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      <div className="rp-form-actions">
        <button type="submit" className="btn" disabled={busy || !text.trim()}>
          {busy ? 'Posting…' : 'Comment'}
        </button>
      </div>
    </form>
  )
}

export function NewSuggestion() {
  const { repo, head, data, handle, slug, base } = useRepo()
  const navigate = useNavigate()
  const [files, setFiles] = useState<Files>(() => ({ ...(head.files ?? {}) }))
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!data.viewer.signed_in) {
    return (
      <div className="rp-empty">
        <p className="rp-empty-title">Sign in to suggest a change</p>
        <p className="rp-empty-hint">Suggestions carry your name, so the owner can credit you.</p>
        <p>
          <Link className="hub-cta" to={signInHref()}>
            Sign in
          </Link>
        </p>
      </div>
    )
  }
  if (data.viewer.owner) {
    return (
      <div className="rp-empty">
        <p className="rp-empty-title">This is your mod.</p>
        <p className="rp-empty-hint">
          Change it directly: <Link to={`${base}/edit`}>publish a new version</Link>.
        </p>
      </div>
    )
  }
  if (repo.removed) {
    return (
      <div className="rp-empty">
        <p className="rp-empty-title">This mod was taken down.</p>
      </div>
    )
  }

  const problem = checkFiles(repo.kind, files)
  const changed = diffFiles(head.files ?? {}, files).length > 0

  const submit = async () => {
    if (!title.trim()) {
      setError('Give your suggestion a title.')
      return
    }
    if (problem) {
      setError(problem)
      return
    }
    if (!changed) {
      setError('Change at least one file first.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const r = await hub.suggest(handle, slug, { title: title.trim(), body: body.trim(), files, base: head.n })
      navigate(`${base}/suggestions/${r.suggestion.n}`)
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  return (
    <form
      className="rp-form"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="rp-section-bar">
        <h2 className="rp-h2">Suggest a change</h2>
      </div>
      <p className="rp-section-hint">
        You’re changing version {head.n}. @{repo.handle} sees what you changed and can accept it as the next version, with your name on it.
      </p>

      <div className="rp-field">
        <label className="label" htmlFor="rp-sugg-title-in">
          Title
        </label>
        <input id="rp-sugg-title-in" className="field" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Also hide the Shorts tab on phones" />
      </div>
      <MarkdownField label="What it does and why" value={body} onChange={setBody} rows={4} maxLength={10000} placeholder="Explain the change so the owner knows what to look for." />

      <FilesEditor kind={repo.kind} files={files} onChange={setFiles} />
      {problem ? (
        <p className="error-text" role="alert">
          {problem}
        </p>
      ) : null}
      <EditPreview base={head.files ?? {}} files={files} />

      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      <div className="rp-form-actions">
        <button type="submit" className="hub-cta" disabled={busy}>
          {busy ? 'Sending…' : 'Send suggestion'}
        </button>
        <Link className="btn" to={`${base}/suggestions`}>
          Cancel
        </Link>
      </div>
    </form>
  )
}
