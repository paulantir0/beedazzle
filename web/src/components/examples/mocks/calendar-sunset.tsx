// Example mock: the published Last light mod (beedazzle.app/mods/paulantir0/last-light) on Google
// Calendar's Week view in a 720px window. Before, Calendar's light look: the pale top bar with the
// menu, Today, the arrows and the view picker, the day names over big numbers with today in a blue
// circle, and the white time grid. After, the mod's own photo and colors: one mountain sunset behind
// the bar, the days and the grid, events as dark glass that keep their hue, and one event being
// dragged, hanging from the pointer with a time badge beside it and its old place marked. The layout is
// the same in both. Every event is invented.

import type { ExampleMeta } from '../types'
import './calendar-sunset.css'
import photo from './calendar-sunset-photo.avif'

export const meta: ExampleMeta = {
  id: 'calendar-sunset',
  order: 3,
  site: 'calendar.google.com',
  ask: 'make google calendar look like a mountain sunset',
  what: 'A sunset behind the week, glass events, and a card that swings as you drag it to a new time.',
  kind: ['CSS', 'JS'],
}

const P = 'xm-calendar-sunset-'

const D = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  left: 'M14.5 6.5 9 12l5.5 5.5',
  right: 'M9.5 6.5 15 12l-5.5 5.5',
  search: 'M10.5 4.5a6 6 0 1 1 0 12 6 6 0 0 1 0-12zM15 15l5 5',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.6v.3M12 16.9v.1',
  gear: 'M12 8.8a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4zM10 3h4l.5 2.6 1.7 1 2.5-.9 2 3.5-2 1.7v2.2l2 1.7-2 3.5-2.5-.9-1.7 1L14 21h-4l-.5-2.6-1.7-1-2.5.9-2-3.5 2-1.7v-2.2l-2-1.7 2-3.5 2.5.9 1.7-1z',
  down: 'M7 10l5 5 5-5z',
}

function I({ n, c = '' }: { n: keyof typeof D; c?: string }) {
  return (
    <svg className={`${P}i ${n === 'down' ? `${P}f` : ''} ${c}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={D[n]} />
    </svg>
  )
}

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI']
const FIRST = 14
const TODAY = 2

/** The top line of the grid, and how tall an hour is. */
const START = 8.5
const HOUR = 48

interface Event {
  day: number
  from: number
  to: number
  name: string
  when: string
  hue: 'peacock' | 'blueberry' | 'sage' | 'tomato' | 'grape'
}

const EVENTS: Event[] = [
  { day: 0, from: 9, to: 10, name: 'Standup', when: '9 – 10am', hue: 'peacock' },
  { day: 0, from: 12, to: 13.5, name: 'Lunch with Priya', when: '12 – 1:30pm', hue: 'sage' },
  { day: 1, from: 10, to: 11, name: 'Design review', when: '10 – 11am', hue: 'blueberry' },
  { day: 1, from: 13, to: 14.5, name: 'Ceramics class', when: '1 – 2:30pm', hue: 'grape' },
  { day: 2, from: 9, to: 10.5, name: 'Roadmap', when: '9 – 10:30am', hue: 'peacock' },
  { day: 3, from: 9.5, to: 10.5, name: 'Dentist', when: '9:30 – 10:30am', hue: 'tomato' },
  { day: 4, from: 10, to: 11, name: 'Demo day', when: '10 – 11am', hue: 'blueberry' },
  { day: 4, from: 13, to: 14, name: 'Train home', when: '1 – 2pm', hue: 'sage' },
]

/** The one being dragged: from Tuesday at 10 to Thursday at 11:45. */
const MOVING = 'Design review'

const top = (h: number) => `${(h - START) * HOUR}px`
const tall = (e: Event) => `${(e.to - e.from) * HOUR - 2}px`

export default function CalendarSunset({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-calendar-sunset ${after ? 'on' : ''}`}>
      <img className={`${P}photo`} src={photo} alt="" />
      <div className={`${P}evening`} />

      <div className={`${P}bar`}>
        <I n="menu" c={`${P}menu`} />
        <b className={`${P}logo`}>16</b>
        <span className={`${P}today`}>Today</span>
        <I n="left" />
        <I n="right" />
        <span className={`${P}month`}>December 2026</span>
        <I n="search" c={`${P}first`} />
        <I n="help" />
        <I n="gear" />
        <span className={`${P}view`}>
          Week
          <I n="down" />
        </span>
        <i className={`${P}me`} />
      </div>

      <div className={`${P}week`}>
        <span className={`${P}zone`}>GMT-05</span>
        {DAYS.map((d, i) => (
          <span key={d} className={`${P}day ${i === TODAY ? `${P}is-today` : ''}`}>
            {d}
            <b>{FIRST + i}</b>
          </span>
        ))}
      </div>

      <div className={`${P}grid`}>
        {[9, 10, 11, 12, 13, 14, 15].map((h) => (
          <span key={h} className={`${P}hour`} style={{ top: top(h) }}>
            <i>{h === 12 ? '12 PM' : h < 12 ? `${h} AM` : `${h - 12} PM`}</i>
          </span>
        ))}
        {DAYS.map((d, i) => (
          <div key={d} className={`${P}col`} style={{ left: `${64 + i * 128}px` }}>
            {EVENTS.filter((e) => e.day === i).map((e) => (
              <span
                key={e.name}
                className={`${P}ev ${P}${e.hue} ${after && e.name === MOVING ? `${P}left-behind` : ''}`}
                style={{ top: top(e.from), height: tall(e) }}
              >
                <b>{e.name}</b>
                {e.when}
              </span>
            ))}
          </div>
        ))}
        {after && (
          <>
            <span className={`${P}drop`} style={{ left: `${64 + 3 * 128}px`, top: top(11.75) }}>
              <b>11:45 AM</b>
            </span>
            <span className={`${P}card`} style={{ left: `${64 + 3 * 128 - 4}px`, top: `calc(${top(11.75)} + 3px)` }}>
              <b>Design review</b>
              11:45am – 12:45pm
              <svg className={`${P}hand`} viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7.2 11.2V8.6c0-1 .7-1.7 1.6-1.7s1.5.6 1.5 1.4v-.8c0-1 .7-1.6 1.6-1.6s1.6.6 1.6 1.6v.7c0-.9.6-1.5 1.5-1.5s1.6.6 1.6 1.6v1c0-.8.6-1.3 1.4-1.3s1.4.6 1.4 1.5V14c0 3.6-2.2 6-5.6 6-2.7 0-4.2-1-5.5-3.3l-2.2-3.8c-.4-.8-.2-1.5.4-1.8.3-.2.6-.1.7.1z" />
              </svg>
            </span>
          </>
        )}
      </div>
    </div>
  )
}
