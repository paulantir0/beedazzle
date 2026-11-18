import { useMemo, useState, type FormEvent } from 'react'
import { api, MCP_URL, SCOPES, type CreatedToken, type Scope } from '../api'
import { CopyButton, Snippet } from '../components/CopyButton'
import { Icon } from '../components/Icon'
import { SCOPE_TEXT } from '../lib/labels'
import { TLink } from './motion'
import { ViewHeader } from './ViewHeader'

/** Where to get the extension. Unset until the store listing exists. */
const EXTENSION_URL: string | null = null

function defaultName(): string {
  const date = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date())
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
      const res = await api.createToken(name.trim() || placeholder, SCOPES.filter((s) => scopes.has(s)))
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
              Connect a CLI agent
            </h2>
            <p className="section-lede">
              Claude Code, Codex, Gemini CLI and Cursor use a token. Create one, then paste its setup into the agent. The secret is shown once.
            </p>
          </div>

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
                <button className="btn btn-primary" type="submit" disabled={busy}>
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
        </section>

        <section className="connect-step" aria-labelledby="connector-title">
          <div className="section-head">
            <h2 id="connector-title" className="section-title">
              Claude.ai and ChatGPT
            </h2>
            <p className="section-lede">These connect with OAuth, so there's nothing to copy but the URL. Add a custom connector, paste this URL, then approve it here when asked.</p>
          </div>
          <div className="token-line">
            <span className="token-line-label">URL</span>
            <code className="token-value mono">{MCP_URL}</code>
            <CopyButton text={MCP_URL} name="Copy connector URL" size="sm" />
          </div>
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
            <p className="section-lede">Agents work through your browser, so each Chrome profile you want them to use needs the extension, linked to this account.</p>
          </div>
          <ol className="steps numbered">
            <li>
              <span className="step-text">
                {EXTENSION_URL ? (
                  <a href={EXTENSION_URL} target="_blank" rel="noopener noreferrer">
                    Install TamperAgent for Chrome
                  </a>
                ) : (
                  'Install TamperAgent for Chrome'
                )}{' '}
                and pin it from the puzzle-piece menu.
              </span>
            </li>
            <li>
              <span className="step-text">Open its side panel and choose Link this browser. A page opens here with a code.</span>
            </li>
            <li>
              <span className="step-text">Check that the code matches the one in the panel, then approve. The browser shows up in Security.</span>
            </li>
          </ol>
        </section>
      </div>
    </div>
  )
}
