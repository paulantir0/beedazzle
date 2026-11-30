// Example mock: a newspaper's article page at about 80% of its real size, with three ads (a
// leaderboard over the masthead, a skyscraper in the right rail and a banner between paragraphs),
// and the same page with a cat picture in each ad slot. Every picture, the ads' and the cats', is SVG
// in a CSS data URI, so a slot is one element once the cat is in it.

import type { ExampleMeta } from '../types'
import './cats-everywhere.css'

export const meta: ExampleMeta = {
  id: 'cats-everywhere',
  order: 7,
  site: 'news.example.com',
  ask: 'add cats to any webpage',
  what: 'Every ad slot becomes a cat. Works on any site.',
  kind: ['JS'],
}

const NAV = ['U.S.', 'World', 'Politics', 'Business', 'Tech', 'Science', 'Arts', 'Sports', 'Opinion']

export default function CatsEverywhere({ after }: { after: boolean }) {
  const ad = 'xm-cats-everywhere-ad'
  return (
    <div className={`xm xm-cats-everywhere ${after ? 'on' : ''}`}>
      <div className="xm-cats-everywhere-band">
        <div className={`${ad} xm-cats-everywhere-lead`}>
          {!after && (
            <>
              <em>Aerolume</em>
              <b>Lisbon from $389</b>
              <span>Round trip. Book by Dec 5.</span>
              <i>Book now</i>
            </>
          )}
        </div>
      </div>

      <div className="xm-cats-everywhere-mast">
        <i className="xm-cats-everywhere-menu" />
        <i className="xm-cats-everywhere-find" />
        <b>The Pinewick Courier</b>
        <span className="xm-cats-everywhere-sub">Subscribe</span>
        <i className="xm-cats-everywhere-me" />
      </div>
      <div className="xm-cats-everywhere-nav">
        {NAV.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>

      <div className="xm-cats-everywhere-story">
        <div className="xm-cats-everywhere-title">Council votes to save the old harbor clock tower</div>
        <div className="xm-cats-everywhere-by">
          By <b>Mara Ellison</b>
          <span>Nov. 29, 2026</span>
        </div>
        <p>After three hours of debate, the council voted 6 to 1 to restore the tower.</p>
      </div>

      <div className={`${ad} xm-cats-everywhere-mid`}>
        {!after && (
          <>
            <b>Get 16 free meals</b>
            <span>Supperly meal kits</span>
            <i>Claim offer</i>
          </>
        )}
      </div>

      <div className={`${ad} xm-cats-everywhere-rail`}>
        {!after && (
          <>
            <em>Brookmere Bank</em>
            <span>Earn</span>
            <b>4.60%</b>
            <span>APY on savings, with no monthly fees</span>
            <i>Open an account</i>
          </>
        )}
      </div>
    </div>
  )
}
