// Example mock: the Google Docs editor in a narrow window, at about 78% of its real size: the title
// bar with the menus and Share, the toolbar, the ruler, and the left part of the page at 100% zoom,
// scrolled a little. With `after`, a dark editor and page; the document's own colors (the yellow
// highlight) stay as they are. The document's text is invented. Icons are Material shapes in SVG,
// used as CSS masks so the theme can recolor them.

import type { CSSProperties } from 'react'
import type { ExampleMeta } from '../types'
import './gdocs-dark.css'

export const meta: ExampleMeta = {
  id: 'gdocs-dark',
  order: 3,
  site: 'docs.google.com',
  ask: 'add dark mode to google docs',
  what: "Dark editor and page. Your document's own colors are left alone.",
  kind: ['CSS'],
}

const svg = (w: number, h: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'>${body}</svg>`)}")`

/** A 24 x 24 icon, black, for use as a mask. */
const icon = (d: string) => svg(24, 24, `<path d='${d}'/>`)

const ICONS = {
  star: icon('M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4z'),
  move: icon('M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V6h5.17l2 2H20v10zm-7.84-6H8v2h4.16l-1.59 1.59L11.99 17 16 13.01 11.99 9l-1.41 1.41L12.16 12z'),
  cloud: icon('M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM19 18H6c-2.21 0-4-1.79-4-4 0-2.05 1.53-3.76 3.56-3.97l1.07-.11.5-.95C8.08 7.14 9.94 6 12 6c2.62 0 4.88 1.86 5.39 4.43l.3 1.5 1.53.11c1.56.1 2.78 1.41 2.78 2.96 0 1.65-1.35 3-3 3zm-9-3.82l-2.09-2.09L6.5 13.5 10 17l6.01-6.01-1.41-1.41z'),
  comment: icon('M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18zM20 4v13.17L18.83 16H4V4h16zM6 12h12v2H6zm0-3h12v2H6zm0-3h12v2H6z'),
  caret: icon('M7 10l5 5 5-5z'),
  lock: icon('M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z'),
  undo: icon('M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z'),
  redo: icon('M18.4 10.6C16.55 8.99 14.15 8 11.5 8c-4.65 0-8.58 3.03-9.96 7.22L3.9 16c1.05-3.19 4.05-5.5 7.6-5.5 1.95 0 3.73.72 5.12 1.88L13 16h9V7l-3.6 3.6z'),
  print: svg(24, 24, `<path d='M19 8h-1V3H6v5H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zM8 5h8v3H8V5zm8 12v2H8v-4h8v2zm2-2v-2H6v2H4v-4c0-.55.45-1 1-1h14c.55 0 1 .45 1 1v4h-2z'/><circle cx='18' cy='11.5' r='1'/>`),
  paint: icon('M18 4V3c0-.55-.45-1-1-1H5c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1h12c.55 0 1-.45 1-1V6h1v4H9v11c0 .55.45 1 1 1h2c.55 0 1-.45 1-1v-9h8V4h-3zm-2 2H6V4h10v2z'),
  bold: icon('M15.6 10.79c.97-.67 1.65-1.77 1.65-2.79 0-2.26-1.75-4-4-4H7v14h7.04c2.09 0 3.71-1.7 3.71-3.79 0-1.52-.86-2.82-2.15-3.42zM10 6.5h3c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5h-3v-3zm3.5 9H10v-3h3.5c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5z'),
  italic: icon('M10 4v3h2.21l-3.42 8H6v3h8v-3h-2.21l3.42-8H18V4z'),
  under: icon('M12 17c3.31 0 6-2.69 6-6V3h-2.5v8c0 1.93-1.57 3.5-3.5 3.5S8.5 12.93 8.5 11V3H6v8c0 3.31 2.69 6 6 6zm-7 2v2h14v-2H5z'),
  more: icon('M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z'),
  edit: icon('M14.06 9.02l.92.92L5.92 19H5v-.92l9.06-9.06M17.66 3c-.25 0-.51.1-.7.29l-1.83 1.83 3.75 3.75 1.83-1.83c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.2-.2-.45-.29-.71-.29zm-3.6 3.19L3 17.25V21h3.75L17.81 9.94l-3.75-3.75z'),
  up: icon('M12 8l-6 6 1.41 1.41L12 10.83l4.59 4.58L18 14z'),
  outline: icon('M4 10.5c-.83 0-1.5.67-1.5 1.5s.67 1.5 1.5 1.5 1.5-.67 1.5-1.5-.67-1.5-1.5-1.5zm0-6c-.83 0-1.5.67-1.5 1.5S3.17 7.5 4 7.5 5.5 6.83 5.5 6 4.83 4.5 4 4.5zm0 12c-.83 0-1.5.68-1.5 1.5s.68 1.5 1.5 1.5 1.5-.68 1.5-1.5-.67-1.5-1.5-1.5zM7 19h14v-2H7v2zm0-6h14v-2H7v2zm0-8v2h14V5H7z'),
}

// The ruler's ticks and numbers, across the whole page (8.5in, 75px an inch here), measured from
// the left margin. Used as a mask, so the theme colors it.
const RULER = (() => {
  let ticks = ''
  let nums = ''
  for (let i = -8; i <= 60; i += 1) {
    const x = 75 + i * 9.375
    if (x < 0 || x > 636) continue
    if (i % 8 === 0) {
      if (i > 0) nums += `<text x='${x}' y='10.6' text-anchor='middle'>${i / 8}</text>`
      continue
    }
    const h = i % 4 === 0 ? 4 : 2
    ticks += `M${x} ${9 - h / 2}v${h}`
  }
  return svg(
    636,
    15,
    `<path d='${ticks}' stroke='#000' stroke-width='.8'/><g font-family='Arial, sans-serif' font-size='8'>${nums}</g>`,
  )
})()

// The blue indent markers at the left margin: first line on top, the indent below.
const MARKERS = svg(10, 15, `<rect x='1' y='1.5' width='8' height='3' fill='#1a73e8'/><path d='M1 6.5h8l-4 5.5z' fill='#1a73e8'/>`)

// The person signed in.
const FACE = svg(
  40,
  40,
  `<defs><radialGradient id='b' cx='.3' cy='.2' r='1'><stop offset='0' stop-color='#ffe3c4'/><stop offset='1' stop-color='#f0a873'/></radialGradient>` +
    `<radialGradient id='k' cx='.45' cy='.4' r='.65'><stop offset='0' stop-color='#f1c5a1'/><stop offset='1' stop-color='#cf9671'/></radialGradient></defs>` +
    `<rect width='40' height='40' fill='url(#b)'/>` +
    `<path d='M9.5 22c-2-9 3-16 10.5-16s12.8 6.6 10.6 16c1.6 3 .6 7-2 9H11.5c-2.6-2-3.6-6-2-9z' fill='#3b2418'/>` +
    `<path d='M4.5 41c1-8.4 7.2-12.4 15.5-12.4S34.5 32.6 35.5 41z' fill='#2e6b8f'/>` +
    `<path d='M16.8 22h6.4v6.2c0 1.7-1.4 2.9-3.2 2.9s-3.2-1.2-3.2-2.9z' fill='#c48c68'/>` +
    `<ellipse cx='20' cy='18' rx='6.9' ry='8.2' fill='url(#k)'/>` +
    `<path d='M12.6 17c.2-6.4 3.4-9.6 7.6-9.6 4.6 0 7.6 3.4 7.4 9.4-2.6-1-5.4-3.2-6.6-5.6-1.6 2.8-4.8 4.8-8.4 5.8z' fill='#3b2418'/>` +
    `<ellipse cx='17.3' cy='18.6' rx='.85' ry='.8' fill='#2a1a12'/><ellipse cx='22.7' cy='18.6' rx='.85' ry='.8' fill='#2a1a12'/>` +
    `<path d='M18 22.6c1.3.9 2.7.9 4 0' fill='none' stroke='#a5524a' stroke-width='.9' stroke-linecap='round'/>`,
)

const STYLE = {
  ...Object.fromEntries(Object.entries(ICONS).map(([k, v]) => [`--${k}`, v])),
  '--ruler': RULER,
  '--markers': MARKERS,
  '--face': FACE,
} as CSSProperties

export default function GdocsDark({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-gdocs-dark ${after ? 'on' : ''}`} style={STYLE}>
      <svg viewBox="0 0 22 30" className="xm-gdocs-dark-logo">
        <path d="M2 0h12.5L22 7.5V28a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2V2a2 2 0 0 1 2-2z" fill="#4285f4" />
        <path d="M14.5 0 22 7.5h-5.5a2 2 0 0 1-2-2z" fill="#a1c2fa" />
        <path d="M5.5 14.5h11M5.5 18h11M5.5 21.5h11M5.5 25h7" stroke="#fff" strokeWidth="1.6" />
      </svg>
      <div className="xm-gdocs-dark-title">
        Q3 roadmap
        <i className="xm-gdocs-dark-marks" />
      </div>
      <div className="xm-gdocs-dark-menu">File Edit View Insert Format Tools Extensions Help</div>
      <i className="xm-gdocs-dark-acts" />
      <div className="xm-gdocs-dark-share">Share</div>
      <i className="xm-gdocs-dark-me" />

      <div className="xm-gdocs-dark-tools">
        <i className="xm-gdocs-dark-edits" />
        <span className="xm-gdocs-dark-pick">100%</span>
        <span className="xm-gdocs-dark-pick xm-gdocs-dark-sep xm-gdocs-dark-style">Normal text</span>
        <span className="xm-gdocs-dark-pick xm-gdocs-dark-sep xm-gdocs-dark-font">Arial</span>
        <span className="xm-gdocs-dark-sep xm-gdocs-dark-size">
          <b>11</b>
        </span>
        <span className="xm-gdocs-dark-sep">
          <i className="xm-gdocs-dark-biu" />
        </span>
        <i className="xm-gdocs-dark-mode" />
      </div>

      <div className="xm-gdocs-dark-ruler" />

      <div className="xm-gdocs-dark-editor">
        <i className="xm-gdocs-dark-outline" />
        <div className="xm-gdocs-dark-page">
          <div className="xm-gdocs-dark-h0">Q3 roadmap</div>
          <p className="xm-gdocs-dark-p">
            Agreed at the June offsite. <span className="xm-gdocs-dark-mark">Dates are still draft</span> until finance signs
            off on the budget, so treat them as targets for now and flag anything that slips.
          </p>
          <div className="xm-gdocs-dark-h1">Priorities</div>
          <ul className="xm-gdocs-dark-ul">
            <li>Ship the new onboarding flow by mid-August</li>
            <li>Cut first reply time on support to under four hours</li>
            <li>Hire two engineers for the data team</li>
          </ul>
          <div className="xm-gdocs-dark-h2">Open questions</div>
        </div>
        <i className="xm-gdocs-dark-scroll" />
      </div>
    </div>
  )
}
