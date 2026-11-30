// Example mock: Instagram's home feed on the desktop web, cropped to the top left of the window at
// about 78% of its real size: the sidebar with its labels, and the feed scrolled down to the end of
// one post. Before, the sidebar has a Reels entry and a "Suggested reels" shelf of tall videos
// from strangers comes next. After, the Reels entry is gone (the items below move up) and the
// shelf is gone, so a friend's photo post takes its place. Every account and picture is invented;
// the pictures and icons are SVG built here once and used as CSS backgrounds.

import type { CSSProperties } from 'react'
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

// ---- SVG helpers ----

const svg = (w: number, h: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${h}'>${body}</svg>`)}")`

/** Gradient stops from "offset color [opacity], ...". */
const stops = (spec: string) =>
  spec
    .split(',')
    .map((s) => {
      const [o, c, a] = s.trim().split(' ')
      return `<stop offset='${o}' stop-color='${c}'${a ? ` stop-opacity='${a}'` : ''}/>`
    })
    .join('')
const lg = (id: string, spec: string, dir = `x2='0' y2='1'`) => `<linearGradient id='${id}' ${dir}>${stops(spec)}</linearGradient>`
const rg = (id: string, spec: string, at = '') => `<radialGradient id='${id}' ${at}>${stops(spec)}</radialGradient>`

/** The same numbers on every load, so both drawings match. */
function rng(seed: number) {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}
const n = (v: number) => Math.round(v * 10) / 10

// ---- icons: 24 x 24, 2px black strokes, like the site's own ----

const line = (d: string, color = '#000') =>
  svg(24, 24, `<g fill='none' stroke='${color}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${d}</g>`)

const HEART = `<path d='M12 20.4c-.6-.4-2.3-1.8-4.4-3.7C5.1 14.4 2.6 12.4 2.6 9.2a4.8 4.8 0 0 1 4.7-5c1.7 0 3 .8 3.9 2.1l.8 1.1.8-1.1c.9-1.3 2.2-2.1 3.9-2.1a4.8 4.8 0 0 1 4.7 5c0 3.2-2.5 5.2-5 7.5-2.1 1.9-3.8 3.3-4.4 3.7z'/>`
const REELS = `<rect x='2.5' y='2.5' width='19' height='19' rx='5'/><path d='M2.5 7.8h19M8.4 2.7l3 5.1M14.6 2.7l3 5.1'/><path d='M10 11.4v6.2l5.2-3.1z' fill='COLOR' stroke-width='1.4'/>`

const ICON = {
  home: svg(24, 24, `<path d='M3 10.2 12 2.9l9 7.3V21a1 1 0 0 1-1 1h-5.4v-5.3a2.6 2.6 0 0 0-5.2 0V22H4a1 1 0 0 1-1-1z' fill='#000'/>`),
  search: line(`<circle cx='10.6' cy='10.6' r='7.6'/><path d='M16.3 16.3 21.5 21.5'/>`),
  explore: line(`<circle cx='12' cy='12' r='9.6'/><path d='M15.4 8.6 13.4 13.4 8.6 15.4 10.6 10.6z'/>`),
  reels: line(REELS.replace('COLOR', '#000')),
  messages: line(
    `<path d='M12 2.6c-5.3 0-9.4 3.9-9.4 9.1 0 2.8 1.2 5.2 3.1 6.9v3l2.9-1.6c1 .3 2.2.5 3.4.5 5.3 0 9.4-3.9 9.4-8.8S17.3 2.6 12 2.6z'/><path d='M7.3 14.2 10.6 10.7l2.6 2.2 3.4-3.6'/>`,
  ),
  notifications: line(HEART),
  create: line(`<rect x='2.5' y='2.5' width='19' height='19' rx='5'/><path d='M12 7.8v8.4M7.8 12h8.4'/>`),
}

// Liked (a red heart), comment, share.
const ACTIONS = [
  svg(24, 24, HEART.replace('/>', ` fill='#ff3040'/>`)),
  line(`<path d='M20.6 17A9.6 9.6 0 1 0 17.1 20.5L21.8 21.8z'/>`),
  line(`<path d='M21.6 2.6H2.6l7 6.9 2.3 10.3zM9.6 9.5l12-6.9'/>`),
]

const REELS_WHITE = line(REELS.replace('COLOR', '#fff'), '#fff')
const PLAY_WHITE = svg(24, 24, `<path d='M7 4.6v14.8L19.2 12z' fill='none' stroke='#fff' stroke-width='2.4' stroke-linejoin='round'/>`)

// ---- the friend's face: soft light, a beard, a green jacket, trees behind ----

const OLU = svg(
  40,
  40,
  `<defs>${rg('b', '0 #d9ead2, .6 #9cc39a, 1 #5f8f63', `cx='.3' cy='.25' r='.9'`)}${rg('k', '0 #a26a48, .7 #84543a, 1 #6a4129', `cx='.42' cy='.4' r='.65'`)}${lg('j', '0 #3c8a5e, 1 #24583b')}</defs>` +
    `<rect width='40' height='40' fill='url(#b)'/>` +
    `<path d='M3.5 41c1-8.6 7.4-12.6 16.5-12.6S35.5 32.4 36.5 41z' fill='url(#j)'/><path d='M16 28.6 20 33l4-4.4' fill='none' stroke='#e9e2d0' stroke-width='1.6'/>` +
    `<path d='M16.8 22h6.4v6.2c0 1.7-1.4 2.9-3.2 2.9s-3.2-1.2-3.2-2.9z' fill='#74472f'/>` +
    `<ellipse cx='20' cy='17.6' rx='7.1' ry='8.4' fill='url(#k)'/>` +
    `<path d='M12.7 16.2c-.4-6 3.2-9.6 7.5-9.6s7.9 3.4 7.2 9.6c-.6-2-1.6-3.4-2.8-3.9-3 .8-8 .6-10.6.6-.6.8-1.1 2-1.3 3.3z' fill='#1d1510'/>` +
    `<path d='M12.9 18.4c.1 5.9 3 9.4 7.1 9.4s7-3.5 7.1-9.4c-.9 2.4-2.4 3.7-4 3.6-1.5-.8-4.7-.8-6.2 0-1.6.1-3.1-1.2-4-3.6z' fill='#241811'/>` +
    `<ellipse cx='17.2' cy='17.8' rx='.9' ry='.8' fill='#1a110c'/><ellipse cx='22.8' cy='17.8' rx='.9' ry='.8' fill='#1a110c'/>` +
    `<path d='M15.6 15.6l2.6-.4M21.8 15.2l2.6.4' stroke='#1d1510' stroke-width='.8' stroke-linecap='round'/>` +
    `<path d='M17.9 22.7c1.3.8 2.9.8 4.2 0' fill='none' stroke='#f3ece4' stroke-width='.9' stroke-linecap='round'/>`,
)

// ---- pictures ----

// The foot of the post above's photo: a dark rye loaf on a board, on a linen cloth, softly lit.
const BREAD = svg(
  367,
  20,
  `<defs>${lg('c', '0 #eee8de, 1 #d8cfc1')}${lg('w', '0 #7a4b27, .2 #a26c3d, .55 #b88452, .8 #a06a3b, 1 #7d4e29', `x2='1' y2='0'`)}` +
    rg('l', '0 #3b1d0c, .75 #5c3015, 1 #6d3a1a 0', `cx='.5' cy='0' r='.7'`) +
    rg('s', '0 #2a1406 .45, 1 #2a1406 0', `cx='.5' cy='.2' r='.5'`) +
    rg('h', '0 #ffe2b8 .5, 1 #ffe2b8 0') +
    rg('d', '0 #fbf8f2 .9, 1 #fbf8f2 0') +
    `</defs><rect width='367' height='20' fill='url(#c)'/>` +
    `<path d='M262 0c20 6 50 9 105 8v12H252z' fill='#cfc5b5' opacity='.6'/>` +
    `<path d='M24 0h232c-3 7-8 14-14 20H38C32 14 27 7 24 0z' fill='url(#w)'/>` +
    `<ellipse cx='200' cy='12' rx='46' ry='5' fill='url(#h)'/>` +
    `<path d='M30 7c70-2 140 1 222-1M34 13c80 1 140-1 212 1' fill='none' stroke='#5e3a1c' stroke-width='.5' opacity='.25'/>` +
    `<ellipse cx='146' cy='3' rx='126' ry='12' fill='url(#s)'/><ellipse cx='142' cy='-5' rx='106' ry='11' fill='url(#l)'/>` +
    `<circle cx='64' cy='13' r='2.2' fill='url(#d)'/><circle cx='222' cy='10' r='1.8' fill='url(#d)'/><circle cx='176' cy='16' r='1.4' fill='url(#d)'/><circle cx='96' cy='15' r='1.3' fill='url(#d)'/><circle cx='118' cy='17' r='1' fill='url(#d)'/>`,
)

/** A mountain skyline: the outline between `pts`, made rough by midpoint displacement. */
function ridge(pts: number[][], rough: number, r: () => number) {
  let p = pts
  for (let k = 0; k < 5; k += 1) {
    const q = [p[0]]
    for (let i = 1; i < p.length; i += 1) {
      const [x0, y0] = p[i - 1]
      const [x1, y1] = p[i]
      q.push([(x0 + x1) / 2, (y0 + y1) / 2 + (r() - 0.5) * Math.hypot(x1 - x0, y1 - y0) * rough], p[i])
    }
    p = q
  }
  return p
}
const outline = (p: number[][], bottom: number) => `M${p.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}V${bottom}H0z`

// A friend's photo: a lake under snowy mountains at sunrise, mist over the trees.
const LAKE = (() => {
  const r = rng(7)
  const far = ridge([[0, 60], [34, 44], [64, 24], [100, 46], [130, 38], [176, 16], [214, 40], [240, 56], [290, 20], [330, 40], [367, 48]], 0.3, r)
  const mid = ridge([[0, 84], [40, 66], [86, 58], [124, 74], [170, 70], [206, 62], [256, 80], [306, 64], [367, 72]], 0.32, r)
  const hills = ridge([[0, 98], [60, 90], [120, 96], [190, 88], [260, 95], [367, 90]], 0.2, r)

  // Snow: a band under the far skyline wherever it is high, and gullies running down from it.
  let snow = ''
  let gullies = ''
  let run: number[][] = []
  const flush = () => {
    if (run.length > 2) {
      const back = run.map(([x, y]) => [x, y + 2.5 + r() * 6]).reverse()
      snow += `M${[...run, ...back].map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}z`
    }
    run = []
  }
  for (const [x, y] of far) {
    if (y < 44) {
      run.push([x, y])
      if (r() < 0.3) gullies += `M${n(x)} ${n(y + 3)}l${n((r() - 0.5) * 7)} ${n(3 + r() * 8)}`
    } else flush()
  }
  flush()

  let pines = ''
  for (let x = -3; x < 370; x += 2 + r() * 3) {
    const h = 6 + r() * 12
    const w = 1.5 + r() * 1.5
    const b = 104 + Math.sin(x / 37) * 2 + r() * 2
    pines += `M${n(x - w)} ${n(b + 4)}L${n(x)} ${n(b - h)}L${n(x + w)} ${n(b + 4)}z`
  }

  return svg(
    367,
    275,
    `<defs>${lg('s', '0 #2b5797, .2 #5f8ccb, .36 #b9bfd6, .46 #f3cba6, .52 #f7c08f')}` +
      rg('g', '0 #fff7e0, .1 #ffeac0 .95, .45 #ffd3a2 .35, 1 #ffd3a2 0', `cx='.65' cy='.19' r='.55'`) +
      rg('c', '0 #fff3ea .7, 1 #fff3ea 0') +
      lg('r', '0 #9aa2c4, .45 #aeabc6, 1 #cdbec6') +
      lg('x', '0 #2b3555 .45, .6 #2b3555 0, 1 #fff1dc .25', `x2='1' y2='0'`) +
      lg('m', '0 #5d7398, .7 #3d5070, 1 #8796b0') +
      lg('h', '0 #263b3a, 1 #1a2b2b') +
      lg('z', '0 #ece2e2 0, 1 #ece2e2 .55') +
      lg('w', '0 #1b302e, .05 #3f5370, .22 #a8949a, .36 #e8c3a2, .6 #8f9fc0, 1 #34507c') +
      rg('v', '0 #000 0, .65 #000 0, 1 #000 .28', `r='.75'`) +
      `<clipPath id='k'><path d='${outline(far, 110)}'/></clipPath>` +
      `</defs>` +
      `<rect width='367' height='275' fill='url(#s)'/>` +
      `<ellipse cx='70' cy='22' rx='96' ry='5' fill='url(#c)' opacity='.6'/><ellipse cx='170' cy='33' rx='56' ry='3.5' fill='url(#c)' opacity='.5'/><ellipse cx='318' cy='16' rx='80' ry='4.5' fill='url(#c)' opacity='.45'/><ellipse cx='130' cy='12' rx='40' ry='2.5' fill='url(#c)' opacity='.35'/>` +
      `<rect width='367' height='275' fill='url(#g)'/><circle cx='238' cy='52' r='7' fill='#fffaf0'/>` +
      `<path d='${outline(far, 110)}' fill='url(#r)'/>` +
      `<g clip-path='url(#k)'><path d='${snow}' fill='#f9f7fb' opacity='.9'/><path d='${gullies}' stroke='#f4f2f8' stroke-width='.8' stroke-linecap='round' opacity='.45'/>` +
      `<rect width='367' height='110' fill='url(#x)' opacity='.6'/></g>` +
      `<rect y='36' width='367' height='74' fill='url(#z)'/><path d='${outline(mid, 115)}' fill='url(#m)'/><rect y='60' width='367' height='50' fill='url(#z)' opacity='.6'/>` +
      `<path d='${outline(hills, 115)}' fill='url(#h)'/><path d='${pines}' fill='#132524'/><rect y='106' width='367' height='4' fill='#132524'/>` +
      `<rect y='109' width='367' height='166' fill='url(#w)'/>` +
      `<ellipse cx='180' cy='108' rx='220' ry='6' fill='url(#c)' opacity='.7'/>` +
      `<path d='M226 140h24M222 150h32M230 160h18M218 172h40M228 186h22' stroke='#ffe9c6' stroke-width='2' stroke-linecap='round' opacity='.6'/>` +
      `<path d='M0 236c50-10 110-12 170-6s130 6 197-6V275H0z' fill='#2b3326'/>` +
      `<rect width='367' height='275' fill='url(#v)'/>`,
  )
})()

// The reels: someone talking to the camera, pasta from above, a sunset, a street at night.
const FADE = lg('f', '0 #000 0, 1 #000 .5')
const SHADE = `<rect y='92' width='80' height='50' fill='url(#f)'/>`

// The sun's path on the water: broken strokes, wide near the horizon and thinning toward the shore.
const GLINT = (() => {
  const r = rng(5)
  let d = ''
  for (let y = 87; y < 122; y += 1.6 + r() * 2.2) {
    const w = 3 + (1 - (y - 87) / 40) * 16 * (0.5 + r() * 0.6)
    const x = 40 + (r() - 0.5) * 5
    d += `M${n(x - w / 2)} ${n(y)}h${n(w * (0.3 + r() * 0.3))}m${n(1.5 + r() * 2)} 0h${n(w * 0.4)}`
  }
  return d
})()

const TILES = [
  {
    id: 'a',
    views: '1.2M',
    pic: svg(
      80,
      142,
      `<defs>${FADE}${lg('b', '0 #a07a5c, .5 #74523e, 1 #3e2a21')}${rg('o', '0 #ffe7bd .95, 1 #ffe7bd 0')}` +
        rg('k', '0 #f7d6b9, .6 #e8b690, 1 #c98d68', `cx='.45' cy='.4' r='.65'`) +
        rg('h', '0 #6b4330, .55 #3d2418, 1 #24140c', `cx='.35' cy='.2' r='.9'`) +
        lg('t', '0 #b3a084, .3 #efe5d3, .7 #e9ddc8, 1 #a8957a', `x2='1' y2='0'`) +
        rg('p', '0 #f08a8a .5, 1 #f08a8a 0') +
        rg('j', '0 #8f5537 .55, 1 #8f5537 0') +
        `</defs><rect width='80' height='142' fill='url(#b)'/>` +
        `<circle cx='12' cy='16' r='10' fill='url(#o)' opacity='.8'/><circle cx='62' cy='10' r='13' fill='url(#o)' opacity='.6'/><circle cx='74' cy='46' r='7' fill='url(#o)' opacity='.7'/><circle cx='6' cy='56' r='6' fill='url(#o)' opacity='.5'/><circle cx='30' cy='6' r='5' fill='url(#o)' opacity='.4'/>` +
        `<ellipse cx='71' cy='98' rx='13' ry='26' fill='#2f4a2c' opacity='.5'/>` +
        `<path d='M40 43C28 43 21 53 21 68c0 14-3 24-4 36-1 8 3 14 9 14 4-8 5-18 5-26h18c0 8 1 18 5 26 6 0 10-6 9-14-1-12-4-22-4-36 0-15-7-25-19-25z' fill='url(#h)'/>` +
        `<path d='M26 58c-3 12-2 30-5 46M55 60c2 12 2 28 5 42' fill='none' stroke='#8c5c40' stroke-width='1.4' opacity='.45' stroke-linecap='round'/>` +
        `<path d='M4 142c1-18 12-29 27-32l9 6 9-6c15 3 26 14 27 32z' fill='url(#t)'/>` +
        `<path d='M34 86c0 10-1 19-3 24 4 5 14 5 18 0-2-5-3-14-3-24z' fill='#d9a27e'/><ellipse cx='40' cy='91' rx='8' ry='4' fill='url(#j)'/>` +
        `<path d='M40 52c9 0 13.5 7 13.5 16 0 12-6.5 21-13.5 21s-13.5-9-13.5-21c0-9 4.5-16 13.5-16z' fill='url(#k)'/>` +
        `<path d='M26.6 67c0-12 6-19.6 14.4-19.6S54.6 54 54 66c-2-6-5.6-9.6-9.6-10.6-4 4.2-10.6 7.6-17.8 11.6z' fill='url(#h)'/>` +
        `<circle cx='32.4' cy='77' r='3.6' fill='url(#p)' opacity='.6'/><circle cx='47.6' cy='77' r='3.6' fill='url(#p)' opacity='.6'/>` +
        `<path d='M31.4 67.4c2.6-1.2 4.8-1 5.8-.4M43 67c1.6-.8 3.8-.8 5.8.4' fill='none' stroke='#3a2418' stroke-width='.9' stroke-linecap='round'/>` +
        `<ellipse cx='34.4' cy='71' rx='1.7' ry='1.15' fill='#2a1a12'/><ellipse cx='45.6' cy='71' rx='1.7' ry='1.15' fill='#2a1a12'/><circle cx='35' cy='70.6' r='.4' fill='#fff'/><circle cx='46.2' cy='70.6' r='.4' fill='#fff'/>` +
        `<path d='M40.4 72.4c-.4 2.6-1 4-1.8 4.8 1 .6 2.2.6 3.2.1' fill='none' stroke='#b97c5a' stroke-width='.7' stroke-linecap='round' opacity='.8'/>` +
        `<path d='M36.4 81.2c2.4-1.2 4.8-1.2 7.2 0-2.4 2.6-4.8 2.6-7.2 0z' fill='#c25d5a'/>` +
        `<circle cx='26.8' cy='79.6' r='1' fill='#f0cf72'/><circle cx='53.2' cy='79.6' r='1' fill='#f0cf72'/>${SHADE}`,
    ),
  },
  {
    id: 'b',
    views: '864K',
    pic: (() => {
      const r = rng(3)
      // A nest of spaghetti: arcs around the middle, in two shades.
      const strands = ['', '']
      for (let i = 0; i < 34; i += 1) {
        const rr = 3 + r() * 13.5
        const a = r() * Math.PI * 2
        const b = a + 1.1 + r() * 1.8
        const at = (t: number) => `${n(42 + Math.cos(t) * rr)} ${n(70 + Math.sin(t) * rr * 0.94)}`
        strands[i % 2] += `M${at(a)}A${n(rr)} ${n(rr)} 0 0 1 ${at(b)}`
      }
      return svg(
        80,
        142,
        `<defs>${FADE}${lg('w', '0 #8a5a31, .3 #a87245, .5 #9a6539, .8 #b07a4b, 1 #8d5c34', `x2='1' y2='0'`)}` +
          rg('p', '0 #ffffff, .62 #fbf9f5, .82 #ece6dc, .92 #f7f4ef, 1 #d6cec2') +
          rg('q', '0 #ecc272, .8 #d9a54c, 1 #b8822f') +
          rg('u', '0 #d6492c, .7 #b3301b, 1 #8c2413', `cx='.4' cy='.35' r='.7'`) +
          rg('v', '0 #000 0, .6 #000 0, 1 #000 .4', `r='.8'`) +
          `</defs><rect width='80' height='142' fill='url(#w)'/>` +
          `<path d='M20 0v142M47 0v142M71 0v142' stroke='#5c3818' stroke-width='.8' opacity='.6'/><path d='M4 0c2 40-2 90 2 142M33 0c-2 50 3 90 0 142M58 0c3 40-1 100 2 142' stroke='#6e4423' stroke-width='.5' opacity='.35' fill='none'/>` +
          `<ellipse cx='44' cy='74' rx='34' ry='33' fill='#000' opacity='.18'/><circle cx='42' cy='70' r='32' fill='url(#p)'/>` +
          `<circle cx='42' cy='70' r='17.5' fill='url(#q)'/>` +
          `<path d='${strands[0]}' fill='none' stroke='#f6d78c' stroke-width='1.2' stroke-linecap='round'/><path d='${strands[1]}' fill='none' stroke='#d9a548' stroke-width='1' stroke-linecap='round'/>` +
          `<path d='M41 62c5 0 8.6 3 8.4 7.4-.2 4.4-3.6 7.4-8.2 7.2-4.6-.2-7.8-3-7.6-7.2.2-4.2 3-7.4 7.4-7.4z' fill='url(#u)'/><circle cx='31' cy='76' r='1.6' fill='#a8301c' opacity='.8'/><circle cx='52' cy='64' r='1.2' fill='#a8301c' opacity='.8'/>` +
          `<path d='M38 66c3-4 8-3 9 0-3 3-7 3-9 0zM42.5 72.5c1.4-3.4 5.4-3.8 6.6-1.4-2 2.6-5 3-6.6 1.4z' fill='#3e8b3a'/><path d='M39 66h7M43.5 72l5-1.2' stroke='#83c574' stroke-width='.5'/>` +
          `<circle cx='36' cy='70' r='.8' fill='#fffbe9'/><circle cx='44' cy='75' r='.7' fill='#fffbe9'/><circle cx='47' cy='68' r='.6' fill='#fffbe9'/><circle cx='39.5' cy='63.5' r='.6' fill='#fffbe9'/>` +
          `<path d='M72 100 60 130' stroke='#c9ccd0' stroke-width='3.2' stroke-linecap='round'/><path d='M73 100 61 130' stroke='#f4f6f8' stroke-width='1' stroke-linecap='round'/>` +
          `<circle cx='13' cy='20' r='12' fill='#f4f3f0' opacity='.9'/><circle cx='13' cy='20' r='8.5' fill='#6f1826'/><ellipse cx='10' cy='17' rx='3' ry='2' fill='#c75a6c' opacity='.6'/>` +
          `<rect width='80' height='142' fill='url(#v)'/>${SHADE}`,
      )
    })(),
  },
  {
    id: 'c',
    views: '3.4M',
    pic: svg(
      80,
      142,
      `<defs>${FADE}${lg('k', '0 #2a2a5c, .3 #6c3e7c, .55 #d8607a, .7 #ffab6e')}${rg('g', '0 #fff6dc, .2 #ffe0a0 .9, 1 #ffb36b 0', `cx='.5' cy='.58' r='.45'`)}` +
        lg('s', '0 #4c4f80, .4 #2c3966, 1 #121b36') +
        lg('b', '0 #3a2b3e, 1 #160f1d') +
        rg('q', '0 #ffc6a4 .9, 1 #ffc6a4 0') +
        `</defs><rect width='80' height='142' fill='url(#k)'/><rect width='80' height='142' fill='url(#g)'/>` +
        `<ellipse cx='18' cy='40' rx='30' ry='3.2' fill='url(#q)' opacity='.7'/><ellipse cx='62' cy='52' rx='26' ry='2.6' fill='url(#q)' opacity='.6'/>` +
        `<circle cx='40' cy='80' r='8.5' fill='#fff3d4'/>` +
        `<rect y='84' width='80' height='58' fill='url(#s)'/>` +
        `<path d='${GLINT}' stroke='#ffd6a0' stroke-width='1.2' stroke-linecap='round' opacity='.85'/>` +
        `<path d='M0 92h18M60 96h20M4 102h12M66 108h12' stroke='#8a8fbf' stroke-width='.8' opacity='.5'/>` +
        `<path d='M0 124c14-5 30-7 46-4s24 3 34-1V142H0z' fill='url(#b)'/>` +
        `<path d='M15 124c1-12 0-20-3-28' stroke='#120c18' stroke-width='2' fill='none'/><path d='M12 96c-6-2-11 1-13 4M12 96c4-5 10-5 14-2M12 96c-2-5-7-7-11-6M12 96c5-1 9 2 11 6M12 96c1-5 4-8 8-9' stroke='#120c18' stroke-width='1.6' fill='none' stroke-linecap='round'/>` +
        `<path d='M52 30l2 1.4 2-1.4M60 24l1.6 1.2 1.6-1.2' stroke='#2a1d33' stroke-width='.8' fill='none'/>${SHADE}`,
    ),
  },
  {
    id: 'd',
    views: '208K',
    pic: svg(
      80,
      142,
      `<defs>${lg('b', '0 #1c2142, 1 #0b0d1c')}${rg('p', '0 #ff5fb0 .9, 1 #ff5fb0 0')}${rg('t', '0 #46e3d4 .8, 1 #46e3d4 0')}${rg('a', '0 #ffc46b .9, 1 #ffc46b 0')}</defs>` +
        `<rect width='80' height='142' fill='url(#b)'/><rect x='0' y='18' width='26' height='96' fill='#252c55'/>` +
        `<circle cx='10' cy='34' r='12' fill='url(#p)'/><rect x='3' y='31' width='14' height='5' rx='2' fill='#ffd2ea'/><circle cx='14' cy='60' r='8' fill='url(#t)'/><circle cx='6' cy='84' r='6' fill='url(#a)'/><circle cx='20' cy='96' r='9' fill='url(#a)' opacity='.7'/>` +
        `<rect y='112' width='80' height='30' fill='#231c36'/>`,
    ),
  },
]

const STYLE = {
  '--bread': BREAD,
  '--lake': LAKE,
  '--olu': OLU,
  '--reel-mark': REELS_WHITE,
  '--play': PLAY_WHITE,
} as CSSProperties

const NAV: Array<[string, string]> = [
  ['Home', ICON.home],
  ['Search', ICON.search],
  ['Explore', ICON.explore],
  ['Reels', ICON.reels],
  ['Messages', ICON.messages],
  ['Notifications', ICON.notifications],
  ['Create', ICON.create],
]

const icon = (i: string) => ({ '--i': i }) as CSSProperties

export default function InstagramReels({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-instagram-reels ${after ? 'on' : ''}`} style={STYLE}>
      <div className="xm-instagram-reels-side">
        <b className="xm-instagram-reels-logo">Instagram</b>
        {NAV.filter(([n]) => !after || n !== 'Reels').map(([n, i]) => (
          <div key={n} className={`xm-instagram-reels-nav xm-instagram-reels-nav-${n.toLowerCase()}`} style={icon(i)}>
            {n}
          </div>
        ))}
      </div>

      <div className="xm-instagram-reels-feed">
        {/* The end of the post above, the same in both. */}
        <div className="xm-instagram-reels-end">
          <div className="xm-instagram-reels-bread" />
          <div className="xm-instagram-reels-acts">
            {ACTIONS.map((a) => (
              <span key={a} style={icon(a)} />
            ))}
          </div>
          <div className="xm-instagram-reels-text">
            <b>1,284 likes</b>
          </div>
          <div className="xm-instagram-reels-text">
            <b>mira.bakes</b> Third try at the rye loaf and the crumb is finally open. Recipe in the comments
          </div>
          <div className="xm-instagram-reels-text xm-instagram-reels-grey">View all 41 comments</div>
          <div className="xm-instagram-reels-text xm-instagram-reels-grey xm-instagram-reels-add">Add a comment…</div>
        </div>

        {after ? (
          <div className="xm-instagram-reels-post">
            <div className="xm-instagram-reels-by">
              <span className="xm-instagram-reels-ring" />
              <div>
                <b>olu_outdoors</b>
                <span className="xm-instagram-reels-grey"> • 3h</span>
                <div className="xm-instagram-reels-where">Mirror Lake Trail</div>
              </div>
            </div>
            <div className="xm-instagram-reels-lake" />
          </div>
        ) : (
          <div className="xm-instagram-reels-shelf">
            <b className="xm-instagram-reels-head">Suggested reels</b>
            <div className="xm-instagram-reels-tiles">
              {TILES.map((t) => (
                <span key={t.id} className="xm-instagram-reels-tile" style={{ backgroundImage: t.pic }} data-views={t.views} />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
