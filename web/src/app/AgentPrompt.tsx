// The one-paste setup: a button that creates a token and copies a prompt the agent follows to
// configure itself (MCP server, token, then a status check). Used by Setup and Connect.
// The prompt holds the secret, so it stays only in this tab's sessionStorage, and only until the
// token is revoked or the person asks for a new one.

import { useEffect, useState } from 'react'
import { api, SCOPES, type CreatedToken } from '../api'
import { CopyButton } from '../components/CopyButton'
import { Icon } from '../components/Icon'
import { track } from '../lib/analytics'
import { copyText } from '../lib/clipboard'

const KEY = 'beedazzle-setup-prompt'

function read(): CreatedToken | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as CreatedToken | null
    return v && typeof v.secret === 'string' && v.setup?.agent_prompt ? v : null
  } catch {
    return null
  }
}

function write(v: CreatedToken | null) {
  try {
    if (v) sessionStorage.setItem(KEY, JSON.stringify(v))
    else sessionStorage.removeItem(KEY)
  } catch {
    /* private mode: the prompt just won't survive a reload */
  }
}

export function tokenName(): string {
  const date = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(new Date())
  return `Agent, ${date}`
}

export function AgentPrompt({ name, onCreated }: { name?: string; onCreated?: (t: CreatedToken) => void }) {
  const [created, setCreated] = useState<CreatedToken | null>(read)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const [error, setError] = useState('')

  // Forget a remembered prompt whose token was revoked (here or elsewhere).
  useEffect(() => {
    if (!created) return
    let alive = true
    api
      .tokens()
      .then((list) => {
        if (alive && !list.some((t) => t.id === created.token.id)) {
          write(null)
          setCreated(null)
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [created])

  const create = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const t = await api.createToken(name || tokenName(), [...SCOPES])
      write(t)
      setCreated(t)
      track('token_created', { scope_count: t.token.scopes.length, all_scopes: t.token.scopes.length === SCOPES.length, from: 'prompt' })
      onCreated?.(t)
      setCopied((await copyText(t.setup.agent_prompt)) ? 'yes' : 'no')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t create the token. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!created) {
    return (
      <div className="prompt-start">
        <button className="btn btn-primary" type="button" onClick={() => void create()} disabled={busy}>
          <Icon name="copy" size={14} />
          {busy ? 'Creating token…' : 'Copy setup prompt'}
        </button>
        <span className="prompt-start-hint">Creates a token with every permission. Revoke it any time in Security.</span>
        {error ? (
          <p className="error-text" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div className="prompt">
      <div className="prompt-head">
        <span className="prompt-title">Setup prompt</span>
        <span className="prompt-token">
          <Icon name="lock" size={12} />
          <code className="mono">{created.token.prefix}…</code>
          <span className="prompt-label">{created.token.name}</span>
        </span>
        <span className="spacer" />
        <button
          className="btn btn-ghost btn-xs"
          type="button"
          onClick={() => {
            write(null)
            setCreated(null)
            setCopied(null)
          }}
        >
          New prompt
        </button>
        <CopyButton text={created.setup.agent_prompt} label="Copy prompt" name="Copy setup prompt" size="xs" className="btn-primary" />
      </div>
      <p className="prompt-status" role="status">
        {copied === 'yes'
          ? 'Copied. Paste it into Claude Code, Codex, Gemini CLI or Cursor and send it.'
          : copied === 'no'
            ? 'Copy it below, then paste it into your agent.'
            : 'Paste it into Claude Code, Codex, Gemini CLI or Cursor and send it.'}{' '}
        It holds a secret, so don’t share it.
      </p>
      <pre className="prompt-body ph-no-capture" tabIndex={0} aria-label="Setup prompt">
        <code>{created.setup.agent_prompt}</code>
      </pre>
    </div>
  )
}

/** For Claude.ai and ChatGPT, which sign in with OAuth: only the URL to paste. */
export function ConnectorUrl({ url }: { url: string }) {
  return (
    <div className="connector">
      <code className="connector-url mono" translate="no">
        {url}
      </code>
      <CopyButton text={url} name="Copy connector URL" size="sm" />
    </div>
  )
}
