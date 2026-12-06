// The public "Get set up" page (/docs): install, ask for a change, other agents, and what to check
// when something goes wrong, all in one column. The landing shows the same content and links to the
// section ids.

import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router'
import { MCP_URL } from '../api'
import { Wordmark } from '../components/Brand'
import { CopyButton } from '../components/CopyButton'
import { ThemeToggle } from '../components/ThemeToggle'
import { setTitle } from '../lib/title'
import { Installation } from '../components/Installation'
import '../styles/docs.css'

const TROUBLE: { sign: string; fix: ReactNode }[] = [
  {
    sign: 'Your agent isn’t found.',
    fix: (
      <>
        Sign in to Claude Code or Codex, then choose <b>Refresh agents</b> in the BeeDazzle app.
      </>
    ),
  },
  {
    sign: 'The extension won’t connect.',
    fix: (
      <>
        Keep the BeeDazzle app open, then choose <b>Connect to my agent</b> again.
      </>
    ),
  },
  {
    sign: 'Nothing changes, or the panel says “One more step”.',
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
    setTitle('Get set up')
    // Arriving from the landing with a #section: the router doesn't scroll there by itself.
    const id = decodeURIComponent(window.location.hash.slice(1))
    if (id) document.getElementById(id)?.scrollIntoView()
  }, [])

  return (
    <main className="docs">
      <header className="docs-nav">
        <div className="docs-nav-in">
          <Link to="/" className="docs-brand" aria-label="BeeDazzle home">
            <Wordmark />
          </Link>
          <nav className="docs-nav-links" aria-label="Site">
            <Link className="docs-nav-link" to="/signin">
              Sign in
            </Link>
            <ThemeToggle />
            <Link className="docs-pill docs-pill-sm" to="/dashboard">
              Dashboard
            </Link>
          </nav>
        </div>
      </header>

      <div className="docs-head">
        <p className="docs-eyebrow">Docs</p>
        <h1 className="docs-title">Get set up</h1>
        <p className="docs-sub">
          Get the app, add the extension, ask for a change.
        </p>
      </div>

      <div className="docs-grid docs-one">
        <DocsContent />
      </div>

      <footer className="docs-foot">
        <Wordmark size={16} className="docs-foot-mark" />
        <span className="docs-foot-text">Your browser, your changes. Agents get in only with a token or connector you approved.</span>
        <Link to="/privacy" className="docs-foot-link">
          Privacy
        </Link>
      </footer>
    </main>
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

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="docs-keys">
      {keys.map((k) => (
        <kbd key={k} className="kbd">
          {k}
        </kbd>
      ))}
    </span>
  )
}

/** The whole setup guide, on the landing and on /docs. */
export function DocsContent() {
  return (
        <div className="docs-body">
          {/* ---- install ---- */}
          <section className="docs-sec" id="install" aria-labelledby="install-mac-title">
            <Installation />
          </section>

          {/* ---- ask ---- */}
          <section className="docs-sec" id="ask" aria-labelledby="ask-title">
            <h2 id="ask-title" className="docs-h2">
              Ask for a change
            </h2>
            <div className="docs-tile">
              <ol className="docs-steps">
                <li>
                  On any page, press <Keys keys={['Ctrl', 'Shift', 'K']} /> (<Keys keys={['⌘', 'Shift', 'K']} /> on a Mac), or click the bee in Chrome’s toolbar.
                </li>
                <li>
                  Type what to change and press <Keys keys={['Enter']} />. Try “make this page dark” or “hide the sidebar”.
                </li>
                <li>The page changes, and stays changed on every visit. Use <b>Undo</b> or the mod’s switch to turn it off.</li>
              </ol>
            </div>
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

