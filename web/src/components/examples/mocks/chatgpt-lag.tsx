// Example mock: a very long ChatGPT thread in a 720px window, light theme, at real size. At this
// width ChatGPT has no sidebar: two floating round buttons (the chat list, a new chat) over a 640px
// thread on the #fcfcfc page, which fades out under them; the end of the answer before with its grey
// actions, the blue bubble of what the person wrote, a plain-text answer with a heading and a
// numbered list, the round "scroll to bottom" button and the pill composer. A frame-rate readout
// sits in the top right under the header. Before: 9 fps with all 912 messages on the page. After:
// 60 fps with only the 14 messages near the screen drawn. The person and the conversation are
// invented. Measured against chatgpt.com rendering this same text; the pictures are in the CSS.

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

/** The end of the answer before: a few tips. */
const TIPS = [
  'Cook a pot of rice for the first three nights.',
  'Freeze half the sauce for the week after.',
  'Keep a jar of quick-pickled onions in the fridge.',
]

/** This answer: a numbered line for each night, then what goes in and one tip. */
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
]

export default function ChatgptLag({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-chatgpt-lag ${after ? 'on' : ''}`}>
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
        <h3>Your vegetarian dinner week</h3>
        <p>
          Each one is on the table in <b>30 minutes or less</b>.
        </p>
        <ol>
          {DINNERS.map((d) => (
            <li key={d.head}>
              <b>{d.head}</b> {d.tail}
              <ul>
                {d.lines.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>

      <i className="xm-chatgpt-lag-head" />
      <i className="xm-chatgpt-lag-round" />
      <i className="xm-chatgpt-lag-round xm-chatgpt-lag-new" />

      <i className="xm-chatgpt-lag-down" />
      <i className="xm-chatgpt-lag-foot" />
      <div className="xm-chatgpt-lag-ask">
        <span className="xm-chatgpt-lag-hint">Ask anything</span>
        <i className="xm-chatgpt-lag-mic" />
        <i className="xm-chatgpt-lag-voice" />
      </div>

      <div className="xm-chatgpt-lag-meter">
        <span className="xm-chatgpt-lag-label">Frame rate</span>
        <b className="xm-chatgpt-lag-fps">{after ? '60 fps' : '9 fps'}</b>
        <i className="xm-chatgpt-lag-graph" />
        <span className="xm-chatgpt-lag-count">{after ? '14 / 912 messages drawn' : '912 / 912 messages drawn'}</span>
      </div>
    </div>
  )
}
