// Example mock: the Hacker News front page at about four fifths of the real size, as it is and in
// warm dark colors with a light/dark switch added next to "login". The stories, the usernames and
// the accounts in the site names are invented.

import type { ExampleMeta } from '../types'
import './hn-dark.css'

export const meta: ExampleMeta = {
  id: 'hn-dark',
  order: 5,
  site: 'news.ycombinator.com',
  ask: 'add dark mode to hacker news',
  what: 'Warm dark colors, with a light/dark switch next to the login link.',
  kind: ['CSS', 'JS'],
}

// Title, site (empty for Ask HN), points, user, age, comments, and whether the link was visited.
const STORIES: Array<[string, string, number, string, string, number, boolean?]> = [
  ['Show HN: A tide clock built from an old pager', 'tideclock.example', 412, 'mossyrobot', '3 hours', 127],
  ['We deleted the cache and everything got faster', 'larchdb.example', 288, 'quietkernel', '5 hours', 94],
  ['The lost art of the 56k modem handshake', 'youtube.com', 197, 'pdx_lathe', '4 hours', 61, true],
  ['Ask HN: What did you automate at home this year?', '', 153, 'tinfoilkettle', '6 hours', 210],
  ['A typeface drawn from old train timetables', 'typerail.example', 96, 'halfadder', '2 hours', 18],
  ['Sorting networks found by brute force', 'arxiv.org', 341, 'ottoline_v', '9 hours', 142],
  ['Writing a compiler in a weekend (it took nine)', 'slowparse.example', 74, 'nine_weekends', '1 hour', 23],
  ['The 1987 manual for a talking microwave', 'web.archive.org', 61, 'marrowfield', '7 hours', 12],
]

export default function HnDark({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-hn-dark ${after ? 'on' : ''}`}>
      <div className="xm-hn-dark-bar">
        <span className="xm-hn-dark-logo">Y</span>
        <b className="xm-hn-dark-name">Hacker News</b>
        <span className="xm-hn-dark-nav">new | past | comments | ask | show | jobs | submit</span>
        {after && <span className="xm-hn-dark-switch" />}
        <span className="xm-hn-dark-login">login</span>
      </div>
      {STORIES.map(([title, site, points, user, age, comments, seen], i) => (
        <div key={title} className="xm-hn-dark-item">
          <span className="xm-hn-dark-rank">{i + 1}.</span>
          <div className={`xm-hn-dark-title ${seen ? 'xm-hn-dark-seen' : ''}`}>
            {title}
            {site && <span className="xm-hn-dark-site"> ({site})</span>}
          </div>
          <div className="xm-hn-dark-sub">
            {points} points by {user} {age} ago | hide | {comments} comments
          </div>
        </div>
      ))}
    </div>
  )
}
