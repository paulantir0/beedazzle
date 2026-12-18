// Example mock: The New York Times home page as it lays out in a 720px window, measured on the real
// site: the masthead with the menu and account icons, the grey date bar with the subscribe button,
// the live row over its heavy rule, and a full-width ad band under it, cut off by the bottom of the
// window. With the mod on, the ad slot keeps its band, label and size and shows two cats instead.
// The name is plain serif text, not the paper's logo; the headlines, the airline and its ad are
// invented. Every picture is SVG in a data URI in the CSS, so all the copies of the card share it.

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
      <div className={`${c}-mast`}>
        <i className={`${c}-menu`} />
        <b className={`${c}-name`}>The New York Times</b>
        <i className={`${c}-user`} />
      </div>
      <div className={`${c}-date`}>
        <b>Friday, December 18, 2026</b>
        <span className={`${c}-sub`}>50¢/week for your first year</span>
      </div>

      <div className={`${c}-live`}>
        <b>Live</b>
        <span>Winter Storm Warnings</span>
        <span>
          Transit Strike Talks<time>4m ago</time>
        </span>
      </div>

      <div className={`${c}-band`}>
        <div className={`${c}-label`}>Advertisement</div>
        <div className={`${c}-slot`}>
          {!after && (
            <>
              <i className={`${c}-photo`} />
              <i className={`${c}-badge`} />
              <span className={`${c}-brand`}>
                <i />
                Larkspur Air
              </span>
              <b className={`${c}-pitch`}>Nonstop to Lisbon, all winter long</b>
              <span className={`${c}-fare`}>Round trips from $389. Book by Jan. 6 for spring dates.</span>
              <span className={`${c}-cta`}>Book Now</span>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
