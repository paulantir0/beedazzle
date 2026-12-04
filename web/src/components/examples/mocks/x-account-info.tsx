// Example mock: the X home timeline in its light theme in a 720px window, where X shows the
// icon-only nav (Home active, a badge on Notifications) beside the 600px column and hides the
// sidebar: the sticky "For you" / "Following" bar and three posts, the last one's photo running off
// the bottom. After, each name line ends in a chip with a pin, the country and the join year from
// that account's About page; the "local" Toronto account turns out to be run from Japan, so its
// chip is amber. Every account and post is invented.

import type { ExampleMeta } from '../types'
import './x-account-info.css'

export const meta: ExampleMeta = {
  id: 'x-account-info',
  order: 10,
  site: 'x.com',
  ask: 'show where every account on x is based',
  what: 'Puts the country and join year from each account’s About page next to its name.',
  kind: ['JS'],
}

const P = 'xm-x-account-info-'

/** Icons drawn in X's style: 2px outlines, rounded ends. `f` marks the filled ones. */
const D = {
  home: 'M12 2 2.6 9.2a1 1 0 0 0-.4.8v10.5a1.5 1.5 0 0 0 1.5 1.5h5.8v-6.8h5v6.8h5.8a1.5 1.5 0 0 0 1.5-1.5V10a1 1 0 0 0-.4-.8z',
  explore: 'M10.5 3.5a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM15.8 15.8 21 21',
  bell: 'M12 2.8c-3.6 0-6.3 2.9-6.3 6.7v3.6L3.8 17.2h16.4l-1.9-4.1V9.5c0-3.8-2.7-6.7-6.3-6.7zM9.3 20.2c.5 1 1.5 1.7 2.7 1.7s2.2-.7 2.7-1.7',
  mail: 'M4 4.8h16a1.5 1.5 0 0 1 1.5 1.5v11.4a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5V6.3A1.5 1.5 0 0 1 4 4.8zM2.8 6.6 12 13l9.2-6.4',
  grok: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM7.5 16.5l9-9',
  bookmark: 'M6.5 3h11a1 1 0 0 1 1 1v17l-6.5-4.4L5.5 21V4a1 1 0 0 1 1-1z',
  people:
    'M9 11a3.6 3.6 0 1 0 0-7.2A3.6 3.6 0 0 0 9 11zM2.5 20.5c.3-3.6 3-6 6.5-6s6.2 2.4 6.5 6M15.6 4.1a3.6 3.6 0 0 1 0 6.8M18 14.8c2 .7 3.3 2.9 3.5 5.7',
  dots: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  reply: 'M9.8 3.5h4.4a7.3 7.3 0 0 1 3.5 13.7L10.8 21v-3.4h-1a7.05 7.05 0 0 1 0-14.1z',
  repost: 'M4.5 14.5V8.2a2.2 2.2 0 0 1 2.2-2.2H16M12.8 2.8 16 6l-3.2 3.2M19.5 9.5v6.3a2.2 2.2 0 0 1-2.2 2.2H8M11.2 21.2 8 18l3.2-3.2',
  like: 'M12 20.3s-7.6-4.3-9-9.3C2.2 7.8 4.3 4.7 7.5 4.7c2 0 3.6 1.1 4.5 2.7.9-1.6 2.5-2.7 4.5-2.7 3.2 0 5.3 3.1 4.5 6.3-1.4 5-9 9.3-9 9.3z',
  views: 'M5 20.5v-7M10 20.5V4M15 20.5V9.5M20 20.5v-12',
  share: 'M12 15.5V3.2M7.4 7.6 12 3l4.6 4.6M4.5 14v5a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-5',
  tick: 'M20.5 8.48A3.8 3.8 0 0 1 20.5 15.52A3.8 3.8 0 0 1 15.52 20.5A3.8 3.8 0 0 1 8.48 20.5A3.8 3.8 0 0 1 3.5 15.52A3.8 3.8 0 0 1 3.5 8.48A3.8 3.8 0 0 1 8.48 3.5A3.8 3.8 0 0 1 15.52 3.5A3.8 3.8 0 0 1 20.5 8.48zM10.6 15.9 7.1 12.5l1.4-1.4 2.1 2.1 4.9-4.9 1.4 1.4z',
  pin: 'M12 22s-7-6.6-7-12.2A7 7 0 0 1 19 9.8C19 15.4 12 22 12 22zM12 12.6a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4z',
}

type Icon = keyof typeof D
const FILLED: Icon[] = ['home', 'tick', 'pin']

function I({ n, c = '' }: { n: Icon; c?: string }) {
  return (
    <svg className={`${P}i ${FILLED.includes(n) ? `${P}f` : ''} ${c}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={D[n]} />
    </svg>
  )
}

const NAV: Icon[] = ['home', 'explore', 'bell', 'mail', 'grok', 'bookmark', 'people']

interface Post {
  id: string
  name: string
  tick?: boolean
  handle: string
  when: string
  text: string
  tag?: string
  /** Replies, reposts, likes, views. A post without counts shows a photo instead (the crop ends there). */
  counts?: [string, string, string, string]
  based: string
  joined: string
  odd?: boolean
}

const POSTS: Post[] = [
  {
    id: 'ines',
    name: 'Ines Duarte',
    handle: '@inesbakes_lx',
    when: '2h',
    text: 'Third try at sourdough and it finally has an ear. The starter gets fed before I do now.',
    counts: ['14', '6', '182', '3.1K'],
    based: 'Portugal',
    joined: '2021',
  },
  {
    id: 'city',
    name: 'Toronto Eats',
    tick: true,
    handle: '@the6ixplates',
    when: '4h',
    text: 'Hidden gem: the best patio in Kensington Market opens Friday. Only real locals know this spot 🍻 ',
    tag: '#Toronto',
    counts: ['88', '420', '2.6K', '210K'],
    based: 'Japan',
    joined: '2025',
    odd: true,
  },
  {
    id: 'tomas',
    name: 'Tomas Lind',
    handle: '@tlind_outdoors',
    when: '5h',
    text: 'Northern lights over the ferry tonight. Nobody said a word.',
    based: 'Canada',
    joined: '2014',
  },
]

const ACTS: Icon[] = ['reply', 'repost', 'like', 'views']

export default function XAccountInfo({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-x-account-info ${after ? 'on' : ''}`}>
      <div className={`${P}nav`}>
        <b className={`${P}logo`}>X</b>
        {NAV.map((n) => (
          <span key={n} className={`${P}item`}>
            <I n={n} />
            {n === 'bell' && <b className={`${P}badge`}>3</b>}
          </span>
        ))}
      </div>

      <div className={`${P}col`}>
        <div className={`${P}tabs`}>
          <span className={`${P}sel`}>For you</span>
          <span>Following</span>
        </div>

        {POSTS.map((p) => (
          <div key={p.id} className={`${P}post`}>
            <i className={`${P}av ${P}av-${p.id}`}>{p.id === 'city' ? 'TE' : ''}</i>
            <div className={`${P}name`}>
              <b>{p.name}</b>
              {p.tick && <I n="tick" c={`${P}tick`} />}
              <span className={`${P}meta`}>
                {p.handle} · {p.when}
              </span>
              {after && (
                <em className={`${P}chip ${p.odd ? `${P}odd` : ''}`}>
                  <I n="pin" />
                  {p.based}
                  <span> · joined {p.joined}</span>
                </em>
              )}
              <I n="grok" c={`${P}grok`} />
              <I n="dots" c={`${P}more`} />
            </div>
            <div className={`${P}text`}>
              {p.text}
              {p.tag && <span className={`${P}tag`}>{p.tag}</span>}
            </div>
            {p.counts ? (
              <div className={`${P}acts`}>
                {ACTS.map((a, k) => (
                  <span key={a} className={`${P}act`}>
                    <I n={a} />
                    {p.counts?.[k]}
                  </span>
                ))}
                <span className={`${P}act ${P}end`}>
                  <I n="bookmark" />
                  <I n="share" />
                </span>
              </div>
            ) : (
              <div className={`${P}photo`} />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
