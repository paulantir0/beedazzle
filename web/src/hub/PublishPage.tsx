// /mods/new: share a mod publicly. It starts from a mod in your dashboard (?mod=<id>), a draft the
// extension or the BeeDazzle app made (?draft=<id>), or nothing (CSS and JavaScript typed here, for
// websites). When the mod was shared before, it offers to publish it as the next version of that
// one instead. Everything is shown before it goes out: the code, where it runs, and a plain warning
// when it runs JavaScript.

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { api, ApiError } from '../api'
import { BeeCat } from '../components/BeeCat'
import { Icon } from '../components/Icon'
import { nextQuery } from '../lib/next'
import { setTitle } from '../lib/title'
import { hub, LICENSES, type Files, type HubKind, type Repo } from './api'
import { CodeView } from './CodeView'
import { HubLayout } from './HubLayout'
import { Markdown } from './Markdown'
import { repoPath, userPath } from './RepoCard'
import { useHubSession } from './session'

/** What the page starts from, whatever it came from. `files` never holds mod.json: it is written from the fields. */
interface Source {
  from: 'mod' | 'draft' | 'blank'
  origin: string
  kind: HubKind
  name: string
  description: string
  matches: string[]
  app: string
  app_name: string
  files: Files
  source_id: string | null
  draft: string | null
  /** Your repo this was shared as before, with its newest files. */
  existing: { repo: Repo; files: Files } | null
}

type Foreign = { handle: string | null; slug: string | null; version: number | null; name: string }
type Load = { state: 'loading' } | { state: 'error'; title: string; message: string } | { state: 'foreign'; from: Foreign } | { state: 'ready'; source: Source }

const LICENSE_HELP: Record<string, string> = {
  MIT: 'Anyone may use, change and share it, as long as your name stays on it.',
  'Apache-2.0': 'Like MIT, and it also says no one can sue over patents in it.',
  'GPL-3.0': 'Anyone may change and share it, but their copies must use this license too.',
  'CC0-1.0': 'No conditions at all: you give it to everyone.',
  'All rights reserved': 'People can read and install it, but not reuse your code elsewhere.',
}

const COMMON_APPS = ['Discord', 'Spotify', 'Slack', 'Notion', 'Visual Studio Code', 'Obsidian', 'Figma', 'WhatsApp', 'Microsoft Teams', 'Signal']

const PATTERN = /^(\*|https?):\/\/(\*|\*\.[^/*]+|[^/*]+)(\/.*)$/
const APP_KEY = /^[a-z0-9][a-z0-9-]{0,79}$/
const MAX_SHOT = 600 * 1024

const appKey = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)

/** "every page on youtube.com", in plain words, or null when Chrome wouldn't understand it. */
export function describeMatch(raw: string): { ok: boolean; text: string } {
  const p = raw.trim()
  if (!p) return { ok: false, text: 'Type an address, like https://www.example.com/*' }
  if (p === '<all_urls>') return { ok: true, text: 'every website you visit' }
  const m = p.match(PATTERN)
  if (!m) return { ok: false, text: 'Chrome won’t understand this. It looks like https://www.example.com/* (the * means “anything”).' }
  const [, scheme, host, path] = m
  const insecure = scheme === 'http' ? ' (only over plain http)' : ''
  if (host === '*') return { ok: true, text: path === '/*' ? `every website you visit${insecure}` : `pages matching ${path} on every website${insecure}` }
  const sub = host.startsWith('*.')
  const domain = host.replace(/^\*\./, '').replace(/^www\./, '')
  const where = sub ? `${domain} and its subdomains` : domain
  if (path === '/*') return { ok: true, text: `every page on ${where}${insecure}` }
  if (!path.includes('*')) return { ok: true, text: `only the page ${domain}${path}${insecure}` }
  if (/^\/[^*]*\*$/.test(path)) return { ok: true, text: `pages on ${where} that start with ${path.slice(0, -1)}${insecure}` }
  return { ok: true, text: `pages on ${where} like ${path.replaceAll('*', '…')}${insecure}` }
}

function modJson(kind: HubKind, f: { name: string; license: string; matches: string[]; app: string; app_name: string }): string {
  const body = kind === 'site' ? { kind: 'site', name: f.name, matches: f.matches, license: f.license } : { kind: 'app', name: f.name, app: f.app, app_name: f.app_name, license: f.license }
  return `${JSON.stringify(body, null, 2)}\n`
}

const changedPaths = (a: Files, b: Files) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p]).sort()
const hasCode = (files: Files) => Object.entries(files).some(([p, t]) => p.endsWith('.js') && t.trim() !== '')
const errorText = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback)

async function findExisting(sourceId: string | null, repo: Repo | null): Promise<Source['existing']> {
  const found = repo ?? (sourceId ? await hub.bySource(sourceId).catch(() => null) : null)
  if (!found) return null
  const page = await hub.repo(found.handle, found.slug)
  return { repo: page.repo, files: page.version.files ?? {} }
}

async function loadSource(params: URLSearchParams): Promise<Source | { foreign: Foreign }> {
  const modId = params.get('mod')
  const draftId = params.get('draft')
  if (draftId) {
    const d = await hub.draft(draftId)
    const files = { ...d.files }
    delete files['mod.json']
    return {
      from: 'draft',
      origin: d.kind === 'app' ? 'Sent from the BeeDazzle app.' : 'Sent from the BeeDazzle extension.',
      kind: d.kind,
      name: d.name,
      description: d.description,
      matches: d.matches,
      app: d.app ?? '',
      app_name: d.app_name ?? '',
      files,
      source_id: d.source_id,
      draft: d.id,
      existing: await findExisting(d.source_id, d.repo),
    }
  }
  if (modId) {
    const m = await api.mod(modId)
    // Installed from someone's public mod: theirs to publish, yours to remix.
    if (m.source) return { foreign: { handle: m.source.handle, slug: m.source.slug, version: m.source.version, name: m.name } }
    const files: Files = {}
    if (m.css.trim()) files['style.css'] = m.css
    if (m.js.trim()) files['script.js'] = m.js
    return {
      from: 'mod',
      origin: `From “${m.name}” in your dashboard.`,
      kind: 'site',
      name: m.name,
      description: m.description,
      matches: m.matches,
      app: '',
      app_name: '',
      files,
      source_id: m.id,
      draft: null,
      existing: await findExisting(m.id, null),
    }
  }
  return { from: 'blank', origin: '', kind: 'site', name: '', description: '', matches: ['https://www.example.com/*'], app: '', app_name: '', files: {}, source_id: null, draft: null, existing: null }
}

export function PublishPage() {
  const session = useHubSession()
  const [params] = useSearchParams()
  const location = useLocation()
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const key = params.toString()

  useEffect(() => setTitle('Share a mod'), [])

  useEffect(() => {
    if (session.state !== 'in') return
    let live = true
    setLoad({ state: 'loading' })
    loadSource(new URLSearchParams(key))
      .then((r) => live && setLoad('foreign' in r ? { state: 'foreign', from: r.foreign } : { state: 'ready', source: r }))
      .catch((e) => {
        if (!live) return
        const p = new URLSearchParams(key)
        if (e instanceof ApiError && e.status === 404)
          setLoad({
            state: 'error',
            title: p.get('draft') ? 'This draft is gone' : 'That mod isn’t in your account',
            message: p.get('draft') ? 'Drafts last an hour, and each one can be published once. Share the mod again from where you made it.' : 'It may have been deleted, or it belongs to another account.',
          })
        else setLoad({ state: 'error', title: 'Couldn’t load the mod', message: errorText(e, 'Could not reach BeeDazzle. Try again.') })
      })
    return () => {
      live = false
    }
  }, [session.state, key])

  if (session.state === 'loading') return <HubLayout>{null}</HubLayout>

  if (session.state === 'out')
    return (
      <HubLayout>
        <div className="hub-state">
          <BeeCat mood="wave" size={56} />
          <p className="hub-state-title">Sign in to share</p>
          <p>Mods are shared under a public name, never your email. Sign in, and you’ll come right back here.</p>
          <Link className="hub-cta" to={`/signin${nextQuery(location.pathname + location.search)}`}>
            Sign in
          </Link>
        </div>
      </HubLayout>
    )

  return (
    <HubLayout>
      <div className="hub-head">
        <div>
          <h1 className="hub-title">Share a mod</h1>
          <p className="hub-lede">Publish it on BeeDazzle. Anyone can see it, read its code and install it in one click.</p>
        </div>
      </div>
      {load.state === 'loading' ? (
        <div className="pub-form" aria-busy="true">
          <div className="pub-section">
            <div className="skeleton-line title" />
            <div className="skeleton-line" />
            <div className="skeleton-line" style={{ width: '70%' }} />
          </div>
        </div>
      ) : load.state === 'error' ? (
        <div className="hub-state" role="alert">
          <p className="hub-state-title">{load.title}</p>
          <p>{load.message}</p>
          <Link className="btn" to="/mods/new">
            Start from scratch instead
          </Link>
        </div>
      ) : load.state === 'foreign' ? (
        <div className="hub-state">
          <p className="hub-state-title">“{load.from.name}” is someone else’s mod</p>
          {load.from.handle && load.from.slug ? (
            <>
              <p>
                This mod came from{' '}
                <Link to={repoPath({ handle: load.from.handle, slug: load.from.slug })}>
                  @{load.from.handle}/{load.from.slug}
                </Link>
                . Remix it to make your own copy, then share that.
              </p>
              <Link className="hub-cta" to={repoPath({ handle: load.from.handle, slug: load.from.slug })}>
                <Icon name="remix" size={16} />
                Go to the mod to remix it
              </Link>
            </>
          ) : (
            <p>It was installed from a mod on BeeDazzle that isn’t public anymore, so it can’t be shared again.</p>
          )}
        </div>
      ) : (
        <PublishForm key={key} source={load.source} handle={session.handle} />
      )}
    </HubLayout>
  )
}

function PublishForm({ source, handle }: { source: Source; handle: string }) {
  const navigate = useNavigate()
  const [asUpdate, setAsUpdate] = useState(!!source.existing)
  const [name, setName] = useState(source.name)
  const [description, setDescription] = useState(source.description)
  const [tab, setTab] = useState<'write' | 'preview'>('write')
  const [matches, setMatches] = useState<string[]>(source.matches.length ? source.matches : [''])
  const [appName, setAppName] = useState(source.app_name)
  const [app, setApp] = useState(source.app)
  const [appKeyEdited, setAppKeyEdited] = useState(!!source.app)
  const [license, setLicense] = useState<string>('MIT')
  const [shot, setShot] = useState<string | null>(null)
  const [shotNote, setShotNote] = useState('')
  const [css, setCss] = useState(source.files['style.css'] ?? '')
  const [js, setJs] = useState(source.files['script.js'] ?? '')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  const kind = source.kind
  const scratch = source.from === 'blank'
  const existing = source.existing
  const cleanMatches = useMemo(() => matches.map((m) => m.trim()).filter(Boolean), [matches])

  // The files that go out: the code as it came (or as typed, from scratch), and mod.json from the fields.
  const files = useMemo<Files>(() => {
    const out: Files = {}
    const code = scratch ? { 'style.css': css, 'script.js': js } : source.files
    for (const [p, t] of Object.entries(code)) if (t.trim()) out[p] = t
    if (asUpdate && existing) {
      const head = existing.repo
      // The extension and the app send only the code: a README written on the website stays.
      if (existing.files['README.md'] && !out['README.md']) out['README.md'] = existing.files['README.md']
      out['mod.json'] = modJson(kind, { name: head.name, license: head.license, matches: kind === 'site' ? cleanMatches : [], app: head.app ?? app, app_name: head.app_name ?? appName })
    } else {
      out['mod.json'] = modJson(kind, { name: name.trim(), license, matches: cleanMatches, app, app_name: appName.trim() })
    }
    return out
  }, [scratch, css, js, source.files, asUpdate, existing, kind, name, license, cleanMatches, app, appName])

  const runsCode = hasCode(files)
  const changed = existing ? changedPaths(existing.files, files) : []
  const codeFiles = Object.keys(files).filter((p) => p !== 'mod.json')
  const noCode = codeFiles.every((p) => !files[p].trim())
  const badMatch = kind === 'site' && (cleanMatches.length === 0 || cleanMatches.some((m) => !describeMatch(m).ok))
  const badApp = kind === 'app' && (!appName.trim() || !APP_KEY.test(app))
  const canPublish = !busy && !noCode && (asUpdate ? changed.length > 0 && !badMatch : !!name.trim() && !badMatch && !badApp)

  const pickShot = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setShotNote('')
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setShotNote('Use a PNG, JPEG or WebP image.')
      return
    }
    try {
      setShot(await shrink(file))
    } catch (err) {
      setShotNote(errorText(err, 'Could not read that image.'))
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!canPublish) return
    setBusy(true)
    setError('')
    try {
      if (asUpdate && existing) {
        const r = await hub.newVersion(existing.repo.handle, existing.repo.slug, { files, message: message.trim() || `Version ${existing.repo.head + 1}`, base: existing.repo.head, source_id: source.source_id })
        navigate(repoPath(r.repo))
      } else {
        const r = await hub.publish({
          kind,
          name: name.trim(),
          description,
          license,
          ...(kind === 'site' ? { matches: cleanMatches } : { app, app_name: appName.trim() }),
          files,
          screenshot: shot,
          source_id: source.source_id,
          draft: source.draft,
        })
        navigate(repoPath(r.repo))
      }
    } catch (err) {
      setError(errorText(err, 'Could not publish. Try again.'))
      setBusy(false)
    }
  }

  const sourceLine = (
    <p className="pub-source">
      <span>{scratch ? 'Starting from scratch, for a website.' : source.origin}</span>
      <span>
        Shared as <Link to={userPath(handle)}>@{handle}</Link>; your email is never shown.
      </span>
    </p>
  )

  const runsOn =
    kind === 'site' ? (
      <section className="pub-section" aria-labelledby="pub-runs">
        <div className="pub-section-head">
          <h2 id="pub-runs" className="hub-h2">
            Runs on
          </h2>
          <p className="pub-help">The web addresses it changes. A * stands for anything.</p>
        </div>
        <div className="pub-matches">
          {matches.map((m, i) => {
            const said = describeMatch(m)
            return (
              <div className="pub-match" key={i}>
                <input
                  className="field"
                  value={m}
                  aria-label={`Address ${i + 1}`}
                  aria-invalid={m.trim() ? !said.ok : undefined}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="https://www.example.com/*"
                  onChange={(e) => setMatches(matches.map((x, j) => (j === i ? e.target.value : x)))}
                />
                <button type="button" className="btn btn-ghost btn-icon" aria-label={`Remove ${m || 'this address'}`} disabled={matches.length === 1} onClick={() => setMatches(matches.filter((_, j) => j !== i))}>
                  <Icon name="x" size={14} />
                </button>
                <span className={`pub-match-said ${said.ok ? '' : 'bad'}`}>{said.ok ? `Runs on ${said.text}` : said.text}</span>
              </div>
            )
          })}
        </div>
        <div>
          <button type="button" className="btn btn-sm" onClick={() => setMatches([...matches, ''])} disabled={matches.length >= 20}>
            <Icon name="plus" size={14} />
            Add an address
          </button>
        </div>
      </section>
    ) : null

  const code = (
    <section className="pub-section" aria-labelledby="pub-code">
      <div className="pub-section-head">
        <h2 id="pub-code" className="hub-h2">
          {scratch ? 'The code' : 'What gets published'}
        </h2>
        <p className="pub-help">
          {scratch ? 'CSS changes how the page looks. JavaScript can change what it does; leave it empty if you don’t need it.' : 'Every file, exactly as people will see and install it.'}
        </p>
      </div>
      {scratch ? (
        <>
          <label className="pub-field">
            <span className="pub-label">CSS</span>
            <textarea className="textarea code" value={css} onChange={(e) => setCss(e.target.value)} spellCheck={false} placeholder={'/* Hide the cookie banner */\n.cookie-banner {\n  display: none !important;\n}'} />
          </label>
          <label className="pub-field">
            <span className="pub-label">
              JavaScript <span className="muted">(optional)</span>
            </span>
            <textarea className="textarea code" value={js} onChange={(e) => setJs(e.target.value)} spellCheck={false} placeholder="// Runs on the page after it loads" />
          </label>
        </>
      ) : null}
      {runsCode ? <CodeWarning kind={kind} appName={appName} /> : null}
      {noCode ? <p className="hub-error">There’s no code to publish yet.</p> : null}
      <div className="pub-files">
        {Object.keys(files)
          .sort((a, b) => (a === 'mod.json' ? 1 : b === 'mod.json' ? -1 : a.localeCompare(b)))
          // From scratch, the code is in the boxes above; only mod.json is new to look at.
          .filter((p) => !scratch || p === 'mod.json')
          .map((p) => (
            <CodeView key={p} path={p} code={files[p]} collapsible defaultOpen={p !== 'mod.json'} maxHeight={360} />
          ))}
      </div>
    </section>
  )

  if (asUpdate && existing) {
    const next = existing.repo.head + 1
    return (
      <form className="pub-form" onSubmit={(e) => void submit(e)}>
        {sourceLine}
        <section className="pub-update" aria-labelledby="pub-update">
          <div className="pub-section-head">
            <h2 id="pub-update" className="hub-h2">
              Publish as version {next} of {existing.repo.name}
            </h2>
            <p className="pub-help">
              You shared this mod before as <Link to={repoPath(existing.repo)}>@{existing.repo.handle}/{existing.repo.slug}</Link>. People who installed it can update to the new version.
            </p>
          </div>
          <label className="pub-field">
            <span className="pub-label">What changed</span>
            <input className="field" value={message} onChange={(e) => setMessage(e.target.value)} placeholder={`Version ${next}`} maxLength={200} />
          </label>
          <div className="pub-field">
            <span className="pub-label">Changed files</span>
            {changed.length ? (
              <div className="pub-changed">
                {changed.map((p) => (
                  <span key={p} className="runs-chip">
                    {p}
                    {existing.files[p] === undefined ? ' (new)' : files[p] === undefined ? ' (removed)' : ''}
                  </span>
                ))}
              </div>
            ) : (
              <p className="pub-help">Nothing changed since version {existing.repo.head}.</p>
            )}
          </div>
          {error ? (
            <p className="pub-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="pub-actions">
            <button className="hub-cta" type="submit" disabled={!canPublish}>
              {busy ? 'Publishing…' : `Publish version ${next}`}
            </button>
            <button type="button" className="pub-link" onClick={() => setAsUpdate(false)}>
              Publish as a new mod instead
            </button>
          </div>
        </section>
        {runsOn}
        {code}
      </form>
    )
  }

  return (
    <form className="pub-form" onSubmit={(e) => void submit(e)}>
      {sourceLine}
      {existing ? (
        <p className="pub-help">
          This will be a separate mod from <Link to={repoPath(existing.repo)}>{existing.repo.name}</Link>.{' '}
          <button type="button" className="pub-link" onClick={() => setAsUpdate(true)}>
            Publish it as version {existing.repo.head + 1} instead
          </button>
        </p>
      ) : null}

      <section className="pub-section" aria-labelledby="pub-about">
        <div className="pub-section-head">
          <h2 id="pub-about" className="hub-h2">
            About it
          </h2>
        </div>
        <label className="pub-field">
          <span className="pub-label">Name</span>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="A short name, like Quiet YouTube" required />
        </label>
        <div className="pub-field">
          <span className="pub-label" id="pub-desc-label">
            Description <span className="muted">(what it changes, in a few lines)</span>
          </span>
          <div className="pub-write">
            <div className="pub-write-tabs" role="tablist" aria-labelledby="pub-desc-label">
              <button type="button" role="tab" aria-selected={tab === 'write'} onClick={() => setTab('write')}>
                Write
              </button>
              <button type="button" role="tab" aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>
                Preview
              </button>
            </div>
            {tab === 'write' ? (
              <textarea
                className="textarea"
                aria-labelledby="pub-desc-label"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={20000}
                placeholder={'What it changes and why you made it.\n\nMarkdown works: **bold**, *italic*, lists with -, and [links](https://example.com).'}
              />
            ) : (
              <div className="pub-preview">{description.trim() ? <Markdown source={description} /> : <p className="pub-preview-empty">Nothing to preview yet.</p>}</div>
            )}
          </div>
        </div>
        <div className="pub-row">
          {kind === 'app' ? (
            <>
              <label className="pub-field">
                <span className="pub-label">App</span>
                <input
                  className="field"
                  list="pub-apps"
                  value={appName}
                  onChange={(e) => {
                    setAppName(e.target.value)
                    if (!appKeyEdited) setApp(appKey(e.target.value))
                  }}
                  placeholder="Spotify"
                />
                <datalist id="pub-apps">
                  {COMMON_APPS.map((a) => (
                    <option key={a} value={a} />
                  ))}
                </datalist>
              </label>
              <label className="pub-field">
                <span className="pub-label">
                  App key <span className="muted">(for finding it)</span>
                </span>
                <input
                  className="field"
                  value={app}
                  onChange={(e) => {
                    setApp(e.target.value.toLowerCase())
                    setAppKeyEdited(true)
                  }}
                  spellCheck={false}
                  aria-invalid={app ? !APP_KEY.test(app) : undefined}
                  placeholder="spotify"
                />
              </label>
            </>
          ) : null}
          <label className="pub-field">
            <span className="pub-label">License</span>
            <select className="select" value={license} onChange={(e) => setLicense(e.target.value)}>
              {LICENSES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            <span className="pub-help">{LICENSE_HELP[license]}</span>
          </label>
        </div>
      </section>

      {runsOn}

      <section className="pub-section" aria-labelledby="pub-shot">
        <div className="pub-section-head">
          <h2 id="pub-shot" className="hub-h2">
            Screenshot <span className="muted" style={{ fontFamily: 'var(--font-sans)', fontSize: 'var(--text-md)', fontWeight: 400 }}>(optional)</span>
          </h2>
          <p className="pub-help">One picture of the changed {kind === 'app' ? 'app' : 'page'}, shown on the mod’s card. Check it shows nothing private.</p>
        </div>
        <div className="pub-shot">
          {shot ? (
            <div className="pub-shot-preview">
              <img src={shot} alt="The screenshot you picked" />
            </div>
          ) : null}
          <div className="pub-shot-actions">
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="visually-hidden" tabIndex={-1} onChange={(e) => void pickShot(e)} />
            <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
              <Icon name="image" size={14} />
              {shot ? 'Pick another' : 'Pick an image'}
            </button>
            {shot ? (
              <button type="button" className="btn btn-ghost" onClick={() => setShot(null)}>
                Remove
              </button>
            ) : null}
            {shotNote ? (
              <p className="hub-error" role="alert">
                {shotNote}
              </p>
            ) : null}
          </div>
        </div>
      </section>

      {code}

      {error ? (
        <p className="pub-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pub-actions">
        <button className="hub-cta" type="submit" disabled={!canPublish}>
          {busy ? 'Publishing…' : 'Publish'}
        </button>
        <span className="pub-help">{!name.trim() ? 'Give it a name first.' : badMatch ? 'Fix the addresses it runs on first.' : badApp ? 'Say which app it’s for first.' : 'Anyone can see it once it’s published. You can edit or delete it later.'}</span>
      </div>
    </form>
  )
}

function CodeWarning({ kind, appName }: { kind: HubKind; appName: string }): ReactNode {
  return (
    <div className="pub-warning" role="note">
      <Icon name="code" size={16} />
      <p>
        {kind === 'app' ? `This mod runs code in ${appName || 'the app'}.` : 'This mod runs code on these sites.'} Everyone who installs it can read it first.
      </p>
    </div>
  )
}

/** A picked image as a WebP data URL: at most 1600px wide and 600 KB. */
async function shrink(file: File): Promise<string> {
  // Decode the chosen file directly. The production CSP excludes blob: image URLs.
  let img: ImageBitmap | undefined
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' })
    for (const width of [1600, 1280, 960]) {
      const w = Math.min(width, img.width)
      const h = Math.max(1, Math.round((img.height * w) / img.width))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Could not read that image.')
      ctx.drawImage(img, 0, 0, w, h)
      for (const quality of [0.86, 0.75, 0.6]) {
        const data = canvas.toDataURL('image/webp', quality)
        if (!data.startsWith('data:image/webp')) throw new Error('This browser can’t make WebP images. Try Chrome.')
        if (((data.length - data.indexOf(',') - 1) * 3) / 4 <= MAX_SHOT) return data
      }
    }
    throw new Error('That image is too detailed to fit in 600 KB. Try a smaller part of the page.')
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('Th')) throw e
    throw new Error('Could not read that image.')
  } finally {
    img?.close()
  }
}
