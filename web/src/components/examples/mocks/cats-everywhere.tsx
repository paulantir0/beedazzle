// Example mock: the home page of a local newspaper at its real size in a 720px window: a banner ad
// over the masthead, the sections, the lead story, and a medium rectangle ad beside it. With the mod
// on, both ad slots keep their size and place and show a cat picture instead; the paper's own photo
// stays. Every picture is SVG in a CSS data URI, so a slot is one element once the cat is in it. The
// paper, the advertisers and the story are invented.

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

const NAV = ['Local', 'U.S.', 'World', 'Politics', 'Business', 'Sports', 'Opinion', 'Arts', 'Food', 'Obituaries']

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
              <span>Round trip. Book by Dec. 5.</span>
              <i>Book now</i>
            </>
          )}
        </div>
      </div>

      <div className="xm-cats-everywhere-mast">
        <i className="xm-cats-everywhere-menu" />
        <i className="xm-cats-everywhere-find" />
        <b className="xm-cats-everywhere-name">The Pinewick Courier</b>
        <span className="xm-cats-everywhere-sub">Subscribe</span>
        <span className="xm-cats-everywhere-login">Log in</span>
      </div>
      <div className="xm-cats-everywhere-nav">
        {NAV.map((n) => (
          <span key={n}>{n}</span>
        ))}
      </div>

      <div className="xm-cats-everywhere-story">
        <div className="xm-cats-everywhere-kicker">Pinewick Harbor</div>
        <div className="xm-cats-everywhere-title">Council votes to save the harbor clock tower</div>
        <p>The 1894 tower gets a new roof and its bells back. Work starts in the spring.</p>
        <div className="xm-cats-everywhere-by">
          By <b>Mara Ellison</b>
          <span>4 min read</span>
        </div>
        <i className="xm-cats-everywhere-photo" />
      </div>

      <div className={`${ad} xm-cats-everywhere-mrec`}>
        {!after && (
          <>
            <em>Brookmere Bank</em>
            <span className="xm-cats-everywhere-mrec-k">High-yield savings</span>
            <b>
              4.60<small>% APY*</small>
            </b>
            <span className="xm-cats-everywhere-mrec-t">No monthly fees. No minimum balance.</span>
            <i>Open an account</i>
            <small className="xm-cats-everywhere-mrec-f">*Annual Percentage Yield as of 12/01/26. Rates may change.</small>
          </>
        )}
      </div>
    </div>
  )
}
