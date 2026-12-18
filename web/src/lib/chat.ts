// A BeeDazzle AI chat as people read it on the Usage page (app/UsageChatView.tsx): what they asked, the
// replies, and every tool call as one short step in plain words, never its JSON. The words follow the
// extension panel's chat labels (LABELS and describeResult in extension/actions.js) for the tools its
// AI has: query_page, save_mod and delete_mod. Any other tool gets the activity log's words.
// Imports name their .ts file so Node's tests (test/chat.test.cjs) load this as it is.
import type { AiChatMessage, AiChatPart } from '../api'
import { TOOL_TEXT } from './labels.ts'

type ToolPart = Extract<AiChatPart, { type: 'tool' }>
type ResultPart = Extract<AiChatPart, { type: 'tool_result' }>

/** One tool call: `text`, then `code` (shown in mono) it was done to, and `note` on how it went. */
export interface ChatStep {
  id: string
  /** unknown: no answer was kept (the chat stopped there, or it was left out of a long chat). */
  state: 'done' | 'failed' | 'unknown'
  text: string
  code?: string
  note?: string
  /** Why it failed, one line. */
  error?: string
  /** What a saved change holds, to show on request. */
  css?: string
  js?: string
  /** Its answer was left out to keep a very long chat small. */
  trimmed: boolean
}

export type ChatTurn =
  | { kind: 'user'; text: string; page: { url: string; title: string } | null; context: string; contextTrimmed: boolean; pictures: number; trimmed: boolean }
  | { kind: 'reply'; text: string; trimmed: boolean }
  | { kind: 'steps'; steps: ChatStep[] }

type UserTurn = Extract<ChatTurn, { kind: 'user' }>

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

const quoted = (name: string) => `“${name}”`

/** A tool answer's JSON object, or null when it is plain text (or cut short). */
function parse(text: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The first line of a sentence, at most 200 characters. */
function line(s: string): string {
  const first =
    s
      .split('\n')
      .find((l) => l.trim())
      ?.trim() ?? ''
  return first.length > 200 ? `${first.slice(0, 199).trimEnd()}…` : first
}

/** Why a tool failed, in its own words: never JSON. */
function errorOf(text: string, data: Record<string, unknown> | null): string {
  if (data) {
    const errors = data.errors
    if (Array.isArray(errors) && typeof errors[0] === 'string') return line(errors[0])
    return typeof data.error === 'string' ? line(data.error) : ''
  }
  const plain = text.replace(/^Error:\s*/, '')
  // JSON cut short (a long answer kept in part) reads as noise.
  return /^\s*[[{]/.test(plain) ? '' : line(plain)
}

const matches = (n: number) => (n === 0 ? 'nothing matched' : `${n} match${n === 1 ? '' : 'es'}`)

/** One tool call and its answer (if one was kept) as a step. */
export function stepOf(call: Pick<ToolPart, 'id' | 'name' | 'input'>, result?: ResultPart): ChatStep {
  const input = call.input ?? {}
  const text = result?.text ?? ''
  const data = result ? parse(text) : null
  const failed = Boolean(result?.error) || (call.name === 'save_mod' && data?.saved === false)
  const state: ChatStep['state'] = !result ? 'unknown' : failed ? 'failed' : 'done'
  const step: ChatStep = { id: call.id, state, text: '', trimmed: Boolean(result?.trimmed) }
  if (failed) step.error = errorOf(text, data) || undefined

  switch (call.name) {
    case 'query_page': {
      const selector = str(input.selector)
      step.text = selector ? 'Looked at' : 'Looked at the page'
      if (selector) step.code = selector
      if (state === 'done' && typeof data?.count === 'number') step.note = matches(data.count)
      break
    }
    case 'save_mod': {
      const name = str(input.name)
      const what = name ? quoted(name) : 'a change'
      const verb = str(input.id) ? 'update' : 'save'
      step.text = failed ? `Couldn't ${verb} ${what}` : `${verb === 'update' ? 'Updated' : 'Saved'} ${what}`
      if (state === 'done' && data?.ranOnCurrentTab === false) step.note = "doesn't apply to this page"
      const css = typeof input.css === 'string' ? input.css.trim() : ''
      const js = typeof input.js === 'string' ? input.js.trim() : ''
      if (css) step.css = css
      if (js) step.js = js
      break
    }
    case 'delete_mod': {
      const name = str(data?.name)
      step.text = failed ? "Couldn't delete a change" : name ? `Deleted ${quoted(name)}` : 'Deleted a change'
      break
    }
    default: {
      const known = TOOL_TEXT[call.name]
      if (known) step.text = known
      else if (call.name) {
        step.text = 'Used'
        step.code = call.name
      } else step.text = 'Used a tool'
    }
  }
  return step
}

/**
 * A chat's messages as turns to read: each question with the page it was asked on, each reply, and
 * the tool calls between them gathered into one run of steps. Tool answers join their calls by id.
 */
export function transcript(messages: AiChatMessage[]): ChatTurn[] {
  const results = new Map<string, ResultPart>()
  const called = new Set<string>()
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'tool_result') results.set(p.id, p)
      if (p.type === 'tool') called.add(p.id)
    }
  }

  const turns: ChatTurn[] = []
  const addStep = (s: ChatStep) => {
    const last = turns.at(-1)
    if (last?.kind === 'steps') last.steps.push(s)
    else turns.push({ kind: 'steps', steps: [s] })
  }

  for (const m of messages) {
    let user: UserTurn | null = null
    const ask = (): UserTurn => {
      if (!user) {
        user = { kind: 'user', text: '', page: null, context: '', contextTrimmed: false, pictures: 0, trimmed: false }
        turns.push(user)
      }
      return user
    }
    for (const p of m.parts) {
      switch (p.type) {
        case 'tool':
          addStep(stepOf(p, results.get(p.id)))
          break
        case 'tool_result':
          // An answer whose call was left out of a long chat still says what happened.
          if (!called.has(p.id)) addStep(stepOf({ id: p.id, name: p.name ?? '', input: {} }, p))
          break
        case 'text': {
          if (m.role === 'assistant') {
            const last = turns.at(-1)
            if (last?.kind === 'reply') {
              last.text = `${last.text}\n\n${p.text}`
              last.trimmed ||= Boolean(p.trimmed)
            } else turns.push({ kind: 'reply', text: p.text, trimmed: Boolean(p.trimmed) })
          } else {
            const u = ask()
            u.text = u.text ? `${u.text}\n\n${p.text}` : p.text
            u.trimmed ||= Boolean(p.trimmed)
          }
          break
        }
        case 'page':
          if (m.role === 'user') ask().page ??= { url: p.url, title: p.title }
          break
        case 'context': {
          if (m.role !== 'user') break
          const u = ask()
          u.context = u.context && p.text ? `${u.context}\n\n${p.text}` : u.context || p.text
          u.contextTrimmed ||= Boolean(p.trimmed)
          break
        }
        case 'picture':
          if (m.role === 'user') ask().pictures++
          break
      }
    }
  }
  return turns
}

/** "news.example.com" from a page's address; anything that isn't one stays as it is. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname || url
  } catch {
    return url
  }
}
