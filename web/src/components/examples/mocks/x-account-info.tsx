// Example mock: the X home timeline in its light theme, cropped from a narrow window at about
// three quarters of real size: the icon-only nav with Home active, the sticky "For you" bar and
// three posts, the last one with a photo running off the bottom. After, each name line ends in a
// chip with a pin, the country and the join year from that account's About page; the local
// Toronto account turns out to be run from another continent, so its chip is amber. Every account
// and post is invented.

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
    based: 'Portugal · 2021',
  },
  {
    id: 'city',
    name: 'Toronto Eats',
    tick: true,
    handle: '@the6ixplates',
    when: '4h',
    text: 'Hidden gem: the best patio in Kensington Market opens Friday. Only real locals know this spot ',
    tag: '#Toronto',
    counts: ['88', '420', '2.6K', '210K'],
    based: 'Japan · 2025',
    odd: true,
  },
  {
    id: 'tomas',
    name: 'Tomas Lind',
    handle: '@tlind_outdoors',
    when: '5h',
    text: 'Northern lights over the ferry tonight. Nobody on deck said a word.',
    based: 'Canada · 2014',
  },
]

export default function XAccountInfo({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-x-account-info ${after ? 'on' : ''}`}>
      <b className="xm-x-account-info-logo">X</b>
      {/* Home (filled, the open page), Explore, Notifications, Messages, Grok, Bookmarks. */}
      <svg className="xm-x-account-info-nav" viewBox="0 0 62 300">
        <path
          className="xm-x-account-info-solid"
          d="M31 51.8 21.3 59.4v11.8h7.2v-7h5v7h7.2V59.4z"
        />
        <path d="M29.6 96.8a7 7 0 1 0 0 14 7 7 0 1 0 0-14zM34.6 108.8l5 5M31 139.3c-3.9 0-6.7 2.9-6.7 6.9v3.9l-2 3.9h17.4l-2-3.9v-3.9c0-4-2.8-6.9-6.7-6.9zM28.3 156.3c.5 1.5 1.5 2.3 2.7 2.3s2.2-.8 2.7-2.3M23.6 184.6h14.8a2 2 0 0 1 2 2v10.8a2 2 0 0 1-2 2H23.6a2 2 0 0 1-2-2V186.6a2 2 0 0 1 2-2zM21.8 186.4l9.2 6.6 9.2-6.6M26.5 227h9a4 4 0 0 1 4 4v9a4 4 0 0 1-4 4h-9a4 4 0 0 1-4-4v-9a4 4 0 0 1 4-4zM27.3 240.2l7.4-9.4M25.2 269.8h11.6v18.4L31 284l-5.8 4.2z" />
      </svg>
      <span className="xm-x-account-info-badge">3</span>

      <div className="xm-x-account-info-col">
        <div className="xm-x-account-info-tabs">
          <span className="xm-x-account-info-sel">For you</span>
          <span>Following</span>
        </div>
        {POSTS.map((p) => (
          <div key={p.id} className="xm-x-account-info-post">
            <span className={`xm-x-account-info-av xm-x-account-info-av-${p.id}`} />
            <div className="xm-x-account-info-name">
              <b className={p.tick ? 'xm-x-account-info-tick' : undefined}>{p.name}</b>
              {` ${p.handle} · ${p.when}`}
              {after && (
                <em className={`xm-x-account-info-chip ${p.odd ? 'xm-x-account-info-odd' : ''}`}>
                  {p.based}
                </em>
              )}
            </div>
            <div className="xm-x-account-info-text">
              {p.text}
              {p.tag && <span className="xm-x-account-info-tag">{p.tag}</span>}
            </div>
            {p.counts ? (
              <div className="xm-x-account-info-acts">{p.counts.join('\t')}</div>
            ) : (
              <div className="xm-x-account-info-photo" />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
