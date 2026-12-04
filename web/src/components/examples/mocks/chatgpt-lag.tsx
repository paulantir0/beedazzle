// Example mock: a very long ChatGPT thread in a 720px window, light theme, at real size: the
// 260px sidebar with the chat list, the model picker, the thread and the composer. A frame-rate
// readout sits in the top right of the thread. Before: 9 fps with all 912 messages on the page, a
// scrollbar handle the size of a fingernail, and a scroll that moves in jerks. After: 60 fps with
// only the 14 messages near the screen drawn, and the same scroll gone smooth. The chat titles, the
// person and the conversation are invented.

import type { CSSProperties } from 'react'
import type { ExampleMeta } from '../types'
import './chatgpt-lag.css'

export const meta: ExampleMeta = {
  id: 'chatgpt-lag',
  order: 2,
  site: 'chatgpt.com',
  ask: 'long chatgpt threads lag, fix it',
  what: 'Draws only the messages near the screen, so a 900-message thread scrolls smoothly.',
  kind: ['JS'],
}

// ---- icons: 20 x 20 line icons in the site's style ----

const svg = (w: number, h: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`,
  )}")`

const line = (d: string, color = '#0d0d0d', w = 1.6) =>
  svg(20, 20, `<g fill='none' stroke='${color}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'>${d}</g>`)

const ICON = {
  // A stand-in mark, not the real logo: a plain rounded hexagon.
  mark: svg(24, 24, `<path d='M12 3.2l7.6 4.4v8.8L12 20.8l-7.6-4.4V7.6z' fill='none' stroke='#0d0d0d' stroke-width='1.9' stroke-linejoin='round'/><circle cx='12' cy='12' r='2.6' fill='#0d0d0d'/>`),
  panel: line(`<rect x='2.8' y='3.8' width='14.4' height='12.4' rx='2.6'/><path d='M7.6 3.8v12.4'/>`, '#5d5d5d'),
  newChat: line(`<path d='M9.2 3.6H6.4a2.8 2.8 0 0 0-2.8 2.8v7.2a2.8 2.8 0 0 0 2.8 2.8h7.2a2.8 2.8 0 0 0 2.8-2.8v-2.8'/><path d='M14.6 3.2a1.6 1.6 0 0 1 2.3 2.3l-6 6-3 .7.7-3z'/>`),
  search: line(`<circle cx='9' cy='9' r='5.4'/><path d='M13 13l3.8 3.8'/>`),
  library: line(`<rect x='2.8' y='3.8' width='14.4' height='12.4' rx='2.6'/><circle cx='7.4' cy='8' r='1.4'/><path d='M3.2 14.2l4-3.6 3.4 3 2.4-2 3.8 3.2'/>`),
  gpts: line(`<rect x='3.2' y='3.2' width='5.4' height='5.4' rx='1.4'/><rect x='11.4' y='3.2' width='5.4' height='5.4' rx='1.4'/><rect x='3.2' y='11.4' width='5.4' height='5.4' rx='1.4'/><rect x='11.4' y='11.4' width='5.4' height='5.4' rx='1.4'/>`),
  caret: line(`<path d='M6 8l4 4 4-4'/>`, '#8f8f8f', 1.7),
  share: line(`<path d='M10 12.6V3.4M6.6 6.6 10 3.2l3.4 3.4'/><path d='M4.4 10.4v3.8a2.4 2.4 0 0 0 2.4 2.4h6.4a2.4 2.4 0 0 0 2.4-2.4v-3.8'/>`),
  dots: svg(20, 20, `<g fill='#0d0d0d'><circle cx='4.6' cy='10' r='1.4'/><circle cx='10' cy='10' r='1.4'/><circle cx='15.4' cy='10' r='1.4'/></g>`),
  plus: line(`<path d='M10 4v12M4 10h12'/>`, '#0d0d0d', 1.7),
  mic: line(`<rect x='7.4' y='2.8' width='5.2' height='9' rx='2.6'/><path d='M4.6 9.4a5.4 5.4 0 0 0 10.8 0M10 14.8v2.6'/>`),
  voice: line(`<path d='M5 8.6v2.8M8 6.6v6.8M11 4.8v10.4M14 7.6v4.8M17 9v2'/>`, '#ffffff', 1.8),
  down: line(`<path d='M10 4v12M5.4 11.4 10 16l4.6-4.6'/>`, '#0d0d0d', 1.7),
  // The row of actions under an answer: copy, good, bad, read aloud, share, try again.
  acts: svg(
    176,
    20,
    `<g fill='none' stroke='#5d5d5d' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'>` +
      `<rect x='6.4' y='6.4' width='9' height='9' rx='2'/><path d='M12.6 4.4H6.6a2 2 0 0 0-2 2v6'/>` +
      `<path d='M33 9.2l2.4-5c1.2 0 2 1 2 2.2v2.4h3.4a1.4 1.4 0 0 1 1.4 1.6l-1 5a1.6 1.6 0 0 1-1.6 1.2H33zM33 9.2h-2.2v7.4H33'/>` +
      `<path d='M61 10.8l-2.4 5c-1.2 0-2-1-2-2.2v-2.4h-3.4a1.4 1.4 0 0 1-1.4-1.6l1-5A1.6 1.6 0 0 1 54.4 3.4H61zM61 10.8h2.2V3.4H61'/>` +
      `<path d='M76 7.6h2.6l3.8-3v10.8l-3.8-3H76zM85 7.2a3.6 3.6 0 0 1 0 5.6M87.4 5a6.6 6.6 0 0 1 0 10'/>` +
      `<path d='M107 12.4V3.6M103.8 6.6 107 3.4l3.2 3.2M101.6 10.2v3.6a2.2 2.2 0 0 0 2.2 2.2h6.4a2.2 2.2 0 0 0 2.2-2.2v-3.6'/>` +
      `<path d='M137.6 6.6A6 6 0 1 0 138.4 12M138.2 3.4v3.4h-3.4'/>` +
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

const CHATS = [
  'Weeknight dinner plan',
  'Sourdough starter rescue',
  'Lisbon packing list',
  'Compound interest, simply',
  'Cover letter, second draft',
  'Names for a grey cat',
  'Fix my bike gears',
]

const DINNERS = [
  ['Monday', 'lemon chickpea orzo'],
  ['Tuesday', 'black bean tacos with lime slaw'],
  ['Wednesday', 'miso noodle soup with greens'],
  ['Thursday', 'mushroom stroganoff'],
  ['Friday', 'halloumi and pepper traybake'],
  ['Saturday', 'sweet potato peanut curry'],
  ['Sunday', 'tomato and white bean stew'],
]

const bg = (i: string) => ({ backgroundImage: i }) as CSSProperties

const VARS = { '--acts': ICON.acts } as CSSProperties

export default function ChatgptLag({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-chatgpt-lag ${after ? 'on' : ''}`} style={VARS}>
      <div className="xm-chatgpt-lag-side">
        <div className="xm-chatgpt-lag-brand">
          <i style={bg(ICON.mark)} />
          <i style={bg(ICON.panel)} />
        </div>
        <div className="xm-chatgpt-lag-nav" style={bg(ICON.newChat)}>
          New chat
        </div>
        <div className="xm-chatgpt-lag-nav" style={bg(ICON.search)}>
          Search chats
        </div>
        <div className="xm-chatgpt-lag-nav" style={bg(ICON.library)}>
          Library
        </div>
        <div className="xm-chatgpt-lag-nav" style={bg(ICON.gpts)}>
          GPTs
        </div>
        <div className="xm-chatgpt-lag-label">Chats</div>
        {CHATS.map((c, i) => (
          <div key={c} className={`xm-chatgpt-lag-chat ${i === 0 ? 'xm-chatgpt-lag-open' : ''}`}>
            {c}
          </div>
        ))}
        <div className="xm-chatgpt-lag-me">
          <span className="xm-chatgpt-lag-face">MO</span>
          <div>
            <div>Mira Okafor</div>
            <div className="xm-chatgpt-lag-plan">Plus</div>
          </div>
        </div>
      </div>

      <div className="xm-chatgpt-lag-main">
        <div className="xm-chatgpt-lag-view">
          <div className="xm-chatgpt-lag-thread">
            <p>…and cook a pot of rice on Sunday. It saves you ten minutes every night after.</p>
            <i className="xm-chatgpt-lag-acts" />
            <div className="xm-chatgpt-lag-you">Plan dinners for next week, vegetarian, 30 minutes max</div>
            <p>Here’s a week of quick vegetarian dinners:</p>
            <ul>
              {DINNERS.map(([day, dish]) => (
                <li key={day}>
                  <b>{day}:</b> {dish}
                </li>
              ))}
            </ul>
            <p>Want a shopping list to go with it?</p>
            <i className="xm-chatgpt-lag-acts" />
            <div className="xm-chatgpt-lag-you">Swap Thursday, no mushrooms please</div>
            <p>Done. Thursday is now a spinach and feta filo pie, about 25 minutes with ready-made pastry.</p>
            <i className="xm-chatgpt-lag-acts" />
            <div className="xm-chatgpt-lag-you">Yes to the shopping list</div>
            <p>Here it is, grouped by aisle so you only go round the shop once:</p>
            <p>
              <b>Produce:</b> lemons, limes, spinach, peppers, sweet potatoes, spring onions, a red cabbage
            </p>
          </div>
          <i className="xm-chatgpt-lag-bar" />
        </div>

        <div className="xm-chatgpt-lag-head">
          <div className="xm-chatgpt-lag-model" style={bg(ICON.caret)}>
            ChatGPT
          </div>
          <div className="xm-chatgpt-lag-share" style={bg(ICON.share)}>
            Share
          </div>
          <i className="xm-chatgpt-lag-more" style={bg(ICON.dots)} />
        </div>

        <i className="xm-chatgpt-lag-down" style={bg(ICON.down)} />
        <div className="xm-chatgpt-lag-ask" style={bg(ICON.plus)}>
          <span className="xm-chatgpt-lag-hint">Ask anything</span>
          <i className="xm-chatgpt-lag-mic" style={bg(ICON.mic)} />
          <i className="xm-chatgpt-lag-voice" style={bg(ICON.voice)} />
        </div>
        <div className="xm-chatgpt-lag-note">ChatGPT can make mistakes. Check important info.</div>

        <div className="xm-chatgpt-lag-meter">
          <span className="xm-chatgpt-lag-label-sm">Frame rate</span>
          <b className="xm-chatgpt-lag-fps">{after ? '60 fps' : '9 fps'}</b>
          <i className="xm-chatgpt-lag-graph" style={bg(after ? GRAPH_OK : GRAPH_BAD)} />
          <span className="xm-chatgpt-lag-count">{after ? '14 / 912 messages drawn' : '912 / 912 messages drawn'}</span>
        </div>
      </div>
    </div>
  )
}
