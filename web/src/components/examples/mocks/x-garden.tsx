// Example mock: the published Garden mod (beedazzle.app/mods/paulantir0/garden) on X's dark theme. The
// vines grow in the empty space beside the timeline, so this mock is a 1000px window drawn at 72%: the
// 72px rail and the 600px column centred, no sidebar, as X lays them out at that width. After, the
// mod’s own ivy, insects and birds (x-garden-*.png capture its reduced-motion layers), its greens on
// the rail, the tabs and the lines, and its row under each name: the country from that account's About
// page once you have opened it, and a shortcut to the post's follow menu. Every account is invented.

import type { ExampleMeta } from '../types'
import './x-garden.css'
import eastBottom from './x-garden-east-bottom.png'
import eastTop from './x-garden-east-top.png'
import eastBack from './x-garden-east-top-back.png'
import westBottom from './x-garden-west-bottom.png'
import westTop from './x-garden-west-top.png'
import westBack from './x-garden-west-top-back.png'

export const meta: ExampleMeta = {
  id: 'x-garden',
  order: 7.5,
  site: 'x.com',
  ask: 'grow a garden around my x timeline',
  what: 'Brush through pixel ivy and send birds flying. See account regions and follow controls beside each post.',
  kind: ['CSS', 'JS'],
}

const P = 'xm-x-garden-'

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
  /** Replies, reposts, likes, views. */
  counts: [string, string, string, string]
  photo?: boolean
  /** What the mod's label says: the country, or its prompt while the About page hasn't been opened. */
  based: string
}

const POSTS: Post[] = [
  {
    id: 'ines',
    name: 'Harbor Prints',
    handle: '@harborprints',
    when: '26m',
    text: 'Last light across the bay. Two inks, one very small screen print.',
    counts: ['6', '12', '82', '2.4K'],
    photo: true,
    based: 'New Zealand',
  },
  {
    id: 'city',
    name: 'Side A',
    handle: '@sidea_tapes',
    when: '34m',
    text: 'Anyone else still making a playlist for every road trip?',
    counts: ['41', '8', '190', '5.1K'],
    based: 'Show regions',
  },
]

const ACTS: Icon[] = ['reply', 'repost', 'like', 'views']

export default function XGarden({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-x-garden ${after ? 'on' : ''}`}>
      <div className={`${P}win`}>
        {after && (
          <div className={`${P}art`}>
            <img className={`${P}west ${P}top`} src={westBack} alt="" />
            <img className={`${P}west ${P}top`} src={westTop} alt="" />
            <img className={`${P}west ${P}bottom`} src={westBottom} alt="" />
            <img className={`${P}east ${P}top`} src={eastBack} alt="" />
            <img className={`${P}east ${P}top`} src={eastTop} alt="" />
            <img className={`${P}east ${P}bottom`} src={eastBottom} alt="" />
          </div>
        )}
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
              <i className={`${P}av ${P}av-${p.id}`} />
              <div className={`${P}body`}>
                <div className={`${P}name`}>
                  <b>{p.name}</b>
                  <span className={`${P}meta`}>{p.handle}</span>
                  {p.when}
                  <I n="grok" c={`${P}grok`} />
                  <I n="dots" c={`${P}more`} />
                </div>
                {after && (
                  <div className={`${P}label`}>
                    <svg viewBox="0 0 20 20" aria-hidden="true">
                      <path d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM10 2c-1.9 0-3.5 3.6-3.5 8s1.6 8 3.5 8 3.5-3.6 3.5-8-1.6-8-3.5-8zM2 10h16" />
                    </svg>
                    {p.based}
                    <em>Follow options ▾</em>
                  </div>
                )}
                <div className={`${P}text`}>{p.text}</div>
                {p.photo && (
                  <svg className={`${P}photo`} viewBox="0 0 516 290" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
                    <circle cx="262" cy="176" r="62" fill="#fff1bc" />
                    <path fill="#905d77" d="M0 208l70-30 30 20 66-38 44 26 52 18 92-64 32 10 26-12 32 14 72-32v96H0z" />
                    <path fill="#3f375d" d="M0 138l130 68 62 8 50 12H0zM516 150l-92 36-98 24-24 14h214z" />
                    <path
                      fill="none"
                      stroke="#fae6d0"
                      strokeOpacity=".5"
                      strokeWidth="1.4"
                      d="M0 230q110-12 190 0t190 0 136-4M0 238q110-9 190 0t190 0 136-4M0 246q110-6 190 0t190 0 136-4M0 254q110-3 190 0t190 0 136-4M0 262q110 1 190 0t190 0 136-4M0 270q110 4 190 0t190 0 136-4"
                    />
                    <path fill="#212844" d="M0 218q132-6 262 52l28 20H0zM516 190q-102 36-224 100h224z" />
                  </svg>
                )}
                <div className={`${P}acts`}>
                  {ACTS.map((a, k) => (
                    <span key={a} className={`${P}act`}>
                      <I n={a} />
                      {p.counts[k]}
                    </span>
                  ))}
                  <I n="bookmark" c={`${P}end`} />
                  <I n="share" c={`${P}end`} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
