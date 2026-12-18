// Example mock: Instagram's home feed in a 720px window. Below 768px the site drops its left rail
// for the small-screen layout: a 60px top bar with the name, search and notifications, the 470px
// feed in the middle and a tab bar along the bottom. The feed is scrolled to the end of a friend's
// post. Before, the next post is a suggested reel from a stranger (Follow, "Original audio", a tall
// video with words burnt in) and the tab bar has Reels. After, the next friend's photo post takes
// the reel's place and the Reels tab is gone, so the other five tabs spread out. Every account and
// picture is invented; the pictures and icons are SVG built here once and used as CSS backgrounds.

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


// ---- icons: 24 x 24, 2px strokes with round joins, like the site's own ----

const line = (d: string, color = '#000') =>
  svg(24, 24, `<g fill='none' stroke='${color}' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${d}</g>`)

const HEART = `<path d='M12 20.3c-.5-.3-2-1.6-4.3-3.6C5.1 14.4 2.9 12.6 2.9 9.5c0-2.8 2-4.9 4.6-4.9 1.9 0 3.4 1.1 4.5 2.9 1.1-1.8 2.6-2.9 4.5-2.9 2.6 0 4.6 2.1 4.6 4.9 0 3.1-2.2 4.9-4.8 7.2-2.3 2-3.8 3.3-4.3 3.6z'/>`
const PLANE = `<path d='M4.7 3.5h14.6c1.7 0 2.6 1.8 1.8 3.2l-7.5 12.6c-1 1.7-3.5 1.3-4-.6L8 12.1 3.3 7.4C2 6.2 2.9 3.5 4.7 3.5z'/><path d='M8 12.1 15.4 7.9'/>`

const ICON = {
  // Home is the page we are on, so its icon is the filled one.
  home: svg(
    24,
    24,
    `<path d='M9.4 21.5v-5.4a2.6 2.6 0 0 1 5.2 0v5.4h5.1c.9 0 1.6-.7 1.6-1.6v-9.5c0-.5-.2-1-.6-1.3l-7.5-6.6a1.9 1.9 0 0 0-2.4 0L3.3 9.1c-.4.3-.6.8-.6 1.3v9.5c0 .9.7 1.6 1.6 1.6z' fill='#000'/>`,
  ),
  explore: line(`<circle cx='12' cy='12' r='9.9'/><path d='M15.9 8.1 13.7 13.7 8.1 15.9 10.3 10.3z'/>`),
  reels: line(
    `<rect x='2.6' y='2.6' width='18.8' height='18.8' rx='5'/><path d='M2.6 7.8h18.8M8.4 2.7l2.8 5M14.2 2.7l2.8 5'/><path d='M10 11.4v6.4l5.4-3.2z' fill='#000' stroke-width='1.4'/>`,
  ),
  create: line(`<rect x='2.6' y='2.6' width='18.8' height='18.8' rx='5'/><path d='M12 7.4v9.2M7.4 12h9.2'/>`),
  messages: line(
    `<path d='M12 2.3C6.5 2.3 2.3 6.3 2.3 11.6c0 2.8 1.1 5.2 3 6.9v3.4l3.1-1.7c1.1.3 2.3.5 3.6.5 5.5 0 9.7-4 9.7-9.3S17.5 2.3 12 2.3z'/><path d='m6.9 14.3 3.5-3.8 2.6 2.1 4-4.2'/>`,
  ),
  heart: line(HEART),
  liked: svg(24, 24, HEART.replace('/>', ` fill='#ff3040'/>`)),
  comment: line(`<path d='M20.6 16.9a9.9 9.9 0 1 0-3.6 3.6l4.9 1.4z'/>`),
  share: line(PLANE),
  save: line(`<path d='M20 21 12 13.4 4 21V3h16z'/>`),
  more: svg(24, 24, `<g fill='#000'><circle cx='6' cy='12' r='1.5'/><circle cx='12' cy='12' r='1.5'/><circle cx='18' cy='12' r='1.5'/></g>`),
  search: svg(16, 16, `<g fill='none' stroke='#8e8e8e' stroke-width='2' stroke-linecap='round'><circle cx='7' cy='7' r='5.6'/><path d='m11.2 11.2 3.6 3.6'/></g>`),
  // The reels mark the site puts on a reel: the clapper in white, with a soft shadow for any picture.
  reelMark: svg(
    24,
    24,
    `<defs><filter id='s' x='-20%' y='-20%' width='140%' height='140%'><feDropShadow dx='0' dy='0' stdDeviation='.8' flood-opacity='.45'/></filter></defs>` +
      `<g filter='url(#s)' fill='none' stroke='#fff' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><rect x='2.6' y='2.6' width='18.8' height='18.8' rx='5'/><path d='M2.6 7.8h18.8M8.4 2.7l2.8 5M14.2 2.7l2.8 5'/><path d='M10 11.4v6.4l5.4-3.2z' fill='#fff' stroke-width='1.4'/></g>`,
  ),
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


// The suggested reel, 470 x 200 (the top of a 9:16 video; the rest is below the window): a beach
// from a drone, the sea on top, the shore running across, umbrellas and towels on the sand, and
// the creator's words in white boxes.
const REEL = (() => {
  const r = rng(5)
  const shore = 'M-10 128C60 118 120 134 196 108S330 76 400 60 470 30 480 26'
  let swimmers = ''
  for (let i = 0; i < 12; i += 1) {
    const x = 20 + r() * 430
    const y = 118 - x * 0.19 - 8 - r() * 26
    swimmers += `<circle cx='${n(x)}' cy='${n(y)}' r='2.1' fill='${['#3a2a22', '#f2c9a8', '#d8493a'][i % 3]}'/>`
  }
  let walkers = ''
  for (let i = 0; i < 16; i += 1) {
    const x = 10 + r() * 450
    const y = 132 - x * 0.19 + 8 + r() * 70
    walkers += `<circle cx='${n(x)}' cy='${n(y)}' r='2' fill='${['#2d2320', '#f0c4a0', '#2c5c9a', '#e46a5a'][i % 4]}'/>`
  }
  const umbrella = (x: number, y: number, a: string, b: string) =>
    `<ellipse cx='${x + 9}' cy='${y + 8}' rx='15' ry='13' fill='#6e5a3c' opacity='.32' filter='url(#b2)'/>` +
    `<circle cx='${x}' cy='${y}' r='14' fill='${a}'/>` +
    `<path d='M${x} ${y}V${y - 14}A14 14 0 0 1 ${n(x + 12.1)} ${y - 7}zM${x} ${y}L${n(x + 12.1)} ${y + 7}A14 14 0 0 1 ${x} ${y + 14}zM${x} ${y}L${n(x - 12.1)} ${y + 7}A14 14 0 0 1 ${n(x - 12.1)} ${y - 7}z' fill='${b}'/>` +
    `<circle cx='${x}' cy='${y}' r='1.6' fill='#fff' opacity='.8'/>`
  const towel = (x: number, y: number, a: number, c: string) =>
    `<rect x='${x}' y='${y}' width='22' height='11' rx='1.5' fill='${c}' transform='rotate(${a} ${x + 11} ${y + 5.5})'/>`
  const words = (t: string, y: number) => {
    const w = t.length * 8.6 + 22
    return (
      `<rect x='${n(235 - w / 2)}' y='${y}' width='${n(w)}' height='26' rx='6' fill='#fff'/>` +
      `<text x='235' y='${y + 18.5}' text-anchor='middle' font-family='-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,Helvetica,Arial,sans-serif' font-size='16' font-weight='700' fill='#000'>${t}</text>`
    )
  }
  return svg(
    470,
    200,
    `<defs>${lg('sd', '0 #efdcb5, 1 #e4cb9c', `x2='1' y2='1'`)}` +
      lg('sea', '0 #075a8c, .35 #0f86ad, .7 #1cb3c0, 1 #63dccf', `x1='.2' y1='0' x2='0' y2='1'`) +
      noise('sn', '.7', 2, 4, '.55 .45 .3', 1.3, -0.6) +
      noise('ws', '.04 .12', 2, 9, '1 1 1', 1.4, -0.85) +
      blur('b1', 1.2) +
      blur('b2', 2.4) +
      `<clipPath id='w'><path d='${shore}V-10H-10z'/></clipPath>` +
      GRAIN(0.1) +
      VIGNETTE(0.22) +
      `</defs><rect width='470' height='200' fill='url(#sd)'/><rect width='470' height='200' filter='url(#sn)'/>` +
      `<path d='${shore}' stroke='#cdb38a' stroke-width='16' fill='none' opacity='.7' filter='url(#b2)' transform='translate(0 9)'/>` +
      `<g clip-path='url(#w)'><rect width='470' height='200' fill='url(#sea)'/><rect width='470' height='200' filter='url(#ws)' opacity='.35'/>` +
      `<path d='${shore}' stroke='#9ff0e6' stroke-width='26' fill='none' opacity='.55' filter='url(#b2)'/></g>` +
      `<path d='${shore}' stroke='#fff' stroke-width='5' fill='none' opacity='.95' filter='url(#b1)'/>` +
      `<path d='${shore}' stroke='#fff' stroke-width='2.4' fill='none' opacity='.6' filter='url(#b2)' transform='translate(4 -15)'/>` +
      `<path d='${shore}' stroke='#e6fbf7' stroke-width='1.8' fill='none' opacity='.4' filter='url(#b2)' transform='translate(-6 -32)'/>` +
      swimmers +
      towel(70, 150, -12, '#f08aa0') +
      towel(250, 128, 8, '#5cc0b4') +
      towel(372, 96, -20, '#f6c344') +
      umbrella(110, 160, '#e64d3d', '#fff') +
      umbrella(300, 132, '#f6c344', '#fff') +
      umbrella(420, 104, '#2d8bd0', '#fff') +
      walkers +
      FINISH(470, 200) +
      words('POV: the water really', 22) +
      words('is this blue', 46),
  )
})()

// The reel's creator: the sea at sunset in a circle.
const LAGOON = svg(
  40,
  40,
  `<defs>${lg('s', '0 #ff9a5a, .55 #ffcf8a, 1 #ffe2b0')}${lg('w', '0 #2a7fb0, 1 #12507a')}</defs><rect width='40' height='40' fill='url(#s)'/>` +
    `<circle cx='20' cy='24' r='7' fill='#fff2c8'/><rect y='24' width='40' height='16' fill='url(#w)'/>` +
    `<path d='M8 28h9M23 31h10M12 35h7' stroke='#ffd9a0' stroke-width='1.2' stroke-linecap='round' opacity='.8'/>`,
)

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
  '--reel-mark': ICON.reelMark,
  '--search': ICON.search,
} as CSSProperties

/** The next post in the feed: a stranger's reel before, a friend's photo after. */
const NEXT = {
  reel: { face: LAGOON, name: 'lagoon.loops', when: '2d', sub: 'Original audio', pic: REEL },
  photo: { face: OLU, name: 'olu_outdoors', when: '3h', sub: 'Mirror Lake Trail', pic: LAKE },
}

export default function InstagramReels({ after }: { after: boolean }) {
  const next = after ? NEXT.photo : NEXT.reel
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
        <div className="xm-instagram-reels-likes">1,284 likes</div>
        <div className="xm-instagram-reels-text">
          <b>mira.bakes</b> Third try at the rye loaf and the crumb is finally open…{' '}
          <span className="xm-instagram-reels-grey">more</span>
        </div>
        <div className="xm-instagram-reels-text xm-instagram-reels-grey">View all 41 comments</div>

        <div className="xm-instagram-reels-post">
          <div className="xm-instagram-reels-by">
            <span className="xm-instagram-reels-ring" style={{ '--face': next.face } as CSSProperties} />
            <div className="xm-instagram-reels-who">
              <div>
                <b>{next.name}</b>
                <span className="xm-instagram-reels-grey"> • {next.when}</span>
                {!after && (
                  <>
                    <span className="xm-instagram-reels-grey"> • </span>
                    <span className="xm-instagram-reels-follow">Follow</span>
                  </>
                )}
              </div>
              <div className="xm-instagram-reels-sub">{next.sub}</div>
            </div>
            <i className="xm-instagram-reels-more" style={bg(ICON.more)} />
          </div>
          <div className={`xm-instagram-reels-media xm-instagram-reels-${after ? 'photo' : 'reel'}`} style={bg(next.pic)} />
        </div>
      </div>

      <div className="xm-instagram-reels-top">
        <b className="xm-instagram-reels-logo">Instagram</b>
        <div className="xm-instagram-reels-search">Search</div>
        <i className="xm-instagram-reels-bell" style={bg(ICON.heart)} />
      </div>

      <div className="xm-instagram-reels-tabs">
        {TABS.filter(([k]) => !after || k !== 'reels').map(([k, i]) => (
          <span key={k} className="xm-instagram-reels-tab">
            <i className={`xm-instagram-reels-tab-${k}`} style={bg(i)} />
          </span>
        ))}
      </div>
    </div>
  )
}
