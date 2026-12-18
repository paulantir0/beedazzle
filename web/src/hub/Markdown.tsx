// Markdown for mod descriptions, suggestions and comments, turned into React elements: headings,
// paragraphs, lists, quotes, rules, code (highlighted), bold, italic, strikethrough, inline code and
// links. There is no raw HTML: anything that looks like a tag is shown as text. Links go only to
// http(s) and mailto addresses, open in a new tab and carry rel="nofollow ugc noopener noreferrer";
// a path on this site ("/mods/maya/calm-youtube") stays in the tab, and @handle or @handle/slug links
// to that person or mod. Images are shown as links to the image, so text can't load anything by itself.

import { Fragment, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Highlighted, langOfFence } from './highlight'
import './code.css'

type Block =
  | { t: 'h'; level: number; text: string }
  | { t: 'p'; text: string }
  | { t: 'code'; lang: string; text: string }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'list'; ordered: boolean; start: number; items: Block[][]; tight: boolean }
  | { t: 'hr' }

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const QUOTE = /^ {0,3}> ?/
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])( +|$)/

const isBlank = (l: string) => !l.trim()

/** Lines that end a paragraph without a blank line before them. */
function interrupts(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || HR.test(line) || QUOTE.test(line) || /^ {0,3}([-*+]|1[.)]) +\S/.test(line)
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (isBlank(line)) {
      i++
      continue
    }
    const fence = FENCE.exec(line)
    if (fence) {
      const mark = fence[1]
      const indent = line.length - line.trimStart().length
      const body: string[] = []
      i++
      while (i < lines.length) {
        const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[i])
        if (close && close[1][0] === mark[0] && close[1].length >= mark.length) {
          i++
          break
        }
        body.push(lines[i].slice(Math.min(indent, lines[i].length - lines[i].trimStart().length)))
        i++
      }
      blocks.push({ t: 'code', lang: fence[2] ?? '', text: body.join('\n') })
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      blocks.push({ t: 'h', level: heading[1].length, text: heading[2] ?? '' })
      i++
      continue
    }
    if (HR.test(line)) {
      blocks.push({ t: 'hr' })
      i++
      continue
    }
    if (QUOTE.test(line)) {
      const inner: string[] = []
      while (i < lines.length && !isBlank(lines[i])) {
        // Lines without ">" carry on the quote's paragraph (lazy continuation).
        if (QUOTE.test(lines[i])) inner.push(lines[i].replace(QUOTE, ''))
        else if (interrupts(lines[i])) break
        else inner.push(lines[i])
        i++
      }
      blocks.push({ t: 'quote', blocks: parseBlocks(inner) })
      continue
    }
    const item = ITEM.exec(line)
    if (item) {
      const ordered = /\d/.test(item[2])
      const start = ordered ? parseInt(item[2], 10) : 1
      const items: { width: number; lines: string[] }[] = []
      let tight = true
      let sawBlank = false
      while (i < lines.length) {
        const l = lines[i]
        const m = ITEM.exec(l)
        const nested = items.length > 0 && l.length - l.trimStart().length >= items[items.length - 1].width
        if (m && !nested && /\d/.test(m[2]) === ordered) {
          if (sawBlank && items.length) tight = false
          sawBlank = false
          const width = m[1].length + m[2].length + Math.max(1, Math.min(m[3].length, 4))
          items.push({ width, lines: [l.slice(width)] })
          i++
          continue
        }
        const current = items[items.length - 1]
        if (isBlank(l)) {
          sawBlank = true
          current.lines.push('')
          i++
          continue
        }
        const indent = l.length - l.trimStart().length
        if (indent >= current.width) {
          if (sawBlank) tight = false
          sawBlank = false
          current.lines.push(l.slice(current.width))
          i++
          continue
        }
        if (!sawBlank && !interrupts(l) && !ITEM.test(l)) {
          // Lazy continuation of the item's paragraph.
          current.lines.push(l)
          i++
          continue
        }
        break
      }
      for (const it of items) while (it.lines.length && isBlank(it.lines[it.lines.length - 1])) it.lines.pop()
      blocks.push({ t: 'list', ordered, start, tight, items: items.map((it) => parseBlocks(it.lines)) })
      continue
    }
    const para: string[] = [line]
    i++
    while (i < lines.length && !isBlank(lines[i]) && !interrupts(lines[i])) para.push(lines[i++])
    blocks.push({ t: 'p', text: para.map((l) => l.replace(/^\s+/, '')).join('\n') })
  }
  return blocks
}

/* ---------------------------------------------------------------- inline */

const SAFE_URL = /^(?:https?:\/\/|mailto:)/i

/** A link target we're willing to open, or null. */
export function safeHref(raw: string): string | null {
  const url = raw.trim().replace(/^<|>$/g, '')
  if (!SAFE_URL.test(url)) return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'mailto:') return null
    return parsed.href
  } catch {
    return null
  }
}

/** A path on this site: "/mods/…", never "//host" or "/\\host". */
function sitePath(raw: string): string | null {
  const url = raw.trim()
  return /^\/(?![/\\])[^\s]*$/.test(url) ? url : null
}

function A({ href, children }: { href: string; children: ReactNode }) {
  const path = sitePath(href)
  if (path)
    return (
      <Link to={path} rel="nofollow ugc">
        {children}
      </Link>
    )
  return (
    <a href={href} target="_blank" rel="nofollow ugc noopener noreferrer">
      {children}
    </a>
  )
}

const ESCAPABLE = /[!-/:-@[-`{-~]/
const WORD = /[\p{L}\p{N}]/u

/** Where a link's (destination) ends, starting at the "(": index after ")" and the URL, or null. */
function linkTarget(s: string, open: number): { end: number; url: string } | null {
  let j = open + 1
  while (s[j] === ' ') j++
  let url = ''
  if (s[j] === '<') {
    const close = s.indexOf('>', j)
    if (close < 0) return null
    url = s.slice(j + 1, close)
    j = close + 1
  } else {
    let depth = 0
    const from = j
    while (j < s.length && !/\s/.test(s[j])) {
      if (s[j] === '(') depth++
      else if (s[j] === ')') {
        if (!depth) break
        depth--
      }
      j++
    }
    url = s.slice(from, j)
  }
  while (s[j] === ' ') j++
  // An optional "title": skipped.
  if (s[j] === '"' || s[j] === "'") {
    const close = s.indexOf(s[j], j + 1)
    if (close < 0) return null
    j = close + 1
    while (s[j] === ' ') j++
  }
  if (s[j] !== ')') return null
  return { end: j + 1, url }
}

/** Index of the "]" matching the "[" at `open`, or -1. */
function closingBracket(s: string, open: number): number {
  let depth = 0
  for (let j = open; j < s.length; j++) {
    if (s[j] === '\\') j++
    else if (s[j] === '`') {
      const run = /^`+/.exec(s.slice(j))![0]
      const close = s.indexOf(run, j + run.length)
      if (close > 0) j = close + run.length - 1
    } else if (s[j] === '[') depth++
    else if (s[j] === ']' && --depth === 0) return j
  }
  return -1
}

/** Where emphasis opened at `i` with `delim` closes, or -1. */
function closingDelim(s: string, i: number, delim: string): number {
  const from = i + delim.length
  if (from >= s.length || /\s/.test(s[from])) return -1
  let j = from
  while (j < s.length) {
    if (s[j] === '\\') {
      j += 2
      continue
    }
    if (s[j] === '`') {
      const run = /^`+/.exec(s.slice(j))![0]
      const close = s.indexOf(run, j + run.length)
      j = close > 0 ? close + run.length : j + run.length
      continue
    }
    if (s.startsWith(delim, j) && j > from && !/\s/.test(s[j - 1])) {
      const after = s[j + delim.length] ?? ''
      // A single * or _ must not be the start of a ** or __.
      if (delim.length === 1 && after === delim[0]) {
        j += 2
        continue
      }
      // "_" inside words (snake_case) is not emphasis.
      if (delim[0] === '_' && WORD.test(after)) {
        j++
        continue
      }
      return j
    }
    j++
  }
  return -1
}

/** @handle or @handle/slug (handles are 3 to 32 letters, digits and dashes). */
const MENTION = /^@([a-z0-9][a-z0-9-]{1,30}[a-z0-9])(?:\/([a-z0-9][a-z0-9-]{0,79}))?(?![\w-])/i

const BARE_URL = /^(?:https?:\/\/|mailto:)[^\s<]*[^\s<.,:;"')\]!?]/i

function inline(s: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = []
  let buf = ''
  let n = 0
  const flush = () => {
    if (buf) out.push(buf)
    buf = ''
  }
  const push = (node: ReactNode) => {
    flush()
    out.push(<Fragment key={`${key}.${n++}`}>{node}</Fragment>)
  }

  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '\\') {
      if (s[i + 1] === '\n') {
        push(<br />)
        i += 2
        continue
      }
      if (ESCAPABLE.test(s[i + 1] ?? '')) {
        buf += s[i + 1]
        i += 2
        continue
      }
    }
    if (c === '\n') {
      // Two spaces before a line break keep the break; otherwise it's a space.
      if (/ {2,}$/.test(buf)) {
        buf = buf.replace(/ +$/, '')
        push(<br />)
      } else {
        buf = buf.replace(/ +$/, '') + ' '
      }
      i++
      while (s[i] === ' ') i++
      continue
    }
    if (c === '`') {
      const run = /^`+/.exec(s.slice(i))![0]
      const close = s.indexOf(run, i + run.length)
      if (close > 0 && s[close + run.length] !== '`') {
        let code = s.slice(i + run.length, close).replace(/\n/g, ' ')
        if (/^ .* $/.test(code) && code.trim()) code = code.slice(1, -1)
        push(<code>{code}</code>)
        i = close + run.length
        continue
      }
      buf += run
      i += run.length
      continue
    }
    if (c === '!' && s[i + 1] === '[') {
      // Images are shown as a link to the image, never loaded.
      const close = closingBracket(s, i + 1)
      const target = close > 0 && s[close + 1] === '(' ? linkTarget(s, close + 1) : null
      if (target) {
        const alt = s.slice(i + 2, close)
        const href = safeHref(target.url)
        const label = `Image${alt ? `: ${alt}` : ''}`
        push(href ? <A href={href}>{label}</A> : label)
        i = target.end
        continue
      }
    }
    if (c === '[') {
      const close = closingBracket(s, i)
      const target = close > 0 && s[close + 1] === '(' ? linkTarget(s, close + 1) : null
      if (target) {
        const label = inline(s.slice(i + 1, close), `${key}.${n}l`)
        const href = safeHref(target.url) ?? sitePath(target.url)
        push(href ? <A href={href}>{label}</A> : <>{label}</>)
        i = target.end
        continue
      }
    }
    if (c === '<') {
      const auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(s.slice(i))
      if (auto) {
        const href = safeHref(auto[1])
        push(href ? <A href={href}>{auto[1]}</A> : auto[0])
        i += auto[0].length
        continue
      }
    }
    if ((c === 'h' || c === 'H' || c === 'm' || c === 'M') && !WORD.test(s[i - 1] ?? '')) {
      const bare = BARE_URL.exec(s.slice(i, i + 2000))
      if (bare) {
        const href = safeHref(bare[0])
        if (href) {
          push(<A href={href}>{bare[0]}</A>)
          i += bare[0].length
          continue
        }
      }
    }
    if (c === '@' && !/[\p{L}\p{N}._%+-]/u.test(s[i - 1] ?? '')) {
      const at = MENTION.exec(s.slice(i, i + 120))
      if (at) {
        push(<Link to={at[2] ? `/mods/${at[1].toLowerCase()}/${at[2].toLowerCase()}` : `/u/${at[1].toLowerCase()}`}>{at[0]}</Link>)
        i += at[0].length
        continue
      }
    }
    if (c === '~' && s[i + 1] === '~') {
      const close = closingDelim(s, i, '~~')
      if (close > 0) {
        push(<del>{inline(s.slice(i + 2, close), `${key}.${n}d`)}</del>)
        i = close + 2
        continue
      }
    }
    if (c === '*' || c === '_') {
      // "_" between letters (snake_case) never opens emphasis.
      if (!(c === '_' && WORD.test(s[i - 1] ?? ''))) {
        const triple = s.startsWith(c.repeat(3), i) ? closingDelim(s, i, c.repeat(3)) : -1
        if (triple > 0) {
          push(
            <strong>
              <em>{inline(s.slice(i + 3, triple), `${key}.${n}se`)}</em>
            </strong>,
          )
          i = triple + 3
          continue
        }
        const double = s.startsWith(c + c, i) ? closingDelim(s, i, c + c) : -1
        if (double > 0) {
          push(<strong>{inline(s.slice(i + 2, double), `${key}.${n}s`)}</strong>)
          i = double + 2
          continue
        }
        const single = s[i + 1] !== c ? closingDelim(s, i, c) : -1
        if (single > 0) {
          push(<em>{inline(s.slice(i + 1, single), `${key}.${n}e`)}</em>)
          i = single + 1
          continue
        }
      }
      // An unmatched run is just text.
      let j = i
      while (s[j] === c) j++
      buf += s.slice(i, j)
      i = j
      continue
    }
    buf += c
    i++
  }
  flush()
  return out
}

/* ---------------------------------------------------------------- render */

function renderBlocks(blocks: Block[], tight = false, key = 'b'): ReactNode[] {
  return blocks.map((b, i) => {
    const k = `${key}.${i}`
    switch (b.t) {
      case 'h': {
        // The page already has its own title: a description's "#" is a section heading.
        const level = Math.min(6, b.level + 1)
        const Tag = `h${level}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
        return (
          <Tag key={k} className={`md-h md-h${b.level}`}>
            {inline(b.text, k)}
          </Tag>
        )
      }
      case 'p':
        return tight ? <Fragment key={k}>{inline(b.text, k)}</Fragment> : <p key={k}>{inline(b.text, k)}</p>
      case 'code':
        return (
          <pre key={k} className="md-code hl">
            <code>
              <Highlighted code={b.text} lang={langOfFence(b.lang)} />
            </code>
          </pre>
        )
      case 'quote':
        return <blockquote key={k}>{renderBlocks(b.blocks, false, k)}</blockquote>
      case 'hr':
        return <hr key={k} />
      case 'list': {
        const items = b.items.map((item, j) => <li key={j}>{renderBlocks(item, b.tight, `${k}.${j}`)}</li>)
        return b.ordered ? (
          <ol key={k} start={b.start === 1 ? undefined : b.start}>
            {items}
          </ol>
        ) : (
          <ul key={k}>{items}</ul>
        )
      }
    }
  })
}

/** Markdown as React elements. `compact` tightens the spacing for comments and small previews. */
export function Markdown({ source, className = '', compact }: { source: string; className?: string; compact?: boolean }) {
  const blocks = parseBlocks(source.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'))
  if (!blocks.length) return null
  return <div className={['md', compact ? 'md-compact' : '', className].filter(Boolean).join(' ')}>{renderBlocks(blocks)}</div>
}
