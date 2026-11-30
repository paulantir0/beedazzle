// Example mock: a very long ChatGPT thread, drawn at about four fifths of the real size. A small
// frame-rate readout sits in the top right: 9 fps with 912 messages on the page and a scroll that
// moves in jerks, then 60 fps with 14 on the page and the same scroll gone smooth. The chat titles,
// the person and the conversation are invented.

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

const CHATS = ['Weeknight dinners', 'Sourdough rescue', 'Lisbon packing list', 'Compound interest', 'Cover letter, second draft', 'Names for a grey cat']

const DINNERS = [
  ['Mon', 'Lemon chickpea orzo'],
  ['Tue', 'Black bean tacos with lime slaw'],
  ['Wed', 'Miso noodle soup with greens'],
  ['Thu', 'Mushroom stroganoff'],
  ['Fri', 'Halloumi and pepper traybake'],
  ['Sat', 'Sweet potato peanut curry'],
  ['Sun', 'Tomato and white bean stew'],
]

export default function ChatgptLag({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-chatgpt-lag ${after ? 'on' : ''}`}>
      <div className="xm-chatgpt-lag-side">
        <div className="xm-chatgpt-lag-brand" />
        <div className="xm-chatgpt-lag-nav xm-chatgpt-lag-new">New chat</div>
        <div className="xm-chatgpt-lag-nav xm-chatgpt-lag-search">Search chats</div>
        <div className="xm-chatgpt-lag-nav xm-chatgpt-lag-library">Library</div>
        <div className="xm-chatgpt-lag-label">Chats</div>
        {CHATS.map((c, i) => (
          <div key={c} className={`xm-chatgpt-lag-chat ${i === 0 ? 'xm-chatgpt-lag-open' : ''}`}>
            {c}
          </div>
        ))}
        <div className="xm-chatgpt-lag-me">
          <b>Mira Okafor</b>
          <span>Plus</span>
        </div>
      </div>

      <div className="xm-chatgpt-lag-main">
        <div className="xm-chatgpt-lag-model">ChatGPT</div>

        <div className="xm-chatgpt-lag-view">
          <div className="xm-chatgpt-lag-thread">
            <p>…and a pot of rice cooked on Sunday saves you ten minutes every night after.</p>
            <div className="xm-chatgpt-lag-you">Plan dinners for next week, vegetarian, 30 min max</div>
            <p>Here’s a week of quick vegetarian dinners:</p>
            <ul>
              {DINNERS.map(([day, dish]) => (
                <li key={day}>
                  <b>{day}:</b> {dish}
                </li>
              ))}
            </ul>
            <p>Want a shopping list to go with it?</p>
            <div className="xm-chatgpt-lag-you">Swap Thursday, no mushrooms please</div>
            <p>Done. Thursday is now a spinach and feta filo pie, about 25 minutes with ready-made pastry.</p>
            <div className="xm-chatgpt-lag-you">Yes to the shopping list</div>
            <p>Here it is, grouped by aisle so you only go round the shop once:</p>
            <p>
              <b>Produce:</b> lemons, limes, spinach, peppers, sweet potatoes, spring onions, a red cabbage
            </p>
          </div>
          <i className="xm-chatgpt-lag-thumb" />
          <i className="xm-chatgpt-lag-down" />
        </div>

        <div className="xm-chatgpt-lag-ask">
          <span className="xm-chatgpt-lag-hint">Ask anything</span>
          <i className="xm-chatgpt-lag-mic" />
          <i className="xm-chatgpt-lag-voice" />
        </div>
        <div className="xm-chatgpt-lag-note">ChatGPT can make mistakes. Check important info.</div>

        <div className="xm-chatgpt-lag-meter">
          <b className="xm-chatgpt-lag-fps">{after ? '60 fps' : '9 fps'}</b>
          <i className="xm-chatgpt-lag-graph" />
          <span className="xm-chatgpt-lag-count">{after ? '14 on the page' : '912 messages on the page'}</span>
          {/* Unseen: keeps the box as wide as its longer line in both states. */}
          <span className="xm-chatgpt-lag-count xm-chatgpt-lag-ghost">912 messages on the page</span>
        </div>
      </div>
    </div>
  )
}
