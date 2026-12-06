import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { CopyButton } from './CopyButton'
import { InstallLinuxWindows } from './InstallLinuxWindows'
import { EXTENSION_ZIP } from '../lib/links'
import '../styles/installation.css'

type Release = { version: string; file: string; sha256: string; architecture: string; notarized: boolean }
const VERSION = '0.15.7'
const TERMINAL_INSTALL = "curl --proto '=https' --proto-redir '=https' -fsSL https://beedazzle.app/install-macos.sh | bash -s -- --allow-unnotarized"

/** Shared by the homepage and guide so the short setup stays identical. */
export function Installation() {
  const [params] = useSearchParams()
  const location = useLocation(), navigate = useNavigate()
  const browser = params.get('browser') === 'safari' ? 'safari' : 'chrome'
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
  function choose(value: string) {
    const next = new URLSearchParams(params); next.set('browser', value)
    navigate({ pathname: location.pathname, search: next.toString(), hash: '#extension' }, { replace: true })
  }
  return <div className="installation">
    <section className="install-mac" id="macos" aria-labelledby="install-mac-title">
      <div><p className="install-kicker">Start here</p><h2 id="install-mac-title">Get BeeDazzle</h2><p>Use your signed-in Claude Code or Codex. No BeeDazzle account or API key needed.</p></div>
      <div className="install-download">
        {release ? <a className="button button-yellow" href={`/download/${release.file}`} download>{release.notarized ? 'Download for macOS' : 'Download macOS preview'}</a> : <span className="download-status" role="status">{checked ? 'Mac download is being prepared.' : 'Checking the Mac download…'}</span>}
        <p>Apple Silicon · macOS 13 or later · {release?.notarized ? 'version' : 'preview'} {VERSION}</p>
        <p className="install-small">{release?.notarized === false ? <>Apple hasn’t notarized this preview. If your Mac says it can’t verify the app is free of malware, <a href="#mac-opening">follow these opening steps</a>. </> : null}Intel Macs are not included in this download.</p>
      </div>
      <ol className="install-steps"><li>Unzip the download and move <strong>BeeDazzle.app</strong> to <strong>Applications</strong>.</li><li>Open BeeDazzle from Applications. {release?.notarized === false && <>If macOS blocks it, follow <a href="#mac-opening">the opening steps below</a>. </>}It detects your signed-in agent. If needed, sign in to Claude Code or Codex, then choose <strong>Refresh agents</strong>.</li><li>Open an app or game, choose it from <strong>Choose an open app</strong> in BeeDazzle, and click <strong>Open bee panel</strong>. Enable it and ask for a change.</li></ol>
      {release?.notarized === false && <aside className="install-mac-approval" id="mac-opening" aria-labelledby="mac-opening-title">
        <h3 id="mac-opening-title">Mac says it can’t check for malware?</h3>
        <p>If you see <strong>“Apple could not verify BeeDazzle is free of malware”</strong> or <strong>“developer cannot be verified”</strong>, this preview hasn’t been notarized by Apple. If you downloaded it from <strong>beedazzle.app</strong> and choose to trust it, you can allow this copy:</p>
        <ol>
          <li>Unzip the download, move <strong>BeeDazzle.app</strong> into <strong>Applications</strong>, and open it once from there. Dismiss the warning with <strong>Done</strong> or <strong>Cancel</strong>.</li>
          <li>Open <strong>System Settings → Privacy &amp; Security</strong> and scroll down to <strong>Security</strong>.</li>
          <li>Find the BeeDazzle message and click <strong>Open Anyway</strong> (or <strong>Open</strong> first, if shown). Confirm that you want to open it, and enter your Mac password or use Touch ID if asked.</li>
        </ol>
        <p>This creates an exception for BeeDazzle only. If <strong>Open Anyway</strong> is missing, try opening BeeDazzle again, then return to Settings; the option is available for about an hour after the attempt.</p>
        <p>If the warning says <strong>“will damage your computer”</strong>, <strong>“contains malware”</strong>, or <strong>“is damaged”</strong>, don’t override it. Those are different warnings; stop and report the message.</p>
        <a href="https://support.apple.com/102445" target="_blank" rel="noreferrer">Apple’s instructions for opening an unnotarized app ↗</a>
      </aside>}
      {release?.notarized === false && <details className="install-terminal">
        <summary>Install with Terminal (optional)</summary>
        <p>Quit BeeDazzle, then paste this command into Terminal. It installs in your Applications folder and keeps a backup when updating.</p>
        <p>This preview has not been notarized by Apple. Running this command explicitly allows it by removing the download quarantine from BeeDazzle only. Use it only if you trust BeeDazzle.</p>
        <pre><code>{TERMINAL_INSTALL}</code></pre>
        <CopyButton text={TERMINAL_INSTALL} name="Copy Terminal install command" />
        <p><a href="/install-macos.sh" target="_blank" rel="noreferrer">Read the installer script</a> · Checks the download checksum and app signature before installation.</p>
      </details>}
    </section>
    <InstallLinuxWindows />
    <section className="install-browser" id="extension" aria-labelledby="install-browser-title">
      <div className="install-browser-heading"><div><p className="install-kicker">For websites</p><h2 id="install-browser-title">Add the web extension</h2></div><div className="browser-choice" aria-label="Choose your browser"><button aria-pressed={browser === 'chrome'} onClick={() => choose('chrome')}>Chrome</button><button aria-pressed={browser === 'safari'} onClick={() => choose('safari')}>Safari</button></div></div>
      {browser === 'safari' ? <div className="safari-setup" role="status"><h3>Safari needs its own extension.</h3><p>This release includes the Chrome extension. A Safari version is not available yet, and the Chrome download cannot be activated in Safari.</p><p>To use BeeDazzle on websites today, open the page in Chrome and follow these steps.</p><button className="button button-yellow" onClick={() => choose('chrome')}>Show Chrome setup</button></div> : <>
        <ol className="install-steps browser-steps"><li><a href={EXTENSION_ZIP} download><strong>Download the extension</strong></a> and unzip it. Keep the <strong>beedazzle</strong> folder somewhere permanent.</li><li>Open <span className="copy-address"><code>chrome://extensions</code><CopyButton text="chrome://extensions" name="Copy Chrome extensions address" size="sm" /></span>Turn on <strong>Developer mode</strong>, click <strong>Load unpacked</strong>, and select the <strong>beedazzle</strong> folder.</li><li>Open BeeDazzle from Chrome’s extensions menu, click <strong>Connect to my agent</strong>, then approve the matching code in the BeeDazzle app.</li></ol>
        <p className="install-last">For animated cats and other JavaScript changes, open BeeDazzle’s <strong>Details</strong> in Chrome’s extensions page and enable <strong>Allow User Scripts</strong>.</p>
        <p className="install-done">Open a website, click the bee, and ask for a change. Keep the BeeDazzle app running. Use <strong>Undo</strong> to go back.</p>
      </>}
    </section>
  </div>
}
