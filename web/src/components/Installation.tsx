// "Get started": pick macOS, Windows or Linux (yours is picked for you), then four numbered steps for
// that computer: download, install and open, set up the browser, ask for a change. Shown on the
// homepage and on /docs. #macos, #windows and #linux (and #mac-opening) pick that computer; #extension
// is the extension step. Downloads are offered only when their release manifest names the right file.

import { useEffect, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { CopyButton } from './CopyButton'
import { EXTENSION_ZIP } from '../lib/links'
import '../styles/get-started.css'

type OS = 'macos' | 'windows' | 'linux'
type Release = { version: string; file: string; sha256: string; architecture: string; notarized?: boolean }

const MAC_VERSION = '0.16.1'
const MAC_TERMINAL = "curl --proto '=https' --proto-redir '=https' -fsSL https://beedazzle.app/install-macos.sh | bash -s -- --allow-unnotarized"
const LINUX_TERMINAL = "curl --proto '=https' --proto-redir '=https' -fsSL https://beedazzle.app/install-linux.sh | bash"
const WINDOWS_POWERSHELL = 'irm https://beedazzle.app/install-windows.ps1 | iex'

const SYSTEMS: { id: OS; name: string; note: string }[] = [
  { id: 'macos', name: 'macOS', note: 'Apple Silicon' },
  { id: 'windows', name: 'Windows', note: '10 or 11, 64-bit' },
  { id: 'linux', name: 'Linux', note: '64-bit' },
]

/** Each computer's mark, drawn in currentColor on a 24px grid: four panes, an apple with a bite and a leaf, a penguin. */
function OsLogo({ os }: { os: OS }) {
  return (
    <svg className="gs-os-logo" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {os === 'windows' ? (
        <path d="M3 3h8.4v8.4H3zM12.6 3H21v8.4h-8.4zM3 12.6h8.4V21H3zM12.6 12.6H21V21h-8.4z" />
      ) : os === 'macos' ? (
        <>
          <path d="M12 7.6C13.6 6.6 16.8 6.4 18.6 8.8C16.4 10 16.2 13.4 19 14.6C18.3 16.8 16.6 19.6 14.8 20.2C13.8 20.5 13.1 19.9 12 19.9C10.9 19.9 10.2 20.5 9.2 20.2C7 19.5 4.8 15.6 5 12.2C5.2 8.8 7.4 7 9.4 7C10.6 7 11.2 7.6 12 7.6Z" />
          <path d="M12.2 6.4C12.1 4.6 13.4 3 15.4 2.8C15.5 4.7 14.1 6.3 12.2 6.4Z" />
        </>
      ) : (
        <>
          <path
            fillRule="evenodd"
            d="M12 2.5C15.4 2.5 17 5.4 17 8.6C17 10 17.8 11.2 18.4 12.6C19.3 14.8 19.2 18 17.6 19.8C16.2 21.2 14.2 21.5 12 21.5C9.8 21.5 7.8 21.2 6.4 19.8C4.8 18 4.7 14.8 5.6 12.6C6.2 11.2 7 10 7 8.6C7 5.4 8.6 2.5 12 2.5ZM8.1 15.6a3.9 4.9 0 1 0 7.8 0a3.9 4.9 0 1 0 -7.8 0ZM9.2 7.2a1 1 0 1 0 2 0a1 1 0 1 0 -2 0ZM12.8 7.2a1 1 0 1 0 2 0a1 1 0 1 0 -2 0ZM10.9 9.3L12 8.7L13.1 9.3L12 10.1Z"
          />
          <path d="M7.1 22a2.2 0.9 0 1 0 4.4 0a2.2 0.9 0 1 0 -4.4 0ZM12.5 22a2.2 0.9 0 1 0 4.4 0a2.2 0.9 0 1 0 -4.4 0Z" />
        </>
      )}
    </svg>
  )
}

const FROM_HASH: Record<string, OS> = { '#macos': 'macos', '#mac-opening': 'macos', '#mac-browser-setup': 'macos', '#windows': 'windows', '#linux': 'linux', '#linux-windows': 'windows' }

const sha = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

/** Only a well-formed manifest naming its own archive is offered. The Mac card is pinned to MAC_VERSION. */
function valid(os: OS, value: unknown): value is Release {
  const r = value as Partial<Release> | null
  if (!r || !sha(r.sha256) || typeof r.version !== 'string') return false
  if (os === 'macos') return r.version === MAC_VERSION && r.architecture === 'arm64' && r.file === `BeeDazzle-macOS-${MAC_VERSION}-arm64.zip` && typeof r.notarized === 'boolean'
  const file = os === 'linux' ? `BeeDazzle-linux-${r.version}-x64.tar.gz` : `BeeDazzle-windows-${r.version}-x64.zip`
  return /^\d+\.\d+\.\d+$/.test(r.version) && r.architecture === 'x64' && r.file === file
}

function useRelease(os: OS) {
  const [release, setRelease] = useState<Release | null>(null)
  const [checked, setChecked] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/download/${os}-release.json`, { signal: controller.signal, cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((value) => {
        if (valid(os, value)) setRelease(value)
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setChecked(true)
      })
    return () => controller.abort()
  }, [os])
  return { release, checked }
}

function detect(): OS {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  const platform = `${nav.userAgentData?.platform ?? ''} ${nav.platform ?? ''} ${nav.userAgent}`.toLowerCase()
  if (platform.includes('win')) return 'windows'
  if (platform.includes('linux') && !platform.includes('android')) return 'linux'
  return 'macos'
}

function Step({ n, title, id, children }: { n: number; title: ReactNode; id?: string; children: ReactNode }) {
  return (
    <li className="gs-step" id={id}>
      <span className="gs-num" aria-hidden="true">
        {n}
      </span>
      <div className="gs-step-body">
        <h3 className="gs-step-title">{title}</h3>
        {children}
      </div>
    </li>
  )
}

function Command({ text, name }: { text: string; name: string }) {
  return (
    <div className="gs-command">
      <pre>
        <code translate="no">{text}</code>
      </pre>
      <CopyButton text={text} name={name} />
    </div>
  )
}

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="gs-keys">
      {keys.map((k) => (
        <kbd key={k}>{k}</kbd>
      ))}
    </span>
  )
}

function MacBrowserSetup() {
  const { search } = useLocation()
  const [browser, setBrowser] = useState(() => {
    const requested = new URLSearchParams(search).get('browser')
    if (requested === 'chrome' || requested === 'safari') return requested
    return /Chrome\//.test(navigator.userAgent) ? 'chrome' : 'safari'
  })
  const safari = browser === 'safari'

  return (
    <>
      <p>Style websites without an extension. With the side toggle on, BeeDazzle shows this guide once per browser.</p>
      <div className="gs-box gs-browser-guide">
        <div className="gs-browsers" role="group" aria-label="Choose your Mac browser">
          <button type="button" aria-pressed={safari} onClick={() => setBrowser('safari')}>Safari</button>
          <button type="button" aria-pressed={!safari} onClick={() => setBrowser('chrome')}>Chrome</button>
        </div>
        <ol className="gs-sub-steps" aria-live="polite" aria-atomic="true">
          {safari ? (
            <>
              <li>In <b>Safari → Settings → Advanced</b>, turn on <b>Show features for web developers</b>.</li>
              <li>In <b>Settings → Developer</b>, turn on <b>Allow JavaScript from Apple Events</b>.</li>
            </>
          ) : (
            <>
              <li>In Chrome’s menu bar, open <b>View → Developer</b>.</li>
              <li>Turn on <b>Allow JavaScript from Apple Events</b>.</li>
            </>
          )}
          <li>On a website, click the bee at the right edge and ask for a change. When macOS asks, allow BeeDazzle to control {safari ? 'Safari' : 'Chrome'}.</li>
        </ol>
        <p>Missed the popup? Click the bee → <b>Setup</b> to reopen it.</p>
      </div>
      <p className="gs-meta">Apps with Automation access can run scripts on pages. Only allow apps you trust.</p>
    </>
  )
}

/** The setup guide. `title` shows its own "Get started" heading (off where the page already has one). */
export function Installation({ title = true }: { title?: boolean }) {
  const location = useLocation()
  const [os, setOs] = useState<OS>(() => FROM_HASH[location.hash] ?? detect())
  const mac = useRelease('macos')
  const windows = useRelease('windows')
  const linux = useRelease('linux')

  useEffect(() => {
    const picked = FROM_HASH[location.hash]
    if (picked) setOs(picked)
  }, [location.hash])

  // The preview warning appears above the browser guide after the download manifest loads.
  // Keep direct links aligned even on a slow connection.
  useEffect(() => {
    if (os !== 'macos' || !mac.checked || !['#mac-opening', '#mac-browser-setup', '#extension'].includes(location.hash)) return
    const id = location.hash === '#mac-opening' ? 'mac-opening' : 'extension'
    const frame = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [mac.checked, os, location.hash])

  const system = SYSTEMS.find((s) => s.id === os)!
  const { release, checked } = os === 'macos' ? mac : os === 'windows' ? windows : linux
  const unnotarized = os === 'macos' && release?.notarized === false

  return (
    <div className="gs">
      {title ? (
        <div className="gs-head">
          <h2 id="install-title" className="gs-title">
            Get started
          </h2>
          <p className="gs-sub">Uses your signed-in Claude Code or Codex. No account or API key needed.</p>
        </div>
      ) : null}

      <div className="gs-os" role="group" aria-label="Your computer">
        {SYSTEMS.map((s) => (
          <button key={s.id} id={s.id} type="button" aria-pressed={os === s.id} onClick={() => setOs(s.id)}>
            <span className="gs-os-name">
              <OsLogo os={s.id} />
              {s.name}
            </span>
            <span className="gs-os-note">{s.note}</span>
          </button>
        ))}
      </div>

      <ol className="gs-steps" aria-label={`Setup on ${system.name}`}>
        <Step n={1} title="Download the app">
          <div className="gs-download-row">
            {release ? (
              <a className="gs-download" href={`/download/${release.file}`} download>
                {unnotarized ? 'Download macOS preview' : `Download for ${system.name}`}
              </a>
            ) : (
              <p className="gs-status" role="status">
                {checked ? `The ${system.name} download isn’t ready yet.` : `Checking the ${system.name} download…`}
              </p>
            )}
            {os === 'macos' ? <a href="#mac-browser-setup">Set up Safari or Chrome ↓</a> : null}
          </div>
          <p className="gs-meta">
            {os === 'macos' ? (
              <>
                Apple Silicon · macOS 13 or later · {unnotarized ? 'preview' : 'version'} {MAC_VERSION}. Intel Macs aren’t supported.
              </>
            ) : os === 'windows' ? (
              <>Windows 10 or 11, 64-bit{release ? <> · preview {release.version}</> : null}</>
            ) : (
              <>64-bit Intel or AMD · Ubuntu 20.04, Debian 10, Fedora 29 or newer{release ? <> · version {release.version}</> : null}</>
            )}
          </p>
        </Step>

        <Step n={2} title="Install and open it">
          {os === 'macos' ? (
            <p>
              Unzip it, move <b>BeeDazzle.app</b> to <b>Applications</b> and open it from there.
            </p>
          ) : os === 'windows' ? (
            <p>
              Unzip it and run <b>BeeDazzle.cmd</b>. Its window opens in your browser.
            </p>
          ) : (
            <p>
              Unpack it and run <code>BeeDazzle/BeeDazzle</code>. Its window opens in your browser.
            </p>
          )}
          <p>
            If it doesn’t find your agent, sign in to Claude Code or Codex and choose <b>Refresh agents</b>.
          </p>

          {unnotarized ? (
            <aside className="gs-box" id="mac-opening" aria-labelledby="mac-opening-title">
              <h4 id="mac-opening-title">Mac says it can’t check for malware?</h4>
              <p>
                If you see <b>“Apple could not verify BeeDazzle is free of malware”</b> or <b>“developer cannot be verified”</b>, this preview hasn’t been notarized
                by Apple. If you downloaded it from <b>beedazzle.app</b> and choose to trust it, you can allow this copy:
              </p>
              <ol>
                <li>
                  Open <b>BeeDazzle.app</b> once from Applications. Dismiss the warning with <b>Done</b> or <b>Cancel</b>.
                </li>
                <li>
                  Open <b>System Settings → Privacy &amp; Security</b> and scroll down to <b>Security</b>.
                </li>
                <li>
                  Find the BeeDazzle message and click <b>Open Anyway</b> (or <b>Open</b> first, if shown). Confirm, and enter your Mac password or use Touch ID if
                  asked.
                </li>
              </ol>
              <p>
                This allows this copy of BeeDazzle only. No <b>Open Anyway</b>? Try opening BeeDazzle again, then go back to Settings; it’s there for about an hour after the attempt.
              </p>
              <p>
                If the warning says <b>“will damage your computer”</b>, <b>“contains malware”</b>, or <b>“is damaged”</b>, don’t override it. Those are different
                warnings; stop and report the message.
              </p>
              <a href="https://support.apple.com/102445" target="_blank" rel="noreferrer">
                Apple’s instructions ↗
              </a>
            </aside>
          ) : null}

          {unnotarized ? (
            <details className="gs-more">
              <summary>Or install with Terminal</summary>
              <p>Quit BeeDazzle, then paste this into Terminal. It installs to Applications and removes the download quarantine from BeeDazzle only.</p>
              <Command text={MAC_TERMINAL} name="Copy Terminal install command" />
              <p className="gs-meta">
                <a href="/install-macos.sh" target="_blank" rel="noreferrer">
                  Read the installer script
                </a>{' '}
                · It checks the checksum and signature first.
              </p>
            </details>
          ) : null}

          {os === 'windows' && release ? (
            <details className="gs-more">
              <summary>Or install with PowerShell</summary>
              <p>
                Adds BeeDazzle to the Start menu, no admin rights. The app isn’t code-signed yet, so running <b>BeeDazzle.cmd</b> from the zip may show a warning;
                this avoids it.
              </p>
              <Command text={WINDOWS_POWERSHELL} name="Copy Windows install command" />
              <p className="gs-meta">
                <a href="/install-windows.ps1" target="_blank" rel="noreferrer">
                  Read the installer script
                </a>
              </p>
            </details>
          ) : null}

          {os === 'linux' && release ? (
            <details className="gs-more">
              <summary>Or install from a terminal</summary>
              <p>
                Installs to <code>~/.local/opt</code> and adds BeeDazzle to your apps menu. No sudo.
              </p>
              <Command text={LINUX_TERMINAL} name="Copy Linux install command" />
              <p className="gs-meta">
                <a href="/install-linux.sh" target="_blank" rel="noreferrer">
                  Read the installer script
                </a>
              </p>
            </details>
          ) : null}
        </Step>

        <Step n={3} title={os === 'macos' ? <span id="mac-browser-setup">Set up Safari or Chrome</span> : 'Add the Chrome extension'} id="extension">
          {os === 'macos' ? (
            <>
              <MacBrowserSetup />
              <details className="gs-more">
                <summary>Optional Chrome extension for scripts and the side panel</summary>
                <ExtensionSteps />
              </details>
            </>
          ) : (
            <ExtensionSteps />
          )}
        </Step>

        <Step n={4} title="Ask for a change">
          <ul className="gs-asks">
            <li>
              <b>An app:</b>{' '}
              {os === 'macos' ? (
                <>
                  in BeeDazzle, pick it under <b>Choose an open app</b>, click <b>Open bee panel</b> and enable it.
                </>
              ) : (
                <>
                  pick {os === 'windows' ? 'Discord or Notion' : 'Discord'} in BeeDazzle and click <b>Enable &amp; reopen</b>. If it hides in the tray, quit it there
                  first.
                </>
              )}
            </li>
            <li>
              <b>A website:</b>{' '}
              {os === 'macos' ? (
                <>try “Make the article text 20px with more line spacing.” Keep that tab selected. Turn on <b>Restore website styles on return</b> to reapply styles on future visits.</>
              ) : (
                <>click the bee in Chrome, or press <Keys keys={['Ctrl', 'Shift', 'K']} />.</>
              )}
            </li>
          </ul>
          <p>
            Type what you want, like “make this page dark”. <b>Undo</b> goes back.
          </p>
        </Step>
      </ol>
    </div>
  )
}

function ExtensionSteps() {
  return (
    <>
      <ol className="gs-sub-steps">
        <li>
          <a href={EXTENSION_ZIP} download>
            <b>Download the extension</b>
          </a>{' '}
          and unzip it somewhere it can stay.
        </li>
        <li>
          Open{' '}
          <span className="gs-inline-copy">
            <code>chrome://extensions</code>
            <CopyButton text="chrome://extensions" name="Copy Chrome extensions address" size="sm" />
          </span>{' '}
          turn on <b>Developer mode</b>, click <b>Load unpacked</b> and pick the <b>beedazzle</b> folder.
        </li>
        <li>
          Click BeeDazzle in Chrome’s extensions menu, choose <b>Connect to my agent</b> and approve the code in the app.
        </li>
      </ol>
      <p className="gs-meta">
        For JavaScript changes, also turn on <b>Allow User Scripts</b> in BeeDazzle’s <b>Details</b>.
      </p>
    </>
  )
}
