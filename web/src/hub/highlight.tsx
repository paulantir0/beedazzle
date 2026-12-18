// A small syntax highlighter for the hub's code views: CSS, JavaScript, JSON and Markdown.
// It only ever produces React text inside spans (never HTML), so any code is shown as it is. The
// colours are tokens in hub/code.css, readable on the light and the dark code surface.

import type { ReactNode } from 'react'
import './code.css'

export type Lang = 'css' | 'js' | 'json' | 'md' | 'text'

export type TokenType =
  | 'plain'
  | 'comment'
  | 'string'
  | 'number'
  | 'keyword'
  | 'literal'
  | 'selector'
  | 'property'
  | 'func'
  | 'punct'
  | 'atrule'
  | 'heading'
  | 'emph'
  | 'link'
  | 'code'

export type Token = [TokenType, string]

/** The language for a file name, from its extension. */
export function langOf(path: string): Lang {
  const ext = path.toLowerCase().split('.').pop() ?? ''
  if (ext === 'css' || ext === 'scss' || ext === 'less') return 'css'
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs' || ext === 'jsx' || ext === 'ts' || ext === 'tsx') return 'js'
  if (ext === 'json') return 'json'
  if (ext === 'md' || ext === 'markdown') return 'md'
  return 'text'
}

/** The language a fenced code block names (```css, ```javascript …). */
export function langOfFence(info: string): Lang {
  const name = info.trim().toLowerCase()
  if (['css', 'scss', 'less'].includes(name)) return 'css'
  if (['js', 'javascript', 'mjs', 'jsx', 'ts', 'typescript', 'tsx'].includes(name)) return 'js'
  if (['json', 'jsonc'].includes(name)) return 'json'
  if (['md', 'markdown'].includes(name)) return 'md'
  return 'text'
}

/** Above this size a file is shown in one colour: tokenizing it would cost more than it adds. */
const MAX_CHARS = 400_000

/** The file's tokens, one array per line. */
export function highlightLines(code: string, lang: Lang): Token[][] {
  const text = code.replace(/\r\n?/g, '\n')
  const tokens: Token[] =
    text.length > MAX_CHARS
      ? [['plain', text]]
      : lang === 'css'
        ? tokenizeCss(text)
        : lang === 'js'
          ? tokenizeJs(text)
          : lang === 'json'
            ? tokenizeJson(text)
            : lang === 'md'
              ? tokenizeMd(text)
              : [['plain', text]]
  return splitTokens(tokens, text.endsWith('\n'))
}

function splitTokens(tokens: Token[], trailingNewline: boolean): Token[][] {
  const lines: Token[][] = [[]]
  for (const [type, value] of tokens) {
    const parts = value.split('\n')
    parts.forEach((part, i) => {
      if (i > 0) lines.push([])
      if (part) lines[lines.length - 1].push([type, part])
    })
  }
  if (trailingNewline && lines.length > 1 && !lines[lines.length - 1].length) lines.pop()
  return lines
}

/** One line of tokens as spans. */
export function renderTokens(tokens: Token[] | undefined): ReactNode {
  if (!tokens || !tokens.length) return null
  return tokens.map(([type, value], i) =>
    type === 'plain' ? (
      <span key={i}>{value}</span>
    ) : (
      <span key={i} className={`tk-${type}`}>
        {value}
      </span>
    ),
  )
}

/** A whole block of highlighted code (Markdown's fenced code, small snippets). */
export function Highlighted({ code, lang }: { code: string; lang: Lang }) {
  const lines = highlightLines(code, lang)
  return (
    <>
      {lines.map((line, i) => (
        <span key={i}>
          {renderTokens(line)}
          {i < lines.length - 1 ? '\n' : null}
        </span>
      ))}
    </>
  )
}

/* ---------------------------------------------------------------- shared */

class Out {
  tokens: Token[] = []
  push(type: TokenType, value: string) {
    if (!value) return
    const last = this.tokens[this.tokens.length - 1]
    if (last && last[0] === type) last[1] += value
    else this.tokens.push([type, value])
  }
}

/** End of a quoted string starting at `i` (the quote), stopping at a newline if it isn't escaped. */
function stringEnd(s: string, i: number, quote: string): number {
  let j = i + 1
  while (j < s.length) {
    const c = s[j]
    if (c === '\\') j += 2
    else if (c === quote) return j + 1
    else if (c === '\n') return j
    else j++
  }
  return s.length
}

function blockCommentEnd(s: string, i: number): number {
  const end = s.indexOf('*/', i + 2)
  return end < 0 ? s.length : end + 2
}

/* ---------------------------------------------------------------- CSS */

const CSS_NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)?/i
const CSS_HEX = /^#[0-9a-f]{3,8}\b/i
const CSS_WORD = /^-?[a-z_-][\w-]*/i

function tokenizeCss(s: string): Token[] {
  const out = new Out()
  let i = 0
  let depth = 0
  // What the text at the current position is: a selector (or an at-rule's prelude), a property name or a value.
  let mode: 'selector' | 'property' | 'value' = 'selector'

  /** After `{` or `;` inside a block: a nested rule if a `{` comes before the next `;` or `}`. */
  const nextMode = (from: number): 'selector' | 'property' => {
    for (let j = from; j < s.length; j++) {
      const c = s[j]
      if (c === '{') return 'selector'
      if (c === ';' || c === '}') return 'property'
      if (c === '/' && s[j + 1] === '*') j = blockCommentEnd(s, j) - 1
      else if (c === '"' || c === "'") j = stringEnd(s, j, c) - 1
    }
    return 'property'
  }

  while (i < s.length) {
    const c = s[i]
    const rest = () => s.slice(i, i + 200)
    if (c === '/' && s[i + 1] === '*') {
      const end = blockCommentEnd(s, i)
      out.push('comment', s.slice(i, end))
      i = end
      continue
    }
    if (c === '"' || c === "'") {
      const end = stringEnd(s, i, c)
      out.push('string', s.slice(i, end))
      i = end
      continue
    }
    if (c === '{') {
      out.push('punct', c)
      depth++
      i++
      mode = nextMode(i)
      continue
    }
    if (c === '}') {
      out.push('punct', c)
      depth = Math.max(0, depth - 1)
      i++
      mode = depth ? nextMode(i) : 'selector'
      continue
    }
    if (c === ';') {
      out.push('punct', c)
      i++
      mode = depth ? nextMode(i) : 'selector'
      continue
    }
    if (/\s/.test(c)) {
      let j = i
      while (j < s.length && /\s/.test(s[j])) j++
      out.push('plain', s.slice(i, j))
      i = j
      continue
    }
    if (mode === 'selector') {
      if (c === '@') {
        const m = /^@[\w-]+/.exec(rest())
        out.push('atrule', m ? m[0] : c)
        i += m ? m[0].length : 1
        // Its prelude (`screen and (max-width: 600px)`) reads like a value.
        mode = 'value'
        continue
      }
      // A selector runs to the next brace, semicolon, comment or string.
      let j = i
      while (j < s.length && !'{};"\''.includes(s[j]) && !(s[j] === '/' && s[j + 1] === '*')) j++
      const text = s.slice(i, j)
      // Commas between selectors are punctuation; the rest is the selector.
      for (const part of text.split(/(,)/)) out.push(part === ',' ? 'punct' : 'selector', part)
      i = j
      continue
    }
    if (mode === 'property') {
      if (c === ':') {
        out.push('punct', c)
        mode = 'value'
        i++
        continue
      }
      const m = /^[^:;{}\s/]+/.exec(rest())
      const word = m ? m[0] : c
      out.push(word.startsWith('--') || /^[a-z-]+$/i.test(word) ? 'property' : 'plain', word)
      i += word.length
      continue
    }
    // Values
    if (c === '#') {
      const m = CSS_HEX.exec(rest())
      if (m) {
        out.push('number', m[0])
        i += m[0].length
        continue
      }
    }
    if (c === '!') {
      const m = /^!\s*important\b/i.exec(rest())
      if (m) {
        out.push('keyword', m[0])
        i += m[0].length
        continue
      }
    }
    if (/[\d.]/.test(c) || (c === '-' && /[\d.]/.test(s[i + 1] ?? ''))) {
      const m = CSS_NUMBER.exec(rest())
      if (m) {
        out.push('number', m[0])
        i += m[0].length
        continue
      }
    }
    const w = CSS_WORD.exec(rest())
    if (w) {
      out.push(s[i + w[0].length] === '(' ? 'func' : 'plain', w[0])
      i += w[0].length
      continue
    }
    out.push('punct', c)
    i++
  }
  return out.tokens
}

/* ---------------------------------------------------------------- JavaScript */

const JS_KEYWORDS = new Set(
  (
    'await break case catch class const continue debugger default delete do else export extends finally for from function ' +
    'get if import in instanceof let new of return set static super switch throw try typeof var void while with yield async as'
  ).split(' '),
)
const JS_LITERALS = new Set(['true', 'false', 'null', 'undefined', 'this', 'NaN', 'Infinity'])
const JS_NUMBER = /^(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)n?/
const JS_IDENT = /^[\p{L}_$][\p{L}\p{N}_$]*/u

function tokenizeJs(s: string): Token[] {
  const out = new Out()
  let i = 0
  // Whether a `/` here starts a regular expression (true after an operator or at the start).
  let regexOk = true
  // Open template literals: for each, how many braces deep its current ${…} is.
  const templates: number[] = []

  const template = () => {
    // Inside a template string from i: up to the closing backtick or the next ${.
    let j = i
    while (j < s.length) {
      if (s[j] === '\\') j += 2
      else if (s[j] === '`') {
        out.push('string', s.slice(i, j + 1))
        i = j + 1
        templates.pop()
        regexOk = false
        return
      } else if (s[j] === '$' && s[j + 1] === '{') {
        out.push('string', s.slice(i, j))
        out.push('punct', '${')
        i = j + 2
        templates[templates.length - 1] = 1
        regexOk = true
        return
      } else j++
    }
    out.push('string', s.slice(i))
    i = s.length
  }

  while (i < s.length) {
    const c = s[i]
    if (c === '/' && s[i + 1] === '/') {
      let end = s.indexOf('\n', i)
      if (end < 0) end = s.length
      out.push('comment', s.slice(i, end))
      i = end
      continue
    }
    if (c === '/' && s[i + 1] === '*') {
      const end = blockCommentEnd(s, i)
      out.push('comment', s.slice(i, end))
      i = end
      continue
    }
    if (/\s/.test(c)) {
      let j = i
      while (j < s.length && /\s/.test(s[j])) j++
      out.push('plain', s.slice(i, j))
      i = j
      continue
    }
    if (c === '"' || c === "'") {
      const end = stringEnd(s, i, c)
      out.push('string', s.slice(i, end))
      i = end
      regexOk = false
      continue
    }
    if (c === '`') {
      templates.push(0)
      out.push('string', '`')
      i++
      template()
      continue
    }
    if (templates.length && templates[templates.length - 1] > 0) {
      if (c === '{') templates[templates.length - 1]++
      else if (c === '}') {
        templates[templates.length - 1]--
        if (templates[templates.length - 1] === 0) {
          out.push('punct', '}')
          i++
          template()
          continue
        }
      }
    }
    if (c === '/' && regexOk) {
      // A regular expression literal: to the unescaped closing slash outside a [class], then flags.
      let j = i + 1
      let inClass = false
      while (j < s.length && s[j] !== '\n') {
        const ch = s[j]
        if (ch === '/' && !inClass) break
        if (ch === '[') inClass = true
        else if (ch === ']') inClass = false
        j += ch === '\\' ? 2 : 1
      }
      if (s[j] === '/') {
        j++
        while (j < s.length && /[a-z]/i.test(s[j])) j++
        out.push('string', s.slice(i, j))
        i = j
        regexOk = false
        continue
      }
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(s[i + 1] ?? ''))) {
      const m = JS_NUMBER.exec(s.slice(i, i + 100))
      if (m) {
        out.push('number', m[0])
        i += m[0].length
        regexOk = false
        continue
      }
    }
    const id = JS_IDENT.exec(s.slice(i, i + 200))
    if (id) {
      const word = id[0]
      const prev = prevSignificant(out.tokens)
      const afterDot = prev === '.' || prev === '?.'
      let type: TokenType = 'plain'
      if (!afterDot && JS_KEYWORDS.has(word)) type = 'keyword'
      else if (!afterDot && JS_LITERALS.has(word)) type = 'literal'
      else if (/^\s*\(/.test(s.slice(i + word.length, i + word.length + 40))) type = 'func'
      else if (afterDot) type = 'property'
      out.push(type, word)
      i += word.length
      regexOk = type === 'keyword' && !['this', 'super'].includes(word)
      continue
    }
    // Punctuation and operators, a few characters at a time.
    const op = /^(?:\?\.|\.\.\.|=>|[=!]==?|[<>]=?|&&|\|\||\?\?|[-+*/%&|^~!?:;,.()[\]{}<>=@#])/.exec(s.slice(i, i + 4))
    const text = op ? op[0] : c
    out.push('punct', text)
    i += text.length
    regexOk = !(text === ')' || text === ']' || text === '}')
  }
  return out.tokens
}

function prevSignificant(tokens: Token[]): string {
  for (let k = tokens.length - 1; k >= 0; k--) {
    const [type, value] = tokens[k]
    if (type === 'plain' && !value.trim()) continue
    if (type === 'comment') continue
    if (type === 'punct') {
      const v = value.trim()
      return v.endsWith('?.') ? '?.' : v.slice(-1)
    }
    return value
  }
  return ''
}

/* ---------------------------------------------------------------- JSON */

function tokenizeJson(s: string): Token[] {
  const out = new Out()
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '"') {
      const end = stringEnd(s, i, c)
      // A key when a colon follows.
      const isKey = /^\s*:/.test(s.slice(end, end + 20))
      out.push(isKey ? 'property' : 'string', s.slice(i, end))
      i = end
      continue
    }
    if (c === '/' && s[i + 1] === '/') {
      let end = s.indexOf('\n', i)
      if (end < 0) end = s.length
      out.push('comment', s.slice(i, end))
      i = end
      continue
    }
    if (c === '/' && s[i + 1] === '*') {
      const end = blockCommentEnd(s, i)
      out.push('comment', s.slice(i, end))
      i = end
      continue
    }
    const num = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(s.slice(i, i + 60))
    if (num && (c === '-' || /\d/.test(c))) {
      out.push('number', num[0])
      i += num[0].length
      continue
    }
    const word = /^(?:true|false|null)\b/.exec(s.slice(i, i + 6))
    if (word) {
      out.push('literal', word[0])
      i += word[0].length
      continue
    }
    if ('{}[]:,'.includes(c)) {
      out.push('punct', c)
      i++
      continue
    }
    out.push('plain', c)
    i++
  }
  return out.tokens
}

/* ---------------------------------------------------------------- Markdown (line by line) */

function tokenizeMd(s: string): Token[] {
  const out = new Out()
  const lines = s.split('\n')
  let fence: string | null = null
  lines.forEach((line, n) => {
    const nl = n < lines.length - 1 ? '\n' : ''
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      out.push('code', line + nl)
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null
      return
    }
    if (fenceMatch) {
      fence = fenceMatch[1]
      out.push('code', line + nl)
      return
    }
    const heading = /^ {0,3}#{1,6}(?:\s|$)/.exec(line)
    if (heading) {
      out.push('heading', line + nl)
      return
    }
    const quote = /^ {0,3}>\s?/.exec(line)
    const list = /^\s*(?:[-*+]|\d+[.)])\s+/.exec(line)
    let rest = line
    if (quote) {
      out.push('punct', quote[0])
      rest = line.slice(quote[0].length)
    } else if (list) {
      out.push('punct', list[0])
      rest = line.slice(list[0].length)
    }
    mdInline(out, rest)
    out.push('plain', nl)
  })
  return out.tokens
}

function mdInline(out: Out, s: string) {
  const re = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\s][^*\n]*\*|\[[^\]\n]*\]\([^)\s]*\)|<https?:[^>\s]+>|https?:\/\/[^\s<)]+/g
  let last = 0
  for (const m of s.matchAll(re)) {
    out.push('plain', s.slice(last, m.index))
    const t = m[0]
    out.push(t.startsWith('`') ? 'code' : t.startsWith('*') || t.startsWith('_') ? 'emph' : 'link', t)
    last = m.index + t.length
  }
  out.push('plain', s.slice(last))
}
