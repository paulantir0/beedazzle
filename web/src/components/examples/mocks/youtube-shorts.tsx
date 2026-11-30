// Example mock: the YouTube home page cropped from a wide window at about three quarters of real
// size, scrolled a little: the masthead and the chip bar stay on top, the collapsed guide on the
// left. Before, the Shorts shelf fills the view with tall cards and the guide has a Shorts entry.
// After, both are gone and the next row of ordinary videos sits where the shelf was. The videos
// and channels are invented.

import type { ExampleMeta } from '../types'
import './youtube-shorts.css'

export const meta: ExampleMeta = {
  id: 'youtube-shorts',
  order: 12,
  site: 'youtube.com',
  ask: 'hide the shorts shelf',
  what: 'Takes Shorts off Home and Subscriptions.',
  kind: ['CSS'],
}

const CHIPS = ['Music', 'Gaming', 'Mixes', 'Podcasts', 'Live', 'Woodworking', 'Cooking', 'Recently uploaded']

const SHORTS = [
  { art: 'a', cap: 'my 5am routine actually works??' },
  { art: 'b', cap: '2 ingredient pasta' },
  { art: 'c', cap: 'wait for it…' },
]

const VIDEOS = [
  {
    art: 'a',
    time: '14:07',
    cap: 'ONE SHEET',
    title: 'I built a whole desk from one sheet of plywood',
    by: 'Sawdust Diaries',
    views: '212K views • 3 days ago',
  },
  {
    art: 'b',
    time: '9:31',
    cap: 'IT’S WRONG',
    title: 'Why every subway map is lying to you',
    by: 'Odd Atlas',
    views: '86K views • 1 day ago',
  },
]

export default function YoutubeShorts({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-youtube-shorts ${after ? 'on' : ''}`}>
      <span className="xm-youtube-shorts-menu" />
      <span className="xm-youtube-shorts-logo">YouTube</span>
      <span className="xm-youtube-shorts-search">Search</span>

      <div className="xm-youtube-shorts-rail">
        <span className="xm-youtube-shorts-home">Home</span>
        {!after && <span className="xm-youtube-shorts-shorts">Shorts</span>}
        <span className="xm-youtube-shorts-subs">Subscriptions</span>
        <span className="xm-youtube-shorts-you">You</span>
      </div>

      <div className="xm-youtube-shorts-chips">
        <span className="xm-youtube-shorts-all">All</span>
        {CHIPS.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </div>

      {after ? (
        <div className="xm-youtube-shorts-grid">
          {VIDEOS.map((v) => (
            <div key={v.art} className="xm-youtube-shorts-video">
              <span
                className={`xm-youtube-shorts-thumb xm-youtube-shorts-art-${v.art}`}
                data-time={v.time}
                data-cap={v.cap}
              />
              <span className={`xm-youtube-shorts-who xm-youtube-shorts-who-${v.art}`} />
              <span className="xm-youtube-shorts-title">{v.title}</span>
              <span className="xm-youtube-shorts-by">{v.by}</span>
              <span className="xm-youtube-shorts-views">{v.views}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="xm-youtube-shorts-shelf">
          <b className="xm-youtube-shorts-head">Shorts</b>
          {SHORTS.map((s) => (
            <span
              key={s.art}
              className={`xm-youtube-shorts-tall xm-youtube-shorts-short-${s.art}`}
              data-cap={s.cap}
            />
          ))}
        </div>
      )}
    </div>
  )
}
