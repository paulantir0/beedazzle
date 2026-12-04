// Example mock: the YouTube home page in a 720px window, signed in, light theme, scrolled down a
// little. The masthead and the chip bar stay on top and the guide is the 72px mini-guide. Before,
// the Shorts shelf (four tall cards) is the next thing in the feed. After, the shelf is gone and
// the next row of ordinary videos has moved up into its place. Every channel, video and picture is
// invented; the pictures and icons are SVG built here once and used as CSS backgrounds.

import type { CSSProperties } from 'react'
import type { ExampleMeta } from '../types'
import './youtube-shorts.css'

export const meta: ExampleMeta = {
  id: 'youtube-shorts',
  order: 12,
  site: 'youtube.com',
  ask: 'hide the shorts shelf',
  what: 'Takes Shorts off Home and Subscriptions.',
  kind: ['CSS'],
}

// ---- SVG helpers ----

const svg = (w: number, h: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`,
  )}")`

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

/** Film grain over a picture, so flat fills read as photographs. */
const GRAIN = (o: number) =>
  `<filter id='gr' x='0' y='0' width='100%' height='100%'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' seed='3'/><feColorMatrix values='0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 ${o} 0'/></filter>`

// ---- icons: 24 x 24, thin 1px outlines like the site's own ----

const thin = (d: string) =>
  svg(24, 24, `<g fill='none' stroke='#0f0f0f' stroke-width='1' stroke-linecap='round' stroke-linejoin='round'>${d}</g>`)

const ICON = {
  menu: thin(`<path d='M3.5 5.5h17M3.5 12h17M3.5 18.5h17'/>`),
  search: thin(`<circle cx='10' cy='10' r='6.5'/><path d='M14.7 14.7l5.8 5.8'/>`),
  mic: thin(`<rect x='9.5' y='3.5' width='5' height='10.5' rx='2.5'/><path d='M6.5 11.2a5.5 5.5 0 0 0 11 0M12 16.8v3.7'/>`),
  plus: thin(`<path d='M12 5v14M5 12h14'/>`),
  bell: thin(
    `<path d='M12 3.6c-2.9 0-5 2.2-5 5.2v4.6L5.2 16v.9h13.6V16L17 13.4V8.8c0-3-2.1-5.2-5-5.2z'/><path d='M10.1 19.3a1.95 1.95 0 0 0 3.8 0'/>`,
  ),
  home: svg(24, 24, `<path d='M4 20.5V10l8-6.6 8 6.6v10.5h-5.6v-6.2H9.6v6.2z' fill='#0f0f0f'/>`),
  shorts: thin(
    `<path d='M15.6 3.5c1.6-.9 3.6-.3 4.4 1.3.8 1.6.2 3.6-1.4 4.4l-1.5.8c1.2.3 2.2 1.3 2.4 2.6.3 1.4-.4 2.8-1.6 3.5l-8.5 4.4c-1.6.8-3.6.2-4.4-1.4-.8-1.6-.2-3.6 1.4-4.4l1.5-.8c-1.2-.3-2.2-1.3-2.4-2.6-.3-1.4.4-2.8 1.6-3.5z'/><path d='M10.4 9.6v5l4.2-2.5z'/>`,
  ),
  subs: thin(`<rect x='3.5' y='9.5' width='17' height='11' rx='1.5'/><path d='M5.5 6.5h13M7.5 3.5h9'/><path d='M10.5 12.4v5.2l4.4-2.6z'/>`),
  you: thin(
    `<rect x='6.5' y='3.5' width='14' height='14' rx='1.5'/><path d='M3.5 6.5v12.5a1.5 1.5 0 0 0 1.5 1.5h12.5'/><circle cx='13.5' cy='8.6' r='2.4'/><path d='M9.4 15.6c.6-1.9 2.2-3 4.1-3s3.5 1.1 4.1 3'/>`,
  ),
  dots: svg(24, 24, `<g fill='#0f0f0f'><circle cx='12' cy='5.5' r='1.5'/><circle cx='12' cy='12' r='1.5'/><circle cx='12' cy='18.5' r='1.5'/></g>`),
  next: thin(`<path d='M9.5 5.5 16 12l-6.5 6.5'/>`),
  // The red Shorts mark by the shelf's title: a stand-in, not the real one.
  shortsRed: svg(
    24,
    24,
    `<path d='M15.6 3.5c1.6-.9 3.6-.3 4.4 1.3.8 1.6.2 3.6-1.4 4.4l-1.5.8c1.2.3 2.2 1.3 2.4 2.6.3 1.4-.4 2.8-1.6 3.5l-8.5 4.4c-1.6.8-3.6.2-4.4-1.4-.8-1.6-.2-3.6 1.4-4.4l1.5-.8c-1.2-.3-2.2-1.3-2.4-2.6-.3-1.4.4-2.8 1.6-3.5z' fill='#ff0033'/><path d='M10.2 9.4v5.4l4.6-2.7z' fill='#fff'/>`,
  ),
  // A stand-in for the logo: a red rounded tile with a white play mark.
  logo: svg(30, 21, `<rect x='.5' y='.5' width='29' height='20' rx='5.6' fill='#ff0033'/><path d='M12 6.2v8.6l7.4-4.3z' fill='#fff'/>`),
  tick: svg(14, 14, `<circle cx='7' cy='7' r='5.6' fill='#606060'/><path d='M4.6 7.1l1.7 1.7 3.2-3.4' fill='none' stroke='#fff' stroke-width='1.2' stroke-linecap='round' stroke-linejoin='round'/>`),
}

// ---- picture helpers ----

const blur = (id: string, s: number) =>
  `<filter id='${id}' x='-50%' y='-50%' width='200%' height='200%'><feGaussianBlur stdDeviation='${s}'/></filter>`

/** Noise in one colour, its alpha taken from the noise: wood grain, crumb, rust, gravel, crema. */
const noise = (id: string, freq: string, oct: number, seed: number, rgb: string, gain: number, bias: number) => {
  const [r, g, b] = rgb.split(' ')
  return (
    `<filter id='${id}' x='0' y='0' width='100%' height='100%'><feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='${oct}' seed='${seed}'/>` +
    `<feColorMatrix values='0 0 0 0 ${r}  0 0 0 0 ${g}  0 0 0 0 ${b}  ${gain} 0 0 0 ${bias}'/></filter>`
  )
}

/** A skyline between `pts`, made rough by midpoint displacement. */
function ridge(pts: number[][], rough: number, r: () => number, depth = 5) {
  let p = pts
  for (let k = 0; k < depth; k += 1) {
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
const outline = (p: number[][], bottom: number) =>
  `M${p.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}V${bottom}H${n(p[0][0])}z`

/** The last two layers of every picture: grain, then a soft vignette. */
const FINISH = (w: number, h: number) =>
  `<rect width='${w}' height='${h}' filter='url(#gr)'/><rect width='${w}' height='${h}' fill='url(#vg)'/>`
const VIGNETTE = (o: number) => rg('vg', `0 #000 0, .62 #000 0, 1 #000 ${o}`, `r='.78'`)

// ---- the four Shorts, 138 x 245 ----

/** Words burnt into a Short: white on a black rounded box (or the reverse), or white with a black edge. */
const boxed = (lines: string[], y: number, invert = false) =>
  lines
    .map((t, i) => {
      const w = t.length * 5.9 + 14
      return (
        `<rect x='${n(69 - w / 2)}' y='${y + i * 17}' width='${n(w)}' height='18' rx='4' fill='${invert ? '#fff' : '#000'}' opacity='${invert ? 1 : 0.82}'/>` +
        `<text x='69' y='${y + i * 17 + 13}' text-anchor='middle' font-family='Roboto,Arial,sans-serif' font-size='11.5' font-weight='700' fill='${invert ? '#111' : '#fff'}'>${t}</text>`
      )
    })
    .join('')
const edged = (lines: string[], y: number, size = 15) =>
  lines
    .map(
      (t, i) =>
        `<text x='69' y='${y + i * (size + 3)}' text-anchor='middle' font-family='Roboto,Arial,sans-serif' font-size='${size}' font-weight='700' fill='#fff' stroke='#000' stroke-width='3' stroke-linejoin='round' paint-order='stroke'>${t}</text>`,
    )
    .join('')

// A flat white from above, a tulip poured in it, on an oak table with the light from the top left.
const LATTE = (() => {
  const CX = 69
  const CY = 146
  // The tulip: three crescents of foam stacked under a heart, a pulled line through them all.
  const crescent = (cy: number, rx: number, ry: number) =>
    `<ellipse cx='${CX}' cy='${cy}' rx='${rx}' ry='${ry}' fill='url(#m)'/><ellipse cx='${CX}' cy='${n(cy - ry * 0.52)}' rx='${n(rx * 0.74)}' ry='${n(ry * 0.68)}' fill='url(#k)'/>`
  const heart = `M${CX} 136c-3-2.4-10-6-10-11.4 0-3.6 2.6-6 5.6-6 2 0 3.4 1 4.4 2.6 1-1.6 2.4-2.6 4.4-2.6 3 0 5.6 2.4 5.6 6 0 5.4-7 9-10 11.4z`
  return svg(
    138,
    245,
    `<defs>${lg('t', '0 #b9875a, .5 #9c6a40, 1 #80522f', `x2='1' y2='1'`)}` +
      noise('wd', '.42 .011', 3, 4, '.30 .16 .07', 1.7, -0.62) +
      rg('s', '0 #ffffff, .8 #f6f3ee, .93 #e8e3da, 1 #cfc7bb') +
      lg('cw', '0 #d6cfc4, .45 #f3f0ea, 1 #fdfcfa', `x1='0' y1='0' x2='1' y2='1'`) +
      rg('c', '0 #ffffff, .86 #f8f6f2, .95 #e9e4dc, 1 #cbc3b6') +
      `<radialGradient id='k' gradientUnits='userSpaceOnUse' cx='${CX - 4}' cy='${CY - 6}' r='36'>${stops('0 #d29a5f, .45 #b77a43, .8 #8f5226, 1 #5c2d10')}</radialGradient>` +
      rg('m', '0 #fffdf9, .7 #fbf3e6, 1 #efdcc0') +
      noise('cr', '.22', 2, 9, '.36 .18 .06', 1.2, -0.46) +
      lg('sp', '0 #f2f4f5, .5 #b8bec3, 1 #8a9298', `x2='1' y2='0'`) +
      `<clipPath id='cc'><circle cx='${CX}' cy='${CY}' r='33'/></clipPath>` +
      blur('b6', 6) +
      blur('b3', 3) +
      blur('b1', 0.5) +
      GRAIN(0.16) +
      VIGNETTE(0.32) +
      `</defs><rect width='138' height='245' fill='url(#t)'/><rect width='138' height='245' filter='url(#wd)'/>` +
      `<circle cx='${CX + 7}' cy='${CY + 9}' r='58' fill='#2a1405' opacity='.45' filter='url(#b6)'/>` +
      `<circle cx='${CX}' cy='${CY}' r='58' fill='url(#s)'/><circle cx='${CX}' cy='${CY}' r='46.5' fill='none' stroke='#e0d9ce' stroke-width='1.4'/>` +
      `<path d='M100 112 126 72' stroke='#5d4a3a' stroke-width='6' stroke-linecap='round' opacity='.35' filter='url(#b1)' transform='translate(2 3)'/>` +
      `<path d='M100 112 126 72' stroke='url(#sp)' stroke-width='5' stroke-linecap='round'/><ellipse cx='96' cy='119' rx='5.5' ry='8.5' transform='rotate(33 96 119)' fill='url(#sp)'/>` +
      `<rect x='104' y='139' width='26' height='14' rx='7' fill='#2a1405' opacity='.35' filter='url(#b1)' transform='translate(2 3)'/>` +
      `<rect x='104' y='139' width='26' height='14' rx='7' fill='url(#cw)' stroke='#d8d1c6' stroke-width='.8'/>` +
      `<circle cx='${CX + 4}' cy='${CY + 5}' r='40' fill='#2a1405' opacity='.35' filter='url(#b3)'/>` +
      `<circle cx='${CX}' cy='${CY}' r='40' fill='url(#c)'/><circle cx='${CX}' cy='${CY}' r='39.2' fill='none' stroke='#fff' stroke-width='1.2'/>` +
      `<circle cx='${CX}' cy='${CY}' r='35.5' fill='url(#cw)'/>` +
      `<circle cx='${CX}' cy='${CY}' r='33' fill='url(#k)'/>` +
      `<circle cx='${CX}' cy='${CY}' r='32' fill='none' stroke='#f1dcbc' stroke-width='1.6' opacity='.55' filter='url(#b1)'/>` +
      `<g filter='url(#b1)'>${crescent(162, 19, 10.5)}${crescent(151.5, 15.5, 8.6)}${crescent(142.5, 12, 7)}<path d='${heart}' fill='url(#m)'/></g>` +
      `<path d='M${CX} 118.6V171' stroke='#a8683a' stroke-width='1.1' opacity='.7' stroke-linecap='round'/>` +
      `<rect x='30' y='108' width='78' height='78' filter='url(#cr)' clip-path='url(#cc)' opacity='.55'/>` +
      `<ellipse cx='54' cy='128' rx='9' ry='3.4' transform='rotate(-38 54 128)' fill='#fff' opacity='.28' filter='url(#b1)'/>` +
      FINISH(138, 245) +
      boxed(['week 6 of latte art', 'rate it 1 to 10'], 36),
  )
})()

// Sunrise from a summit over a sea of cloud, a hiker with both arms up on the top rock.
const SUMMIT = (() => {
  const r = rng(23)
  const far = ridge([[-4, 126], [22, 119], [46, 124], [74, 113], [98, 122], [120, 117], [142, 123]], 0.35, r)
  const mid = ridge([[-4, 160], [20, 149], [44, 156], [64, 146], [92, 155], [118, 148], [142, 154]], 0.4, r)
  let lit = ''
  let shade = ''
  for (let i = 0; i < 44; i += 1) {
    const x = r() * 152 - 7
    const y = 128 + r() * 46
    const rx = 12 + r() * 18
    const ry = 3 + r() * 5
    shade += `<ellipse cx='${n(x)}' cy='${n(y + 3)}' rx='${n(rx)}' ry='${n(ry)}'/>`
    lit += `<ellipse cx='${n(x + 2)}' cy='${n(y)}' rx='${n(rx * 0.8)}' ry='${n(ry * 0.7)}'/>`
  }
  const top = 'M-4 192C8 188 18 180 30 177C40 174 48 167 57 164C65 162 72 168 82 172C96 178 112 179 142 187'
  const hiker =
    `<g fill='#0b0a0e'><path d='M55.3 164.4l.9-8.6-1.3-.4.5-7.2c.2-2 1.2-3 2.7-3s2.5 1 2.7 3l.5 7.2-1.3.4.9 8.6h-1.7l-1.1-7.6-1.1 7.6z'/>` +
    `<circle cx='58.1' cy='141.9' r='2'/><rect x='59.4' y='145.7' width='3.2' height='6' rx='1'/></g>` +
    `<path d='M55.9 146.6l-3.8-7.8M60.3 146.6l3.8-7.8' stroke='#0b0a0e' stroke-width='1.5' stroke-linecap='round'/>`
  return svg(
    138,
    245,
    `<defs>${lg('s', '0 #1c3468, .28 #475c94, .48 #b27a92, .6 #f0a06c, .68 #ffcd8c')}` +
      rg('g', '0 #fff8e2, .1 #ffe6b0 .95, .4 #ffb46b .45, 1 #ffb46b 0', `cx='.62' cy='.49' r='.55'`) +
      lg('f', '0 #6f73a6, 1 #9a8fb6') +
      lg('m', '0 #2c3561, 1 #424b7a') +
      lg('k', '0 #1d1b24, 1 #0b0a0f') +
      blur('b3', 2.6) +
      blur('b1', 0.7) +
      blur('b8', 7) +
      GRAIN(0.15) +
      VIGNETTE(0.4) +
      `</defs><rect width='138' height='245' fill='url(#s)'/><rect width='138' height='245' fill='url(#g)'/>` +
      `<path d='${outline(far, 140)}' fill='url(#f)' opacity='.9'/>` +
      `<circle cx='86' cy='121' r='14' fill='#fff1c8' opacity='.8' filter='url(#b8)'/><circle cx='86' cy='121' r='5.6' fill='#fffdf2'/>` +
      `<g fill='#aaa6cc' opacity='.9' filter='url(#b3)'>${shade}</g><g fill='#f8d6c8' filter='url(#b3)'>${lit}</g>` +
      `<path d='${outline(mid, 180)}' fill='url(#m)'/>` +
      `<ellipse cx='30' cy='176' rx='40' ry='6' fill='#c9c0dc' opacity='.8' filter='url(#b3)'/><ellipse cx='112' cy='172' rx='38' ry='5' fill='#d9c4d4' opacity='.75' filter='url(#b3)'/>` +
      `<path d='${top}V245H-4z' fill='url(#k)'/>` +
      `<path d='${top}' stroke='#ffb27a' stroke-width='1.2' fill='none' opacity='.7' filter='url(#b1)'/>` +
      hiker +
      FINISH(138, 245) +
      edged(['5am start.', 'no regrets'], 54, 16),
  )
})()

// A concert from the crowd: beams and haze over the stage, heads, hands and phones up.
const CONCERT = (() => {
  const r = rng(41)
  const beam = (x: number, y: number, a: number, len: number, w: number, c: string, o: number) => {
    const t = (a * Math.PI) / 180
    const ex = x + Math.sin(t) * len
    const ey = y - Math.cos(t) * len
    const px = Math.cos(t) * w
    const py = Math.sin(t) * w
    return `<path d='M${x} ${y}L${n(ex - px)} ${n(ey - py)}L${n(ex + px)} ${n(ey + py)}z' fill='${c}' opacity='${o}'/>`
  }
  const beams =
    beam(22, 118, -28, 150, 14, '#ff3fc0', 0.5) +
    beam(22, 118, 8, 150, 10, '#ff3fc0', 0.35) +
    beam(69, 112, -6, 140, 12, '#9b7bff', 0.55) +
    beam(69, 112, 14, 140, 10, '#3fd6ff', 0.45) +
    beam(116, 118, 26, 150, 14, '#3fd6ff', 0.5) +
    beam(116, 118, -10, 150, 10, '#ff3fc0', 0.3)
  // Three rows of heads and shoulders, small and hazy at the back, large and black at the front.
  let crowd = ''
  const rows: Array<[number, number, number, string]> = [
    [180, 4.2, 9, '#1a0f30'],
    [196, 7, 15, '#0c0717'],
    [220, 12, 26, '#030205'],
  ]
  for (const [y, s, step, c] of rows) {
    let heads = ''
    for (let x = -6 + r() * step * 0.5; x < 148; x += step * (0.75 + r() * 0.4)) {
      const yy = y + (r() - 0.5) * s * 0.8
      heads += `<ellipse cx='${n(x)}' cy='${n(yy)}' rx='${n(s * 0.9)}' ry='${n(s * 1.08)}'/><ellipse cx='${n(x)}' cy='${n(yy + s * 2.2)}' rx='${n(s * 2.1)}' ry='${n(s * 1.5)}'/>`
    }
    crowd += `<g fill='${c}'>${heads}<rect x='-4' y='${n(y + s * 2.4)}' width='146' height='${n(245 - y)}'/></g>`
  }
  const phone = (x: number, y: number, a: number) =>
    `<g transform='rotate(${a} ${x} ${y})'><rect x='${x - 6}' y='${y - 9}' width='12' height='18' rx='3' fill='#c8b4ff' opacity='.35' filter='url(#b2)'/>` +
    `<rect x='${x - 3.8}' y='${y - 6.6}' width='7.6' height='13.2' rx='1.4' fill='#0d0b12'/><rect x='${x - 3.1}' y='${y - 5.8}' width='6.2' height='11.6' rx='.8' fill='url(#ph)'/></g>`
  return svg(
    138,
    245,
    `<defs>${lg('bg', '0 #0b0618, .5 #1a0b33, 1 #07040d')}` +
      rg('st', '0 #ffffff, .08 #e7dcff .95, .3 #8f6bff .55, 1 #2a1259 0', `cx='.5' cy='.47' r='.55'`) +
      lg('fd', '0 #000, .55 #fff') +
      lg('ph', '0 #f4e6ff, .5 #c49cff, 1 #6f4bd8') +
      `<mask id='fm'><rect width='138' height='245' fill='url(#fd)'/></mask>` +
      blur('b2', 2.2) +
      blur('b6', 6) +
      blur('b1', 0.8) +
      GRAIN(0.2) +
      VIGNETTE(0.5) +
      `</defs><rect width='138' height='245' fill='url(#bg)'/><rect width='138' height='245' fill='url(#st)'/>` +
      `<g mask='url(#fm)' filter='url(#b2)' style='mix-blend-mode:screen'>${beams}</g>` +
      `<ellipse cx='69' cy='120' rx='70' ry='22' fill='#7a4dff' opacity='.35' filter='url(#b6)'/>` +
      `<ellipse cx='69' cy='132' rx='64' ry='9' fill='#2a1550' opacity='.9' filter='url(#b2)'/>` +
      `<g fill='#fff' filter='url(#b1)'><circle cx='14' cy='122' r='2'/><circle cx='34' cy='120' r='1.6'/><circle cx='104' cy='120' r='1.6'/><circle cx='124' cy='122' r='2'/><circle cx='56' cy='118' r='1.2'/><circle cx='82' cy='118' r='1.2'/></g>` +
      `<g fill='#0b0616'><path d='M66.4 129v-11l-2-.8.5-5.2c.1-1.3.8-2 1.8-2s1.7.7 1.8 2l.5 5.2-2 .8V129z'/><circle cx='66.7' cy='107.6' r='1.7'/><path d='M71.6 129v-15.6l-2.6-1.8' stroke='#0b0616' stroke-width='.8' fill='none'/></g>` +
      `<ellipse cx='69' cy='160' rx='90' ry='30' fill='#4a2a8f' opacity='.25' filter='url(#b6)'/>` +
      `<g fill='#06040a'>${crowd}</g>` +
      `<path d='M24 214l-5-38M110 216l7-40' stroke='#030205' stroke-width='5' stroke-linecap='round'/>` +
      phone(18, 170, -10) +
      phone(117, 170, 12) +
      `<path d='M58 206l2-20' stroke='#0c0717' stroke-width='3.6' stroke-linecap='round'/>` +
      phone(60, 182, 4) +
      FINISH(138, 245) +
      boxed(['front row was', 'worth every penny'], 38),
  )
})()

// The northern lights over a still lake, pines along the shore.
const AURORA = (() => {
  const r = rng(53)
  let stars = ''
  for (let i = 0; i < 70; i += 1) stars += `<circle cx='${n(r() * 138)}' cy='${n(r() * 140)}' r='${n(0.25 + r() * 0.6)}'/>`
  /** A curtain: its top and bottom edges as wavy lines across the sky. */
  const curtain = (top: number, bot: number, amp: number, seed: number) => {
    const q = rng(seed)
    const up: string[] = []
    const down: string[] = []
    for (let x = -10; x <= 150; x += 10) {
      const w = Math.sin(x / 22 + seed) * amp
      up.push(`${x} ${n(top + w + (q() - 0.5) * 8)}`)
      down.push(`${x} ${n(bot + w * 0.6 + (q() - 0.5) * 4)}`)
    }
    return `M${up.join('L')}L${down.reverse().join('L')}z`
  }
  const c1 = curtain(26, 104, 14, 1)
  const c2 = curtain(10, 76, 10, 4)
  let streaks = ''
  for (let x = -8; x < 146; x += 1.5 + r() * 3) streaks += `<path d='M${n(x)} 0V140' opacity='${n(0.15 + r() * 0.45)}'/>`
  const hills = ridge([[-4, 140], [24, 128], [46, 134], [70, 124], [96, 133], [118, 127], [142, 136]], 0.3, r)
  let pines = ''
  for (let x = -3; x < 142; x += 2 + r() * 3) {
    const h = 5 + r() * 9
    pines += `M${n(x - 1.6)} 150L${n(x)} ${n(150 - h)}L${n(x + 1.6)} 150z`
  }
  return svg(
    138,
    245,
    `<defs>${lg('s', '0 #01040c, .45 #061526, .72 #0b2c3c, .8 #0f3a44')}` +
      lg('a', '0 #b45cff 0, .25 #a04cff .35, .55 #36f09a .55, .86 #b4ffd6 .95, 1 #36f09a 0') +
      lg('w', '0 #0d3036, .4 #061a20, 1 #02080b') +
      `<clipPath id='c1'><path d='${c1}'/></clipPath><clipPath id='lk'><rect y='150' width='138' height='95'/></clipPath>` +
      blur('b2', 2.2) +
      blur('b4', 4) +
      blur('b1', 0.6) +
      GRAIN(0.24) +
      VIGNETTE(0.5) +
      `</defs><rect width='138' height='245' fill='url(#s)'/><g fill='#fff' opacity='.85'>${stars}</g>` +
      `<g id='au' filter='url(#b2)' style='mix-blend-mode:screen'><path d='${c2}' fill='url(#a)' opacity='.55'/><path d='${c1}' fill='url(#a)'/>` +
      `<g clip-path='url(#c1)' stroke='#e2fff0' stroke-width='.9'>${streaks}</g></g>` +
      `<path d='${outline(hills, 152)}' fill='#03080b'/><path d='${pines}' fill='#010304'/>` +
      `<rect y='150' width='138' height='95' fill='url(#w)'/>` +
      `<g clip-path='url(#lk)' filter='url(#b4)' opacity='.5' style='mix-blend-mode:screen'><use href='#au' transform='translate(0 300) scale(1 -1)'/></g>` +
      `<path d='M0 162h40M70 168h50M10 178h30M84 186h40M30 198h60' stroke='#a8ffd5' stroke-width='.6' opacity='.25'/>` +
      `<path d='M-4 245v-20c14-6 30-8 44-4 10 3 18 2 28 6 12 4 28 2 74 0V245z' fill='#020405'/>` +
      FINISH(138, 245) +
      edged(['it actually came', 'out tonight'], 52, 14),
  )
})()

const SHORTS = [
  { pic: LATTE, title: 'Latte art progress, week 6', views: '1.2M views' },
  { pic: SUMMIT, title: 'Sunrise above the clouds', views: '864K views' },
  { pic: CONCERT, title: 'Front row for the encore', views: '3.4M views' },
  { pic: AURORA, title: 'Northern lights from the dock', views: '512K views' },
]

// ---- the next row of videos, 292 x 164 ----

// A restoration: the same camper van rusted on the left of the cut and finished on the right.
const VAN = (() => {
  const r = rng(5)
  let trees = ''
  for (let x = -6; x < 300; x += 6 + r() * 8) {
    const c = ['#55784a', '#668b57', '#4a6a40', '#7a9a64'][Math.floor(r() * 4)]
    trees += `<ellipse cx='${n(x)}' cy='${n(74 + r() * 10)}' rx='${n(8 + r() * 9)}' ry='${n(12 + r() * 12)}' fill='${c}'/>`
  }
  const BODY = 'M50 126V60c0-9 5-14 14-14h146c14 0 22 6 28 18l7 16c2 5 3 9 3 14v32c0 4-3 6-6 6H56c-4 0-6-2-6-6z'
  const WIN =
    `<rect x='60' y='54' width='32' height='25' rx='4'/><rect x='98' y='54' width='32' height='25' rx='4'/><rect x='136' y='54' width='32' height='25' rx='4'/>` +
    `<rect x='174' y='54' width='28' height='25' rx='4'/><path d='M208 54h17c6 0 9 3 11 8l6 17h-34z'/>`
  const wheel = (x: number, rim: string, tire: string) =>
    `<circle cx='${x}' cy='130' r='20' fill='#101010'/><circle cx='${x}' cy='131' r='16.5' fill='${tire}'/>` +
    `<circle cx='${x}' cy='131' r='9.5' fill='${rim}'/><circle cx='${x}' cy='131' r='9.5' fill='none' stroke='#000' stroke-opacity='.3'/>` +
    `<circle cx='${x}' cy='131' r='3' fill='#4b4f53'/><ellipse cx='${x - 3}' cy='127' rx='3.4' ry='1.6' fill='#fff' opacity='.55'/>`
  const van = (top: string, low: string, glass: string, rim: string, tire: string) =>
    `<path d='${BODY}' fill='${low}'/><rect x='40' y='40' width='220' height='50' fill='${top}' clip-path='url(#vb)'/>` +
    `<path d='M50 90.5h198' stroke='url(#ch)' stroke-width='2.6'/>` +
    `<g fill='${glass}' stroke='#c9ced2' stroke-width='1'>${WIN}</g>` +
    `<path d='M50 96h196' stroke='#fff' stroke-width='2' opacity='.35' filter='url(#b05)'/>` +
    `<path d='M170 94v32M206 94v32' stroke='#000' stroke-width='.8' opacity='.35'/><rect x='176' y='102' width='9' height='2.4' rx='1' fill='url(#ch)'/>` +
    wheel(88, rim, tire) +
    wheel(212, rim, tire)
  return svg(
    292,
    164,
    `<defs>${lg('s', '0 #86bdea, .6 #cfe4f5, 1 #e7eff2')}${lg('g', '0 #c9bea8, 1 #a0937c')}` +
      lg('o', '0 #57cbc3, .22 #3cb0a8, .75 #22857f, 1 #155f5a') +
      lg('c', '0 #fffcf5, .8 #f1e9d8, 1 #e0d6c1') +
      lg('x', '0 #4f6a7d, .35 #2a3a47, 1 #1a242c') +
      lg('ch', '0 #ffffff, .5 #b8bfc5, 1 #7d868d') +
      rg('rm', '0 #ffffff, .55 #d5dadd, 1 #8f989e', `cx='.4' cy='.35'`) +
      lg('u', '0 #a96640, .5 #7e4324, 1 #552810') +
      lg('y', '0 #cdbd9d, 1 #a38d69') +
      `<clipPath id='vb'><path d='${BODY}'/></clipPath><clipPath id='lf'><rect width='150' height='164'/></clipPath>` +
      noise('gv', '.55', 2, 7, '.32 .28 .22', 1.6, -0.6) +
      noise('ru', '.07', 4, 12, '.30 .12 .04', 2.2, -0.9) +
      blur('b05', 0.6) +
      blur('b2', 2) +
      blur('b4', 4) +
      GRAIN(0.16) +
      VIGNETTE(0.32) +
      `</defs><rect width='292' height='164' fill='url(#s)'/>` +
      `<g filter='url(#b2)'><ellipse cx='60' cy='22' rx='50' ry='6' fill='#fff' opacity='.7'/><ellipse cx='230' cy='30' rx='60' ry='7' fill='#fff' opacity='.6'/>${trees}` +
      `<rect x='238' y='52' width='54' height='36' fill='#8e3b2c'/><path d='M234 54l31-16 31 16z' fill='#6d2c22'/></g>` +
      `<rect y='88' width='292' height='76' fill='url(#g)'/><rect y='88' width='292' height='76' filter='url(#gv)'/>` +
      `<ellipse cx='150' cy='150' rx='118' ry='9' fill='#000' opacity='.55' filter='url(#b4)'/>` +
      van('url(#c)', 'url(#o)', 'url(#x)', 'url(#rm)', '#1e1e1e') +
      `<circle cx='245' cy='104' r='6' fill='url(#ch)'/><circle cx='245' cy='104' r='4.4' fill='#fff8dc'/><ellipse cx='243.6' cy='102.6' rx='1.6' ry='1' fill='#fff'/>` +
      `<rect x='242' y='112' width='5' height='3' rx='1' fill='#f2a33a'/><rect x='234' y='120' width='20' height='6' rx='2' fill='url(#ch)'/><rect x='44' y='120' width='12' height='6' rx='2' fill='url(#ch)'/>` +
      `<g clip-path='url(#lf)'>` +
      van('url(#y)', 'url(#u)', '#2a2722', '#7d6553', '#2b2a28') +
      `<g clip-path='url(#vb)'><rect x='40' y='40' width='120' height='100' filter='url(#ru)'/>` +
      `<ellipse cx='120' cy='104' rx='12' ry='6' fill='#3b1708' opacity='.8' filter='url(#b05)'/><ellipse cx='66' cy='114' rx='8' ry='5' fill='#3b1708' opacity='.75' filter='url(#b05)'/>` +
      `<path d='M58 92c2 8 1 16 3 24M96 92c-1 10 2 18 0 26M138 92c1 6 0 12 2 18' stroke='#3b1708' stroke-width='2' opacity='.5' filter='url(#b05)'/></g>` +
      `<path d='M100 57l8 10-6 5M142 58l-4 12 6 4' stroke='#d8d2c6' stroke-width='.7' fill='none'/>` +
      `<rect x='44' y='120' width='12' height='6' rx='2' fill='#6d5040'/></g>` +
      `<path d='M151 0l-5 18 7 16-6 18 6 20-7 18 6 20-6 22 6 16-3 16' stroke='#000' stroke-width='3.5' fill='none' opacity='.35' filter='url(#b05)' transform='translate(1.5 0)'/>` +
      `<path d='M150 0l-5 18 7 16-6 18 6 20-7 18 6 20-6 22 6 16-3 16' stroke='#fff' stroke-width='3.5' fill='none' stroke-linejoin='round'/>` +
      FINISH(292, 164) +
      `<text x='12' y='37' font-family='Impact,Arial Black,Roboto,Arial,sans-serif' font-size='31' font-weight='900' fill='#ffd60a' stroke='#111' stroke-width='5' stroke-linejoin='round' paint-order='stroke' letter-spacing='-.5'>30 DAYS</text>`,
  )
})()

// Focaccia from above in its tray: dimples, pools of olive oil, rosemary, tomatoes, flakes of salt.
const BREAD = (() => {
  const r = rng(17)
  let dimples = ''
  let shine = ''
  for (let y = 30; y < 140; y += 12.5) {
    for (let x = 54; x < 244; x += 13.5) {
      const cx = x + (r() - 0.5) * 8
      const cy = y + (r() - 0.5) * 7
      dimples += `<ellipse cx='${n(cx)}' cy='${n(cy)}' rx='${n(2.8 + r() * 1.8)}' ry='${n(2 + r() * 1.2)}'/>`
      if (r() < 0.55) shine += `<ellipse cx='${n(cx - 1.2)}' cy='${n(cy - 1.4)}' rx='${n(1.2 + r() * 0.9)}' ry='${n(0.7 + r() * 0.4)}'/>`
    }
  }
  let tomatoes = ''
  for (const [x, y] of [[80, 46], [130, 38], [186, 54], [226, 34], [104, 102], [162, 92], [214, 116], [66, 126], [146, 130]]) {
    const a = Math.floor(r() * 90)
    tomatoes +=
      `<g transform='rotate(${a} ${x} ${y})'><circle cx='${x}' cy='${y}' r='7.2' fill='#a3200f'/><circle cx='${x}' cy='${y}' r='6' fill='#d8432b'/>` +
      `<path d='M${x} ${y}L${x - 4} ${y - 2.6}A4.6 4.6 0 0 1 ${x + 4} ${y - 2.6}zM${x} ${y}L${x + 4.4} ${y + 1.4}A4.6 4.6 0 0 1 ${x - 1} ${y + 4.6}zM${x} ${y}L${x - 1.6} ${y + 4.4}A4.6 4.6 0 0 1 ${x - 4.4} ${y - 1}z' fill='#f07a4a'/>` +
      `<g fill='#f6d27c'><ellipse cx='${x - 1}' cy='${y - 3}' rx='.8' ry='.5'/><ellipse cx='${x + 1.4}' cy='${y - 3}' rx='.8' ry='.5'/><ellipse cx='${x + 2.6}' cy='${y + 1.8}' rx='.5' ry='.8'/><ellipse cx='${x - 2.6}' cy='${y + 1.4}' rx='.5' ry='.8'/></g>` +
      `<path d='M${x} ${y - 6}A6 6 0 0 1 ${x + 5.2} ${y + 3}' stroke='#3a1206' stroke-width='1.2' fill='none' opacity='.45'/></g>` +
      `<ellipse cx='${x - 2.6}' cy='${y - 3.2}' rx='1.8' ry='.9' fill='#fff' opacity='.6'/>`
  }
  // Rosemary: a few sprigs of thin needles, and loose needles fallen off them.
  let herbs = ''
  const needle = (x: number, y: number, a: number, l: number) =>
    `<ellipse cx='${n(x)}' cy='${n(y)}' rx='.6' ry='${n(l)}' transform='rotate(${n(a)} ${n(x)} ${n(y)})'/>`
  for (let i = 0; i < 9; i += 1) {
    const x = 60 + r() * 172
    const y = 32 + r() * 102
    const a = r() * 180
    let leaves = `<path d='M-9 0H9' stroke='#4b5a2a' stroke-width='.7'/>`
    for (let k = -3; k <= 3; k += 1) leaves += needle(k * 2.5, -2.2, -32 + r() * 14, 2.4 + r()) + needle(k * 2.5 + 1.2, 2.2, 32 - r() * 14, 2.4 + r())
    herbs += `<g transform='translate(${n(x)} ${n(y)}) rotate(${n(a)})'>${leaves}</g>`
  }
  for (let i = 0; i < 26; i += 1) herbs += needle(50 + r() * 192, 26 + r() * 112, r() * 180, 2.2 + r())
  let salt = ''
  for (let i = 0; i < 80; i += 1) {
    const x = 48 + r() * 196
    const y = 22 + r() * 120
    salt += `M${n(x)} ${n(y)}l${n(0.8 + r())} ${n(r() * 0.6)} ${n(-r() * 0.6)} ${n(0.8 + r())}z`
  }
  return svg(
    292,
    164,
    `<defs>${lg('bg', '0 #34373b, 1 #1e2023', `x2='1' y2='1'`)}${lg('t', '0 #5a5f65, 1 #2a2d31')}` +
      rg('b', '0 #f4cd80, .5 #e7af60, .82 #cf9043, 1 #a6621f', `r='.72'`) +
      noise('sl', '.9', 3, 2, '.55 .57 .6', 1.4, -0.62) +
      noise('cb', '.09', 3, 5, '.48 .25 .07', 1.9, -0.72) +
      rg('dp', '0 #f0c470 .9, .45 #c98a3e .7, .8 #a8621f .55, 1 #a8621f 0') +
      lg('ln', '0 #efe9dc, 1 #d9d0bf') +
      `<clipPath id='br'><rect x='41' y='19' width='210' height='126' rx='14'/></clipPath>` +
      blur('b05', 0.55) +
      blur('b1', 0.9) +
      blur('b3', 3) +
      blur('b5', 5) +
      GRAIN(0.16) +
      VIGNETTE(0.4) +
      `</defs><rect width='292' height='164' fill='url(#bg)'/><rect width='292' height='164' filter='url(#sl)'/>` +
      `<g transform='rotate(-14 20 150)'><rect x='-30' y='120' width='90' height='70' fill='#000' opacity='.4' filter='url(#b3)'/><rect x='-30' y='118' width='88' height='70' fill='url(#ln)'/>` +
      `<path d='M-30 126h88M-30 131h88M-30 176h88' stroke='#3b5f8f' stroke-width='1.6' opacity='.8'/></g>` +
      `<rect x='30' y='10' width='232' height='148' rx='12' fill='#000' opacity='.55' filter='url(#b5)'/>` +
      `<rect x='30' y='8' width='232' height='148' rx='12' fill='url(#t)'/><rect x='36' y='14' width='220' height='136' rx='9' fill='#17181a'/>` +
      `<rect x='41' y='19' width='210' height='126' rx='14' fill='url(#b)'/>` +
      `<g clip-path='url(#br)'><rect x='41' y='19' width='210' height='126' filter='url(#cb)'/>` +
      `<rect x='41' y='19' width='210' height='126' rx='14' fill='none' stroke='#7c4313' stroke-width='9' opacity='.6' filter='url(#b3)'/>` +
      `<g fill='url(#dp)' filter='url(#b05)'>${dimples}</g><g fill='#fff3c6' opacity='.7' filter='url(#b05)'>${shine}</g>` +
      `<path d='M70 64c30-8 60 4 90-2M120 118c24 6 50-4 80 2' stroke='#fff7da' stroke-width='4' opacity='.18' stroke-linecap='round' fill='none' filter='url(#b1)'/></g>` +
      tomatoes +
      `<g fill='#2f5226'>${herbs}</g>` +
      `<path d='${salt}' fill='#fff' opacity='.9'/>` +
      FINISH(292, 164) +
      `<text x='14' y='151' font-family='Impact,Arial Black,Roboto,Arial,sans-serif' font-size='27' font-weight='900' fill='#fff' stroke='#111' stroke-width='5' stroke-linejoin='round' paint-order='stroke'>NO KNEAD</text>`,
  )
})()

// Faces for the channels: a restorer in a cap, a cook with curly hair.
const FACE_A = svg(
  36,
  36,
  `<defs>${rg('b', '0 #e09a58, 1 #8c4f24', `cx='.3' cy='.3' r='.9'`)}${rg('k', '0 #e7b48e, 1 #c48660')}${blur('b', 1.2)}</defs>` +
    `<rect width='36' height='36' fill='url(#b)'/><circle cx='8' cy='8' r='6' fill='#f6d6a0' opacity='.6' filter='url(#b)'/>` +
    `<path d='M4 38c1-8 6-11 14-11s13 3 14 11z' fill='#24405a'/><rect x='15' y='20' width='6' height='8' fill='#c48660'/>` +
    `<ellipse cx='18' cy='17' rx='6.4' ry='7.4' fill='url(#k)'/><path d='M12 19c0 5 3 7.5 6 7.5s6-2.5 6-7.5c-1 2-3 2.6-6 2.6s-5-.6-6-2.6z' fill='#6b4128'/>` +
    `<path d='M10.6 13.4c0-5 3.4-7.6 7.4-7.6s7.4 2.6 7.4 7.6z' fill='#2f5d3a'/><path d='M24 13.2h5.4c0 1.2-1 1.8-2 1.8H24z' fill='#2f5d3a'/>` +
    `<circle cx='15.6' cy='16.8' r='.8' fill='#2a1a10'/><circle cx='20.4' cy='16.8' r='.8' fill='#2a1a10'/>`,
)
const FACE_B = svg(
  36,
  36,
  `<defs>${rg('b', '0 #dfe9cf, 1 #9db58a', `cx='.7' cy='.3' r='.9'`)}${rg('k', '0 #a8714d, 1 #7c4d31')}</defs><rect width='36' height='36' fill='url(#b)'/>` +
    `<circle cx='18' cy='15' r='10.5' fill='#21150f'/><circle cx='10' cy='19' r='5' fill='#21150f'/><circle cx='26' cy='19' r='5' fill='#21150f'/>` +
    `<path d='M5 38c1-8 6-11 13-11s12 3 13 11z' fill='#e9d8bf'/><rect x='15.4' y='21' width='5.2' height='7' fill='#7c4d31'/>` +
    `<ellipse cx='18' cy='17.6' rx='6' ry='7' fill='url(#k)'/><path d='M11.6 14c1-5 4-6.6 6.4-6.6s5.4 1.6 6.4 6.6c-2-2.4-4-3-6.4-3s-4.4.6-6.4 3z' fill='#21150f'/>` +
    `<circle cx='15.6' cy='17.4' r='.8' fill='#1a0f08'/><circle cx='20.4' cy='17.4' r='.8' fill='#1a0f08'/><path d='M16 21.4c1.2.8 2.8.8 4 0' stroke='#f4e6dc' stroke-width='.8' fill='none' stroke-linecap='round'/>`,
)

const VIDEOS = [
  {
    pic: VAN,
    face: FACE_A,
    time: '24:18',
    title: 'I restored a 1972 camper van in 30 days',
    by: 'Rust & Revival',
    views: '1.4M views • 2 weeks ago',
    seen: '',
  },
  {
    pic: BREAD,
    face: FACE_B,
    time: '11:42',
    title: 'The easiest focaccia you will ever make (no knead)',
    by: 'Kitchen Sundays',
    views: '389K views • 5 days ago',
    seen: '38%',
  },
]

const CHIPS = ['All', 'Music', 'Gaming', 'Mixes', 'Live', 'Podcasts', 'Cooking', 'Woodworking', 'Recently uploaded']

const GUIDE: Array<[string, string]> = [
  ['Home', ICON.home],
  ['Shorts', ICON.shorts],
  ['Subscriptions', ICON.subs],
  ['You', ICON.you],
]

const bg = (i: string) => ({ backgroundImage: i }) as CSSProperties

// Icons the stylesheet uses in more than one place.
const VARS = { '--tick': ICON.tick, '--dots': ICON.dots } as CSSProperties

export default function YoutubeShorts({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-youtube-shorts ${after ? 'on' : ''}`} style={VARS}>
      {/* The feed, scrolled: the shelf, or the row that comes after it. */}
      {after ? (
        <>
          <div className="xm-youtube-shorts-row">
            {VIDEOS.map((v) => (
              <div key={v.time} className="xm-youtube-shorts-video">
                <div className="xm-youtube-shorts-thumb" style={bg(v.pic)}>
                  <span className="xm-youtube-shorts-time">{v.time}</span>
                  {v.seen && <span className="xm-youtube-shorts-seen" style={{ '--seen': v.seen } as CSSProperties} />}
                </div>
                <div className="xm-youtube-shorts-details">
                  <i className="xm-youtube-shorts-face" style={bg(v.face)} />
                  <div>
                    <div className="xm-youtube-shorts-title">{v.title}</div>
                    <div className="xm-youtube-shorts-meta xm-youtube-shorts-by">{v.by}</div>
                    <div className="xm-youtube-shorts-meta">{v.views}</div>
                  </div>
                  <i className="xm-youtube-shorts-more" />
                </div>
              </div>
            ))}
          </div>
          <div className="xm-youtube-shorts-row xm-youtube-shorts-row3">
            <div className="xm-youtube-shorts-thumb xm-youtube-shorts-peek-a" />
            <div className="xm-youtube-shorts-thumb xm-youtube-shorts-peek-b" />
          </div>
        </>
      ) : (
        <>
          <div className="xm-youtube-shorts-head">
            <i style={bg(ICON.shortsRed)} />
            Shorts
          </div>
          <i className="xm-youtube-shorts-more xm-youtube-shorts-head-more" />
          <div className="xm-youtube-shorts-shelf">
            {SHORTS.map((s) => (
              <div key={s.title} className="xm-youtube-shorts-short">
                <div className="xm-youtube-shorts-tall" style={bg(s.pic)} />
                <div className="xm-youtube-shorts-title">{s.title}</div>
                <div className="xm-youtube-shorts-meta">{s.views}</div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* The chip bar, sticky under the masthead. */}
      <div className="xm-youtube-shorts-chips">
        {CHIPS.map((c, i) => (
          <span key={c} className={i === 0 ? 'xm-youtube-shorts-chip-on' : ''}>
            {c}
          </span>
        ))}
        <i className="xm-youtube-shorts-next" style={bg(ICON.next)} />
      </div>

      <div className="xm-youtube-shorts-guide">
        {GUIDE.map(([label, icon]) => (
          <div key={label} className="xm-youtube-shorts-entry">
            <i style={bg(icon)} />
            {label}
          </div>
        ))}
      </div>

      <div className="xm-youtube-shorts-mast">
        <i className="xm-youtube-shorts-ico xm-youtube-shorts-menu" style={bg(ICON.menu)} />
        <div className="xm-youtube-shorts-logo" style={bg(ICON.logo)}>
          YouTube<sup>GB</sup>
        </div>
        <div className="xm-youtube-shorts-search">Search</div>
        <i className="xm-youtube-shorts-go" style={bg(ICON.search)} />
        <i className="xm-youtube-shorts-mic" style={bg(ICON.mic)} />
        <div className="xm-youtube-shorts-create" style={bg(ICON.plus)}>
          Create
        </div>
        <i className="xm-youtube-shorts-ico xm-youtube-shorts-bell" style={bg(ICON.bell)}>
          <b>9+</b>
        </i>
        <i className="xm-youtube-shorts-me">R</i>
      </div>
    </div>
  )
}
