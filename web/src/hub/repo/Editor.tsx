// Editing a mod's files in the browser (a suggestion, or the owner's new version): one file at a time
// in a plain monospace text area where Tab adds two spaces, plus a Write/Preview field for Markdown.

import { useDeferredValue, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Files, HubKind } from '../api'
import { DiffView, Counts } from '../CodeView'
import { diffFiles, diffTotals, sortPaths } from '../diff'
import { Markdown } from '../Markdown'
import { HubIcon } from './icons'
import { plural } from './words'

/** The files a site mod may have (server rule); an app mod may have any text files. */
const SITE_FILES = ['mod.json', 'style.css', 'script.js', 'README.md']
const FILE_PATH = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+){0,2}$/
const MAX_FILES = 30

/** Tab inserts two spaces (Shift+Tab is left alone); Esc then Tab moves focus on, as usual. */
function useTabKey() {
  const escaped = useRef(false)
  return (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      escaped.current = true
      return
    }
    if (e.key !== 'Tab' || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || escaped.current) {
      escaped.current = false
      return
    }
    e.preventDefault()
    const ta = e.currentTarget
    // insertText keeps the browser's undo history; setRangeText is the fallback.
    if (!document.execCommand?.('insertText', false, '  ')) {
      ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
}

/** What's wrong with the files, in words, or null. */
export function checkFiles(kind: HubKind, files: Files): string | null {
  const manifest = files['mod.json']
  if (manifest === undefined) return 'A mod needs its mod.json.'
  let parsed: unknown
  try {
    parsed = JSON.parse(manifest)
  } catch (e) {
    return `mod.json isn’t valid JSON yet: ${(e as Error).message.replace(/^JSON\.parse: /, '')}`
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'mod.json must be a JSON object ({ … }).'
  const m = parsed as Record<string, unknown>
  if (m.kind !== kind) return `mod.json must keep "kind": "${kind}".`
  if (kind === 'site') {
    if (!Array.isArray(m.matches) || !m.matches.length || m.matches.some((p) => typeof p !== 'string')) {
      return 'mod.json needs "matches": the sites it runs on, like ["https://www.example.com/*"].'
    }
    const extra = Object.keys(files).filter((p) => !SITE_FILES.includes(p))
    if (extra.length) return `A site mod can only have ${SITE_FILES.join(', ')}. Remove ${extra.join(', ')}.`
  }
  if (Object.keys(files).length > MAX_FILES) return `A mod can have at most ${MAX_FILES} files.`
  for (const [p, text] of Object.entries(files)) {
    if (new TextEncoder().encode(text).length > 200 * 1024) return `${p} is over 200 KB.`
  }
  return null
}

export function FilesEditor({ kind, files, onChange, label = 'Files' }: { kind: HubKind; files: Files; onChange: (files: Files) => void; label?: string }) {
  const paths = sortPaths(Object.keys(files))
  const [active, setActive] = useState(() => paths.find((p) => p.endsWith('.css')) ?? paths.find((p) => p !== 'mod.json') ?? paths[0])
  const [adding, setAdding] = useState(false)
  const [newPath, setNewPath] = useState('')
  const [addError, setAddError] = useState('')
  const onKey = useTabKey()
  const id = useId()
  const current = files[active] !== undefined ? active : paths[0]
  const missing = kind === 'site' ? SITE_FILES.filter((p) => files[p] === undefined) : []
  const canAdd = kind === 'app' ? paths.length < MAX_FILES : missing.length > 0

  const add = (path: string) => {
    const p = path.trim()
    if (!FILE_PATH.test(p) || p.split('/').some((s) => s === '.' || s === '..')) {
      setAddError('Use letters, digits, dots, dashes and underscores, with up to two folders: “native.js”, “themes/dark.css”.')
      return
    }
    if (files[p] !== undefined) {
      setAddError(`There is already a ${p}.`)
      return
    }
    onChange({ ...files, [p]: '' })
    setActive(p)
    setAdding(false)
    setNewPath('')
    setAddError('')
  }

  const remove = (p: string) => {
    const next = { ...files }
    delete next[p]
    onChange(next)
    setActive(sortPaths(Object.keys(next)).find((x) => x !== 'mod.json') ?? 'mod.json')
  }

  const lines = (files[current] ?? '').split('\n').length

  return (
    <div className="rp-editor">
      <div className="rp-editor-tabs" role="tablist" aria-label={label}>
        {paths.map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            id={`${id}-${p}`}
            aria-selected={p === current}
            aria-controls={`${id}-panel`}
            className="rp-editor-tab"
            onClick={() => setActive(p)}
          >
            <HubIcon name="file" size={13} />
            {p}
          </button>
        ))}
        {canAdd && !adding ? (
          kind === 'site' ? (
            missing.map((p) => (
              <button key={p} type="button" className="rp-editor-add" onClick={() => add(p)}>
                <HubIcon name="plus" size={13} />
                {p}
              </button>
            ))
          ) : (
            <button type="button" className="rp-editor-add" onClick={() => setAdding(true)}>
              <HubIcon name="plus" size={13} />
              Add a file
            </button>
          )
        ) : null}
      </div>

      {adding ? (
        <form
          className="rp-editor-new"
          onSubmit={(e) => {
            e.preventDefault()
            add(newPath)
          }}
        >
          <label className="visually-hidden" htmlFor={`${id}-new`}>
            New file name
          </label>
          <input id={`${id}-new`} className="field mono" autoFocus value={newPath} onChange={(e) => setNewPath(e.target.value)} placeholder="native.js" spellCheck={false} />
          <button type="submit" className="btn">
            Add
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setAdding(false)
              setAddError('')
            }}
          >
            Cancel
          </button>
          {addError ? (
            <p className="error-text" role="alert">
              {addError}
            </p>
          ) : null}
        </form>
      ) : null}

      <div className="rp-editor-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${current}`}>
        <div className="rp-editor-head">
          <span className="cv-path">{current}</span>
          <span className="cv-meta">{plural(lines, 'line')}</span>
          <span className="cv-spacer" />
          {current !== 'mod.json' ? (
            <button type="button" className="btn btn-xs btn-ghost" onClick={() => remove(current)}>
              <HubIcon name="trash" size={12} />
              Remove file
            </button>
          ) : null}
        </div>
        <textarea
          key={current}
          className="rp-code-input"
          value={files[current] ?? ''}
          onChange={(e) => onChange({ ...files, [current]: e.target.value })}
          onKeyDown={onKey}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          aria-label={`${current}, editable`}
          rows={Math.min(28, Math.max(12, lines + 2))}
        />
      </div>
      <p className="help-text">Tab adds two spaces. To leave the editor with the keyboard, press Esc, then Tab.</p>
    </div>
  )
}

/** What the edited files change, against `base`, updated as you type. */
export function EditPreview({ base, files, title = 'What changes' }: { base: Files; files: Files; title?: string }) {
  const deferred = useDeferredValue(files)
  const diffs = useMemo(() => diffFiles(base, deferred), [base, deferred])
  const totals = diffTotals(diffs)
  return (
    <section className="rp-preview" aria-label={title}>
      <div className="rp-section-bar">
        <h3 className="rp-h3">{title}</h3>
        {diffs.length ? (
          <p className="rp-section-hint">
            {plural(totals.files, 'file')} <Counts added={totals.added} removed={totals.removed} />
          </p>
        ) : null}
      </div>
      <DiffView diffs={diffs} before={base} after={deferred} empty="Nothing changed yet. Edit a file above and the changes show here." />
    </section>
  )
}

/** A Markdown text area with Write and Preview. */
export function MarkdownField({
  label,
  value,
  onChange,
  placeholder,
  rows = 6,
  maxLength,
  hint,
  autoFocus,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  rows?: number
  maxLength?: number
  hint?: string
  autoFocus?: boolean
}) {
  const [mode, setMode] = useState<'write' | 'preview'>('write')
  const id = useId()
  return (
    <div className="rp-mdfield">
      <div className="rp-mdfield-bar">
        <label className="label" htmlFor={id}>
          {label}
        </label>
        <div className="rp-mdfield-tabs" role="tablist" aria-label={`${label}: write or preview`}>
          <button type="button" role="tab" aria-selected={mode === 'write'} onClick={() => setMode('write')}>
            Write
          </button>
          <button type="button" role="tab" aria-selected={mode === 'preview'} onClick={() => setMode('preview')}>
            Preview
          </button>
        </div>
      </div>
      {mode === 'write' ? (
        <textarea
          id={id}
          className="textarea"
          rows={rows}
          value={value}
          maxLength={maxLength}
          placeholder={placeholder}
          autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <div className="rp-mdfield-preview" id={id} tabIndex={0}>
          {value.trim() ? <Markdown source={value} compact /> : <p className="muted">Nothing to preview yet.</p>}
        </div>
      )}
      <p className="help-text">{hint ?? 'Markdown works: **bold**, *italic*, `code`, lists and links.'}</p>
    </div>
  )
}
