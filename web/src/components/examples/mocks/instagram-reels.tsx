// Example mock: Instagram's home feed in a 720px window. Below 768px the site drops its left rail
// for the small-screen layout: a 60px top bar with the name, search and notifications, the 470px
// feed in the middle and a tab bar along the bottom. The feed is scrolled to the end of a friend's
// post. Before, the next post is a suggested reel from a stranger (Follow, "Original audio", a tall
// video with words burnt in) and the tab bar has Reels. After, the next friend's photo post takes
// the reel's place and the Reels tab is gone, so the other five tabs spread out. Every account and
// picture is invented; the pictures and icons are SVG backgrounds in instagram-reels.css.

import type { ExampleMeta } from '../types'
import './instagram-reels.css'

export const meta: ExampleMeta = {
  id: 'instagram-reels',
  order: 8,
  site: 'instagram.com',
  ask: 'remove instagram reels',
  what: 'No Reels tab and no reels in the feed. Just posts from people you follow.',
  kind: ['CSS', 'JS'],
}

/** The next post in the feed: a stranger's reel before, a friend's photo after. */
const NEXT = {
  reel: { name: 'lagoon.loops', when: '2d', sub: 'Original audio' },
  photo: { name: 'olu_outdoors', when: '3h', sub: 'Mirror Lake Trail' },
}

export default function InstagramReels({ after }: { after: boolean }) {
  const next = after ? NEXT.photo : NEXT.reel
  return (
    <div className={`xm xm-instagram-reels ${after ? 'on' : ''}`}>
      <div className="xm-instagram-reels-feed">
        {/* The end of the post above, the same in both: the foot of its photo, then the rest. */}
        <div className="xm-instagram-reels-foot" />
        <div className="xm-instagram-reels-acts" />
        <div className="xm-instagram-reels-likes">
          {'1,284'}
          {' likes'}
        </div>
        <div className="xm-instagram-reels-text">
          <b>mira.bakes</b>
          {'\u00a0'}
          {'Third try at the rye loaf and the crumb is finally open… '}
          <span className="xm-instagram-reels-grey">more</span>
        </div>
        <div className="xm-instagram-reels-text xm-instagram-reels-grey">
          {'View all '}
          {'41'}
          {' comments'}
        </div>

        <div className="xm-instagram-reels-post">
          <div className="xm-instagram-reels-by">
            <span className="xm-instagram-reels-ring" />
            <div className="xm-instagram-reels-who">
              <div>
                <b>{next.name}</b>
                <span className="xm-instagram-reels-grey">{` • ${next.when}`}</span>
                {!after && (
                  <>
                    <span className="xm-instagram-reels-grey"> • </span>
                    <span className="xm-instagram-reels-follow">Follow</span>
                  </>
                )}
              </div>
              <div className="xm-instagram-reels-sub">{next.sub}</div>
            </div>
          </div>
          <div className="xm-instagram-reels-media" />
        </div>
      </div>

      <div className="xm-instagram-reels-top">
        <b className="xm-instagram-reels-logo">Instagram</b>
        <div className="xm-instagram-reels-search">Search</div>
      </div>

      {/* The tabs are one strip of icons; the Reels one is the change. */}
      <div className="xm-instagram-reels-tabs" />
    </div>
  )
}
