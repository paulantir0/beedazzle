// Example mock: a GitHub pull request's "Files changed" page in a 720px window, scrolled to the files so
// the diff toolbar is stuck on top (at this width GitHub keeps only the toolbar there, not the title).
// Before, the first file's long diff fills the window. After, the long file is collapsed to its header and
// GitHub's own "Load diff" box, and the short file after it stays open. Repository, person and code are invented.

import type { ExampleMeta } from '../types'
import './github-diffs.css'

export const meta: ExampleMeta = {
  id: 'github-diffs',
  order: 14,
  site: 'github.com',
  ask: 'collapse long diffs by default',
  what: 'Files with over 300 changed lines start collapsed in pull requests.',
  kind: ['JS'],
}

// One diff line: what it is (' ' unchanged, '+' added, '-' removed), its number on the old side and on
// the new side, and the code. In the code, {k:export} is a colored word, in GitHub's colors for
// TypeScript: k keyword (red), c property, operator or constant (blue), v imported name (orange),
// s string (navy); type names stay black. a and d mark the words that changed within a line (green and
// red) and combine with the others ({ca:subtotalCents}).
type Line = [' ' | '+' | '-', string, string, string]

const SCHEMA_HUNK = '@@ -118,24 +118,37 @@ export type InvoiceStatus = "draft" | "open";'
const SCHEMA: Line[] = [
  [' ', '118', '118', '{k:export} {k:interface} Invoice {'],
  ['-', '119', '', '  {c:id}: {d:string};'],
  ['-', '120', '', '  {cd:total}: number;'],
  ['+', '', '119', '  {c:id}: {a:InvoiceId};'],
  ['+', '', '120', '  {ca:subtotalCents}: number;'],
  [' ', '121', '121', '  {c:customer}: CustomerRef;'],
  ['+', '', '122', '  {c:taxCents}: number;'],
  ['+', '', '123', '  {c:currency}: CurrencyCode;'],
  [' ', '122', '124', '  {c:createdAt}: string;'],
  ['-', '123', '', '  {c:dueAt}: string;'],
  ['+', '', '125', '  {c:dueAt}: string{a: {c:|} {c:null}};'],
  [' ', '124', '126', '}'],
  [' ', '125', '127', ''],
  ['-', '126', '', '{k:export} {k:interface} {d:LineItem} {'],
  ['+', '', '128', '{k:export} {k:interface} {a:InvoiceLine} {'],
]

const INDEX_HUNK = '@@ -1,3 +1,3 @@'
const INDEX: Line[] = [
  ['-', '1', '', '{k:export} {k:type} { {v:Invoice} } {k:from} {s:"./types"};'],
  ['+', '', '1', '{k:export} {k:type} { {v:Invoice}{a:, {v:InvoiceDraft}} } {k:from} {s:"./types"};'],
  [' ', '2', '2', '{k:export} { {v:InvoiceService} } {k:from} {s:"./invoice-service"};'],
  [' ', '3', '3', '{k:export} { formatMoney } {k:from} {s:"./format"};'],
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
  /** Lines changed, as GitHub prints it next to the squares. */
  changes: string
  /** Five letters for the squares: g added, r removed, n neither. */
  squares: string
  /** A file with lines above or below its ranges gets the "Expand all" button in its header. */
  expandable?: boolean
  hunk: string
  lines: Line[]
  /** Collapsed by the mod: the header, then the "Load diff" box in place of the diff. */
  collapsed?: boolean
}

function File({ path, changes, squares, expandable, hunk, lines, collapsed }: FileProps) {
  return (
    <div className="xm-github-diffs-file">
      <div className="xm-github-diffs-fh">
        <div className={`xm-github-diffs-info ${expandable ? 'xm-github-diffs-more' : ''}`}>
          <span className="xm-github-diffs-count">{changes}</span>
          <span className={`xm-github-diffs-sq xm-github-diffs-sq-${squares}`} />
          <span className="xm-github-diffs-path">{path}</span>
        </div>
        <div className="xm-github-diffs-acts">
          <span className="xm-github-diffs-viewed">Viewed</span>
        </div>
      </div>
      {collapsed ? (
        <div className="xm-github-diffs-load">
          <span className="xm-github-diffs-loadbtn">Load diff</span>
          <span className="xm-github-diffs-why">Long diffs are collapsed by default.</span>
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
      <div className="xm-github-diffs-bar">
        <span className="xm-github-diffs-dd">
          Changes from <b>all commits</b>
        </span>
        <b className="xm-github-diffs-dd">File filter</b>
        <b className="xm-github-diffs-dd">Conversations</b>
        <b className="xm-github-diffs-dd">Jump to</b>
        <span className="xm-github-diffs-dd xm-github-diffs-gear" />
      </div>

      <div className="xm-github-diffs-files">
        <File
          path="src/api/schema.ts"
          changes="2,192"
          squares="ggggn"
          expandable
          hunk={SCHEMA_HUNK}
          lines={SCHEMA}
          collapsed={after}
        />
        {after && <File path="src/billing/index.ts" changes="2" squares="ggrrn" hunk={INDEX_HUNK} lines={INDEX} />}
      </div>
    </div>
  )
}
