// Example mock: the YouTube home page in a 720px window, signed in, light theme, scrolled down to
// the Shorts shelf. At this width YouTube shows no guide at all: the masthead and the chip bar sit
// over a grid of two videos a row. Before, the Shorts shelf (its header, then three tall cards) is
// the next thing in the feed. After, the shelf is gone and the next row of ordinary videos has
// moved up into its place. Every channel, video and picture is invented; the pictures and icons
// are SVG in youtube-shorts.css.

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

// The shelf's three cards at this width. Their titles and view counts sit below the fold.
const SHORTS = [
  { pic: 'latte', fresh: true },
  { pic: 'summit', fresh: false },
  { pic: 'aurora', fresh: false },
]

const VIDEOS = [
  { pic: 'van', face: 'face-a', time: '24:18', title: 'I restored a rusted 1972 camper van in 30 days', by: 'Rust & Revival', views: '1.4M', when: '2w ago', seen: false },
  { pic: 'bread', face: 'face-b', time: '11:42', title: 'The easiest focaccia you will ever make (no knead)', by: 'Kitchen Sundays', views: '389K', when: '5d ago', seen: true },
]

const CHIPS = ['All', 'Music', 'Gaming', 'Mixes', 'Live', 'Podcasts', 'Cooking', 'Recently uploaded']

const c = (name: string) => `xm-youtube-shorts-${name}`

export default function YoutubeShorts({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-youtube-shorts ${after ? 'on' : ''}`}>
      {/* The feed, scrolled: the shelf, or the row that comes after it. */}
      {after ? (
        <>
          <div className={c('row')}>
            {VIDEOS.map((v) => (
              <div key={v.time} className={c('video')}>
                <div className={`${c('thumb')} ${c(v.pic)}`}>
                  <span className={c('time')}>{v.time}</span>
                  {v.seen && <span className={c('seen')} />}
                </div>
                <i className={`${c('face')} ${c(v.face)}`} />
                <div className={c('title')}>{v.title}</div>
                <div className={c('meta')}>
                  <span className={c('by')}>{v.by}</span>
                  <span className={c('views')}>{v.views}</span>
                  <span className={c('when')}>{v.when}</span>
                </div>
              </div>
            ))}
          </div>
          <div className={`${c('row')} ${c('row3')}`}>
            <div className={`${c('thumb')} ${c('peek-a')}`} />
            <div className={`${c('thumb')} ${c('peek-b')}`} />
          </div>
        </>
      ) : (
        <>
          <div className={c('head')}>Shorts</div>
          <div className={c('shelf')}>
            {SHORTS.map((s) => (
              <div key={s.pic} className={`${c('short')} ${c(s.pic)}`}>
                {s.fresh && <span className={c('new')}>New</span>}
              </div>
            ))}
          </div>
        </>
      )}

      {/* The chip bar, under the masthead; it stays put while the feed scrolls. */}
      <div className={c('chips')}>
        {CHIPS.map((name, i) => (
          <span key={name} className={i === 0 ? c('chip-on') : undefined}>
            {name}
          </span>
        ))}
      </div>
      <i className={c('next')} />

      <div className={c('mast')}>
        <div className={c('logo')}>YouTube</div>
        <div className={c('search')}>Search</div>
        <i className={c('go')} />
        <i className={c('mic')} />
        <div className={c('create')}>Create</div>
        <i className={c('bell')}>
          <b>9+</b>
        </i>
        <i className={`${c('avatar')} ${c('me')}`} />
      </div>
    </div>
  )
}
