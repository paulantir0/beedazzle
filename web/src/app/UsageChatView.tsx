import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, type AiChatDetail, type AiRequest } from '../api'
import { ConfirmButton } from '../components/Confirm'
import { Empty } from '../components/Empty'
import { Icon } from '../components/Icon'
import { Loadable } from '../components/Loader'
import { hostOf, transcript, type ChatStep, type ChatTurn } from '../lib/chat'
import { fullDate } from '../lib/time'
import { TLink } from './motion'
import { cost, countFmt, plural, RequestsTable, Section, tokenFmt, VIA } from './UsageParts'
import { ViewHeader } from './ViewHeader'
import '../styles/app/usage.css'

// /dashboard/usage/chats/:id: one kept BeeDazzle AI chat, read back. What was asked and on which page,
// the replies, each tool call as a short step (lib/chat.ts), and the requests it took. Everything the
// chat says is the person's own, so it is marked ph-no-capture: session replays and click capture
// leave it out.

const clockFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })
const dayClockFmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

const USAGE_CHATS = '/dashboard/usage#chats'

export function UsageChatView() {
  const { id = '' } = useParams()
  const [detail, setDetail] = useState<AiChatDetail | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    setDetail(null)
    setError(null)
    api
      .aiChat(id)
      .then((d) => alive && setDetail(d))
      .catch((e: unknown) => alive && setError(e instanceof Error ? e : new Error(String(e))))
    return () => {
      alive = false
    }
  }, [id, attempt])

  return (
    <div className="view">
      <ViewHeader
        title={
          <>
            <TLink className="view-crumb" to={USAGE_CHATS}>
              Usage
            </TLink>
            <span className="view-crumb-sep" aria-hidden="true">
              /
            </span>
            Chat
          </>
        }
      />
      <Loadable ready={Boolean(detail) || Boolean(error)} label="Loading the chat">
        {detail ? (
          <ChatPage detail={detail} />
        ) : error instanceof ApiError && error.status === 404 ? (
          <Empty
            title="This chat isn't here"
            hint="It was deleted, or it belongs to another account."
            action={
              <TLink className="btn btn-sm" to={USAGE_CHATS}>
                Back to Usage
              </TLink>
            }
          />
        ) : (
          <Empty
            title="Could not load the chat"
            hint={error?.message}
            action={
              <button className="btn btn-sm" onClick={() => setAttempt((n) => n + 1)}>
                Retry
              </button>
            }
          />
        )}
      </Loadable>
    </div>
  )
}

function ChatPage({ detail }: { detail: AiChatDetail }) {
  const { chat, requests } = detail
  const navigate = useNavigate()
  const turns = useMemo(() => transcript(chat.messages), [chat.messages])
  const heading = useRef<HTMLHeadingElement>(null)
  const [error, setError] = useState('')

  // Opened from further down the Usage page: start at the top, with focus on the chat's title.
  useEffect(() => {
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [])

  const remove = async () => {
    setError('')
    try {
      await api.deleteAiChat(chat.id)
      navigate(USAGE_CHATS)
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? 'This chat was already deleted.' : e instanceof Error ? e.message : 'Could not delete the chat. Try again.')
    }
  }

  // Requests a few seconds apart read better as times of day; a chat over several days needs the date.
  const oneDay = requests.every((r) => new Date(r.at).toDateString() === new Date(requests[0].at).toDateString())
  const when = (r: AiRequest) => <time title={fullDate(r.at)}>{(oneDay ? clockFmt : dayClockFmt).format(r.at)}</time>

  return (
    <div className="page page-wide usage chat-page">
      <div className="chat-top">
        <header className="chat-head">
          <div className="chat-head-text ph-no-capture">
            <h2 className="chat-title" ref={heading} tabIndex={-1}>
              {chat.title}
            </h2>
            <p className="chat-facts">
              {chat.site ? <span className="mono">{chat.site}</span> : null}
              <span>
                Started <time dateTime={new Date(chat.created_at).toISOString()}>{fullDate(chat.created_at)}</time>
              </span>
              <span>{chat.models.map((m) => m.label || m.id).join(', ')}</span>
            </p>
          </div>
          <div className="chat-head-action">
            <ConfirmButton className="btn btn-sm" question="Delete this chat? Its requests stay in your usage." confirmLabel="Delete" danger onConfirm={remove}>
              Delete chat
            </ConfirmButton>
          </div>
        </header>
        {error ? (
          <p className="form-note bad chat-error" role="alert">
            {error}
          </p>
        ) : null}

        <dl className="chat-stats">
          <div>
            <dt>Paid with</dt>
            <dd>{VIA[chat.via]}</dd>
          </div>
          <div>
            <dt>Requests</dt>
            <dd>{countFmt.format(chat.requests)}</dd>
          </div>
          <div>
            <dt>Tokens in / out</dt>
            <dd title={`${countFmt.format(chat.input_tokens)} in / ${countFmt.format(chat.output_tokens)} out`}>
              {tokenFmt.format(chat.input_tokens)} / {tokenFmt.format(chat.output_tokens)}
            </dd>
          </div>
          <div>
            <dt>Cost</dt>
            <dd>{cost(chat.usd)}</dd>
          </div>
        </dl>
      </div>

      <section aria-labelledby="chat-thread-title" className="sec">
        <h2 id="chat-thread-title" className="section-title">
          Conversation
        </h2>
        {chat.trimmed ? <p className="chat-note">This chat got very long, so some of its older parts were left out to save space.</p> : null}
        {turns.length ? (
          <ol className="chat-thread ph-no-capture">
            {turns.map((t, i) => (
              <Turn key={i} turn={t} />
            ))}
          </ol>
        ) : (
          <Empty compact title="Nothing was kept from this chat." />
        )}
        {chat.ok ? null : (
          <p className="chat-failed">
            <Icon name="alert" size={14} />
            <span>
              Its last request failed: <span className="ph-no-capture">{chat.error ?? 'BeeDazzle AI did not answer.'}</span>
            </span>
          </p>
        )}
      </section>

      <Section id="chat-requests-title" title="Requests" lede={`${plural(requests.length, 'request')} to BeeDazzle AI for this chat, oldest first.`}>
        {requests.length ? <RequestsTable requests={requests} when={when} /> : <Empty compact title="No requests." />}
      </Section>
    </div>
  )
}

function Turn({ turn: t }: { turn: ChatTurn }) {
  if (t.kind === 'reply') {
    return (
      <li className="turn turn-reply">
        <span className="visually-hidden">BeeDazzle AI said:</span>
        <p className="turn-text">{t.text}</p>
        {t.trimmed ? <p className="turn-note">Cut short to save space.</p> : null}
      </li>
    )
  }
  if (t.kind === 'steps') {
    return (
      <li className="turn turn-steps">
        <span className="visually-hidden">{t.steps.length === 1 ? 'One step:' : `${t.steps.length} steps:`}</span>
        <ul className="chat-steps">
          {t.steps.map((s) => (
            <Step key={s.id} step={s} />
          ))}
        </ul>
      </li>
    )
  }
  return (
    <li className="turn turn-user">
      <span className="visually-hidden">You asked:</span>
      {t.text || t.pictures ? (
        <div className="bubble">
          {t.pictures ? (
            <p className="bubble-picture">
              <Icon name="image" size={14} />
              {t.pictures === 1 ? 'Picture (not kept)' : `${t.pictures} pictures (not kept)`}
            </p>
          ) : null}
          {t.text ? <p className="turn-text">{t.text}</p> : null}
          {t.trimmed ? <p className="turn-note">Cut short to save space.</p> : null}
        </div>
      ) : null}
      {t.page ? <PageLine page={t.page} /> : null}
      {t.context || t.contextTrimmed ? (
        <details className="turn-context">
          <summary>
            <Icon name="chevronRight" size={12} />
            What BeeDazzle sent with it
          </summary>
          {t.context ? (
            <pre className="turn-context-body" tabIndex={0}>
              {t.context}
            </pre>
          ) : null}
          {t.contextTrimmed ? <p className="turn-note">{t.context ? 'Part of it was left out to save space.' : 'Left out to save space.'}</p> : null}
        </details>
      ) : null}
    </li>
  )
}

/** "On news.example.com · Harbour festival returns…": where the question was asked. */
function PageLine({ page }: { page: { url: string; title: string } }) {
  return (
    <p className="turn-page" title={page.url}>
      On <span className="mono">{hostOf(page.url)}</span>
      {page.title ? <span className="turn-page-title"> · {page.title}</span> : null}
    </p>
  )
}

/** One tool call: a mark, what it did in plain words, how it went; a saved change shows its code on request. */
function Step({ step: s }: { step: ChatStep }) {
  const [open, setOpen] = useState(false)
  const code = Boolean(s.css || s.js)
  const label = (
    <span className="chat-step-text">
      {s.text}
      {s.code ? (
        <>
          {' '}
          <code className="chat-step-code">{s.code}</code>
        </>
      ) : null}
      {s.state === 'failed' ? <span className="visually-hidden"> (failed)</span> : null}
    </span>
  )
  return (
    <li className={`chat-step ${s.state}`}>
      <span className="chat-step-mark" aria-hidden="true">
        {s.state === 'done' ? <Icon name="check" size={13} /> : s.state === 'failed' ? <Icon name="x" size={13} /> : <span className="chat-step-dot" />}
      </span>
      <div className="chat-step-body">
        <div className="chat-step-line">
          {code ? (
            <button type="button" className="chat-step-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {label}
              <Icon name="chevronRight" size={12} className="chat-step-chev" />
            </button>
          ) : (
            label
          )}
          {s.note ? <span className="chat-step-note">{s.note}</span> : null}
          {s.state === 'unknown' ? <span className="chat-step-note">no answer kept</span> : null}
        </div>
        {s.error ? <p className="chat-step-error">{s.error}</p> : null}
        {s.trimmed ? <p className="chat-step-note">Its answer was left out to save space.</p> : null}
        {open ? (
          <div className="chat-step-code-blocks">
            {s.css ? <CodeBlock label="CSS" code={s.css} /> : null}
            {s.js ? <CodeBlock label="JavaScript" code={s.js} /> : null}
          </div>
        ) : null}
      </div>
    </li>
  )
}

function CodeBlock({ label, code }: { label: string; code: string }) {
  return (
    <figure className="chat-step-code-block">
      <figcaption>{label}</figcaption>
      <pre tabIndex={0} aria-label={label}>
        {code}
      </pre>
    </figure>
  )
}
