import { useEffect, useState } from 'react'
import { CopyButton } from './CopyButton'

type Release = { version: string; file: string; sha256: string; architecture: string }
type Platform = 'linux' | 'windows'

const LINUX_INSTALL = "curl --proto '=https' --proto-redir '=https' -fsSL https://beedazzle.app/install-linux.sh | bash"
const WINDOWS_INSTALL = 'irm https://beedazzle.app/install-windows.ps1 | iex'
const ARCHIVE: Record<Platform, (version: string) => string> = {
  linux: version => `BeeDazzle-linux-${version}-x64.tar.gz`,
  windows: version => `BeeDazzle-windows-${version}-x64.zip`,
}

// Linux and Windows release on their own schedule, so each card shows its own manifest's version.
// Only a well-formed manifest naming its own archive is offered.
const isRelease = (platform: Platform, value: unknown): value is Release => {
  const r = value as Partial<Release> | null
  return !!r && typeof r.version === 'string' && /^\d+\.\d+\.\d+$/.test(r.version) && r.architecture === 'x64'
    && r.file === ARCHIVE[platform](r.version) && typeof r.sha256 === 'string' && /^[a-f0-9]{64}$/.test(r.sha256)
}

function useRelease(platform: Platform) {
  const [release, setRelease] = useState<Release | null>(null)
  const [checked, setChecked] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/download/${platform}-release.json`, { signal: controller.signal, cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(value => {
        if (isRelease(platform, value)) setRelease(value)
      })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setChecked(true) })
    return () => controller.abort()
  }, [platform])
  return { release, checked }
}

/** BeeDazzle for Linux and Windows: the same companion in a small Node shell (desktop/host). */
export function InstallLinuxWindows() {
  const linux = useRelease('linux')
  const windows = useRelease('windows')
  return <section className="install-other" id="linux-windows" aria-labelledby="install-other-title">
    <div className="install-other-intro">
      <p className="install-kicker">Also on</p>
      <h2 id="install-other-title">Linux and Windows</h2>
      <p>The same app; its window opens in your browser. Discord on both, Notion on Windows. Other apps are Mac-only for now.</p>
    </div>
    <div className="install-platforms">
      <div className="install-platform" id="linux">
        <h3>Linux</h3>
        {linux.release
          ? <a className="button button-yellow" href={`/download/${linux.release.file}`} download>Download for Linux</a>
          : <span className="download-status" role="status">{linux.checked ? 'Linux download not ready yet.' : 'Checking the Linux download…'}</span>}
        <p className="install-small">64-bit Intel or AMD · Ubuntu 20.04, Debian 10, Fedora 29 or newer{linux.release && <> · version {linux.release.version}</>}</p>
        {linux.release && <>
          <p>Or install from a terminal (no sudo):</p>
          <pre><code>{LINUX_INSTALL}</code></pre>
          <CopyButton text={LINUX_INSTALL} name="Copy Linux install command" />
          <p className="install-small">From the archive: unpack it and run <code>BeeDazzle/BeeDazzle</code>. <a href="/install-linux.sh" target="_blank" rel="noreferrer">Read the installer script</a></p>
        </>}
      </div>
      <div className="install-platform" id="windows">
        <h3>Windows</h3>
        {windows.release
          ? <a className="button button-yellow" href={`/download/${windows.release.file}`} download>Download for Windows</a>
          : <span className="download-status" role="status">{windows.checked ? 'Windows download not ready yet.' : 'Checking the Windows download…'}</span>}
        <p className="install-small">Windows 10 or 11, 64-bit{windows.release && <> · version {windows.release.version}</>} · preview</p>
        {windows.release && <>
          <p>Or paste this into PowerShell (no admin rights):</p>
          <pre><code>{WINDOWS_INSTALL}</code></pre>
          <CopyButton text={WINDOWS_INSTALL} name="Copy Windows install command" />
          <p className="install-small">Not code-signed yet, so Windows may warn if you run <strong>BeeDazzle.cmd</strong> from the zip. The PowerShell install avoids that. <a href="/install-windows.ps1" target="_blank" rel="noreferrer">Read the installer script</a></p>
        </>}
      </div>
    </div>
    <ol className="install-steps"><li>Open <strong>BeeDazzle</strong> from your apps or Start menu.</li><li>If it doesn’t find your agent, sign in to Claude Code or Codex and choose <strong>Refresh agents</strong>.</li><li>Pick Discord or Notion, click <strong>Enable &amp; reopen</strong> and ask for a change. If the app hides in the tray, quit it there first.</li></ol>
  </section>
}
