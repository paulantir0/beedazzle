// Example mock: a Wikipedia article in the current (Vector 2022) skin at its real size in a 720px
// window, logged out: the header with the wordmark and no globe, the title with the contents button
// and the languages, the tabs, and the article with its infobox floated right. With the mod on, four
// pixel cats: two walking along the bottom edge in opposite directions, one sitting on the infobox's
// top edge and one asleep on the section heading's rule. The cats are pixel pictures in wiki-cats.css
// (their rows of letters are kept there as comments), so each cat is one element. The lighthouse and
// the article are invented.

import type { ExampleMeta } from '../types'
import './wiki-cats.css'

export const meta: ExampleMeta = {
  id: 'wiki-cats',
  order: 6,
  site: 'en.wikipedia.org',
  ask: 'random pixel cats on wikipedia',
  what: 'Little pixel cats wander, sit and nap on every article.',
  kind: ['JS'],
}

const A = 'xm-wiki-cats-a'

function Ref({ n }: { n: number }) {
  return <sup className="xm-wiki-cats-ref">{`[${n}]`}</sup>
}

export default function WikiCats({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-wiki-cats ${after ? 'on' : ''}`}>
      <div className="xm-wiki-cats-head">
        <span className="xm-wiki-cats-mark">
          WikipediA<b className="xm-wiki-cats-badge">25</b>
          <small>25 years of the free encyclopedia</small>
        </span>
        <span className="xm-wiki-cats-user">
          <span>Donate</span>
          <span>Create account</span>
          <span>Log in</span>
        </span>
      </div>

      <div className="xm-wiki-cats-titlebar">
        <span className="xm-wiki-cats-title">Kelmouth Lighthouse</span>
        <span className="xm-wiki-cats-langs">9 languages</span>
      </div>
      <div className="xm-wiki-cats-tabs">
        <span className="xm-wiki-cats-tab-on">Article</span>
        <span>Talk</span>
        <span className="xm-wiki-cats-tab-on xm-wiki-cats-read">Read</span>
        <span>Edit</span>
        <span>View history</span>
        <i className="xm-wiki-cats-tools" />
      </div>

      <div className="xm-wiki-cats-body">
        <div className="xm-wiki-cats-from">From Wikipedia, the free encyclopedia</div>
        <div className="xm-wiki-cats-coord">
          <span className={A}>Coordinates</span>
          {': '}
          <span className={`${A} xm-wiki-cats-geo`}>
            {'51°38′12″N'}
            {' '}
            {'04°52′07″W'}
          </span>
        </div>
        <div className="xm-wiki-cats-note">
          For the village, see <span className={A}>Kelmouth</span>
          {'. For the lightship, see '}
          <span className="xm-wiki-cats-red">LV Kelmouth</span>.
        </div>

        <div className="xm-wiki-cats-box">
          <div className="xm-wiki-cats-box-title">Kelmouth Lighthouse</div>
          <div className="xm-wiki-cats-grid">
            {after && <i className="xm-wiki-cats-sit" />}
            <i className="xm-wiki-cats-pic" />
            <div className="xm-wiki-cats-cap">The lighthouse from the west pier in 2019</div>
          </div>
        </div>

        <p>
          The <b>Kelmouth Lighthouse</b> is an active <span className={A}>lighthouse</span> on Kelmouth Point, a
          granite <span className={A}>headland</span>
          {' at the mouth of the '}
          <span className="xm-wiki-cats-red">River Tamsey</span>.<Ref n={1} /> Built in 1871 to replace a
          coal-fired <span className="xm-wiki-cats-seen">beacon</span>
          {', its white tower was '}
          <span className={A}>automated</span> in 1994.
          <Ref n={2} />
        </p>

        <div className="xm-wiki-cats-h2">
          History<span className="xm-wiki-cats-edit">edit</span>
          {after && <i className="xm-wiki-cats-nap" />}
        </div>
        <p>
          A fire was first kept on the point in 1702, when the Tamsey harbour trust paid a farmer to burn coal
          in an iron basket on the cliff top.
          <Ref n={3} />
        </p>
      </div>

      {after && (
        <>
          <i className="xm-wiki-cats-walk xm-wiki-cats-walk-right" />
          <i className="xm-wiki-cats-walk xm-wiki-cats-walk-left" />
        </>
      )}
    </div>
  )
}
