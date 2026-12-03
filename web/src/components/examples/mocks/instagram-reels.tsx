// Example mock: Instagram's home feed in a 720px window, which is narrow enough for the site's
// small-screen layout: a top bar with the name, search and notifications, the 470px feed in the
// middle, and the tab bar along the bottom. The feed is scrolled to the end of a friend's post.
// Before, a "Suggested reels" shelf of strangers' videos comes next and the tab bar has Reels.
// After, the shelf is gone (the next friend's photo post takes its place) and so is the Reels tab,
// so the other tabs spread out. Every account and picture is invented; the pictures and icons are
// SVG built here once and used as CSS backgrounds.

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
const blur = (id: string, s: number) =>
  `<filter id='${id}' x='-50%' y='-50%' width='200%' height='200%'><feGaussianBlur stdDeviation='${s}'/></filter>`
/** Noise in one colour, its alpha taken from the noise: sand, asphalt, grass. */
const noise = (id: string, freq: string, oct: number, seed: number, rgb: string, gain: number, bias: number) => {
  const [r, g, b] = rgb.split(' ')
  return (
    `<filter id='${id}' x='0' y='0' width='100%' height='100%'><feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='${oct}' seed='${seed}'/>` +
    `<feColorMatrix values='0 0 0 0 ${r}  0 0 0 0 ${g}  0 0 0 0 ${b}  ${gain} 0 0 0 ${bias}'/></filter>`
  )
}
/** Film grain and a soft vignette, the last layers of every picture. */
const GRAIN = (o: number) =>
  `<filter id='gr' x='0' y='0' width='100%' height='100%'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' seed='3'/><feColorMatrix values='0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 ${o} 0'/></filter>`
const VIGNETTE = (o: number) => rg('vg', `0 #000 0, .62 #000 0, 1 #000 ${o}`, `r='.78'`)
const FINISH = (w: number, h: number) =>
  `<rect width='${w}' height='${h}' filter='url(#gr)'/><rect width='${w}' height='${h}' fill='url(#vg)'/>`

/** The same numbers on every load, so both drawings match. */
function rng(seed: number) {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}
const n = (v: number) => Math.round(v * 10) / 10

// ---- icons: 24 x 24, 2px black strokes, like the site's own ----

const line = (d: string, color = '#000') =>
  svg(24, 24, `<g fill='none' stroke='${color}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${d}</g>`)

const HEART = `<path d='M16.8 3.1c-2.1 0-3.8 1.1-4.8 2.8-1-1.7-2.7-2.8-4.8-2.8C4.3 3.1 2 5.5 2 8.6c0 3.4 2.8 5.7 5.9 8.4 1.2 1 2.6 2.2 4.1 3.5 1.5-1.3 2.9-2.5 4.1-3.5 3.1-2.7 5.9-5 5.9-8.4 0-3.1-2.3-5.5-5.2-5.5z'/>`
const REELS = `<rect x='2.5' y='2.5' width='19' height='19' rx='5'/><path d='M2.5 7.9h19M8.6 2.7l2.9 5.1M14.7 2.7l2.9 5.1'/><path d='M10 11.6v6l5.1-3z' fill='COLOR' stroke-width='1.2'/>`

const ICON = {
  home: svg(
    24,
    24,
    `<path d='M22 22.6h-6a1 1 0 0 1-1-1v-5.2a3 3 0 0 0-6 0v5.2a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V11.6a1 1 0 0 1 .3-.7l10-9.6a1 1 0 0 1 1.4 0l10 9.6a1 1 0 0 1 .3.7v10a1 1 0 0 1-1 1z'/>`,
  ),
  explore: line(`<circle cx='12' cy='12' r='9.8'/><path d='M14.9 9.1 13.2 13.2 9.1 14.9 10.8 10.8z' fill='#000'/>`),
  reels: line(REELS.replace('COLOR', '#000')),
  create: line(`<rect x='2.5' y='2.5' width='19' height='19' rx='5'/><path d='M12 7.6v8.8M7.6 12h8.8'/>`),
  messages: line(
    `<path d='M12 2.2c-5.6 0-9.8 4.1-9.8 9.5 0 2.8 1.1 5.3 3 7v3.2l2.9-1.6c1.2.4 2.5.6 3.9.6 5.6 0 9.8-4.1 9.8-9.4S17.6 2.2 12 2.2z'/><path d='M6.9 14.4l3.4-3.7 2.6 2.1 3.9-4.1'/>`,
  ),
  heart: line(HEART),
  search: svg(24, 24, `<g fill='none' stroke='#8e8e8e' stroke-width='2' stroke-linecap='round'><circle cx='10.5' cy='10.5' r='7'/><path d='M16 16l5.4 5.4'/></g>`),
  comment: line(`<path d='M20.7 16.9a9.6 9.6 0 1 0-3.6 3.6L21.8 22z'/>`),
  share: line(`<path d='M22 3 2.5 3 9.6 10.1 12 20.1z'/><path d='M9.6 10.1 22 3'/>`),
  save: line(`<path d='M19.5 21 12 14.5 4.5 21V3.5h15z'/>`),
  more: svg(24, 24, `<g fill='#000'><circle cx='6' cy='12' r='1.6'/><circle cx='12' cy='12' r='1.6'/><circle cx='18' cy='12' r='1.6'/></g>`),
  liked: svg(24, 24, HEART.replace('/>', ` fill='#ff3040'/>`)),
  reelsWhite: line(REELS.replace('COLOR', '#fff'), '#fff'),
  play: svg(24, 24, `<path d='M6.5 4.2v15.6L19.5 12z' fill='none' stroke='#fff' stroke-width='2.4' stroke-linejoin='round'/>`),
}

// ---- faces ----

// The friend who posted the lake: soft light, a beard, a green jacket, trees behind.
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
    `<path d='M17.9 22.7c1.3.8 2.9.8 4.2 0' fill='none' stroke='#f3ece4' stroke-width='.9' stroke-linecap='round'/>`,
)

// You, in the tab bar: a small photo of someone with a fringe against a warm wall.
const ME = svg(
  24,
  24,
  `<defs>${rg('b', '0 #f6c9a0, 1 #d98c5a', `cx='.7' cy='.2' r='1'`)}${rg('k', '0 #f3c7a5, 1 #d99c76')}</defs><rect width='24' height='24' fill='url(#b)'/>` +
    `<path d='M3 25c.6-5 4-7.2 9-7.2s8.4 2.2 9 7.2z' fill='#2b2b33'/><ellipse cx='12' cy='11.6' rx='4.4' ry='5.2' fill='url(#k)'/>` +
    `<path d='M7.2 12c-.6-5 1.6-7.6 4.8-7.6s5.6 2.4 4.8 7.6c-.4-2.4-1.4-3.6-2.4-4-1.8 1-4.4 1.2-6 1-.6.8-1 1.8-1.2 3z' fill='#5a3a26'/>`,
)

// ---- pictures ----

/** A skyline between `pts`, made rough by midpoint displacement. */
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

// The friend's photo: a lake under snowy mountains at sunrise, mist over the trees.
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
      `<filter id='sf' x='0' y='0' width='100%' height='100%'><feGaussianBlur stdDeviation='.55'/></filter>` +
      GRAIN(0.12) +
      `</defs><g filter='url(#sf)'>` +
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
      `<path d='M226 140h24M222 150h32M230 160h18M218 172h40M228 186h22' stroke='#ffe9c6' stroke-width='2' stroke-linecap='round' opacity='.6'/></g>` +
      `<rect width='367' height='275' filter='url(#gr)'/><rect width='367' height='275' fill='url(#v)'/>`,
  )
})()

/** Words burnt into a reel: white on a black box. */
const caption = (lines: string[], y: number) =>
  lines
    .map((t, i) => {
      const w = t.length * 5.4 + 12
      return (
        `<rect x='${n(57.5 - w / 2)}' y='${y + i * 15}' width='${n(w)}' height='16' rx='3.5' fill='#fff'/>` +
        `<text x='57.5' y='${y + i * 15 + 11.6}' text-anchor='middle' font-family='-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif' font-size='10.5' font-weight='600' fill='#111'>${t}</text>`
      )
    })
    .join('')

// The reels, 115 x 170: a beach from a drone, a street at night in the rain, pasta on a fork,
// a mountain road at golden hour.
const BEACH = (() => {
  const r = rng(3)
  let people = ''
  for (let i = 0; i < 14; i += 1) people += `<circle cx='${n(10 + r() * 95)}' cy='${n(18 + r() * 60)}' r='.9' fill='${['#3a2a22', '#f2d1b3', '#d04a3a', '#2c5c9a'][i % 4]}'/>`
  const umbrella = (x: number, y: number, a: string, b: string) =>
    `<circle cx='${x + 3}' cy='${y + 3}' r='6.6' fill='#7a6243' opacity='.35' filter='url(#b1)'/>` +
    `<circle cx='${x}' cy='${y}' r='6.4' fill='${a}'/><path d='M${x} ${y}l0-6.4A6.4 6.4 0 0 1 ${x + 5.5} ${y - 3.2}zM${x} ${y}l5.5 3.2A6.4 6.4 0 0 1 ${x} ${y + 6.4}zM${x} ${y}l-5.5 3.2A6.4 6.4 0 0 1 ${x - 5.5} ${y - 3.2}z' fill='${b}'/>`
  return svg(
    115,
    170,
    `<defs>${lg('sd', '0 #f2e2bf, 1 #e2cc9f', `x2='1' y2='0'`)}${lg('sea', '0 #6fe0d2, .3 #28b8c0, .65 #1186a8, 1 #0a5a86', `x1='0' y1='0' x2='1' y2='.4'`)}` +
      noise('sn', '.8', 2, 4, '.6 .5 .35', 1.3, -0.55) +
      blur('b1', 0.8) +
      blur('b2', 1.6) +
      GRAIN(0.12) +
      VIGNETTE(0.3) +
      `</defs><rect width='115' height='170' fill='url(#sd)'/><rect width='115' height='170' filter='url(#sn)'/>` +
      `<path d='M-4 98C20 92 44 104 66 96s40-2 53-8V174H-4z' fill='#d8c193' opacity='.8'/>` +
      `<path d='M-4 104C20 98 44 110 66 102s40-2 53-8V174H-4z' fill='url(#sea)'/>` +
      `<path d='M-4 104C20 98 44 110 66 102s40-2 53-8' stroke='#fff' stroke-width='3.4' fill='none' opacity='.9' filter='url(#b1)'/>` +
      `<path d='M-4 116C24 108 46 122 70 112s34-6 49-10M-4 132c26-8 50 4 72-4s34-6 51-8' stroke='#fff' stroke-width='1.6' fill='none' opacity='.55' filter='url(#b2)'/>` +
      `<path d='M-4 150c30-6 50 2 70-4s34-4 49-6' stroke='#bff4ef' stroke-width='1.4' fill='none' opacity='.35' filter='url(#b2)'/>` +
      people +
      umbrella(30, 52, '#e64d3d', '#fff') +
      umbrella(72, 36, '#f6c344', '#fff') +
      umbrella(88, 70, '#2d8bd0', '#fff') +
      `<rect x='14' y='72' width='10' height='5' rx='1' fill='#f08aa0'/><rect x='52' y='78' width='10' height='5' rx='1' fill='#5cc0b4'/>` +
      FINISH(115, 170),
  )
})()

const NIGHT = (() => {
  const r = rng(19)
  let rain = ''
  for (let i = 0; i < 70; i += 1) {
    const x = r() * 120
    const y = r() * 170
    rain += `M${n(x)} ${n(y)}l-1.2 ${n(5 + r() * 5)}`
  }
  return svg(
    115,
    170,
    `<defs>${lg('s', '0 #0c0f1e, 1 #1c1630')}${lg('g', '0 #1a1424, 1 #0a0910')}${lg('rf', '0 #000 0, 1 #000 1')}` +
      blur('b1', 0.7) +
      blur('b3', 3) +
      blur('b6', 6) +
      GRAIN(0.2) +
      VIGNETTE(0.5) +
      `</defs><rect width='115' height='170' fill='url(#s)'/>` +
      `<path d='M0 0h34v112H0zM82 0h33v116H82z' fill='#16121f'/><path d='M34 30l14 8v68l-14 6zM82 30l-12 8v66l12 8z' fill='#100d18'/>` +
      `<g filter='url(#b3)'><rect x='6' y='22' width='20' height='10' fill='#ff3fa4'/><rect x='88' y='14' width='20' height='16' fill='#38d7ff'/><rect x='8' y='60' width='14' height='22' fill='#ffb23f'/><rect x='92' y='56' width='16' height='10' fill='#ff3fa4'/></g>` +
      `<g fill='#fff'><rect x='9' y='25' width='14' height='4' rx='1'/><rect x='91' y='18' width='14' height='2.4' rx='1'/><rect x='91' y='23' width='10' height='2.4' rx='1'/><rect x='11' y='64' width='8' height='14' rx='1' opacity='.9'/><rect x='95' y='59' width='10' height='4' rx='1'/></g>` +
      `<circle cx='58' cy='70' r='16' fill='#ff9d5c' opacity='.4' filter='url(#b6)'/>` +
      `<rect y='108' width='115' height='62' fill='url(#g)'/>` +
      `<g filter='url(#b3)' opacity='.75'><rect x='8' y='112' width='18' height='50' fill='#ff3fa4' opacity='.55'/><rect x='88' y='116' width='18' height='54' fill='#38d7ff' opacity='.55'/><rect x='10' y='130' width='12' height='40' fill='#ffb23f' opacity='.45'/><rect x='52' y='112' width='12' height='40' fill='#ff9d5c' opacity='.35'/></g>` +
      `<path d='M54 128v-20l-2.6-1 .8-9c.2-2 1.2-3 2.8-3s2.6 1 2.8 3l.8 9-2.6 1v20z' fill='#07060b'/><circle cx='56' cy='92' r='2.6' fill='#07060b'/>` +
      `<path d='M45 92c2-8 20-8 22 0z' fill='#0d0c12'/><path d='M56 92v4' stroke='#0d0c12' stroke-width='.8'/><path d='M45 92c2-8 20-8 22 0' stroke='#ff7ac0' stroke-width='.6' fill='none' opacity='.6'/>` +
      `<path d='M56 128v26' stroke='#000' stroke-width='3' opacity='.4' filter='url(#b1)'/>` +
      `<path d='${rain}' stroke='#cfd8ff' stroke-width='.5' opacity='.35'/>` +
      FINISH(115, 170) +
      caption(['2am walk after', 'the rain'], 104),
  )
})()

const PASTA = (() => {
  const r = rng(3)
  // A nest of spaghetti turned on a fork: arcs around the middle, in two shades.
  const strands = ['', '']
  for (let i = 0; i < 40; i += 1) {
    const rr = 3 + r() * 19
    const a = r() * Math.PI * 2
    const b = a + 1.1 + r() * 1.8
    const at = (t: number) => `${n(57 + Math.cos(t) * rr)} ${n(86 + Math.sin(t) * rr * 0.92)}`
    strands[i % 2] += `M${at(a)}A${n(rr)} ${n(rr)} 0 0 1 ${at(b)}`
  }
  let cheese = ''
  for (let i = 0; i < 30; i += 1) cheese += `<rect x='${n(38 + r() * 40)}' y='${n(68 + r() * 36)}' width='${n(1 + r() * 1.4)}' height='${n(0.8 + r())}' transform='rotate(${n(r() * 90)} 57 86)'/>`
  return svg(
    115,
    170,
    `<defs>${lg('w', '0 #6b4426, .3 #8a5a33, .5 #7a4d2a, .8 #93623a, 1 #6e4527', `x2='1' y2='0'`)}` +
      rg('p', '0 #ffffff, .64 #f9f7f3, .82 #e9e3d9, .92 #f5f2ec, 1 #cfc6b9') +
      rg('q', '0 #f0c878, .7 #d9a24c, 1 #b8812f') +
      rg('u', '0 #d8492c, .7 #b3301b, 1 #8c2413', `cx='.4' cy='.35' r='.7'`) +
      lg('f', '0 #f4f6f8, .5 #b9c0c6, 1 #8a9399', `x2='1' y2='0'`) +
      blur('b1', 0.6) +
      blur('b4', 4) +
      GRAIN(0.14) +
      VIGNETTE(0.4) +
      `</defs><rect width='115' height='170' fill='url(#w)'/>` +
      `<path d='M26 0v170M60 0v170M92 0v170' stroke='#4a2c15' stroke-width='.8' opacity='.6'/>` +
      `<circle cx='61' cy='91' r='46' fill='#000' opacity='.35' filter='url(#b4)'/><circle cx='57' cy='86' r='45' fill='url(#p)'/>` +
      `<path d='${strands[0]}' fill='none' stroke='#f3d58c' stroke-width='1.6' stroke-linecap='round'/><path d='${strands[1]}' fill='none' stroke='#d8a44a' stroke-width='1.3' stroke-linecap='round'/>` +
      `<circle cx='57' cy='86' r='24' fill='url(#q)' opacity='.25'/>` +
      `<path d='M57 76c6 0 10 4 9.6 9-.4 5-4.4 8.4-9.6 8.2-5-.2-8.6-3.4-8.4-8.2.2-4.8 3.4-9 8.4-9z' fill='url(#u)' opacity='.9'/>` +
      `<path d='M52 81c3-4 8-3 9 0-3 3-7 3-9 0zM57.5 88c1.4-3.4 5.4-3.8 6.6-1.4-2 2.6-5 3-6.6 1.4z' fill='#3e8b3a'/>` +
      `<g fill='#fffbe9' opacity='.9'>${cheese}</g>` +
      `<path d='M66 96 104 150' stroke='#000' stroke-width='5' opacity='.25' filter='url(#b1)'/><path d='M64 93 102 147' stroke='url(#f)' stroke-width='4.4' stroke-linecap='round'/>` +
      FINISH(115, 170) +
      caption(['5 ingredient pasta', 'in 12 minutes'], 34),
  )
})()

const ROAD = (() => {
  const road = 'M118 152C84 150 40 146 30 132s30-18 60-22 34-14 8-20-56-6-58-18 30-14 46-22 14-14-4-20'
  return svg(
    115,
    170,
    `<defs>${lg('s', '0 #ffcf8a, .5 #f6a65c, 1 #d97a3f')}${lg('m', '0 #6b8f4f, .5 #4f7a3c, 1 #2f5a2a', `x1='0' y1='0' x2='1' y2='1'`)}` +
      noise('gs', '.25', 3, 8, '.13 .25 .08', 1.6, -0.6) +
      rg('sun', '0 #fff3d0 .95, .3 #ffd58a .6, 1 #ffb35c 0', `cx='.85' cy='.05' r='.8'`) +
      blur('b1', 0.6) +
      blur('b3', 3) +
      GRAIN(0.14) +
      VIGNETTE(0.38) +
      `</defs><rect width='115' height='170' fill='url(#s)'/>` +
      `<path d='M0 18 30 4 58 14 84 0h31v30H0z' fill='#8e8aa0' opacity='.6' filter='url(#b1)'/>` +
      `<rect y='14' width='115' height='156' fill='url(#m)'/><rect y='14' width='115' height='156' filter='url(#gs)'/>` +
      `<path d='${road}' stroke='#3b3a37' stroke-width='9' fill='none' opacity='.5' filter='url(#b1)' transform='translate(1.5 2)'/>` +
      `<path d='${road}' stroke='#55534e' stroke-width='8' fill='none'/><path d='${road}' stroke='#f3efe2' stroke-width='.7' fill='none' stroke-dasharray='3 3' opacity='.85'/>` +
      `<path d='M70 108c1-1.6 4.6-2 6-.6l1.2 2.4-6.8 1z' fill='#d6241b'/><rect x='70' y='109' width='7.6' height='3' rx='1' fill='#b31a12'/>` +
      `<g fill='#2a4420' opacity='.8'><circle cx='12' cy='160' r='6'/><circle cx='20' cy='164' r='5'/><circle cx='104' cy='40' r='5'/><circle cx='96' cy='126' r='4'/><circle cx='8' cy='60' r='4'/></g>` +
      `<rect width='115' height='170' fill='url(#sun)'/>` +
      FINISH(115, 170),
  )
})()

const TILES = [
  { pic: BEACH, views: '2.1M' },
  { pic: NIGHT, views: '864K' },
  { pic: PASTA, views: '1.3M' },
  { pic: ROAD, views: '408K' },
]

const TABS: Array<[string, string]> = [
  ['home', ICON.home],
  ['explore', ICON.explore],
  ['reels', ICON.reels],
  ['create', ICON.create],
  ['messages', ICON.messages],
  ['me', ME],
]

const bg = (i: string) => ({ backgroundImage: i }) as CSSProperties

const VARS = {
  '--reel-mark': ICON.reelsWhite,
  '--play': ICON.play,
  '--olu': OLU,
  '--lake': LAKE,
} as CSSProperties

export default function InstagramReels({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-instagram-reels ${after ? 'on' : ''}`} style={VARS}>
      <div className="xm-instagram-reels-feed">
        {/* The end of the post above, the same in both: the foot of its photo, then the rest. */}
        <div className="xm-instagram-reels-loaf" />
        <div className="xm-instagram-reels-acts">
          <i style={bg(ICON.liked)} />
          <i style={bg(ICON.comment)} />
          <i style={bg(ICON.share)} />
          <i className="xm-instagram-reels-save" style={bg(ICON.save)} />
        </div>
        <div className="xm-instagram-reels-text">
          <b>1,284 likes</b>
        </div>
        <div className="xm-instagram-reels-text">
          <b>mira.bakes</b> Third try at the rye loaf and the crumb is finally open…{' '}
          <span className="xm-instagram-reels-grey">more</span>
        </div>
        <div className="xm-instagram-reels-text xm-instagram-reels-grey">View all 41 comments</div>
        <div className="xm-instagram-reels-rule" />

        {after ? (
          <div className="xm-instagram-reels-post">
            <div className="xm-instagram-reels-by">
              <span className="xm-instagram-reels-ring" />
              <div>
                <b>olu_outdoors</b>
                <span className="xm-instagram-reels-grey"> • 3h</span>
                <div className="xm-instagram-reels-where">Mirror Lake Trail</div>
              </div>
              <i className="xm-instagram-reels-more" style={bg(ICON.more)} />
            </div>
            <div className="xm-instagram-reels-lake" />
          </div>
        ) : (
          <div className="xm-instagram-reels-shelf">
            <div className="xm-instagram-reels-head">
              <b>Suggested reels</b>
              <span>See all</span>
            </div>
            <div className="xm-instagram-reels-tiles">
              {TILES.map((t) => (
                <span key={t.views} className="xm-instagram-reels-tile" style={bg(t.pic)} data-views={t.views} />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="xm-instagram-reels-top">
        <b className="xm-instagram-reels-logo">Instagram</b>
        <div className="xm-instagram-reels-search" style={bg(ICON.search)}>
          Search
        </div>
        <i className="xm-instagram-reels-bell" style={bg(ICON.heart)} />
      </div>

      <div className="xm-instagram-reels-tabs">
        {TABS.filter(([k]) => !after || k !== 'reels').map(([k, i]) => (
          <i key={k} className={`xm-instagram-reels-tab xm-instagram-reels-tab-${k}`} style={bg(i)} />
        ))}
      </div>
    </div>
  )
}
