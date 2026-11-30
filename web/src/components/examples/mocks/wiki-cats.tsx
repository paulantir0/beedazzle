// Example mock: a Wikipedia article in the current (Vector 2022) skin, cropped at about 80% of its
// real size, and the same article with three pixel cats on it: two walking along the bottom edge in
// opposite directions and one sitting on the infobox. The cats are drawn here as rows of letters
// (o outline, X coat, w white, e eye), one square per letter, and turned into SVG pictures in data
// URIs, so each cat is one element.

import type { CSSProperties } from 'react'
import type { ExampleMeta } from '../types'
import './wiki-cats.css'

export const meta: ExampleMeta = {
  id: 'wiki-cats',
  order: 6,
  site: 'en.wikipedia.org',
  ask: 'random pixel cats on wikipedia',
  what: 'Little pixel cats wander along the bottom of every article.',
  kind: ['JS'],
}

type Coat = Record<string, string>

const GINGER: Coat = { o: '#7a3f0e', e: '#7a3f0e', X: '#f6a544', w: '#fff7ea' }
const GREY: Coat = { o: '#3f434c', e: '#3f434c', X: '#a9afba', w: '#ffffff' }
const BLACK: Coat = { o: '#0c0c11', e: '#f2e55c', X: '#34343e', w: '#ffffff' }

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

const TOC = ['History', 'Construction', 'Lantern and optic', 'Keepers', 'Automation', 'Museum', 'See also', 'References']

export default function WikiCats({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-wiki-cats ${after ? 'on' : ''}`}>
      <div className="xm-wiki-cats-head">
        <i className="xm-wiki-cats-menu" />
        <b className="xm-wiki-cats-globe">W</b>
        <span className="xm-wiki-cats-mark">
          Wikipedia<small>The Free Encyclopedia</small>
        </span>
        <span className="xm-wiki-cats-search">Search Wikipedia</span>
        <span className="xm-wiki-cats-go">Search</span>
        <span className="xm-wiki-cats-user">Create account</span>
        <span className="xm-wiki-cats-user">Log in</span>
        <i className="xm-wiki-cats-more" />
      </div>

      <div className="xm-wiki-cats-toc">
        <div className="xm-wiki-cats-toc-head">
          Contents<span>hide</span>
        </div>
        <b>(Top)</b>
        {TOC.map((t, i) => (
          <span key={t} className={i === 0 || i === 3 ? 'xm-wiki-cats-fold' : undefined}>
            {t}
          </span>
        ))}
      </div>

      <div className="xm-wiki-cats-main">
        <div className="xm-wiki-cats-title">
          Kelmouth Lighthouse<span className="xm-wiki-cats-langs">9 languages</span>
        </div>
        <div className="xm-wiki-cats-tabs">
          <b>Article</b>
          <span>Talk</span>
          <b className="xm-wiki-cats-read">Read</b>
          <span>Edit</span>
          <span>View history</span>
          <span className="xm-wiki-cats-tools">Tools</span>
        </div>
        <div className="xm-wiki-cats-from">From Wikipedia, the free encyclopedia</div>
        <div className="xm-wiki-cats-note">
          For the village, see <span className="xm-wiki-cats-a">Kelmouth</span>.
        </div>

        <div className="xm-wiki-cats-box">
          {after && <i className="xm-wiki-cats-sit" style={SITTING} />}
          <b>Kelmouth Lighthouse</b>
          <i className="xm-wiki-cats-pic" />
          <small>The lighthouse in 2019</small>
          <div className="xm-wiki-cats-row">
            <b>Location</b>Kelmouth Point
          </div>
          <div className="xm-wiki-cats-row">
            <b>Constructed</b>1868–1871
          </div>
          <div className="xm-wiki-cats-row">
            <b>Height</b>31 m (102 ft)
          </div>
        </div>

        <p>
          <b>Kelmouth Lighthouse</b> is an active <span className="xm-wiki-cats-a">lighthouse</span> on Kelmouth
          Point, a granite <span className="xm-wiki-cats-a">headland</span> at the mouth of the{' '}
          <span className="xm-wiki-cats-red">River Tamsey</span>. Built between 1868 and 1871 to replace a coal-fired{' '}
          <span className="xm-wiki-cats-a">beacon</span>, its white tower stands 31 metres (102 ft) tall, and its
          light can be seen for 18 <span className="xm-wiki-cats-a">nautical miles</span> (33 km). The station was{' '}
          <span className="xm-wiki-cats-a">automated</span> in 1994, and the old keepers' cottages now hold a small
          museum.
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
