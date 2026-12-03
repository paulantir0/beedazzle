// Example mock: a Wikipedia article in the current (Vector 2022) skin at its real size in a 720px
// window, where the contents sit behind a button beside the title, and the same article with four
// pixel cats on it: two walking along the bottom edge in opposite directions, one sitting on the
// infobox and one asleep on the section heading's rule. The cats are drawn here as rows of letters
// (o outline, X coat, w white, e eye), one square per letter, and turned into SVG pictures in data
// URIs, so each cat is one element. The lighthouse and the article are invented.

import type { CSSProperties } from 'react'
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

type Coat = Record<string, string>

const GINGER: Coat = { o: '#7a3f0e', e: '#7a3f0e', X: '#f6a544', w: '#fff7ea' }
const GREY: Coat = { o: '#3f434c', e: '#3f434c', X: '#a9afba', w: '#ffffff' }
const BLACK: Coat = { o: '#0c0c11', e: '#f2e55c', X: '#34343e', w: '#ffffff' }
const TABBY: Coat = { o: '#4a3626', X: '#c9a27a', w: '#fffaf2', s: '#8d6a4a', n: '#e8939a', z: '#72777d' }

// A cat seen from the side, walking to the right, 20 squares wide and 13 high. The legs come in two
// frames: the near pair apart, then the near pair together.
const WALK = [
  '............o....o..',
  '.oo........oXo..oXo.',
  'oXXo.......oXXooXXo.',
  'oXoo.......oXXXXXXo.',
  'oXo........oXXXXXXo.',
  'oXo.ooooooooXeXXeXo.',
  'oXXoXoXoXoXoXXooXXo.',
  '.oXXXXXXXXXoXwwwwXo.',
  '..oXXXXXXXXXooooooo.',
  '..oXXXXXXXXXXXo.....',
]
const NONE = Array<string>(10).fill('')
const LEGS_APART = [...NONE, '..oXoooooooooXo.....', '.oXo..oo.oo..oXo....', '.ooo..oo.oo..ooo....']
const LEGS_TOGETHER = [...NONE, '..oooXoooooXooo.....', '..oooXo...oXooo.....', '..ooooo...ooooo.....']

// A cat sitting, seen from the front, with its tail curled round to the right.
const SIT = [
  '.o......o.......',
  'oXo....oXo......',
  'oXXo..oXXo......',
  'oXXXooXXXo......',
  'oXXXXXXXXo......',
  'oXeXXXXeXo......',
  'oXXXwwXXXo......',
  'oXXwwwwXXo......',
  '.oXXXXXXo.......',
  '.oXXwwXXo..oo...',
  'oXXXwwXXXooXXo..',
  'oXXXwwXXXoXXo...',
  'oXwXXXXwXXXo....',
  '.oooooooooo.....',
]

// A tabby asleep in a loaf, head on the left, eyes shut, tail wrapped along the front, a Z over it.
// 28 squares wide and 17 high.
const SLEEP = [
  '..........zzzzz.............',
  '.............z..............',
  '............z...............',
  '...........z................',
  '..........zzzzz.............',
  '............................',
  '....o...o...................',
  '...oXo.oXo..................',
  '...oXXoXXo..oooooooooo......',
  '..oXXXXXXXooXXsXXsXXsXXoo...',
  '..oXXXXXXXXXXXsXXsXXsXXXXo..',
  '..oXooXXooXXXXXXXXXXXXXXXXo.',
  '..oXXXnnXXXXXXXXXXXXXXXXXXo.',
  '.owwwwwwwXXXXXXXXXXXXXXXXXXo',
  '.owwwoowwwXXXXXXXXXXXoooXXXo',
  '..oooo.ooooooooooooooXXXXXo.',
  '.....................ooooo..',
]

/** The rows as a CSS picture: one path per color, every run of the same letter a bar one square high. */
function pixels(rows: string[], coat: Coat, width: number, flip = false) {
  const paths: Record<string, string> = {}
  rows.forEach((line, y) => {
    const row = flip ? [...line.padEnd(width, '.')].reverse().join('') : line
    for (let x = 0, w = 1; x < row.length; x += w) {
      for (w = 1; row[x + w] === row[x]; w++);
      const fill = coat[row[x]]
      if (fill) paths[fill] = `${paths[fill] ?? ''}M${x} ${y}h${w}v1h-${w}z`
    }
  })
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${rows.length}" shape-rendering="crispEdges">` +
    Object.entries(paths)
      .map(([fill, d]) => `<path fill="${fill}" d="${d}"/>`)
      .join('') +
    '</svg>'
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

/** A walking cat: its body, and the two frames of its legs for the ::before and ::after. */
function walker(coat: Coat, flip: boolean) {
  const body = [...WALK, '', '', '']
  return {
    '--xm-wiki-cats-body': pixels(body, coat, 20, flip),
    '--xm-wiki-cats-a': pixels(LEGS_APART, coat, 20, flip),
    '--xm-wiki-cats-b': pixels(LEGS_TOGETHER, coat, 20, flip),
  } as CSSProperties
}

const RIGHT = walker(GINGER, false)
const LEFT = walker(GREY, true)
const SITTING: CSSProperties = { backgroundImage: pixels(SIT, BLACK, 16) }
const SLEEPING: CSSProperties = { backgroundImage: pixels(SLEEP, TABBY, 28) }

const A = 'xm-wiki-cats-a'

function Ref({ n }: { n: number }) {
  return <sup className="xm-wiki-cats-ref">[{n}]</sup>
}

export default function WikiCats({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-wiki-cats ${after ? 'on' : ''}`}>
      <div className="xm-wiki-cats-head">
        <i className="xm-wiki-cats-menu" />
        <b className="xm-wiki-cats-globe">W</b>
        <span className="xm-wiki-cats-mark">
          Wikipedia<small>The Free Encyclopedia</small>
        </span>
        <i className="xm-wiki-cats-find" />
        <span className="xm-wiki-cats-user">Create account</span>
        <span className="xm-wiki-cats-user">Log in</span>
        <i className="xm-wiki-cats-more" />
      </div>

      <div className="xm-wiki-cats-titlebar">
        <i className="xm-wiki-cats-toc" />
        <span className="xm-wiki-cats-title">Kelmouth Lighthouse</span>
        <span className="xm-wiki-cats-langs">9 languages</span>
      </div>
      <div className="xm-wiki-cats-tabs">
        <b>Article</b>
        <span>Talk</span>
        <b className="xm-wiki-cats-read">Read</b>
        <span>Edit</span>
        <span>View history</span>
        <span className="xm-wiki-cats-tools">Tools</span>
      </div>

      <div className="xm-wiki-cats-body">
        <div className="xm-wiki-cats-from">
          From Wikipedia, the free encyclopedia
          <span className="xm-wiki-cats-coord">
            Coordinates: <span className={`${A} xm-wiki-cats-geo`}>51°38′N 4°52′W</span>
          </span>
        </div>
        <div className="xm-wiki-cats-note">
          For the village, see <span className={A}>Kelmouth</span>. For the lightship, see{' '}
          <span className="xm-wiki-cats-red">LV Kelmouth</span>.
        </div>

        <div className="xm-wiki-cats-box">
          {after && <i className="xm-wiki-cats-sit" style={SITTING} />}
          <b className="xm-wiki-cats-box-title">Kelmouth Lighthouse</b>
          <i className="xm-wiki-cats-pic" />
          <div className="xm-wiki-cats-cap">The lighthouse in 2019</div>
          <div className="xm-wiki-cats-row">
            <b>Location</b>
            <span>
              Kelmouth Point,
              <br />
              <span className={A}>Tamsey estuary</span>
            </span>
          </div>
          <div className="xm-wiki-cats-row">
            <b>Coordinates</b>
            <span className={`${A} xm-wiki-cats-geo`}>51°38′N 4°52′W</span>
          </div>
        </div>

        <p>
          <b>Kelmouth Lighthouse</b> is an active <span className={A}>lighthouse</span> on Kelmouth Point, a
          granite <span className={A}>headland</span> at the mouth of the{' '}
          <span className="xm-wiki-cats-red">River Tamsey</span>.<Ref n={1} /> Built between 1868 and 1871 to
          replace a coal-fired <span className={A}>beacon</span>, its white tower stands 31 metres (102 ft) tall,
          and its light can be seen for 18 <span className={A}>nautical miles</span> (33 km).
          <Ref n={2} />
          <Ref n={3} /> The station was <span className={A}>automated</span> in 1994, and the former keepers'
          cottages now house a small <span className="xm-wiki-cats-seen">maritime museum</span>.<Ref n={4} />
        </p>

        <div className="xm-wiki-cats-h2">
          History<span className="xm-wiki-cats-edit">edit</span>
          {after && <i className="xm-wiki-cats-nap" style={SLEEPING} />}
        </div>
        <p>
          A fire was first kept on the point in 1702, when the Tamsey harbour trust paid a farmer to burn coal
          in an iron basket on the cliff top.<Ref n={5} /> Wrecks at the river mouth went on
        </p>
      </div>

      {after && (
        <>
          <i className="xm-wiki-cats-walk xm-wiki-cats-walk-right" style={RIGHT} />
          <i className="xm-wiki-cats-walk xm-wiki-cats-walk-left" style={LEFT} />
        </>
      )}
    </div>
  )
}
