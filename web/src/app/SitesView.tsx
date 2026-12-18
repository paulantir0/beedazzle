import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, type Mod, type ModDetail, type Site } from '../api'
import { Ago } from '../components/Ago'
import { CopyButton } from '../components/CopyButton'
import { Empty } from '../components/Empty'
import { Icon } from '../components/Icon'
import { Loadable } from '../components/Loader'
import { fullDate, shortDate } from '../lib/time'
import { usePoll } from '../lib/usePoll'
import { TLink } from './motion'
import { ViewHeader } from './ViewHeader'

export function SitesView() {
  const sites = usePoll(() => api.sites(), [], 30_000)
  const [open, setOpen] = useState<string | null>(null)
  const list = sites.data
  const modCount = list?.reduce((n, s) => n + s.mods.length, 0) ?? 0

  return (
    <div className="view">
      <ViewHeader
        title={
          <>
            Sites
            {list?.length ? (
              <span className="view-count">
                {list.length} {list.length === 1 ? 'site' : 'sites'} · {modCount} {modCount === 1 ? 'change' : 'changes'}
              </span>
            ) : null}
          </>
        }
      />
      <Loadable ready={Boolean(list) || Boolean(sites.error)} label="Loading sites">
        {sites.error && !list ? (
          <Empty
            title="Could not load your sites"
            hint={sites.error.message}
            action={
              <button className="btn btn-sm" onClick={() => void sites.reload()}>
                Retry
              </button>
            }
          />
        ) : !list?.length ? (
          <Empty
            title="No changes yet. Ask BeeDazzle to change a page."
            action={
              <TLink className="btn btn-sm" to="/dashboard/connect">
                Connect an agent
              </TLink>
            }
          />
        ) : (
          <div className="list">
            <div className="list-cols mod-cols" aria-hidden="true">
              <span />
              <span>Change</span>
              <span>Kind</span>
              <span>State</span>
              <span className="hide-md">Browser</span>
              <span className="col-right">Updated</span>
            </div>
            {list.map((site) => (
              <SiteGroup key={site.domain} site={site} open={open} onToggle={(id) => setOpen((o) => (o === id ? null : id))} />
            ))}
          </div>
        )}
      </Loadable>
    </div>
  )
}

function SiteGroup({ site, open, onToggle }: { site: Site; open: string | null; onToggle: (id: string) => void }) {
  const on = site.mods.filter((m) => m.enabled).length
  return (
    <section className="site" aria-label={site.domain}>
      <h2 className="site-head">
        <Icon name="globe" size={14} />
        <span className="site-domain mono">{site.domain}</span>
        <span className="group-count">
          {site.mods.length} {site.mods.length === 1 ? 'change' : 'changes'}
          {on < site.mods.length ? `, ${on} on` : ''}
        </span>
      </h2>
      <ul className="mods">
        {site.mods.map((mod) => (
          <ModRow key={mod.id} mod={mod} open={open === mod.id} onToggle={() => onToggle(mod.id)} />
        ))}
      </ul>
    </section>
  )
}

function ModRow({ mod, open, onToggle }: { mod: Mod; open: boolean; onToggle: () => void }) {
  const panelId = `mod-${mod.id}`
  return (
    <li className={`mod ${open ? 'open' : ''}`}>
      <button type="button" className="mod-row mod-cols" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
        <Icon name="chevronRight" size={14} className="mod-chev" />
        <span className="mod-main">
          <span className="mod-name">{mod.name}</span>
          {mod.description ? <span className="mod-desc">{mod.description}</span> : null}
        </span>
        <span className="mod-kinds">
          {mod.kinds.map((k) => (
            <span key={k} className="kind-tag">
              {k.toUpperCase()}
            </span>
          ))}
        </span>
        <span className={`state ${mod.enabled ? 'on' : 'off'}`}>
          <span className="state-dot" aria-hidden="true" />
          {mod.enabled ? 'On' : 'Off'}
        </span>
        <span className="mod-browser hide-md" title={mod.browser?.name}>
          {mod.browser?.name ?? <span className="muted">Not synced</span>}
        </span>
        <span className="mod-time col-right">
          <Ago ts={mod.updated_at} />
        </span>
      </button>
      {open ? <ModCode id={mod.id} panelId={panelId} /> : null}
    </li>
  )
}

function lines(code: string): number {
  return code ? code.split('\n').length : 0
}

function ModCode({ id, panelId }: { id: string; panelId: string }) {
  const [mod, setMod] = useState<ModDetail | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    setError('')
    api
      .mod(id)
      .then((m) => alive && setMod(m))
      .catch((e) => alive && setError(e instanceof Error ? e.message : 'Could not load the code.'))
    return () => {
      alive = false
    }
  }, [id, attempt])

  return (
    <div className="mod-panel" id={panelId} role="region" aria-label="Code of this change">
      <Loadable ready={Boolean(mod) || Boolean(error)} label="Loading code" className="loadable-inline">
        {error ? (
          <p className="error-text" role="alert">
            {error}{' '}
            <button className="btn btn-xs" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </button>
          </p>
        ) : mod ? (
          <>
            <dl className="mod-facts">
              <div>
                <dt>Runs on</dt>
                <dd>
                  {mod.matches.map((m) => (
                    <code key={m} className="mono match">
                      {m}
                    </code>
                  ))}
                </dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd title={fullDate(mod.created_at)}>{shortDate(mod.created_at)}</dd>
              </div>
              {mod.browser ? (
                <div className="show-md">
                  <dt>Browser</dt>
                  <dd>{mod.browser.name}</dd>
                </div>
              ) : null}
              <div>
                <dt>Public</dt>
                <dd>
                  {mod.source?.handle && mod.source.slug ? (
                    <Link to={`/mods/${encodeURIComponent(mod.source.handle)}/${encodeURIComponent(mod.source.slug)}`}>
                      Installed from @{mod.source.handle}/{mod.source.slug}
                      {mod.source.version ? ` · version ${mod.source.version}` : ''}
                    </Link>
                  ) : mod.source ? (
                    <span className="muted">Installed from a mod that isn’t public anymore</span>
                  ) : (
                    <Link to={`/mods/new?mod=${encodeURIComponent(mod.id)}`}>Share publicly</Link>
                  )}
                </dd>
              </div>
            </dl>
            {mod.css ? <CodeBlock title="CSS" code={mod.css} /> : null}
            {mod.js ? <CodeBlock title="JavaScript" code={mod.js} /> : null}
            {!mod.css && !mod.js ? <p className="muted">This change has no code.</p> : null}
          </>
        ) : null}
      </Loadable>
    </div>
  )
}

function CodeBlock({ title, code }: { title: string; code: string }) {
  const n = lines(code)
  return (
    <div className="snippet code-block">
      <div className="snippet-head">
        <span className="snippet-title">{title}</span>
        <span className="snippet-hint muted">
          {n} {n === 1 ? 'line' : 'lines'}
        </span>
        <span className="spacer" />
        <CopyButton text={code} name={`Copy ${title}`} />
      </div>
      <pre className="snippet-body code-body ph-no-capture" tabIndex={0} aria-label={`${title} code`}>
        <code>{code}</code>
      </pre>
    </div>
  )
}
