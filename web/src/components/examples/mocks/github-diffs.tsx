// Example mock: a GitHub pull request on "Files changed", at its real size in a 720px window, scrolled
// down so the pull request's sticky header sits on top. Before, the first file's long diff fills the
// window. After, every long file is folded to its header with a "Load diff" line, and the short file
// between them stays open. The repository, the person and the code are invented.

import type { ExampleMeta } from '../types'
import './github-diffs.css'

export const meta: ExampleMeta = {
  id: 'github-diffs',
  order: 14,
  site: 'github.com',
  ask: 'collapse long diffs by default',
  what: 'Files with over 300 changed lines start folded in pull requests.',
  kind: ['JS'],
}

// One diff line: what it is (' ' unchanged, '+' added, '-' removed), its number on the old side and
// on the new side, and the code. In the code, {k:export} is a colored word: k keyword, e function or
// interface name, v type, c constant or built-in type, s string; a and d mark the words that changed
// within a line (green and red), and combine with the others ({ca:number}).
type Line = [' ' | '+' | '-', string, string, string]

const SCHEMA_HUNK = '@@ -118,24 +118,37 @@ export type InvoiceStatus = "draft" | "open" | "paid";'
const SCHEMA: Line[] = [
  [' ', '118', '118', '{k:export} {k:interface} {e:Invoice} {'],
  ['-', '119', '', '  id: {cd:string};'],
  ['-', '120', '', '  {d:total}: {c:number};'],
  ['-', '121', '', '  customer: {v:CustomerRef};'],
  ['+', '', '119', '  id: {va:InvoiceId};'],
  ['+', '', '120', '  {a:subtotalCents}: {c:number};'],
  ['+', '', '121', '  taxCents: {c:number};'],
  ['+', '', '122', '  currency: {v:CurrencyCode};'],
  ['+', '', '123', '  customer: {v:CustomerRef}{a: | {c:null}};'],
  [' ', '122', '124', '  createdAt: {c:string};'],
  [' ', '123', '125', '  dueAt: {c:string};'],
  [' ', '124', '126', '}'],
  [' ', '125', '127', ''],
  ['-', '126', '', '{k:export} {k:interface} {e:Line{d:Item}} {'],
  ['+', '', '128', '{k:export} {k:interface} {e:{a:Invoice}Line} {'],
]

const INDEX_HUNK = '@@ -1,3 +1,3 @@'
const INDEX: Line[] = [
  [' ', '1', '1', '{k:export} { {v:InvoiceService} } {k:from} {s:"./invoice-service"};'],
  ['-', '2', '', '{k:export} {k:type} { {v:Invoice} } {k:from} {s:"./types"};'],
  ['+', '', '2', '{k:export} {k:type} { {v:Invoice}{a:, {v:InvoiceDraft}} } {k:from} {s:"./types"};'],
  [' ', '3', '3', '{k:export} { {e:formatMoney} } {k:from} {s:"./format"};'],
]

const KIND = { ' ': '', '+': 'xm-github-diffs-add', '-': 'xm-github-diffs-del' }

function code(text: string) {
  return text.split(/\{(\w+):((?:[^{}]|\{\w+:[^}]*\})*)\}/).map((part, i, all) => {
    if (i % 3 === 0) return part
    if (i % 3 === 2) return null
    const cls = [...part].map((c) => `xm-github-diffs-${c}`).join(' ')
    return (
      <span key={i} className={cls}>
        {code(all[i + 1])}
      </span>
    )
  })
}

interface FileProps {
  path: string
  added: string
  removed: string
  /** Five letters for the squares: g added, r removed, n neither. */
  squares: string
  hunk: string
  lines: Line[]
  /** Folded by the mod: the header, then a "Load diff" line saying how long it is. */
  folded?: string
}

function File({ path, added, removed, squares, hunk, lines, folded }: FileProps) {
  return (
    <div className="xm-github-diffs-file">
      <div className={`xm-github-diffs-fh ${folded ? 'xm-github-diffs-shut' : ''}`}>
        <span className="xm-github-diffs-path">{path}</span>
        <span className="xm-github-diffs-plus">+{added}</span>
        <span className="xm-github-diffs-minus">−{removed}</span>
        <span className={`xm-github-diffs-sq xm-github-diffs-sq-${squares}`} />
        <span className="xm-github-diffs-viewed">Viewed</span>
      </div>
      {folded ? (
        <div className="xm-github-diffs-fold">
          <b>Load diff</b>
          {folded} lines changed. Long diffs start collapsed.
        </div>
      ) : (
        <>
          <div className={`xm-github-diffs-hunk ${hunk.startsWith('@@ -1,') ? 'xm-github-diffs-top' : ''}`}>{hunk}</div>
          {lines.map(([kind, a, b, text], i) => (
            <div key={i} className={`xm-github-diffs-ln ${KIND[kind]}`} data-a={a} data-b={b}>
              {kind === ' ' ? '  ' : `${kind} `}
              {code(text)}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

export default function GithubDiffs({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-github-diffs ${after ? 'on' : ''}`}>
      <div className="xm-github-diffs-sticky">
        <div className="xm-github-diffs-head">
          <span className="xm-github-diffs-state">Open</span>
          <div className="xm-github-diffs-title">
            Switch billing to the v2 API schema <span>#482</span>
          </div>
          <div className="xm-github-diffs-meta">
            <b>quillfern</b> wants to merge 4 commits into <code>main</code> from <code>billing-v2-schema</code>
          </div>
        </div>
        <div className="xm-github-diffs-bar">
          <span className="xm-github-diffs-dd">
            Changes from <b>all commits</b>
          </span>
          <span className="xm-github-diffs-dd">File filter</span>
          <span className="xm-github-diffs-dd">Conversations</span>
          <span className="xm-github-diffs-dd xm-github-diffs-gear" />
          <span className="xm-github-diffs-count">0 / 3 files viewed</span>
          <span className="xm-github-diffs-review">Review changes</span>
        </div>
      </div>

      <div className="xm-github-diffs-files">
        <File
          path="src/api/schema.ts"
          added="1,912"
          removed="280"
          squares="ggggr"
          hunk={SCHEMA_HUNK}
          lines={SCHEMA}
          folded={after ? '2,192' : undefined}
        />
        {after && (
          <>
            <File path="src/billing/index.ts" added="1" removed="1" squares="grnnn" hunk={INDEX_HUNK} lines={INDEX} />
            <File
              path="src/billing/invoice-service.ts"
              added="318"
              removed="204"
              squares="gggrr"
              hunk=""
              lines={[]}
              folded="522"
            />
          </>
        )}
      </div>
    </div>
  )
}
