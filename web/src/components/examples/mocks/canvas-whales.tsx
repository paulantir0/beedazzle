// Example mock: a Canvas dashboard at about 75% of its real size (dark global nav, course cards, the
// To Do list) on its plain white page, and the same dashboard over an underwater photo of humpback
// whales. The photo is one element: gradients for the water and the light, and an SVG in a data URI
// for the whales. Icons are SVG data URIs too, so they cost no elements.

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

const NAV = ['Account', 'Dashboard', 'Courses', 'Calendar', 'Inbox', 'History']

const COURSES = [
  { name: 'Marine Biology', code: 'BIO-201-01', color: '#1770ab', pic: 'reef' },
  { name: 'Calculus II', code: 'MATH-221-03', color: '#bd3c14' },
  { name: 'Writing Seminar', code: 'ENG-150-12', color: '#8f3e97', pic: 'books' },
]

const TODO = [
  { title: 'Tide pool survey', sub: 'BIO 201\n10 pts · Dec 2 11:59pm', color: '#1770ab' },
  { title: 'Problem set 9', sub: 'MATH 221\n20 pts · Dec 3 9am', color: '#bd3c14' },
  { title: 'Essay draft 2', sub: 'ENG 150\n50 pts · Dec 5 5pm', color: '#8f3e97' },
]

export default function CanvasWhales({ after }: { after: boolean }) {
  const c = 'xm-canvas-whales'
  return (
    <div className={`xm ${c} ${after ? 'on' : ''}`}>
      {after && <div className={`${c}-photo`} />}

      <div className={`${c}-nav`}>
        <i className={`${c}-logo`} />
        {NAV.map((n) => (
          <span key={n} className={`${c}-item ${c}-${n.toLowerCase()}`}>
            {n}
          </span>
        ))}
      </div>

      <div className={`${c}-head`}>
        Dashboard<i />
      </div>

      <div className={`${c}-cards`}>
        {COURSES.map((k) => (
          <div key={k.code} className={`${c}-card`} style={{ color: k.color }}>
            <i className={k.pic ? `${c}-${k.pic}` : undefined} />
            <b>{k.name}</b>
            <span>{k.code}</span>
            <small>Fall 2026</small>
            <em />
          </div>
        ))}
      </div>

      <div className={`${c}-side`}>
        <b>To Do</b>
        {TODO.map((t) => (
          <div key={t.title} className={`${c}-task`} style={{ color: t.color }}>
            <b>{t.title}</b>
            <span>{t.sub}</span>
          </div>
        ))}
        <small>Show All</small>
      </div>
    </div>
  )
}
