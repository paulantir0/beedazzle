// Install: the main action on a mod's page. Site mods go to the BeeDazzle Chrome extension, app mods
// to the BeeDazzle app. Either way a sheet first shows exactly what will be installed (the version,
// where it runs, a plain warning when it runs code, and the code itself), and the extension or the
// app then asks again in its own window with the code it fetched itself.

import { useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/Icon'
import { CHROME_STORE } from '../../lib/links'
import { shortDate } from '../../lib/time'
import { hub, type Files } from '../api'
import { CodeView } from '../CodeView'
import { INSTALL_ERRORS, installInExtension, useExtension } from '../extension'
import { useRepo } from './context'
import { Dialog } from './Dialog'
import { HubIcon } from './icons'
import { errorText, listWords, runsEverywhere, runsOnPhrases, signInHref } from './words'

type Step = { at: 'idle' } | { at: 'waiting' } | { at: 'installed' } | { at: 'failed'; message: string } | { at: 'sent' }

export function InstallButton() {
  const { repo, head, data, handle, slug, setRepo } = useRepo()
  const { ext, refresh } = useExtension()
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<Step>({ at: 'idle' })

  if (repo.removed) {
    return (
      <div className="rp-install">
        <span className="rp-installed rp-unavailable" role="status">
          Can’t be installed
        </span>
      </div>
    )
  }

  if (!data.viewer.signed_in) {
    return (
      <div className="rp-install">
        <Link className="hub-cta rp-install-btn" to={signInHref()}>
          Sign in to install
        </Link>
        <p className="rp-install-note">You can read all of its code first, below.</p>
      </div>
    )
  }

  const install = async () => {
    setStep({ at: 'waiting' })
    if (repo.kind === 'app') {
      try {
        const r = await hub.sendToApp(handle, slug, head.n)
        const enc = encodeURIComponent
        openAppLink(`beedazzle://install?mod=${enc(repo.handle)}/${enc(repo.slug)}&version=${head.n}&sha=${enc(head.sha)}&queue=${enc(r.id)}`)
        setStep({ at: 'sent' })
      } catch (e) {
        setStep({ at: 'failed', message: errorText(e, 'BeeDazzle could not send it to your app. Try again.') })
      }
      return
    }
    const r = await installInExtension(repo.handle, repo.slug, head.n, head.sha)
    if (r.ok) {
      setStep({ at: 'installed' })
      refresh()
      hub.installed(handle, slug, r.version).then(
        (c) => setRepo({ ...repo, installs: c.installs }),
        () => {},
      )
    } else {
      setStep({ at: 'failed', message: INSTALL_ERRORS[r.code] ?? r.error ?? INSTALL_ERRORS.failed })
    }
  }

  const sheet = open ? (
    <InstallSheet
      step={step}
      onInstall={install}
      onClose={() => {
        setOpen(false)
        if (step.at !== 'waiting') setStep({ at: 'idle' })
      }}
    />
  ) : null

  if (repo.kind === 'app') {
    return (
      <div className="rp-install">
        <button type="button" className="hub-cta rp-install-btn" onClick={() => setOpen(true)}>
          <HubIcon name="app" size={16} />
          Install in the BeeDazzle app
        </button>
        {step.at === 'sent' && !open ? <p className="rp-install-note">Open the BeeDazzle app to finish installing.</p> : null}
        {sheet}
      </div>
    )
  }

  if (ext.status === 'checking') {
    return (
      <div className="rp-install">
        <button type="button" className="hub-cta rp-install-btn" disabled>
          Install
        </button>
        <p className="rp-install-note">Looking for the BeeDazzle extension…</p>
      </div>
    )
  }

  if (ext.status === 'none') {
    return (
      <div className="rp-install">
        <a className="hub-cta rp-install-btn" href={CHROME_STORE} target="_blank" rel="noopener">
          <HubIcon name="chrome" size={16} />
          Get the BeeDazzle extension
        </a>
        <p className="rp-install-note">
          Then come back to install.{' '}
          <button type="button" className="rp-linkish" onClick={() => window.location.reload()}>
            I have it
          </button>
        </p>
      </div>
    )
  }

  const mine = ext.hello.installed[repo.id]
  const current = mine && mine.version >= repo.head
  return (
    <div className="rp-install">
      {current ? (
        <span className="rp-installed" role="status">
          <Icon name="check" size={16} />
          Installed
        </span>
      ) : (
        <button type="button" className="hub-cta rp-install-btn" onClick={() => setOpen(true)}>
          <Icon name="download" size={16} />
          {mine ? `Update to version ${repo.head}` : 'Install'}
        </button>
      )}
      {current ? (
        <p className="rp-install-note">
          Version {mine.version}
          {mine.enabled ? ' is in your BeeDazzle extension.' : ' is in your BeeDazzle extension, turned off.'}
        </p>
      ) : mine ? (
        <p className="rp-install-note">You have version {mine.version}.</p>
      ) : null}
      {!ext.hello.user_scripts ? (
        <p className="rp-install-warn">
          Mods can’t run yet: turn on <b>Allow User Scripts</b> for BeeDazzle in <code>chrome://extensions</code> (Details).
        </p>
      ) : null}
      {sheet}
    </div>
  )
}

/** Opens beedazzle://… without waiting on it: the app takes over if it's installed, nothing happens if not. */
function openAppLink(href: string) {
  const a = document.createElement('a')
  a.href = href
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** Scripts first (what the warning is about), then styles, then the rest; mod.json and README last. */
function installOrder(files: Files): string[] {
  const rank = (p: string) => (p.endsWith('.js') ? 0 : p.endsWith('.css') ? 1 : p === 'mod.json' ? 3 : p === 'README.md' ? 4 : 2)
  return Object.keys(files).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

function InstallSheet({ step, onInstall, onClose }: { step: Step; onInstall: () => void; onClose: () => void }) {
  const { repo, head, handle, slug } = useRepo()
  const files = head.files ?? {}
  const paths = installOrder(files)
  const where = runsOnPhrases(repo)
  const app = repo.kind === 'app'
  const appName = repo.app_name || repo.app || 'the app'
  const done = step.at === 'installed' || step.at === 'sent'

  const action = app ? 'Install in the BeeDazzle app' : 'Install in Chrome'
  const footer = done ? (
    <button type="button" className="hub-cta" onClick={onClose} autoFocus>
      Done
    </button>
  ) : (
    <>
      <button type="button" className="btn" onClick={onClose}>
        {step.at === 'waiting' ? 'Close' : 'Cancel'}
      </button>
      <button type="button" className="hub-cta" onClick={onInstall} disabled={step.at === 'waiting'}>
        {step.at === 'waiting' ? (app ? 'Sending…' : 'Waiting for you…') : step.at === 'failed' ? 'Try again' : action}
      </button>
    </>
  )

  return (
    <Dialog title={`Install ${repo.name}`} onClose={onClose} footer={footer} wide>
      <div className="rp-sheet">
        <dl className="rp-sheet-facts">
          <div>
            <dt>Version</dt>
            <dd>
              {head.n}, published {shortDate(head.created_at)}
            </dd>
          </div>
          <div>
            <dt>{app ? 'Changes' : 'Runs on'}</dt>
            <dd>{listWords(where)}</dd>
          </div>
          <div>
            <dt>Shared by</dt>
            <dd>@{repo.handle}</dd>
          </div>
        </dl>

        {repo.runs_code ? (
          <div className="rp-warn" role="note">
            <Icon name="alert" />
            <p>
              {app
                ? `This mod runs code inside ${appName}. It can read what ${appName} shows and act as you, so only install it if you trust @${repo.handle}.`
                : 'This mod runs code on these sites. It can read and change what you see there. Only install it if you trust it.'}
              {runsEverywhere(repo) ? ' It runs on every website you open.' : ''}
            </p>
          </div>
        ) : (
          <p className="rp-sheet-calm">This mod only changes how {app ? appName : 'these sites'} look{app ? 's' : ''}. It can’t run code.</p>
        )}

        {step.at === 'waiting' && !app ? (
          <p className="rp-sheet-status" role="status">
            Confirm in the BeeDazzle window that opened.
          </p>
        ) : step.at === 'installed' ? (
          <p className="rp-sheet-status rp-sheet-ok" role="status">
            <Icon name="check" size={16} />
            Installed. Reload {where.length === 1 && where[0] !== 'every website' ? where[0] : 'the site'} to see it.
          </p>
        ) : step.at === 'sent' ? (
          <div className="rp-sheet-status rp-sheet-ok" role="status">
            <p>Open the BeeDazzle app to finish installing. It shows you the code first.</p>
            <p className="rp-sheet-sub">
              Don’t have the app? <Link to="/docs">Get the app</Link>
            </p>
          </div>
        ) : step.at === 'failed' ? (
          <p className="rp-sheet-status rp-sheet-error" role="alert">
            {step.message}
          </p>
        ) : null}

        <h3 className="rp-sheet-h">The code you’re installing</h3>
        <div className="rp-sheet-files">
          {paths.map((p, i) => (
            <CodeView key={p} path={p} code={files[p]} rawHref={hub.rawUrl(handle, slug, head.n, p)} collapsible defaultOpen={i === 0} maxHeight={340} />
          ))}
        </div>
      </div>
    </Dialog>
  )
}
