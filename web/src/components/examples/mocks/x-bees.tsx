// Example mock: the published Pollinate mod (beedazzle.app/mods/paulantir0/pollinate) on X. The same
// 720px window as mocks/x-account-info.tsx with other posts. Before, the second post isn't liked yet.
// After, its heart has just been clicked: it fills pink, the count goes up by one, and the swarm flies
// out of it. x-bees-swarm.svg is the mod's own drawing, taken from its code 0.43 s after the click, at
// this window's size. Every account and post is invented.

import type { ExampleMeta } from '../types'
import './x-bees.css'
import swarm from './x-bees-swarm.svg?url'

export const meta: ExampleMeta = {
  id: 'x-bees',
  order: 13.5,
  site: 'x.com',
  ask: 'make bees fly out when i like a post',
  what: 'Every Like lets out a little swarm of bees and pollen. A second later they’re gone.',
  kind: ['JS'],
}

const P = 'xm-x-bees-'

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
}

type Icon = keyof typeof D
const FILLED: Icon[] = ['home']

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
  handle: string
  when: string
  text: string
  /** Replies, reposts, likes, views. A post without counts shows a photo instead (the crop ends there). */
  counts?: [string, string, string, string]
  /** The post being liked: what its count becomes. */
  liked?: string
}

const POSTS: Post[] = [
  {
    id: 'ines',
    name: 'Rooftop Hives',
    handle: '@rooftophives',
    when: '1h',
    text: 'First warm day in weeks and the whole colony is out. You can hear them from\nthe street.',
    counts: ['9', '21', '304', '8.2K'],
  },
  {
    id: 'city',
    name: 'Juno Okafor',
    handle: '@junoplants',
    when: '3h',
    text: 'Balcony update: the lavender survived the frost, the mint is trying to take\nover, and a bumblebee fell asleep in the one tulip I managed not to kill.\nBest day of the year.',
    counts: ['32', '47', '611', '14K'],
    liked: '612',
  },
  {
    id: 'tomas',
    name: 'Tomas Lind',
    handle: '@tlind_outdoors',
    when: '5h',
    text: 'Clover as far as you can see on the ridge trail.',
  },
]

const ACTS: Icon[] = ['reply', 'repost', 'like', 'views']

export default function XBees({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-x-bees ${after ? 'on' : ''}`}>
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
            <i className={`${P}av ${P}av-${p.id}`}></i>
            <div className={`${P}body`}>
              <div className={`${P}name`}>
                <b>{p.name}</b>
                <span className={`${P}meta`}>{p.handle}</span>
                {p.when}
                <I n="grok" c={`${P}grok`} />
                <I n="dots" c={`${P}more`} />
              </div>
              <div className={`${P}text`}>
                {p.text}
              </div>
              {p.counts ? (
                <div className={`${P}acts`}>
                  {ACTS.map((a, k) => (
                    <span key={a} className={`${P}act ${after && p.liked && a === 'like' ? `${P}liked` : ''}`}>
                      <I n={a} />
                      {after && p.liked && a === 'like' ? p.liked : p.counts?.[k]}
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
      {after && <img className={`${P}swarm`} src={swarm} alt="" />}
    </div>
  )
}
