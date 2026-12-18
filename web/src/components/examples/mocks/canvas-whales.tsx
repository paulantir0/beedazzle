// Example mock: a student's Canvas dashboard in a 720px window, as Canvas really draws it there: below
// 768px the global nav gives way to the mobile header (menu button, page title), the dashboard header
// hides its "Dashboard" heading on phones and keeps only the options button, the course cards stay
// 262px wide, two to a row, and the To Do list drops below them. With the mod on, an underwater photo
// of a humpback and her calf fills the page behind the cards. The photo is one element whose background
// is an SVG in the CSS file, as is the first card's picture. The school, the courses and the student are
// invented.

import type { CSSProperties } from 'react'
import type { ExampleMeta } from '../types'
import './canvas-whales.css'

export const meta: ExampleMeta = {
  id: 'canvas-whales',
  order: 9,
  site: 'canvas.example.edu',
  ask: 'make my canvas background a random photo of whales',
  what: 'A different whale photo behind your dashboard every time you open it.',
  kind: ['CSS', 'JS'],
}

const c = 'xm-canvas-whales'

/* ---- icons, drawn in the line style of Instructure UI's icons: 18px, 1.06px strokes ---- */

const ICONS = {
  assign:
    'M13.23 5.3V.53H.53v16.94h12.7v-2.65M3.71 3.71h6.35v3.18H3.71zM3.18 10.06h5.3M3.18 12.18h3.18M9 12.18l6.35-6.36 2.12 2.12-6.35 6.35H9zM13.52 7.66l2.12 2.12',
  announce:
    'M9 4.76H3.71a2.12 2.12 0 0 0-2.12 2.12v2.12a2.12 2.12 0 0 0 2.12 2.12H9zM0 7.94h1.6M9 4.76c.9-.07 4-.37 5.85-3.44M15.35 0v15.7M9 11.12c.8.08 3.96.36 5.85 3.48M15.88 5.9c.92.2 1.59 1.05 1.59 2.04s-.67 1.84-1.59 2.04M4.76 11.12v6.35h1.8c-.36-1.9-.26-4.23 2.31-4.23',
  discuss:
    'M6.88 3.33V.68h10.59v8.47h-2.12v3.18l-3.18-3.18h-.53M.53 4.92h10.59v8.47H6.88l-3.18 3.18v-3.18H.53zM3.18 8.09h5.3M3.18 10.21h3.18',
  files: 'M.53 1.59h6.35l2.12 3.17h8.47v10.59a1.06 1.06 0 0 1-1.06 1.06H1.59a1.06 1.06 0 0 1-1.06-1.06zM.53 4.76H9',
} as const

/** Instructure UI's "more": three dots in a column (the dashboard's options button, 20px). */
const MORE = 'M12 1.4a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2zM12 9.9a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2zM12 18.4a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2z'

/** The card's "more", Canvas's icon font at 24px: its dots sit a little lower and are a little bigger. */
const KEBAB = 'M11.9 1.3a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5zM11.9 9.77a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5zM11.9 18.22a2.25 2.25 0 1 1 0 4.5 2.25 2.25 0 0 1 0-4.5z'

const COURSES = [
  { k: 'reef', color: '#1770AB', title: 'Marine Ecology', code: 'BIO 214-02 FA26', term: 'Fall 2026', news: 2, pic: true },
  { k: 'calc', color: '#D97900', title: 'Calculus II', code: 'MATH 221-03 FA26', term: 'Fall 2026', news: 1 },
]

export default function CanvasWhales({ after }: { after: boolean }) {
  return (
    <div className={`xm ${c} ${after ? 'on' : ''}`}>
      {after && <div className={`${c}-photo`} />}

      <div className={`${c}-mhead`}>
        <svg className={`${c}-burger`} width="20" height="18" viewBox="0 0 20 18" aria-hidden="true">
          <path d="M.78 3.5h17.94M.78 9.27h17.94M.78 14.5h17.94" />
        </svg>
        <i className={`${c}-dot`} />
        <span className={`${c}-mtitle`}>Dashboard</span>
      </div>

      <div className={`${c}-dhead`}>
        <svg className={`${c}-opts`} width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <path d={MORE} />
        </svg>
      </div>

      {COURSES.map((k) => (
        <div key={k.k} className={`${c}-card ${c}-${k.k}`} style={{ '--cc': k.color } as CSSProperties}>
          <div className={`${c}-hero ${k.pic ? `${c}-img` : ''}`}>
            <svg className={`${c}-kebab`} width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
              <path d={KEBAB} />
            </svg>
          </div>
          <b className={`${c}-title`}>{k.title}</b>
          <span className={`${c}-code`}>{k.code}</span>
          <span className={`${c}-term`}>{k.term}</span>
          <div className={`${c}-acts`}>
            {(['assign', 'announce', 'discuss', 'files'] as const).map((a) => (
              <span key={a}>
                <svg className={`${c}-ic`} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                  <path d={ICONS[a]} />
                </svg>
                {a === 'announce' && k.news > 0 && <b className={`${c}-badge`}>{k.news}</b>}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
