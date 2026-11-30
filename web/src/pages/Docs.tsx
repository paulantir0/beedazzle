// The public "Get set up" page (/docs): install the extension, connect an agent, ask for a change,
// and what to check when something goes wrong. The landing links to the section ids below.
// Every instruction here mirrors what the dashboard, the extension and the server already say
// (SetupView, ConnectView, sidepanel.html, server/src/tokens.js): change them together.

import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { MCP_URL, SCOPES } from '../api'
import { Wordmark } from '../components/Brand'
import { CopyButton } from '../components/CopyButton'
import { ThemeToggle } from '../components/ThemeToggle'
import { SCOPE_TEXT } from '../lib/labels'
import { setTitle } from '../lib/title'
import '../styles/docs.css'

export const DOC_TOC: { id: string; label: string; sub?: boolean }[] = [
  { id: 'install', label: 'Install the extension' },
  { id: 'connect', label: 'Connect an agent' },
  { id: 'claude-code', label: 'Claude Code', sub: true },
  { id: 'codex', label: 'Codex', sub: true },
  { id: 'gemini-cli', label: 'Gemini CLI', sub: true },
  { id: 'cursor', label: 'Cursor', sub: true },
  { id: 'claude-ai', label: 'Claude.ai', sub: true },
  { id: 'chatgpt', label: 'ChatGPT', sub: true },
  { id: 'ask', label: 'Ask for a change' },
  { id: 'launcher', label: 'Answer without a session open' },
  { id: 'permissions', label: 'Permissions and safety' },
  { id: 'own-key', label: 'Use your own API key' },
  { id: 'trouble', label: 'If something goes wrong' },
]

// What the setup prompt writes for each agent (server/src/tokens.js). The token is a stand-in, so
// these are shown, not copied: Connect in the dashboard hands out the same thing with a real token.
const TOKEN = 'ta_agent_…'

const AGENTS: { id: string; name: string; text: ReactNode; where: string; code: string }[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    text: 'One command, run in a terminal. Nothing to edit by hand.',
    where: 'run in a terminal',
    code: `claude mcp add --scope user --transport http beedazzle ${MCP_URL} --header "Authorization: Bearer ${TOKEN}"`,
  },
  {
    id: 'codex',
    name: 'Codex',
    text: (
      <>
        A server entry in <code>~/.codex/config.toml</code> that names an environment variable, and one line in your shell profile (<code>~/.zshrc</code> or{' '}
        <code>~/.bashrc</code>) that sets it to your token.
      </>
    ),
    where: '~/.codex/config.toml',
    code: `[mcp_servers.beedazzle]\nurl = "${MCP_URL}"\nbearer_token_env_var = "BEEDAZZLE_TOKEN"\n\n# then, in your shell profile:\nexport BEEDAZZLE_TOKEN="${TOKEN}"`,
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    text: (
      <>
        An entry under <code>mcpServers</code> in <code>~/.gemini/settings.json</code>. Note the key is <code>httpUrl</code>.
      </>
    ),
    where: '~/.gemini/settings.json',
    code: `{\n  "mcpServers": {\n    "beedazzle": {\n      "httpUrl": "${MCP_URL}",\n      "headers": { "Authorization": "Bearer ${TOKEN}" }\n    }\n  }\n}`,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    text: (
      <>
        An entry under <code>mcpServers</code> in <code>~/.cursor/mcp.json</code>.
      </>
    ),
    where: '~/.cursor/mcp.json',
    code: `{\n  "mcpServers": {\n    "beedazzle": {\n      "url": "${MCP_URL}",\n      "headers": { "Authorization": "Bearer ${TOKEN}" }\n    }\n  }\n}`,
  },
]

const CONNECTORS: { id: string; name: string; where: string }[] = [
  { id: 'claude-ai', name: 'Claude.ai', where: 'In Claude.ai, open Settings, then Connectors, and choose Add custom connector.' },
  { id: 'chatgpt', name: 'ChatGPT', where: 'In ChatGPT, open Settings, then Connectors, and create a connector (this needs developer mode).' },
]

const TROUBLE: { sign: string; fix: ReactNode }[] = [
  {
    sign: 'An agent saves a change but the page stays the same, or the side panel says “One more step”.',
    fix: (
      <>
        Allow User Scripts is off. Agents can still read and click, but the changes they save won’t load. Open <code>chrome://extensions</code>, choose Details under
        BeeDazzle and turn it on.
      </>
    ),
  },
  {
    sign: 'Your agent says no browser is linked yet.',
    fix: (
      <>
        The extension isn’t installed, or was never linked to your account. Go through <a href="#install">Install the extension</a>, or open the side panel’s
        settings and choose Link this browser.
      </>
    ),
  },
  {
    sign: 'Your agent says no linked browser is connected right now.',
    fix: 'Open Chrome. The extension connects on its own, with the side panel closed too.',
  },
  {
    sign: 'The side panel says this browser was unlinked, or that its link expired.',
    fix: 'Open the panel’s settings and choose Link this browser, then approve the code in the tab that opens. A link code lasts 15 minutes; if it expired, start again.',
  },
  {
    sign: 'The BeeDazzle tools don’t show up in your agent after you pasted the prompt.',
    fix: 'Restart the agent’s session. The tools load when it starts.',
  },
  {
    sign: 'The menu says “No agent is listening right now”.',
    fix: (
      <>
        Your message isn’t lost: it waits and is picked up when your agent next listens. Check that the agent is running, or run the{' '}
        <a href="#launcher">launcher</a> so one always answers.
      </>
    ),
  },
  {
    sign: 'Your agent says its token isn’t allowed to use a tool.',
    fix: (
      <>
        The token was made without that permission. Create one that has it on <Link to="/dashboard/connect">Connect</Link>, under Set up by hand, or with fewer
        permissions.
      </>
    ),
  },
  {
    sign: 'The menu doesn’t open, or the panel says “BeeDazzle can’t change this page”.',
    fix: (
      <>
        Chrome keeps extensions out of its own pages, the ones that start with <code>chrome://</code>, and out of the Chrome Web Store. Open a regular website
        and try again.
      </>
    ),
  },
  {
    sign: 'Chrome shows a bar saying BeeDazzle started debugging this browser.',
    fix: 'That is expected while an agent uses real clicks and typing, or reads the network and console. It goes away after a minute of quiet.',
  },
  {
    sign: 'Your sign-in code doesn’t work.',
    fix: 'Codes last 15 minutes, and five wrong tries use one up. Ask for a new code.',
  },
]

/** The section the reader is in: the last one whose top has passed under the bar. */
function useActive(ids: string[]): string {
  const [active, setActive] = useState(ids[0])
  useEffect(() => {
    let frame = 0
    const find = () => {
      frame = 0
      let current = ids[0]
      for (const id of ids) {
        const el = document.getElementById(id)
        if (el && el.getBoundingClientRect().top <= 140) current = id
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) current = ids[ids.length - 1]
      setActive(current)
    }
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(find)
    }
    find()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [ids])
  return active
}

const IDS = DOC_TOC.map((t) => t.id)

export function Docs() {
  const active = useActive(IDS)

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
          BeeDazzle is a Chrome extension and a small hosted service that let your AI agent read, operate and restyle the pages you use, in your own signed-in
          browser. By the end of this page the extension is in Chrome, your agent is connected to it, and you can change a page by asking.
        </p>
      </div>

      <div className="docs-grid">
        <nav className="docs-toc" aria-label="On this page">
          <p className="docs-toc-title">On this page</p>
          <ol className="docs-toc-list">
            {DOC_TOC.map((t) => (
              <li key={t.id} className={t.sub ? 'sub' : undefined}>
                <a href={`#${t.id}`} className={active === t.id ? 'active' : undefined} aria-current={active === t.id ? 'location' : undefined}>
                  {t.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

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

/** What gets written for one agent. Shown without a copy button because the token in it is a stand-in. */
function Shape({ where, code, label }: { where: string; code: string; label: string }) {
  return (
    <div className="docs-code">
      <div className="docs-code-head">
        <span translate="no">{where}</span>
        <Link to="/dashboard/connect">Get it with your token</Link>
      </div>
      <pre tabIndex={0} aria-label={label}>
        <code translate="no">
          {/* In a narrow window a long line wraps: the rest of it hangs two characters in from where the
              line starts, and a --flag is never split. */}
          {code.split('\n').map((line, i) => {
            const hang = `${line.length - line.trimStart().length + 2}ch`
            return (
              <span key={i} className="docs-line" style={{ paddingLeft: hang, textIndent: `-${hang}` }}>
                {line ? line.split(/(--[a-z-]+)/).map((part, j) => (j % 2 ? <span key={j}>{part}</span> : part)) : '\n'}
              </span>
            )
          })}
        </code>
      </pre>
    </div>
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

/** The same complete instructions in both the landing tabs and the standalone guide. */
export function DocsContent({ activeSection }: { activeSection?: string }) {
  return (
        <div className="docs-body">
          {/* ---- install ---- */}
          <section className="docs-sec" id="install" hidden={activeSection !== undefined && activeSection !== 'install'} role={activeSection ? 'tabpanel' : undefined} tabIndex={activeSection ? 0 : undefined} aria-labelledby={activeSection ? 'tab-install' : 'install-title'}>
            <h2 id="install-title" className="docs-h2">
              Install the extension
            </h2>
            <p className="docs-lede">
              Agents work through your browser, so each Chrome profile you want them to use needs the extension, linked to your account. It needs Chrome 135 or
              newer.
            </p>
            <div className="docs-tile">
              <ol className="docs-steps">
                <li>
                  <Link to="/signin">Sign in</Link> with your email. You get a code by email; there is no password. The dashboard opens on Setup, a checklist that
                  ticks each step off as soon as it’s done.
                </li>
                <li>
                  On Setup, choose <b>Download extension</b>. BeeDazzle isn’t in the Chrome Web Store yet, so it installs as an unpacked extension. Unzip it
                  somewhere it can stay, like your Documents folder.
                </li>
                <li>
                  Open the extensions page in Chrome, turn on <b>Developer mode</b> in the top right, choose <b>Load unpacked</b> and pick the unzipped folder.
                  <CopyLine text="chrome://extensions" note="Chrome won’t open this from a link, so paste it into the address bar." />
                </li>
                <li>
                  A tab opens here with a code and the question “Link this browser?”. Check the code matches the one in the extension, then choose <b>Approve</b>.
                </li>
                <li>
                  Back on the extensions page, choose <b>Details</b> under BeeDazzle and turn on <b>Allow User Scripts</b>. Chrome asks for this before any
                  extension can run code on pages. Without it, agents can still read and click, but the changes they save won’t load.
                </li>
              </ol>
            </div>
            <p className="docs-note">
              Another Chrome profile or computer: install the extension there too, open its side panel, open settings and choose <b>Link this browser</b>.
            </p>
            <div className="docs-actions">
              <Link className="docs-pill" to="/dashboard/setup">
                Open Setup
              </Link>
            </div>
          </section>

          {/* ---- connect ---- */}
          <section className="docs-sec" id="connect" hidden={activeSection !== undefined && activeSection !== 'connect'} role={activeSection ? 'tabpanel' : undefined} tabIndex={activeSection ? 0 : undefined} aria-labelledby={activeSection ? 'tab-connect' : 'connect-title'}>
            <h2 id="connect-title" className="docs-h2">
              Connect an agent
            </h2>
            <p className="docs-lede">
              The quick way, for Claude Code, Codex, Gemini CLI, Cursor or any agent that runs on your machine: paste one prompt into it. The dashboard writes the
              prompt with your token in it, so that is where you copy it from.
            </p>
            <div className="docs-tile">
              <ol className="docs-steps">
                <li>
                  In the dashboard, open Setup or Connect and choose <b>Copy setup prompt</b>. This creates a token with every permission and copies the prompt.
                </li>
                <li>
                  Paste it into your agent and send it. The agent adds a server called <code>beedazzle</code> to its own settings and keeps every setting that
                  was already there.
                </li>
                <li>
                  It also installs the <a href="#launcher">launcher</a> as a login service on macOS or Linux, so what you type in the menu is answered even when
                  no agent session is open.
                </li>
                <li>The agent asks you to restart its session. Do that, so the BeeDazzle tools load.</li>
                <li>
                  After the restart it calls the <code>status</code> tool and tells you what it says: which browsers are linked and connected, and what its token
                  may do.
                </li>
              </ol>
            </div>
            <p className="docs-note">
              The prompt holds a secret, so don’t share it. To give an agent fewer permissions, see <a href="#permissions">Permissions and safety</a>.
            </p>
            <div className="docs-actions">
              <Link className="docs-pill" to="/dashboard/connect">
                Open Connect
              </Link>
            </div>

            <h3 className="docs-h3">What the prompt sets up, agent by agent</h3>
            <p className="docs-lede">
              The prompt treats all four the same way: add the server, restart, check. Only the place the server is written differs, shown below with{' '}
              <code>{TOKEN}</code> standing in for your token. To do it yourself, open <Link to="/dashboard/connect">Connect</Link>, choose{' '}
              <b>Set up by hand, or with fewer permissions</b> and create a token: you get each of these with your token filled in, ready to copy. The secret is
              shown once.
            </p>
            <div className="docs-stack">
              {AGENTS.map((a) => (
                <section key={a.id} className="docs-tile docs-agent" id={a.id} aria-labelledby={`${a.id}-title`}>
                  <h4 id={`${a.id}-title`} className="docs-tile-title" translate="no">
                    {a.name}
                  </h4>
                  <p className="docs-tile-text">{a.text}</p>
                  <Shape where={a.where} code={a.code} label={`What the prompt adds for ${a.name}`} />
                </section>
              ))}
            </div>
            <p className="docs-note">Any other agent: BeeDazzle is a Streamable HTTP MCP server at this address, with your token in an Authorization: Bearer header.</p>
            <CopyLine text={MCP_URL} name="Copy MCP URL" />

            <h3 className="docs-h3">Claude.ai and ChatGPT</h3>
            <p className="docs-lede">
              These connect with OAuth, so there is no token and nothing to copy but the address. You approve the connector on beedazzle.app, and you can
              disconnect it any time in Security.
            </p>
            <div className="docs-pair">
              {CONNECTORS.map((c) => (
                <section key={c.id} className="docs-tile" id={c.id} aria-labelledby={`${c.id}-title`}>
                  <h4 id={`${c.id}-title`} className="docs-tile-title" translate="no">
                    {c.name}
                  </h4>
                  <ol className="docs-steps">
                    <li>{c.where}</li>
                    <li>
                      Paste this address.
                      <CopyLine text={MCP_URL} name="Copy connector URL" />
                    </li>
                    <li>
                      A BeeDazzle page opens and asks whether to allow it. It lists what the connector will be able to do and where it returns to. Choose{' '}
                      <b>Allow</b>.
                    </li>
                  </ol>
                </section>
              ))}
            </div>
          </section>

          {/* ---- ask ---- */}
          <section className="docs-sec" id="ask" hidden={activeSection !== undefined && activeSection !== 'ask'} role={activeSection ? 'tabpanel' : undefined} tabIndex={activeSection ? 0 : undefined} aria-labelledby={activeSection ? 'tab-ask' : 'ask-title'}>
            <h2 id="ask-title" className="docs-h2">
              Ask for a change
            </h2>
            <p className="docs-lede">
              Each change your agent makes is saved as a mod: a bit of CSS and/or JavaScript that runs on that site on every visit until you turn it off.
            </p>
            <div className="docs-stack">
              <div className="docs-tile">
                <h3 className="docs-tile-title">The menu</h3>
                <ol className="docs-steps">
                  <li>
                    On any page, press <Keys keys={['Ctrl', 'Shift', 'K']} /> (<Keys keys={['⌘', 'Shift', 'K']} /> on a Mac). A small menu drops in from the top.
                  </li>
                  <li>
                    Type what to change and press <Keys keys={['Enter']} />. The line under the box says whether your agent is listening. If none is, your message
                    waits and is picked up when your agent next listens, or run the <a href="#launcher">launcher</a> so one always is.
                    <ul className="docs-ideas" aria-label="Things to try">
                      <li>“Make this page dark, with a switch to turn it off”</li>
                      <li>“Hide the recommendations sidebar”</li>
                      <li>“Why does the checkout button do nothing? Check the console”</li>
                    </ul>
                  </li>
                  <li>The agent’s answer shows up in the menu, and the page changes.</li>
                </ol>
                <p className="docs-tile-text docs-after-steps">
                  Pressing the shortcut again, <Keys keys={['Esc']} /> or a click outside closes the menu. You can change the shortcut in Chrome:
                </p>
                <CopyLine text="chrome://extensions/shortcuts" />
              </div>

              <div className="docs-pair">
                <div className="docs-tile">
                  <h3 className="docs-tile-title">The side panel</h3>
                  <p className="docs-tile-text">
                    Click the BeeDazzle icon in Chrome’s toolbar, or choose <b>Open panel</b> in the menu. The panel holds the full conversation and shows every
                    step your agent takes. <b>New chat</b> starts over.
                  </p>
                </div>
                <div className="docs-tile">
                  <h3 className="docs-tile-title">Switching mods on and off</h3>
                  <p className="docs-tile-text">
                    The menu lists the changes on the site you’re on, each with a switch: <Keys keys={['↑']} /> <Keys keys={['↓']} /> to pick one,{' '}
                    <Keys keys={['Space']} /> to flip it. The side panel has the same list, with <b>Remove</b> to delete a mod for good.
                  </p>
                </div>
              </div>
            </div>
            <p className="docs-note">
              You can also ask your agent where you normally talk to it: “hide the Shorts shelf on YouTube”, “make Hacker News dark”. Sites in the dashboard lists
              every site you’ve changed, what each mod does, and its code.
            </p>
          </section>

          {/* ---- launcher ---- */}
          <section className="docs-sec" id="launcher" hidden={activeSection !== undefined && activeSection !== 'launcher'} role={activeSection ? 'tabpanel' : undefined} tabIndex={activeSection ? 0 : undefined} aria-labelledby={activeSection ? 'tab-launcher' : 'launcher-title'}>
            <h2 id="launcher-title" className="docs-h2">
              Answer without a session open
            </h2>
            <p className="docs-lede">
              Usually a message waits until your agent listens. The launcher is a small program on your computer that listens for you: each message starts your
              agent in the background, and its answer shows up in the menu or panel. The setup prompt installs it for you on macOS and Linux, starting at login;
              these steps are for doing it by hand.
            </p>
            <div className="docs-tile">
              <ol className="docs-steps">
                <li>
                  Make an agent token in <Link to="/dashboard/connect">Connect</Link>, or use the one from your setup prompt.
                </li>
                <li>
                  Download the launcher. It is one file with nothing to install, and needs Node 18 or later.
                  <CopyLine text={`curl -fsSLo ~/beedazzle-launcher.mjs ${window.location.origin}/download/beedazzle-launcher.mjs`} name="Copy the download command" />
                </li>
                <li>
                  Run it in a terminal with your token, and leave it running. Or put the token in <code>~/.beedazzle/token</code> (private: chmod 600) and leave
                  out <code>BEEDAZZLE_TOKEN</code>:
                  <Shape where="run in a terminal" code={`BEEDAZZLE_TOKEN=${TOKEN} node ~/beedazzle-launcher.mjs`} label="Starting the launcher" />
                </li>
                <li>Ask from the menu or the side panel. Your agent works in the background and answers in the chat.</li>
              </ol>
            </div>
            <p className="docs-note">
              It starts the first agent it finds: Claude Code, Codex, Cursor’s agent or Gemini CLI. Choose one with <code>--agent codex</code>, or any other program
              with <code>--command "my-agent {'{prompt}'}"</code>. The agent gets BeeDazzle’s tools and nothing else on your computer: Claude Code runs with no
              shell and no file access, and Codex in a read-only sandbox. It can do what the token allows. For Gemini CLI, add <code>"trust": true</code> to the
              beedazzle server in <code>~/.gemini/settings.json</code> so it can use the tools with nobody there to approve them. Messages are answered one at a
              time; <Keys keys={['Ctrl', 'C']} /> stops it.
            </p>
          </section>

          {/* ---- permissions ---- */}
          <section className="docs-sec" id="permissions" hidden={activeSection !== undefined && activeSection !== 'permissions'} role={activeSection ? 'tabpanel' : undefined} tabIndex={activeSection ? 0 : undefined} aria-labelledby={activeSection ? 'tab-permissions' : 'permissions-title'}>
            <h2 id="permissions-title" className="docs-h2">
              Permissions and safety
            </h2>
            <p className="docs-lede">
              An agent gets in only with a token you made or a connector you approved. It sees only the tools its permissions allow, and every call is checked on
              the server before it reaches your browser.
            </p>
            <div className="docs-stack">
              <div className="docs-tile">
                <h3 className="docs-tile-title">What an agent can be allowed to do</h3>
                <dl className="docs-scopes">
                  {SCOPES.map((s) => (
                    <div key={s}>
                      <dt>
                        {SCOPE_TEXT[s].label} <code translate="no">{s}</code>
                      </dt>
                      <dd>{SCOPE_TEXT[s].text}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="docs-pair">
                <div className="docs-tile">
                  <h3 className="docs-tile-title">Tokens</h3>
                  <p className="docs-tile-text">
                    The setup prompt makes a token with every permission. For fewer, open <Link to="/dashboard/connect">Connect</Link>, choose{' '}
                    <b>Set up by hand, or with fewer permissions</b>, name the token and tick what it can do. Its secret is shown once, so copy it then.
                  </p>
                </div>
                <div className="docs-tile">
                  <h3 className="docs-tile-title">Revoking</h3>
                  <p className="docs-tile-text">
                    <Link to="/dashboard/security">Security</Link> lists your sessions, browsers, tokens and connectors. Revoke a token, disconnect a connector,
                    unlink a browser or sign out a session. <b>Disconnect everything</b> revokes every token and connector and unlinks every browser; you stay
                    signed in.
                  </p>
                </div>
                <div className="docs-tile">
                  <h3 className="docs-tile-title">The activity log</h3>
                  <p className="docs-tile-text">
                    <Link to="/dashboard/activity">Activity</Link> records every sign-in, token, linked browser, approved connector, mod change and tool call, with
                    the address it came from. For a tool call it keeps the tool, the site and how long it took, never what was sent.
                  </p>
                </div>
                <div className="docs-tile">
                  <h3 className="docs-tile-title">Alerts</h3>
                  <p className="docs-tile-text">
                    You get an email the first time a token, session or browser is used from a new address, with a link to revoke it, and when a browser is linked.
                    Mark an address as known on <Link to="/dashboard/ips">IPs</Link>. Both emails can be switched off in Settings.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* ---- own key ---- */}
          <section className="docs-sec" id="own-key" hidden={activeSection !== undefined && activeSection !== 'own-key'} role={activeSection ? 'tabpanel' : undefined} tabIndex={activeSection ? 0 : undefined} aria-labelledby={activeSection ? 'tab-own-key' : 'own-key-title'}>
            <h2 id="own-key-title" className="docs-h2">
              Use your own API key
            </h2>
            <p className="docs-lede">
              No agent? The side panel can talk to a model directly with your own API key from Anthropic, OpenAI, Google or OpenRouter (which reaches hundreds of
              models with one key). Allow User Scripts still has to be on, as in{' '}
              <a href="#install">Install the extension</a>.
            </p>
            <div className="docs-tile">
              <ol className="docs-steps">
                <li>Click the BeeDazzle icon in Chrome’s toolbar to open the side panel, then open its settings.</li>
                <li>
                  Under <b>Who answers</b>, choose <b>A model of your choice, with your own API key</b>.
                </li>
                <li>
                  Pick the <b>Provider</b> and paste its key. BeeDazzle checks the key and lists the models it can use; pick one and choose <b>Save</b>. You can
                  make a key at{' '}
                  <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
                    Anthropic
                  </a>
                  ,{' '}
                  <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">
                    OpenAI
                  </a>
                  ,{' '}
                  <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
                    Google AI Studio
                  </a>{' '}
                  or{' '}
                  <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">
                    OpenRouter
                  </a>
                  .
                </li>
                <li>Ask for a change in the panel.</li>
              </ol>
            </div>
            <p className="docs-note">
              Each key stays in this browser and is only sent to the provider it belongs to. Models that can’t call tools won’t be able to save changes.{' '}
              <b>Remove key</b> in the same settings deletes the key for the provider shown.
            </p>
          </section>

          {/* ---- trouble ---- */}
          <section className="docs-sec" id="trouble" hidden={activeSection !== undefined && activeSection !== 'trouble'} role={activeSection ? 'tabpanel' : undefined} tabIndex={activeSection ? 0 : undefined} aria-labelledby={activeSection ? 'tab-trouble' : 'trouble-title'}>
            <h2 id="trouble-title" className="docs-h2">
              If something goes wrong
            </h2>
            <p className="docs-lede">
              Ask your agent to call the <code>status</code> tool first: it says which browsers are linked and connected, and what is missing.
            </p>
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
