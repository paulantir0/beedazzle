// Example mock: the published Next up mod (beedazzle.app/mods/paulantir0/next-up) on a Linear team's
// issues, dark theme, in a 1088px window drawn at 66%. Before, Linear as it is: the sidebar, the view
// tabs and the list grouped by status, each row with its priority, number, status, title, label, person
// and date. After, the mod's own view in place of the list, under its "Issue wheel" tab, at the moment
// the wheel has stopped: the pool on the left, the wheel with its pointer at three o'clock, and the
// picked issue. Its shapes, sizes and colors are the ones its code draws. Every issue is invented.

import type { ExampleMeta } from '../types'
import './linear-wheel.css'

export const meta: ExampleMeta = {
  id: 'linear-wheel',
  order: 4,
  site: 'linear.app',
  ask: 'spin a wheel to pick my next linear issue',
}

const P = 'xm-linear-wheel-'

/** 16px line icons in Linear's style, on a 24 grid. */
const D = {
  inbox: 'M4 13.5 6.2 6h11.6L20 13.5V18H4zM4 13.5h4.6l1.3 2.3h4.2l1.3-2.3H20',
  mine: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  box: 'M12 3.5 19.5 8v8L12 20.5 4.5 16V8zM4.5 8 12 12.3 19.5 8M12 12.3v8.2',
  views: 'M12 4 20.5 8.5 12 13 3.5 8.5zM3.5 12.5 12 17l8.5-4.5M3.5 16.3 12 20.8l8.5-4.5',
  issues: 'M5 5h14v14H5zM8.5 12.2l2.4 2.4 4.6-5',
  triage: 'M5 5h14v14H5zM5 13h4.2l1 2h3.6l1-2H19',
  search: 'M10.5 5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM14.8 14.8 19 19',
  compose: 'M12 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19h11a1.5 1.5 0 0 0 1.5-1.5V12M10 14l.6-2.6L18 4l2 2-7.4 7.4z',
  filter: 'M4.5 7h15M7.5 12h9M10.5 17h3',
  display: 'M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4',
  down: 'M8 10.5l4 4 4-4',
  plus: 'M12 6v12M6 12h12',
  shuffle: 'M3 6h2c5 0 8 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3.7-1.8 5.3-4M14 9c1.4-1.9 2.6-3 4-3h3m-3-3 3 3-3 3',
  disk: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 3v18M4.2 7.5l15.6 9m0-9-15.6 9',
  check: 'm5 12 4.5 4.5L19 7',
  box2: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m3 9 3 3 5-6',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M14 4v16',
  close: 'm6 6 12 12M6 18 18 6',
  won: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0m-13 0 3 3 5-6',
  calendar: 'M9 19H5q-2 0-2-2V6q0-2 2-2h12q2 0 2 2v4M7 2v4m8-4v4M3 9h16M17 13v8m-4-4h8',
}

function I({ n, c = '' }: { n: keyof typeof D; c?: string }) {
  return (
    <svg className={`${P}i ${c}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={D[n]} />
    </svg>
  )
}

interface Issue {
  id: number
  title: string
  /** The wheel's color for it. */
  cue: string
  /** Bars lit, of three. */
  priority: 1 | 2 | 3
  label: string
  who: string
  due: string
  /** Its caption's size on the wheel, which the mod fits to the slice. */
  size: number
}

const ISSUES: Issue[] = [
  { id: 192, title: 'Tighten the player controls', cue: '#9f85ff', priority: 3, label: 'Design', who: 'a', due: 'Dec 17', size: 16.3 },
  { id: 191, title: 'Restore keyboard focus', cue: '#fda563', priority: 3, label: 'Bug', who: 'b', due: 'Dec 17', size: 18.5 },
  { id: 190, title: 'Align the artwork grid', cue: '#79d8ff', priority: 2, label: 'Design', who: 'c', due: 'Dec 16', size: 20.2 },
  { id: 189, title: 'Polish the launch cut', cue: '#f48ac7', priority: 2, label: 'Video', who: 'a', due: 'Dec 16', size: 21.1 },
  { id: 188, title: 'Fix the empty playlist', cue: '#55dcab', priority: 3, label: 'Bug', who: 'b', due: 'Dec 15', size: 20.6 },
  { id: 187, title: 'Set up the listening room', cue: '#fba262', priority: 1, label: 'Feature', who: 'c', due: 'Dec 15', size: 17.7 },
  { id: 186, title: 'Shorten the invite link', cue: '#8ab9ff', priority: 1, label: 'Feature', who: 'a', due: 'Dec 14', size: 20.2 },
  { id: 185, title: 'Review the dark theme', cue: '#a895ff', priority: 2, label: 'Design', who: 'c', due: 'Dec 12', size: 19.6 },
]

const GROUPS = [
  { name: 'In Progress', kind: 'doing', from: 0, to: 3 },
  { name: 'Todo', kind: 'todo', from: 3, to: 8 },
]

/** The wheel stopped with this one at the pointer. */
const WON = 6

const ring = (n: number, r: number) => [r * Math.cos((n * Math.PI) / 180), r * Math.sin((n * Math.PI) / 180)].map((v) => v.toFixed(1)).join(' ')
const TICKS = Array.from({ length: 80 }, (_, i) => `M${ring(i * 4.5, 351)}L${ring(i * 4.5, i % 5 ? 355 : 358)}`).join('')

function Wheel() {
  return (
    <svg className={`${P}face`} viewBox="-370 -370 740 740" aria-hidden="true">
      <path className={`${P}marks`} d={TICKS} />
      {ISSUES.map((s, i) => {
        const turn = (((i - WON) * 45) % 360 + 360) % 360
        const flip = turn > 90 && turn < 270
        return (
          <g key={s.id} className={`${P}slice ${i === WON ? `${P}won` : ''} ${i % 2 ? `${P}odd` : ''}`} transform={`rotate(${turn})${i === WON ? ' translate(7 0)' : ''}`} style={{ color: s.cue }}>
            <path d="M309.5-128.2A335 335 0 0 1 309.5 128.2L0 0Z" />
            <path className={`${P}edge`} d="M309.7-123.9A333.6 333.6 0 0 1 309.7 123.9" />
            <path className={`${P}stripe`} d="M323-44.4A326 326 0 0 1 323 44.4" />
            <text textAnchor="middle" transform={`translate(208 0)${flip ? ' rotate(180)' : ''}`}>
              <tspan className={`${P}code`} x="0" y="-8">
                BEE-{s.id}
              </tspan>
              <tspan className={`${P}caption`} x="0" y="20" fontSize={s.size}>
                {s.title}
              </tspan>
            </text>
          </g>
        )
      })}
      <path className={`${P}pointer`} d="M346 0 380-17q6-2 6 4V13q0 6-6 4z" />
      <circle className={`${P}pin`} cx="375" r="4.5" />
    </svg>
  )
}

export default function LinearWheel({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-linear-wheel ${after ? 'on' : ''}`}>
      <div className={`${P}win`}>
        <div className={`${P}side`}>
          <div className={`${P}team`}>
            <b>S</b>
            Studio
            <I n="down" />
            <I n="search" c={`${P}push`} />
            <I n="compose" />
          </div>
          <span className={`${P}nav`}>
            <I n="inbox" />
            Inbox
            <em>2</em>
          </span>
          <span className={`${P}nav`}>
            <I n="mine" />
            My issues
          </span>
          <div className={`${P}group`}>
            Workspace
            <I n="down" />
          </div>
          <span className={`${P}nav`}>
            <I n="box" />
            Projects
          </span>
          <span className={`${P}nav`}>
            <I n="views" />
            Views
          </span>
          <div className={`${P}group`}>
            Your teams
            <I n="down" />
          </div>
          <span className={`${P}nav`}>
            <i className={`${P}bee`} />
            Beehive
          </span>
          <span className={`${P}nav ${P}sub`}>
            <I n="triage" />
            Triage
          </span>
          <span className={`${P}nav ${P}sub ${P}here`}>
            <I n="issues" />
            Issues
          </span>
          <span className={`${P}nav ${P}sub`}>
            <I n="box" />
            Projects
          </span>
        </div>

        <div className={`${P}main`}>
          <div className={`${P}head`}>
            <i className={`${P}bee`} />
            Beehive
            <span>›</span>
            Issues
          </div>
          <div className={`${P}tabs`}>
            <span>All issues</span>
            <span className={`${P}tab-on`}>Active</span>
            <span>Backlog</span>
            {after && (
              <span className={`${P}open`}>
                <I n="disk" />
                Issue wheel
              </span>
            )}
            <I n="filter" c={`${P}push`} />
            <I n="display" />
          </div>
          {GROUPS.map((g) => (
            <div key={g.name}>
              <div className={`${P}status`}>
                <i className={`${P}${g.kind}`} />
                {g.name}
                <em>{g.to - g.from}</em>
                <I n="plus" c={`${P}push`} />
              </div>
              {ISSUES.slice(g.from, g.to).map((s) => (
                <div key={s.id} className={`${P}row`}>
                  <i className={`${P}bars ${P}p${s.priority}`} />
                  <span className={`${P}id`}>BEE-{s.id}</span>
                  <i className={`${P}${g.kind}`} />
                  <b>{s.title}</b>
                  <span className={`${P}tag ${P}tag-${s.label.toLowerCase()}`}>{s.label}</span>
                  <i className={`${P}av ${P}av-${s.who}`} />
                  <time>{s.due}</time>
                </div>
              ))}
            </div>
          ))}
          {after && (
            <div className={`${P}view`}>
              <div className={`${P}pool`}>
                <div className={`${P}title ${P}title-pool`}>
                  Active <em>8</em>
                  <I n="box2" c={`${P}push`} />
                </div>
                {ISSUES.map((s, i) => (
                  <span key={s.id} className={`${P}pick ${i === WON ? `${P}picked` : ''}`}>
                    <i style={{ background: s.cue }} />
                    <span>{s.title}</span>
                    {i === WON && <I n="check" />}
                  </span>
                ))}
              </div>
              <div className={`${P}stage`}>
                <div className={`${P}title`}>
                  <I n="shuffle" />
                  Random selection
                </div>
                <div className={`${P}wheel`}>
                  <Wheel />
                  <span className={`${P}hub`}>
                    <I n="check" />
                  </span>
                </div>
                <p>Each issue has a 1 in 8 chance.</p>
              </div>
              <div className={`${P}details`}>
                <div className={`${P}title`}>
                  <I n="panel" />
                  Details
                  <I n="close" c={`${P}push`} />
                </div>
                <div className={`${P}next`}>
                  <span className={`${P}up`}>
                    <I n="won" />
                    Up next
                  </span>
                  <small>BEE-{ISSUES[WON]!.id}</small>
                  <b>{ISSUES[WON]!.title}</b>
                  <div className={`${P}facts`}>
                    <span>Status</span>
                    Todo
                    <span>Assignee</span>
                    mara
                    <span>Label</span>
                    <em>{ISSUES[WON]!.label}</em>
                  </div>
                  <span className={`${P}cal`}>
                    <I n="calendar" />
                    Add to Calendar
                  </span>
                  <span className={`${P}go`}>Open issue</span>
                  <span className={`${P}again`}>Spin again</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
