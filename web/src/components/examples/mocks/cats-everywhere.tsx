// Example mock: The New York Times home page in a 720px window, scrolled down to its first ad slot, as a
// reader sees it there: the end of the top story package (its last serif headline with the comment
// count, the rule, the log-in line and the box's foot), then the full-width ad band (label, a 720 x 270
// ad), which runs on past the bottom of the window. With the mod on, the slot keeps its band, label and
// size and shows two cats instead. The headline, the airline and its ad are invented. Every picture is
// SVG in a data URI in the CSS, so all the copies of the card share it.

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

const c = 'xm-cats-everywhere'
export default function CatsEverywhere({ after }: { after: boolean }) {
  return (
    <div className={`xm ${c} ${after ? 'on' : ''}`}>
      <div className={`${c}-box`}>
        <b className={`${c}-head`}>Seven Surprise Bills That Arbitrators Approved</b>
        <span className={`${c}-count`}>318</span>
        <span className={`${c}-more`}>
          For more stories you can read for free, <b>log in.</b>
        </span>
      </div>

      <div className={`${c}-band`}>
        <div className={`${c}-label`}>Advertisement</div>
        <div className={`${c}-slot`}>
          {!after && (
            <>
              <i className={`${c}-photo`} />
              <i className={`${c}-mark`} />
              <span className={`${c}-brand`}>Larkspur Air Lines</span>
              <b className={`${c}-pitch`}>
                Winter in Lisbon
                <br />
                Is Closer Than Ever
              </b>
              <span className={`${c}-fare`}>
                Round trips from $389 if you
                <br />
                book by Jan. 6 for spring.
              </span>
              <span className={`${c}-cta`}>Book Now</span>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
