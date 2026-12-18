// Example mock: a very long ChatGPT thread in a 720px window, light theme, at real size. At this
// width ChatGPT has no sidebar: two floating round buttons (the chat list, a new chat) over a 640px
// thread on the #fcfcfc page, which fades out under them; the end of the answer before with its grey
// actions, the blue bubble of what the person wrote, a plain-text answer with a heading and lists,
// the round "scroll to bottom" button and the pill composer. A frame-rate readout sits in the top
// right under the header. Before: 9 fps with all 912 messages on the page, and the scroll moves in
// jerks. After: 60 fps with only the 14 messages near the screen drawn, and the same scroll is
// smooth. The person and the conversation are invented.

import { Fragment, type CSSProperties } from 'react'
import type { ExampleMeta } from '../types'
import './chatgpt-lag.css'

export const meta: ExampleMeta = {
  id: 'chatgpt-lag',
  order: 2,
  site: 'chatgpt.com',
  ask: 'long chatgpt threads lag when i scroll, fix it',
  what: 'Draws only the messages near the screen, so a 900-message thread scrolls smoothly.',
  kind: ['JS'],
}

// ---- icons: line icons in the site's style, as data URLs so they cost no elements ----

const svg = (w: number, h: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`,
  )}")`

const line = (size: number, d: string, color: string, w: number) =>
  svg(
    size,
    size,
    `<g fill='none' stroke='${color}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</g>`,
  )

/** A thumb up: the hand, then the cuff at its left. Turned around, it is the thumb down. */
const THUMB =
  `<path d='M6.6 8.8 9.2 3.9c.3-.6 1-.9 1.6-.7 1.1.3 1.7 1.4 1.4 2.5l-.5 1.9H15c1.3 0 2.2 1.2 1.9 2.4l-1 5` +
  `c-.2 1.1-1.1 1.8-2.2 1.8H6.6z'/><path d='M6.6 8.8h-2c-.8 0-1.4.6-1.4 1.4v5.2c0 .8.6 1.4 1.4 1.4h2'/>`

const ICON = {
  // Two lines, the lower one shorter: opens the chat list.
  menu: line(24, `<path d='M4 8h16M4 16h10'/>`, '#0d0d0d', 2),
  // A pencil over an open square: a new chat.
  compose: line(
    24,
    `<path d='M11.2 4.6H7.4a2.8 2.8 0 0 0-2.8 2.8v9.2a2.8 2.8 0 0 0 2.8 2.8h9.2a2.8 2.8 0 0 0 2.8-2.8v-3.8'/>` +
      `<path d='M17.4 3.9a1.9 1.9 0 0 1 2.7 2.7l-6.8 6.8-3.5.8.8-3.5z'/>`,
    '#0d0d0d',
    1.9,
  ),
  plus: line(24, `<path d='M12 4.8v14.4M4.8 12h14.4'/>`, '#0d0d0d', 2),
  mic: line(
    24,
    `<rect x='8' y='2.4' width='8' height='11.6' rx='4'/><path d='M5 10.6a7 7 0 0 0 14 0M12 17.6v3.8'/>`,
    '#0d0d0d',
    2,
  ),
  voice: line(24, `<path d='M4.5 9.4v5.2M9.3 4v16M14.7 6.8v10.4M19.5 9.5v5'/>`, '#ffffff', 2.2),
  down: line(20, `<path d='M10 3.8v12.4M4.7 10.9l5.3 5.3 5.3-5.3'/>`, '#1a1c1f', 1.6),
  // Under every answer, 36px apart: copy, good, bad, share.
  acts: svg(
    128,
    20,
    `<g fill='none' stroke='#8f8f8f' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'>` +
      `<rect x='7' y='3' width='10' height='9.6' rx='2.4'/>` +
      `<rect x='3.2' y='7.6' width='9.4' height='9.4' rx='2.4' fill='#fcfcfc'/>` +
      `<g transform='translate(36 0)'>${THUMB}</g>` +
      `<g transform='rotate(180 46 10)'>${THUMB}</g>` +
      `<path d='M118 12.6V3.6M114.8 6.6 118 3.4l3.2 3.2M112 11v3.4c0 1.2 1 2.2 2.2 2.2h7.6c1.2 0 2.2-1 2.2-2.2V11'/>` +
      `</g>`,
  ),
}

/** The frame-rate history: one bar per frame, red when dropped, yellow when late, green on time. */
const graph = (ok: boolean) => {
  let bars = ''
  let s = ok ? 7 : 3
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 32; i += 1) {
    const v = r()
    const h = ok ? 19 + r() * 3 : v < 0.6 ? 3 + r() * 5 : 7 + r() * 9
    const c = ok ? '#3ddc84' : v < 0.6 ? '#ff5d55' : v < 0.9 ? '#f5c542' : '#3ddc84'
    bars += `<rect x='${i * 5}' y='${(22 - h).toFixed(1)}' width='4' height='${h.toFixed(1)}' rx='.6' fill='${c}'/>`
  }
  return svg(160, 22, bars)
}
const GRAPH_BAD = graph(false)
const GRAPH_OK = graph(true)

/** The end of the answer before: a few tips. */
const TIPS = [
  'Cook a pot of rice for the first three nights.',
  'Freeze half the sauce for the week after.',
  'Keep a jar of quick-pickled onions in the fridge.',
]

/** This answer: a heading line for each night, then what goes in and one tip. */
const DINNERS = [
  {
    head: 'Monday – Lemon Chickpea Orzo',
    tail: '🍋 (20 min)',
    lines: ['Orzo, chickpeas, spinach, lemon zest and feta.', 'Stir the spinach in last so it just wilts.'],
  },
  {
    head: 'Tuesday – Black Bean Tacos',
    tail: '🌮 (15 min)',
    lines: ['Black beans, corn tortillas, avocado and lime slaw.', 'Warm the tortillas in a dry pan.'],
  },
  {
    head: 'Wednesday – Miso Noodle Soup',
    tail: '🍜 (25 min)',
    lines: ['Udon, white miso, bok choy, tofu and spring onions.', 'Whisk the miso in off the heat.'],
  },
  {
    head: 'Thursday – Halloumi Traybake',
    tail: '🧀 (30 min)',
    lines: ['Halloumi, peppers, red onion and cherry tomatoes.', 'Serve with warm flatbread and yogurt.'],
  },
]

const bg = (i: string) => ({ backgroundImage: i }) as CSSProperties

const VARS = { '--acts': ICON.acts } as CSSProperties

export default function ChatgptLag({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-chatgpt-lag ${after ? 'on' : ''}`} style={VARS}>
      <div className="xm-chatgpt-lag-thread">
        <p>A few habits make the week easier:</p>
        <ul>
          {TIPS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <i className="xm-chatgpt-lag-acts" />
        <div className="xm-chatgpt-lag-you">
          Plan five quick vegetarian dinners for next week, 30 minutes max each, as a short list.
        </div>
        <div className="xm-chatgpt-lag-h">Your vegetarian dinner week</div>
        <p className="xm-chatgpt-lag-lead">
          Each one is on the table in <b>30 minutes or less</b>.
        </p>
        {DINNERS.map((d, i) => (
          <Fragment key={d.head}>
            <p>
              {i + 1}. <b>{d.head}</b> {d.tail}
            </p>
            <ul>
              {d.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Fragment>
        ))}
      </div>

      <div className="xm-chatgpt-lag-head">
        <i className="xm-chatgpt-lag-round" style={bg(ICON.menu)} />
        <i className="xm-chatgpt-lag-round" style={bg(ICON.compose)} />
      </div>

      <i className="xm-chatgpt-lag-down" style={bg(ICON.down)} />
      <i className="xm-chatgpt-lag-foot" />
      <div className="xm-chatgpt-lag-ask" style={bg(ICON.plus)}>
        <span className="xm-chatgpt-lag-hint">Ask anything</span>
        <i className="xm-chatgpt-lag-mic" style={bg(ICON.mic)} />
        <i className="xm-chatgpt-lag-voice" style={bg(ICON.voice)} />
      </div>

      <div className="xm-chatgpt-lag-meter">
        <span className="xm-chatgpt-lag-label">Frame rate</span>
        <b className="xm-chatgpt-lag-fps">{after ? '60 fps' : '9 fps'}</b>
        <i className="xm-chatgpt-lag-graph" style={bg(after ? GRAPH_OK : GRAPH_BAD)} />
        <span className="xm-chatgpt-lag-count">{after ? '14 / 912 messages drawn' : '912 / 912 messages drawn'}</span>
      </div>
    </div>
  )
}
