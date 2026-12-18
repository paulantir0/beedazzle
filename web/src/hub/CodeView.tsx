// Code on the hub: one file with line numbers and colours (CodeView), and what changed between two
// versions, file by file (DiffView). Line numbers are drawn by CSS from data-n, so copying the code
// never copies them. Long lines scroll sideways; the numbers stay put.

import { useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { CopyButton } from '../components/CopyButton'
import { Icon } from '../components/Icon'
import type { Files } from './api'
import { splitLines, type FileDiff } from './diff'
import { highlightLines, langOf, renderTokens, type Token } from './highlight'
import './code.css'

const kb = (n: number) => (n < 1024 ? `${n} bytes` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`)
const bytes = (s: string) => new TextEncoder().encode(s).length
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** One file: name, size, Copy and Raw, then the code. `collapsible` turns the head into a toggle. */
export function CodeView({
  path,
  code,
  rawHref,
  collapsible,
  defaultOpen = true,
  maxHeight,
  className = '',
}: {
  path: string
  code: string
  rawHref?: string
  collapsible?: boolean
  defaultOpen?: boolean
  /** Scroll inside the view past this height (px); the default is the code's own height. */
  maxHeight?: number
  className?: string
}) {
  const [open, setOpen] = useState(defaultOpen)
  const lines = useMemo(() => (open ? highlightLines(code, langOf(path)) : []), [code, path, open])
  const count = splitLines(code).length
  const meta = `${plural(count, 'line')} · ${kb(bytes(code))}`
  const shown = !collapsible || open

  return (
    <section className={`cv ${className}`} aria-label={path}>
      <header className="cv-head">
        {collapsible ? (
          <button type="button" className="cv-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
            <span className="cv-path">{path}</span>
            <span className="cv-meta">{meta}</span>
          </button>
        ) : (
          <>
            <span className="cv-path">{path}</span>
            <span className="cv-meta">{meta}</span>
          </>
        )}
        <span className="cv-spacer" />
        {shown ? (
          <span className="cv-actions">
            <CopyButton text={code} name={`Copy ${path}`} />
            {rawHref ? (
              <a
                className="btn btn-xs"
                href={rawHref}
                target="_blank"
                rel="noopener"
                aria-label={`${path} as plain text`}
                onClick={__TA_MOCK__ ? (e) => openMockRaw(e, code) : undefined}
              >
                Raw
              </a>
            ) : null}
          </span>
        ) : null}
      </header>
      {shown ? (
        count ? (
          <div className="cv-scroll" tabIndex={0} role="region" aria-label={`${path} code`} style={maxHeight ? { maxHeight } : undefined}>
            <pre className="cv-pre hl" style={{ ['--cv-digits' as string]: String(count).length }}>
              <code>
                {lines.map((tokens, i) => (
                  <span key={i} className="cv-row">
                    <span className="cv-n" data-n={i + 1} aria-hidden="true" />
                    <span className="cv-code">{renderTokens(tokens) ?? ' '}</span>
                    {'\n'}
                  </span>
                ))}
              </code>
            </pre>
          </div>
        ) : (
          <p className="cv-empty">This file is empty.</p>
        )
      ) : null}
    </section>
  )
}

/** The demo build has no server to serve raw files: open the text itself. */
function openMockRaw(e: MouseEvent, code: string) {
  e.preventDefault()
  const url = URL.createObjectURL(new Blob([code], { type: 'text/plain;charset=utf-8' }))
  window.open(url, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

const STATUS: Record<FileDiff['status'], string> = {
  added: 'New file',
  removed: 'Removed',
  changed: 'Changed',
  same: 'Unchanged',
}

/** What changed, file by file: removed lines on red, added on green, old and new line numbers. */
export function DiffView({
  diffs,
  before,
  after,
  empty = 'Nothing changed.',
  collapsedPaths,
}: {
  diffs: FileDiff[]
  /** The files the diff starts from (null: everything is new), for colours and the unchanged line count. */
  before: Files | null
  after: Files
  empty?: ReactNode
  /** Files to start collapsed (big ones, generated ones). */
  collapsedPaths?: string[]
}) {
  if (!diffs.length) return <p className="df-none">{empty}</p>
  return (
    <div className="df-list">
      {diffs.map((d) => (
        <FileDiffView key={d.path} diff={d} before={before?.[d.path] ?? null} after={after[d.path] ?? null} defaultOpen={!collapsedPaths?.includes(d.path)} />
      ))}
    </div>
  )
}

/** "+12 −3" with the counts coloured. */
export function Counts({ added, removed, className = '' }: { added: number; removed: number; className?: string }) {
  return (
    <span className={`df-counts ${className}`} aria-label={`${plural(added, 'line')} added, ${plural(removed, 'line')} removed`}>
      <span className="df-plus">+{added.toLocaleString()}</span>
      <span className="df-minus">−{removed.toLocaleString()}</span>
    </span>
  )
}

function FileDiffView({ diff, before, after, defaultOpen }: { diff: FileDiff; before: string | null; after: string | null; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  const lang = langOf(diff.path)
  const oldTokens = useMemo<Token[][]>(() => (open && before ? highlightLines(before, lang) : []), [open, before, lang])
  const newTokens = useMemo<Token[][]>(() => (open && after ? highlightLines(after, lang) : []), [open, after, lang])
  const oldTotal = before ? splitLines(before).length : 0
  const digits = String(Math.max(oldTotal, after ? splitLines(after).length : 0, 1)).length

  const rows: ReactNode[] = []
  let prevOldEnd = 0
  diff.hunks.forEach((h, i) => {
    const gap = (h.oldLines ? h.oldStart : h.oldStart + 1) - prevOldEnd - 1
    if (gap > 0) rows.push(<Gap key={`g${i}`} n={gap} />)
    for (const [j, l] of h.lines.entries()) {
      const tokens = l.kind === 'del' ? oldTokens[(l.old ?? 1) - 1] : newTokens[(l.new ?? 1) - 1]
      rows.push(
        <span key={`${i}.${j}`} className={`df-row df-${l.kind}`}>
          <span className="df-n" data-n={l.old ?? ''} aria-hidden="true" />
          <span className="df-n" data-n={l.new ?? ''} aria-hidden="true" />
          <span className="df-sign" aria-hidden="true">
            {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
          </span>
          <span className="visually-hidden">{l.kind === 'add' ? 'Added: ' : l.kind === 'del' ? 'Removed: ' : ''}</span>
          <span className="df-code">{(tokens ? renderTokens(tokens) : l.text) || ' '}</span>
          {'\n'}
        </span>,
      )
    }
    prevOldEnd = h.oldLines ? h.oldStart + h.oldLines - 1 : h.oldStart
  })
  const tail = oldTotal - prevOldEnd
  if (diff.hunks.length && tail > 0 && diff.status === 'changed') rows.push(<Gap key="tail" n={tail} />)

  return (
    <section className="df-file" aria-label={`${STATUS[diff.status]}: ${diff.path}`}>
      <header className="cv-head">
        <button type="button" className="cv-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
          <span className="cv-path">{diff.path}</span>
        </button>
        <span className={`df-status df-status-${diff.status}`}>{STATUS[diff.status]}</span>
        <span className="cv-spacer" />
        <Counts added={diff.added} removed={diff.removed} />
      </header>
      {open ? (
        rows.length ? (
          <div className="cv-scroll" tabIndex={0} role="region" aria-label={`Changes to ${diff.path}`}>
            <pre className="df-pre hl" style={{ ['--cv-digits' as string]: digits }}>
              <code>{rows}</code>
            </pre>
          </div>
        ) : (
          <p className="cv-empty">{diff.status === 'changed' ? 'Only the line break at the very end of the file changed.' : 'This file is empty.'}</p>
        )
      ) : null}
    </section>
  )
}

function Gap({ n }: { n: number }) {
  return (
    <span className="df-row df-gap">
      <span className="df-gap-text">{plural(n, 'unchanged line')}</span>
      {'\n'}
    </span>
  )
}
