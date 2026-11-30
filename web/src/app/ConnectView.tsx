import { useMemo, useState, type FormEvent } from 'react'
import { api, MCP_URL, SCOPES, type CreatedToken, type Scope } from '../api'
import { CopyButton, Snippet } from '../components/CopyButton'
import { Icon } from '../components/Icon'
import { SCOPE_TEXT } from '../lib/labels'
import { EXTENSION_ZIP } from '../lib/links'
import { AgentPrompt, ConnectorUrl } from './AgentPrompt'
import { TLink } from './motion'
import { ViewHeader } from './ViewHeader'

function defaultName(): string {
  const date = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(new Date())
  return `Agent · ${date}`
}

export function ConnectView() {
  const placeholder = useMemo(defaultName, [])
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<Set<Scope>>(() => new Set(SCOPES))
  const [created, setCreated] = useState<CreatedToken | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const toggle = (s: Scope) =>
    setScopes((prev) => {
      const next = new Set(prev)
      if (next.has(s)) next.delete(s)
      else next.add(s)
      return next
    })

  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (!scopes.size) {
      setError('Pick at least one scope.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await api.createToken(
        name.trim() || placeholder,
        SCOPES.filter((s) => scopes.has(s)),
      )
      setCreated(res)
      setName('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the token. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="view">
      <ViewHeader title="Connect" />
      <div className="page">
        <section className="connect-step" aria-labelledby="agent-title">
          <div className="section-head">
            <h2 id="agent-title" className="section-title">
              Connect an agent
            </h2>
            <p className="section-lede">
              For Claude Code, Codex, Gemini CLI, Cursor or any agent that runs on your machine. Paste the prompt into it: it adds TamperAgent to its own
              settings, sets up the launcher so your messages are answered with no session open, and checks the connection.
            </p>
          </div>
          <AgentPrompt />
        </section>

        <details className="disclosure connect-manual" open={created ? true : undefined}>
          <summary>
            <Icon name="chevronRight" size={14} />
            Set up by hand, or with fewer permissions
          </summary>
          <div className="disclosure-body">
            <p className="section-lede">Choose the token’s name and permissions yourself and get the config for each agent. The secret is shown once.</p>

            {created ? (
              <div className="created">
                <div className="secret-box">
                  <div className="secret-head">
                    <Icon name="key" size={14} />
                    <span className="secret-title">{created.token.name}</span>
                    <span className="muted secret-hint">Copy it now. It won't be shown again.</span>
                  </div>
                  <div className="token-line">
                    <span className="token-line-label">Secret</span>
                    <code className="token-value mono">{created.secret}</code>
                    <CopyButton text={created.secret} name="Copy secret" size="sm" />
                  </div>
                  <div className="token-line">
                    <span className="token-line-label">MCP URL</span>
                    <code className="token-value mono">{created.setup.generic_url || MCP_URL}</code>
                    <CopyButton text={created.setup.generic_url || MCP_URL} name="Copy MCP URL" size="sm" />
                  </div>
                </div>
                <div className="snippets">
                  <Snippet title="Claude Code" hint="run in a terminal" text={created.setup.claude_code} />
                  <Snippet title="Codex" hint="~/.codex/config.toml" text={created.setup.codex} />
                  <Snippet title="Gemini CLI" hint="~/.gemini/settings.json" text={created.setup.gemini} />
                  <Snippet title="Cursor" hint="~/.cursor/mcp.json" text={created.setup.cursor} />
                </div>
                <div className="form-actions">
                  <button className="btn btn-sm" onClick={() => setCreated(null)}>
                    Create another token
                  </button>
                  <TLink className="btn btn-ghost btn-sm" to="/dashboard/security">
                    See all tokens
                  </TLink>
                </div>
              </div>
            ) : (
              <form className="field-stack" onSubmit={create}>
                <div className="field-group settings-field">
                  <label className="label" htmlFor="token-name">
                    Name
                  </label>
                  <input
                    id="token-name"
                    name="token-name"
                    className="field"
                    placeholder={placeholder}
                    value={name}
                    maxLength={60}
                    autoComplete="off"
                    onChange={(e) => setName(e.target.value)}
                  />
                  <p className="help-text">Shown in Activity and Security so you can tell agents apart.</p>
                </div>
                <fieldset className="scopes">
                  <legend className="label">What it can do</legend>
                  {SCOPES.map((s) => (
                    <label key={s} className="check-row">
                      <input type="checkbox" checked={scopes.has(s)} onChange={() => toggle(s)} />
                      <span className="check-text">
                        <span className="check-label">
                          {SCOPE_TEXT[s].label} <code className="mono check-id">{s}</code>
                        </span>
                        <span className="check-help">{SCOPE_TEXT[s].text}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <div className="form-actions">
                  <button className="btn" type="submit" disabled={busy}>
                    <Icon name="key" size={14} />
                    {busy ? 'Creating…' : 'Create token'}
                  </button>
                </div>
                {error ? (
                  <p className="error-text" role="alert">
                    {error}
                  </p>
                ) : null}
              </form>
            )}
          </div>
        </details>

        <section className="connect-step" aria-labelledby="connector-title">
          <div className="section-head">
            <h2 id="connector-title" className="section-title">
              Claude.ai and ChatGPT
            </h2>
            <p className="section-lede">
              These connect with OAuth, so there's nothing to copy but the URL. Add a custom connector, paste this URL, then approve it here when asked.
            </p>
          </div>
          <ConnectorUrl url={MCP_URL} />
          <ul className="steps">
            <li>
              <span className="step-name">Claude.ai</span>
              <span className="step-text">Settings, Connectors, Add custom connector.</span>
            </li>
            <li>
              <span className="step-name">ChatGPT</span>
              <span className="step-text">Settings, Connectors, then create a connector (developer mode).</span>
            </li>
          </ul>
        </section>

        <section className="connect-step" aria-labelledby="extension-title" id="extension">
          <div className="section-head">
            <h2 id="extension-title" className="section-title">
              The Chrome extension
            </h2>
            <p className="section-lede">
              Agents work through your browser, so each Chrome profile you want them to use needs the extension, linked to this account.
            </p>
          </div>
          <div className="step-actions">
            <a className="btn" href={EXTENSION_ZIP} download>
              <Icon name="download" size={14} />
              Download extension
            </a>
          </div>
          <ol className="steps numbered">
            <li>
              <span className="step-text">Unzip it, open chrome://extensions, turn on Developer mode, choose Load unpacked and pick the folder.</span>
            </li>
            <li>
              <span className="step-text">
                It opens a page here with a code to link it. Another profile or computer: open its side panel, settings, Link this browser.
              </span>
            </li>
            <li>
              <span className="step-text">
                Check the code matches the one in the extension and approve. Then turn on Allow User Scripts on its Details page.
              </span>
            </li>
          </ol>
        </section>
      </div>
    </div>
  )
}
