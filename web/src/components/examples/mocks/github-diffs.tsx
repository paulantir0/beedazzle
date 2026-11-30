// Example mock: a GitHub pull request on the "Files changed" tab, drawn at about four fifths of the
// real size and scrolled just past the site header. Before, the diff of one generated file fills the
// window. After, that file is folded to its header and one quiet line, so the files under it can be
// seen. The repository, the person and the code are invented.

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

// One diff line: what it is (' ' unchanged, '+' added, '-' removed, '@' the blue range line), its
// number on the old side and on the new side, and the code. In the code, {k:export} is a colored
// word: k keyword, e type or function name, c built-in type, s string; a and d mark the words that
// changed within a line (green and red).
type Line = [' ' | '+' | '-' | '@', string, string, string]

const SCHEMA: Line[] = [
  ['@', '', '', '@@ -118,24 +118,31 @@ export type InvoiceStatus = "draft" | "open" | "paid";'],
  [' ', '118', '118', '{k:export} {k:interface} {e:Invoice} {'],
  ['-', '119', '', '  id: {cd:string};'],
  ['-', '120', '', '  total: {c:number};'],
  ['-', '121', '', '  customer: {e:CustomerRef};'],
  ['+', '', '119', '  id: {ea:InvoiceId};'],
  ['+', '', '120', '  total{a:Cents}: {c:number};'],
  ['+', '', '121', '  currency: {e:CurrencyCode};'],
  ['+', '', '122', '  customer: {e:CustomerRef} | {c:null};'],
  [' ', '122', '123', '  createdAt: {c:string};'],
  [' ', '123', '124', '}'],
]

const CLIENT: Line[] = [
  ['@', '', '', '@@ -38,7 +38,7 @@ export async function getJson<T>(path: string): Promise<T> {'],
  [' ', '41', '41', '  {k:const} res = {k:await} {e:fetch}(baseUrl + path, init);'],
  ['-', '42', '', '  {k:return} res.{e:json}();'],
  ['+', '', '42', '  {k:return} {ea:parse}{a:<T>(}{k:await} res.{e:json}(){a:)};'],
]

const KIND = { ' ': '', '+': 'xm-github-diffs-add', '-': 'xm-github-diffs-del', '@': 'xm-github-diffs-hunk' }

function code(text: string) {
  return text.split(/\{(\w+):([^}]*)\}/).map((part, i, all) => {
    if (i % 3 === 0) return part
    if (i % 3 === 2) return null
    const cls = [...part].map((c) => `xm-github-diffs-${c}`).join(' ')
    return (
      <span key={i} className={cls}>
        {all[i + 1]}
      </span>
    )
  })
}

function File({ path, total, squares, lines, folded }: { path: string; total: string; squares: string; lines?: Line[]; folded?: boolean }) {
  return (
    <div className="xm-github-diffs-file">
      <div className={`xm-github-diffs-fh ${folded ? 'xm-github-diffs-shut' : ''}`}>
        <span className="xm-github-diffs-total">{total}</span>
        <span className={`xm-github-diffs-sq xm-github-diffs-${squares}`} />
        <span className="xm-github-diffs-path">{path}</span>
        <span className="xm-github-diffs-viewed">Viewed</span>
      </div>
      {folded ? (
        <div className="xm-github-diffs-fold">
          2,192 changed lines folded. <b>Show diff</b>
        </div>
      ) : (
        lines?.map(([kind, a, b, text], i) => (
          <div key={i} className={`xm-github-diffs-ln ${KIND[kind]}`} data-a={a} data-b={b}>
            {kind === '@' ? text : [kind === ' ' ? '  ' : `${kind} `, ...code(text)]}
          </div>
        ))
      )}
    </div>
  )
}

export default function GithubDiffs({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-github-diffs ${after ? 'on' : ''}`}>
      <div className="xm-github-diffs-title">
        Regenerate API types <span>#482</span>
        <i className="xm-github-diffs-edit">Edit</i>
        <i className="xm-github-diffs-code">Code</i>
      </div>
      <div className="xm-github-diffs-meta">
        <span className="xm-github-diffs-open">Open</span>
        <b>quillfern</b> wants to merge 4 commits into <code>main</code> from <code>regen-api-types</code>
      </div>
      <div className="xm-github-diffs-tabs">
        <span className="xm-github-diffs-t1">
          Conversation <i>12</i>
        </span>
        <span className="xm-github-diffs-t2">
          Commits <i>4</i>
        </span>
        <span className="xm-github-diffs-t3">
          Checks <i>3</i>
        </span>
        <span className="xm-github-diffs-t4">
          Files changed <i>3</i>
        </span>
      </div>

      <File path="src/generated/schema.ts" total="2,192" squares="big" lines={SCHEMA} folded={after} />
      {after && <File path="src/api/client.ts" total="2" squares="two" lines={CLIENT} />}
      {after && <File path="package.json" total="2" squares="two" />}
    </div>
  )
}
