// Example mock: the X home timeline in its light theme in a 720px window, as x.com draws it now
// (measured on the live site in December 2026): the 72px icon rail (the X, Home with a new-posts
// pip, Explore, Notifications with a count, Chat and Grok fading into the rail's edge, the black
// Post button, your avatar) beside the 600px column, sidebar hidden. In the column, the 52px
// "For you" / "Following" bar with its black underline and the plus for pinned timelines, then
// three posts, the last one's photo running off the bottom. After, each name line gets a chip with
// a pin, the country and the join year from that account's "About this account" page; the "local"
// Toronto account turns out to be run from Japan, so its chip is amber. Every account and post is
// invented.

import type { ExampleMeta } from '../types'
import './x-account-info.css'

export const meta: ExampleMeta = {
  id: 'x-account-info',
  order: 10,
  site: 'x.com',
  ask: 'show which country every account on x is based in',
  what: 'Puts the country and join year from each account’s About page next to its name.',
  kind: ['JS'],
}

const P = 'xm-x-account-info-'

/** Icons drawn for this mock in X's outline style on a 24 grid. `FILLED` lists the solid ones. */
const D = {
  home: 'M12 2.6 2.9 9.4a1.4 1.4 0 0 0-.6 1.1v9.6a1.6 1.6 0 0 0 1.6 1.6h5.4v-6.2a2.7 2.7 0 0 1 5.4 0v6.2h5.4a1.6 1.6 0 0 0 1.6-1.6v-9.6a1.4 1.4 0 0 0-.6-1.1z',
  explore: 'M10.8 3.6a7.2 7.2 0 1 1 0 14.4 7.2 7.2 0 0 1 0-14.4zM16 16.2l4.6 4.6',
  bell: 'M12 3c-3.5 0-6.1 2.8-6.1 6.4v3.3l-1.8 3.8a.6.6 0 0 0 .5.9h14.8a.6.6 0 0 0 .5-.9l-1.8-3.8V9.4C18.1 5.8 15.5 3 12 3zM9.4 20.1c.5 1 1.5 1.6 2.6 1.6s2.1-.6 2.6-1.6',
  chat: 'M12 3.3c5 0 9 3.5 9 7.9s-4 7.9-9 7.9c-1 0-2-.1-2.9-.4l-4.6 2.2.9-4C3.9 15.4 3 13.4 3 11.2c0-4.4 4-7.9 9-7.9z',
  grok: 'M6.5 3.5h11a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3h-11a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3zM8 16l8-8',
  quill: 'M4.5 3v6M1.5 6h6M20.8 3.2C13.6 4 9.6 8.6 8.6 15.6l-1.4 5.2 1.3.4 1.6-4.6c4.4-.4 7.7-2.6 9-6.4l-3.6.4 3.9-2.4c.6-1.5 1-3.1 1.4-5z',
  chev: 'M5.3 9l6.7 6.7 6.7-6.7',
  plus: 'M12 4.5v15M4.5 12h15',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  reply: 'M9.4 3.2h4.9a7.3 7.3 0 0 1 3.5 13.7l-7 3.7v-3.4H9.4a7 7 0 0 1 0-14z',
  repost: 'M1 8.6l3.4-3.4 3.4 3.4M4.4 5.4v9.6a4.4 4.4 0 0 0 4.4 4.4h3.4M11.9 4.8h3.3a4.4 4.4 0 0 1 4.4 4.4v9.6M16.2 15.4l3.4 3.4 3.4-3.4',
  like: 'M12 20.59s-8.085-4.62-9.45-9.87c-.84-3.465 1.365-6.51 4.62-6.51 2.1 0 3.78 1.155 4.83 2.94 1.05-1.785 2.73-2.94 4.83-2.94 3.255 0 5.46 3.045 4.62 6.51-1.365 5.25-9.45 9.87-9.45 9.87z',
  views: 'M4.97 20.1v-8.4M9.64 20.1V4.07M14.3 20.1v-5.1M18.97 20.1v-11.2',
  bookmark: 'M6 2.7h12a1.1 1.1 0 0 1 1.1 1.1v17L12 16.2l-7.1 4.6v-17A1.1 1.1 0 0 1 6 2.7z',
  share: 'M12 15.3V3.4M7.2 8.1 12 3.3l4.8 4.8M4.2 13.6v5.2a1.5 1.5 0 0 0 1.5 1.5h12.6a1.5 1.5 0 0 0 1.5-1.5v-5.2',
  tick: 'M20.4 8.5a3.7 3.7 0 0 1 0 7A3.7 3.7 0 0 1 15.5 20.4a3.7 3.7 0 0 1-7 0A3.7 3.7 0 0 1 3.6 15.5a3.7 3.7 0 0 1 0-7A3.7 3.7 0 0 1 8.5 3.6a3.7 3.7 0 0 1 7 0A3.7 3.7 0 0 1 20.4 8.5zM10.7 16.1l-3.6-3.5 1.4-1.4 2.2 2.1 4.9-4.9 1.4 1.4z',
  pin: 'M12 22.2s-7.4-6.9-7.4-12.6a7.4 7.4 0 0 1 14.8 0c0 5.7-7.4 12.6-7.4 12.6zM12 12.6a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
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

/** The rail at 450px tall: only the always-shown rows fit, and the rail fades out under Grok. */
const NAV: Icon[] = ['home', 'explore', 'bell', 'chat', 'grok']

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
    text: 'Third try at sourdough and it finally has an ear. The starter gets fed before I\ndo now.',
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
    text: 'Hidden gem: the best patio in Kensington Market opens Friday. Only real\nlocals know this spot 🍻 ',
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
      <div className={`${P}side`}>
        <b className={`${P}logo`}>X</b>
        <div className={`${P}rail`}>
          {NAV.map((n) => (
            <span key={n} className={`${P}item ${P}item-${n}`}>
              <I n={n} />
              {n === 'bell' && <b className={`${P}badge`}>3</b>}
            </span>
          ))}
        </div>
        <span className={`${P}post`}>
          <I n="quill" />
        </span>
        <i className={`${P}me`} />
      </div>

      <div className={`${P}col`}>
        <div className={`${P}tabs`}>
          <span className={`${P}tab ${P}sel`}>
            For you
            <I n="chev" />
          </span>
          <span className={`${P}tab`}>Following</span>
          <I n="plus" c={`${P}plus`} />
        </div>

        {POSTS.map((p) => (
          <div key={p.id} className={`${P}post-cell`}>
            <i className={`${P}av ${P}av-${p.id}`}>{p.id === 'city' ? 'TE' : ''}</i>
            <div className={`${P}body`}>
              <div className={`${P}name`}>
                <b>{p.name}</b>
                {p.tick && <I n="tick" c={`${P}tick`} />}
                <span className={`${P}meta`}>{p.handle}</span>
                {p.when}
                {after && (
                  <em className={`${P}chip ${p.odd ? `${P}odd` : ''}`}>
                    <I n="pin" />
                    {p.based}
                    <span>· joined {p.joined}</span>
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
                  <I n="bookmark" c={`${P}end`} />
                  <I n="share" c={`${P}end`} />
                </div>
              ) : (
                <div className={`${P}photo`} />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
