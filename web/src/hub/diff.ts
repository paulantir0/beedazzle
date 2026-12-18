// Line diffs for the mod hub: what a version or a suggestion changed, file by file.
// Myers' O(ND) algorithm on lines (as ids), after trimming the common start and end. Files are up to
// a few thousand lines; if two files differ almost everywhere, the middle is shown as removed then
// added rather than searched for ever.

import type { Files } from './api'

export type LineKind = 'same' | 'add' | 'del'

export interface DiffLine {
  kind: LineKind
  text: string
  /** 1-based line number in the old file (null for added lines). */
  old: number | null
  /** 1-based line number in the new file (null for removed lines). */
  new: number | null
}

export interface Hunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: DiffLine[]
}

export type FileStatus = 'added' | 'removed' | 'changed' | 'same'

export interface FileDiff {
  path: string
  status: FileStatus
  added: number
  removed: number
  hunks: Hunk[]
}

/** Beyond this many edits the middle of a file is shown as one removal and one addition. */
const MAX_EDITS = 2000

/** A file's lines. A final newline doesn't make an extra empty line; an empty file has none. */
export function splitLines(text: string): string[] {
  if (!text) return []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Every line of both files in order, marked same, removed or added. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before)
  const b = splitLines(after)
  const ids = new Map<string, number>()
  const id = (s: string) => {
    let v = ids.get(s)
    if (v === undefined) ids.set(s, (v = ids.size))
    return v
  }
  const A = Int32Array.from(a, id)
  const B = Int32Array.from(b, id)

  let start = 0
  while (start < A.length && start < B.length && A[start] === B[start]) start++
  let endA = A.length
  let endB = B.length
  while (endA > start && endB > start && A[endA - 1] === B[endB - 1]) {
    endA--
    endB--
  }

  const out: DiffLine[] = []
  for (let i = 0; i < start; i++) out.push({ kind: 'same', text: a[i], old: i + 1, new: i + 1 })
  for (const [kind, i, j] of middle(A, B, start, endA, start, endB)) {
    if (kind === 'same') out.push({ kind, text: a[i], old: i + 1, new: j + 1 })
    else if (kind === 'del') out.push({ kind, text: a[i], old: i + 1, new: null })
    else out.push({ kind, text: b[j], old: null, new: j + 1 })
  }
  for (let i = endA, j = endB; i < A.length; i++, j++) out.push({ kind: 'same', text: a[i], old: i + 1, new: j + 1 })
  return out
}

type Op = [LineKind, number, number]

/** Myers between A[a0, a1) and B[b0, b1), as ops with indexes into A and B. */
function middle(A: Int32Array, B: Int32Array, a0: number, a1: number, b0: number, b1: number): Op[] {
  const n = a1 - a0
  const m = b1 - b0
  const ops: Op[] = []
  if (!n && !m) return ops
  if (!n || !m) {
    for (let i = a0; i < a1; i++) ops.push(['del', i, b0])
    for (let j = b0; j < b1; j++) ops.push(['add', a1, j])
    return ops
  }
  const max = Math.min(n + m, MAX_EDITS)
  const off = max + 1
  const v = new Int32Array(2 * max + 3)
  const trace: Int32Array[] = []
  let found = -1
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1
      let y = x - k
      while (x < n && y < m && A[a0 + x] === B[b0 + y]) {
        x++
        y++
      }
      v[off + k] = x
      if (x >= n && y >= m) {
        found = d
        break
      }
    }
  }
  if (found < 0) {
    // Too different to be worth searching: everything in the middle goes, then comes back new.
    for (let i = a0; i < a1; i++) ops.push(['del', i, b0])
    for (let j = b0; j < b1; j++) ops.push(['add', a1, j])
    return ops
  }

  // Walk back through the saved frontiers. trace[d] holds v[-d-1 .. d+1] as it was before step d.
  let x = n
  let y = m
  for (let d = found; d > 0; d--) {
    const saved = trace[d]
    const at = (k: number) => saved[k + d + 1]
    const k = x - y
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1))
    const pk = down ? k + 1 : k - 1
    const px = at(pk)
    const py = px - pk
    while (x > px + (down ? 0 : 1) && y > py + (down ? 1 : 0)) {
      x--
      y--
      ops.push(['same', a0 + x, b0 + y])
    }
    if (down) {
      y--
      ops.push(['add', a0 + x, b0 + y])
    } else {
      x--
      ops.push(['del', a0 + x, b0 + y])
    }
  }
  while (x > 0 && y > 0) {
    x--
    y--
    ops.push(['same', a0 + x, b0 + y])
  }
  ops.reverse()
  // Within a run of changes, removals read better before additions.
  return regroup(ops)
}

function regroup(ops: Op[]): Op[] {
  const out: Op[] = []
  let dels: Op[] = []
  let adds: Op[] = []
  const flush = () => {
    out.push(...dels, ...adds)
    dels = []
    adds = []
  }
  for (const op of ops) {
    if (op[0] === 'same') {
      flush()
      out.push(op)
    } else if (op[0] === 'del') dels.push(op)
    else adds.push(op)
  }
  flush()
  return out
}

/** Groups changed lines into hunks with `context` unchanged lines around each change. */
export function toHunks(lines: DiffLine[], context = 3): Hunk[] {
  const hunks: Hunk[] = []
  let i = 0
  while (i < lines.length) {
    while (i < lines.length && lines[i].kind === 'same') i++
    if (i >= lines.length) break
    const from = Math.max(0, i - context)
    // Keep going while the next change is within 2 * context unchanged lines, so hunks never overlap.
    let end = i
    for (;;) {
      while (end < lines.length && lines[end].kind !== 'same') end++
      let gap = end
      while (gap < lines.length && lines[gap].kind === 'same') gap++
      if (gap < lines.length && gap - end <= 2 * context) end = gap
      else break
    }
    const to = Math.min(lines.length, end + context)
    const chunk = lines.slice(from, to)
    hunks.push({ ...counts(chunk), lines: chunk })
    i = to
  }
  return hunks
}

function counts(lines: DiffLine[]): Omit<Hunk, 'lines'> {
  let oldLines = 0
  let newLines = 0
  let oldStart = 0
  let newStart = 0
  for (const l of lines) {
    if (l.old !== null) {
      if (!oldStart) oldStart = l.old
      oldLines++
    }
    if (l.new !== null) {
      if (!newStart) newStart = l.new
      newLines++
    }
  }
  // An empty side starts where it would have been (git's convention: the line before).
  if (!oldStart) oldStart = Math.max(0, (lines.find((l) => l.new !== null)?.new ?? 1) - 1)
  if (!newStart) newStart = Math.max(0, (lines.find((l) => l.old !== null)?.old ?? 1) - 1)
  return { oldStart, oldLines, newStart, newLines }
}

/** One file's diff. `before` null: the file is new; `after` null: it was removed. */
export function diffFile(path: string, before: string | null, after: string | null, context = 3): FileDiff {
  const lines = diffLines(before ?? '', after ?? '')
  let added = 0
  let removed = 0
  for (const l of lines) {
    if (l.kind === 'add') added++
    else if (l.kind === 'del') removed++
  }
  const status: FileStatus = before === null ? 'added' : after === null ? 'removed' : added || removed || before !== after ? 'changed' : 'same'
  return { path, status, added, removed, hunks: toHunks(lines, context) }
}

/** Every file that differs between two versions, mod.json first, then by path. `before` null: all new. */
export function diffFiles(before: Files | null, after: Files, context = 3): FileDiff[] {
  const paths = new Set([...Object.keys(before ?? {}), ...Object.keys(after)])
  const out: FileDiff[] = []
  for (const path of sortPaths([...paths])) {
    const a = before && Object.hasOwn(before, path) ? before[path] : null
    const b = Object.hasOwn(after, path) ? after[path] : null
    if (a === b) continue
    out.push(diffFile(path, a, b, context))
  }
  return out
}

export function diffTotals(diffs: FileDiff[]): { files: number; added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const d of diffs) {
    added += d.added
    removed += d.removed
  }
  return { files: diffs.length, added, removed }
}

/** mod.json first, then README.md, then the rest by path. */
export function sortPaths(paths: string[]): string[] {
  const rank = (p: string) => (p === 'mod.json' ? 0 : p === 'README.md' ? 1 : 2)
  return [...paths].sort((x, y) => rank(x) - rank(y) || x.localeCompare(y))
}
