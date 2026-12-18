import { useMemo, useState, type FormEvent } from 'react'
import { api, MCP_URL, SCOPES, type CreatedToken, type Scope } from '../api'
import { CopyButton, Snippet } from '../components/CopyButton'
import { Icon } from '../components/Icon'
import { SCOPE_TEXT } from '../lib/labels'
import { track } from '../lib/analytics'
import { CHROME_STORE } from '../lib/links'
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
      setError('Pick at least one permission.')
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
      track('token_created', { scope_count: res.token.scopes.length, all_scopes: res.token.scopes.length === SCOPES.length, from: 'connect' })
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
              For Claude Code, Codex, Gemini CLI, Cursor or any agent on your computer. The prompt adds BeeDazzle to the agent’s settings and sets up the
              launcher, which answers your messages when no session is open.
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
            <p className="section-lede">Pick a name and permissions, then copy the config for your agent. The secret is shown once.</p>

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
                    <code className="token-value mono ph-no-capture">{created.secret}</code>
                    <CopyButton text={created.secret} name="Copy secret" size="sm" />
                  </div>
                  <div className="token-line">
                    <span className="token-line-label">MCP URL</span>
                    <code className="token-value mono">{created.setup.generic_url || MCP_URL}</code>
                    <CopyButton text={created.setup.generic_url || MCP_URL} name="Copy MCP URL" size="sm" />
                  </div>
                </div>
                <div className="snippets ph-no-capture">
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
                    Open Security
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
                  <p className="help-text">Shown in Activity and Security.</p>
                </div>
                <fieldset className="scopes">
                  <legend className="label">Permissions</legend>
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
              Add a custom connector with this URL, then approve it here when asked.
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
              <span className="step-text">Settings, Connectors, Create (developer mode).</span>
            </li>
          </ul>
        </section>

        <section className="connect-step" aria-labelledby="extension-title" id="extension">
          <div className="section-head">
            <h2 id="extension-title" className="section-title">
              Chrome extension
            </h2>
            <p className="section-lede">
              Each Chrome profile agents should use needs the extension, linked to this account.
            </p>
          </div>
          <div className="step-actions">
            <a className="btn" href={CHROME_STORE} target="_blank" rel="noreferrer" onClick={() => track('extension_install_clicked', { from: 'connect' })}>
              <Icon name="externalLink" size={14} />
              Add to Chrome
            </a>
          </div>
          <ol className="steps numbered">
            <li>
              <span className="step-text">Click Add to Chrome on its Chrome Web Store page.</span>
            </li>
            <li>
              <span className="step-text">
                It opens a page here with a code. For another profile or computer: click the bee, Advanced settings, Link this browser.
              </span>
            </li>
            <li>
              <span className="step-text">
                If the code matches the one in the extension, approve. Then turn on Allow User Scripts on its Details page.
              </span>
            </li>
          </ol>
        </section>
      </div>
    </div>
  )
}
