// The public "Get set up" page (/docs): install, ask for a change, other agents, and what to check
// when something goes wrong, all in one column. The landing shows the same content and links to the
// section ids.

import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router'
import { MCP_URL } from '../api'
import { Wordmark } from '../components/Brand'
import { CopyButton } from '../components/CopyButton'
import { DashboardButton } from '../components/DashboardButton'
import { ThemeToggle } from '../components/ThemeToggle'
import { watchSectionsRead } from '../lib/analytics'
import { useBillingAvailable } from '../lib/billing'
import { setTitle } from '../lib/title'
import { Installation } from '../components/Installation'
import '../styles/docs.css'

const TROUBLE: { sign: string; fix: ReactNode }[] = [
  {
    sign: 'Your agent isn’t found.',
    fix: (
      <>
        Sign in to Claude Code or Codex, then choose <b>Check again</b> in the BeeDazzle app (<b>Refresh agents</b> on a Mac).
      </>
    ),
  },
  {
    sign: 'Safari or Chrome won’t let the BeeDazzle app change a page on a Mac.',
    fix: (
      <>
        Check <b>Allow JavaScript from Apple Events</b> for this browser. In System Settings → Privacy &amp; Security → Automation, allow BeeDazzle to control it. Retry on a regular website with the same tab selected.
      </>
    ),
  },
  {
    sign: 'The extension won’t connect.',
    fix: (
      <>
        Keep the BeeDazzle app open, then click the bee in Chrome and choose <b>Connect</b>.
      </>
    ),
  },
  {
    sign: 'The Chrome extension says “One more step”.',
    fix: (
      <>
        Turn on <b>Allow User Scripts</b>: <code>chrome://extensions</code>, then Details under BeeDazzle.
      </>
    ),
  },
  {
    sign: 'BeeDazzle can’t change this page.',
    fix: (
      <>
        Chrome keeps extensions out of <code>chrome://</code> pages and the Web Store. Try a regular website.
      </>
    ),
  },
]

export function Docs() {
  useEffect(() => {
    setTitle('Get started')
    // Arriving from the landing with a #section: the router doesn't scroll there by itself.
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (id) document.getElementById(id)?.scrollIntoView()
  }, [])

  return (
    <main className="docs">
      <DocsNav />

      <div className="docs-head">
        <p className="docs-eyebrow">Docs</p>
        <h1 className="docs-title">Get started</h1>
        <p className="docs-sub">
          Uses your signed-in Claude Code or Codex. No account or API key needed.
        </p>
      </div>

      <div className="docs-grid docs-one">
        <DocsContent startTitle={false} />
      </div>

      <DocsFoot />
    </main>
  )
}

/** The bar on /docs and /pricing. Pricing shows once paid plans are on sale; it comes first, so nothing else moves when it does. */
export function DocsNav({ here }: { here?: 'pricing' }) {
  const billing = useBillingAvailable()
  return (
    <header className="docs-nav">
      <div className="docs-nav-in">
        <Link to="/" className="docs-brand" aria-label="BeeDazzle home">
          <Wordmark />
        </Link>
        <nav className="docs-nav-links" aria-label="Site">
          {billing ? (
            <Link className="docs-nav-link" to="/pricing" aria-current={here === 'pricing' ? 'page' : undefined}>
              Pricing
            </Link>
          ) : null}
          <Link className="docs-nav-link" to="/mods">
            Mods
          </Link>
          <ThemeToggle />
          <DashboardButton />
        </nav>
      </div>
    </header>
  )
}

export function DocsFoot() {
  return (
    <footer className="docs-foot">
      <Wordmark size={16} className="docs-foot-mark" />
      <span className="docs-foot-text">Your browser, your changes. Agents get in only with a token or connector you approved.</span>
      <Link to="/terms" className="docs-foot-link">
        Terms
      </Link>
      <Link to="/privacy" className="docs-foot-link">
        Privacy
      </Link>
    </footer>
  )
}

/** Something to copy on one line: an address or a chrome:// page that can't be linked. */
function CopyLine({ text, name, note }: { text: string; name?: string; note?: string }) {
  return (
    <span className="docs-copy-wrap">
      <span className="docs-copy">
        <code translate="no">{text}</code>
        <CopyButton text={text} name={name ?? `Copy ${text}`} size="sm" />
      </span>
      {note ? <span className="docs-copy-note">{note}</span> : null}
    </span>
  )
}

/** The whole setup guide, on the landing and on /docs (which has its own "Get started" heading). */
export function DocsContent({ startTitle = true }: { startTitle?: boolean }) {
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => (body.current ? watchSectionsRead(body.current, '.docs-sec[id]') : undefined), [])
  return (
        <div className="docs-body" ref={body}>
          {/* ---- install ---- */}
          <section className="docs-sec" id="install" {...(startTitle ? { 'aria-labelledby': 'install-title' } : { 'aria-label': 'Get started' })}>
            <Installation title={startTitle} />
            <p className="docs-lede" id="updates">
              On Linux and Windows the app keeps itself up to date: next to its version it says <b>Latest</b>, or offers <b>Update to …</b>, which installs
              the new version in place in one click. With <b>Update BeeDazzle by itself</b> on (in its Settings) it does that on its own while you aren’t using
              it. Your chats and settings stay, and the previous copy is kept next to it.
            </p>
          </section>

          {/* ---- connect ---- */}
          <section className="docs-sec" id="connect" aria-labelledby="connect-title">
            <h2 id="connect-title" className="docs-h2">
              Other agents
            </h2>
            <p className="docs-lede">
              Using Cursor, Gemini CLI, Claude.ai or ChatGPT? Open <b>Connect</b> in the dashboard, copy the setup prompt and paste it into your agent. For Claude.ai
              and ChatGPT, add a custom connector with this address:
            </p>
            <CopyLine text={MCP_URL} name="Copy MCP URL" />
            <div className="docs-actions">
              <Link className="docs-pill" to="/dashboard/connect">
                Open Connect
              </Link>
            </div>
          </section>

          {/* ---- trouble ---- */}
          <section className="docs-sec" id="trouble" aria-labelledby="trouble-title">
            <h2 id="trouble-title" className="docs-h2">
              If something goes wrong
            </h2>
            <dl className="docs-tile docs-trouble">
              {TROUBLE.map((t) => (
                <div key={t.sign}>
                  <dt>{t.sign}</dt>
                  <dd>{t.fix}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
  )
}

