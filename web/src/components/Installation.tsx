import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { CopyButton } from './CopyButton'
import { InstallLinuxWindows } from './InstallLinuxWindows'
import { EXTENSION_ZIP } from '../lib/links'
import '../styles/installation.css'

type Release = { version: string; file: string; sha256: string; architecture: string; notarized: boolean }
const VERSION = '0.15.5'
const TERMINAL_INSTALL = "curl --proto '=https' --proto-redir '=https' -fsSL https://beedazzle.app/install-macos.sh | bash -s -- --allow-unnotarized"

/** Shared by the homepage and guide so the short setup stays identical. */
export function Installation() {
  const location = useLocation()
  const [release, setRelease] = useState<Release | null>(null)
  const [checked, setChecked] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/download/macos-release.json', { signal: controller.signal, cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(value => {
        if (value?.version === VERSION && value.architecture === 'arm64' && value.file === `BeeDazzle-macOS-${VERSION}-arm64.zip` && /^[a-f0-9]{64}$/.test(value.sha256) && typeof value.notarized === 'boolean') setRelease(value)
      })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setChecked(true) })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (release?.notarized !== false || location.hash !== '#mac-opening') return
    const frame = requestAnimationFrame(() => document.getElementById('mac-opening')?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [release, location.hash])
  return <div className="installation">
    <section className="install-mac" id="macos" aria-labelledby="install-mac-title">
      <div><p className="install-kicker">Start here</p><h2 id="install-mac-title">Get BeeDazzle</h2><p>Uses your signed-in Claude Code or Codex. No account or API key needed.</p></div>
      <div className="install-download">
        {release ? <a className="button button-yellow" href={`/download/${release.file}`} download>{release.notarized ? 'Download for macOS' : 'Download macOS preview'}</a> : <span className="download-status" role="status">{checked ? 'Mac download not ready yet.' : 'Checking the Mac download…'}</span>}
        <p>Apple Silicon · macOS 13 or later · {release?.notarized ? 'version' : 'preview'} {VERSION}</p>
        <p className="install-small">{release?.notarized === false ? <>Apple hasn’t notarized this preview, so macOS blocks the first opening. <a href="#mac-opening">How to open it</a>. </> : null}Intel Macs are not included in this download.</p>
      </div>
      <ol className="install-steps"><li>Unzip the download and move <strong>BeeDazzle.app</strong> to <strong>Applications</strong>.</li><li>Open BeeDazzle. If it doesn’t find your agent, sign in to Claude Code or Codex and choose <strong>Refresh agents</strong>.</li><li>Pick an open app under <strong>Choose an open app</strong>, click <strong>Open bee panel</strong>, enable it and ask for a change.</li></ol>
      {release?.notarized === false && <details className="install-terminal">
        <summary>Install with Terminal (optional)</summary>
        <p>Quit BeeDazzle, then paste this into Terminal. It installs to Applications and removes the download quarantine from BeeDazzle only, since this preview isn’t notarized.</p>
        <pre><code>{TERMINAL_INSTALL}</code></pre>
        <CopyButton text={TERMINAL_INSTALL} name="Copy Terminal install command" />
        <p><a href="/install-macos.sh" target="_blank" rel="noreferrer">Read the installer script</a> · It checks the checksum and signature first.</p>
      </details>}
      {release?.notarized === false && <aside className="install-mac-approval" id="mac-opening" aria-labelledby="mac-opening-title">
        <h3 id="mac-opening-title">Mac won’t open BeeDazzle?</h3>
        <p>If you see <strong>“Apple could not verify BeeDazzle”</strong>, approve it yourself. Only do this for a copy downloaded from beedazzle.app.</p>
        <ol>
          <li>Open <strong>BeeDazzle.app</strong> once and dismiss the warning.</li>
          <li>Open <strong>System Settings → Privacy &amp; Security</strong> and scroll down to <strong>Security</strong>.</li>
          <li>Click <strong>Open Anyway</strong> next to BeeDazzle, then <strong>Open</strong>.</li>
        </ol>
        <p>No <strong>Open Anyway</strong>? Try opening BeeDazzle again, then go back to Settings.</p>
        <a href="https://support.apple.com/102445" target="_blank" rel="noreferrer">Apple’s instructions ↗</a>
      </aside>}
    </section>
    <InstallLinuxWindows />
    <section className="install-browser" id="extension" aria-labelledby="install-browser-title">
      <div className="install-browser-heading"><div><p className="install-kicker">For websites</p><h2 id="install-browser-title">Add the Chrome extension</h2><p>Chrome only. No Safari yet.</p></div></div>
      <>
        <ol className="install-steps browser-steps"><li><a href={EXTENSION_ZIP} download><strong>Download the extension</strong></a> and unzip it. Keep the <strong>beedazzle</strong> folder somewhere permanent.</li><li>Open <span className="copy-address"><code>chrome://extensions</code><CopyButton text="chrome://extensions" name="Copy Chrome extensions address" size="sm" /></span>Turn on <strong>Developer mode</strong>, click <strong>Load unpacked</strong>, and select the <strong>beedazzle</strong> folder.</li><li>Open BeeDazzle from Chrome’s extensions menu, click <strong>Connect to my agent</strong>, then approve the matching code in the BeeDazzle app.</li></ol>
        <p className="install-last">For JavaScript changes, turn on <strong>Allow User Scripts</strong> in BeeDazzle’s <strong>Details</strong> on that page.</p>
        <p className="install-done">Open a website, click the bee and ask for a change. Keep the app running. <strong>Undo</strong> goes back.</p>
      </>
    </section>
  </div>
}
