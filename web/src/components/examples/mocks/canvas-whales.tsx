// Example mock: a student's Canvas dashboard in a 720px window, as Canvas really draws it there: below
// 768px the global nav gives way to the mobile header (menu button, page title), the dashboard header
// hides its "Dashboard" heading on phones and keeps only the options button, the course cards stay
// 262px wide, two to a row, and the To Do list drops below them. With the mod on, an underwater photo
// of a humpback and her calf fills the page behind the cards. The photo is one element: an SVG built
// once below, in a data URI, so its gradients can have ids of their own. The school, the courses and
// the student are invented.

import type { CSSProperties } from 'react'
import type { ExampleMeta } from '../types'
import './canvas-whales.css'

export const meta: ExampleMeta = {
  id: 'canvas-whales',
  order: 9,
  site: 'canvas.example.edu',
  ask: 'make my canvas background a random photo of whales',
  what: 'A different whale photo behind your dashboard every time you open it.',
  kind: ['CSS', 'JS'],
}

const c = 'xm-canvas-whales'

/* ---- the photo, and the picture on the first card ---- */

/** A steady pseudo-random number from 0 to 1. */
function rnd(i: number) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}
const f1 = (n: number) => +n.toFixed(1)
const uri = (svg: string) => `url("data:image/svg+xml,${encodeURIComponent(svg.replace(/\n\s*/g, ''))}")`

/** A humpback facing left, 418 long: snout at x 0, back near y 4, belly near y 90, a long white
    flipper hanging down and back. Light comes from above. */
const WHALE = `
<path d="M150 86C172 108 202 128 236 140C242 142 241 147 235 146C206 141 176 126 156 108Z" fill="#22323e"/>
<path d="M0 44C14 34 40 22 72 14C104 6 140 3 176 4C212 5 236 10 250 15L258 8C261 5 266 6 267 11C268 16 272 20 280 23C304 30 336 40 362 44C376 36 392 22 410 12C414 10 418 13 415 17L410 24L405 30L400 36L396 42L394 47L398 53L403 60L408 67L412 74C414 79 410 82 406 79C390 68 375 58 362 52C340 56 310 64 286 70C250 80 210 88 170 90C130 91 100 88 76 80C50 71 22 58 6 52C2 50 0 47 0 44Z" fill="url(#b)"/>
<path d="M394 47L398 53L403 60L408 67L412 74C414 79 410 82 406 79C390 68 375 58 362 52Z" fill="#0f1a22" fill-opacity=".45"/>
<path d="M12 55C52 72 110 85 186 89M18 59C58 75 112 87 168 90.5M28 64C64 78 106 87 146 90.5M8 52C46 68 104 81 196 86.5M42 70C72 81 100 86.5 124 89" fill="none" stroke="#d6e3e8" stroke-opacity=".32" stroke-width="1.3"/>
<path d="M60 74c10 4 26 7 38 7M120 84c14 2 26 2 36 1" fill="none" stroke="#e9f1f3" stroke-opacity=".35" stroke-width="3" stroke-linecap="round"/>
<path d="M1 46C30 49 60 53 90 50" fill="none" stroke="#0b141a" stroke-width="1.6" stroke-opacity=".85"/>
<ellipse cx="97" cy="47.5" rx="3.4" ry="2.3" fill="#070d12"/>
<path d="M98 45.4a1 1 0 1 0 .1 0" fill="#9fc2d4"/>
<path d="M7 40.6a2.2 2.2 0 1 0 .1 0M17 36.4a2.4 2.4 0 1 0 .1 0M28 31.8a2.4 2.4 0 1 0 .1 0M40 27.6a2.2 2.2 0 1 0 .1 0M53 23.6a2 2 0 1 0 .1 0M66 20.2a1.8 1.8 0 1 0 .1 0M10 52a2 2 0 1 0 .1 0M20 56a2 2 0 1 0 .1 0M30 60a1.8 1.8 0 1 0 .1 0" fill="#6f8b9b" fill-opacity=".75"/>
<path d="M14 57.5c2-1.2 5-1.2 6.4.4M24 62c2-.8 4.6-.4 5.6 1M9 53c1.6-.8 3.4-.4 4 .6M36 66.5c1.6-.6 3.6-.2 4.2.8" fill="none" stroke="#eef5f7" stroke-opacity=".7" stroke-width="1.6" stroke-linecap="round"/>
<path d="M3 41C30 26 90 8 176 5C212 6 236 11 250 16M280 24C304 31 336 41 362 45" fill="none" stroke="#b7e4f5" stroke-opacity=".5" stroke-width="2.4"/>
<path d="M104 70C118 96 150 124 200 144C220 151 234 155 242 156C247 156 246 151 238 147C206 133 176 118 154 102C140 92 132 84 127 78Z" fill="url(#p)"/>
<path d="M108.6 78a2.8 2.8 0 1 0 .1 0M119 93a3 3 0 1 0 .1 0M132 106a3 3 0 1 0 .1 0M147 118a2.8 2.8 0 1 0 .1 0M163 128.6a2.6 2.6 0 1 0 .1 0M180 137.6a2.4 2.4 0 1 0 .1 0M198 145a2.2 2.2 0 1 0 .1 0M216 150.6a2 2 0 1 0 .1 0" fill="#f1f7f8"/>
<path d="M150 112c14 8 32 15 52 21M170 112c10 6 22 11 34 15" fill="none" stroke="#7f97a4" stroke-opacity=".5" stroke-width="2.4" stroke-linecap="round"/>`

function buildPhoto() {
  // light shafts from a sun up and to the right of the frame
  let rays = ''
  for (let i = 0; i < 11; i++) {
    const t = 330 + i * 44 + rnd(i) * 26
    const w = 8 + rnd(i + 20) * 22
    const b = (x: number) => x + ((x - 640) * 452) / 330
    rays += `<path d="M${f1(t)} -2L${f1(t + w)} -2L${f1(b(t + w))} 452L${f1(b(t))} 452Z" opacity="${f1(0.3 + rnd(i + 60) * 0.6)}"/>`
  }
  // the ripples of the surface, lit from above
  let ripples = ''
  for (let i = 0; i < 26; i++) {
    const x = rnd(i + 100) * 760 - 20
    const y = 2 + rnd(i + 130) * 34
    const w = 24 + rnd(i + 160) * 60
    ripples += `<ellipse cx="${f1(x)}" cy="${f1(y)}" rx="${f1(w)}" ry="${f1(2 + rnd(i + 190) * 3)}" transform="rotate(${f1(rnd(i + 220) * 10 - 5)} ${f1(x)} ${f1(y)})"/>`
  }
  // specks in the water
  let snow = ''
  for (let i = 0; i < 46; i++) {
    const x = rnd(i + 300) * 720
    const y = rnd(i + 360) * 450
    snow += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(0.5 + rnd(i + 420) * 1.3)}" opacity="${f1(0.2 + rnd(i + 480) * 0.55)}"/>`
  }

  return uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 450" preserveAspectRatio="xMidYMid slice">
<defs>
<linearGradient id="w" x2="0" y2="1">
<stop offset="0" stop-color="#7fd3ec"/><stop offset=".18" stop-color="#3aa9d6"/><stop offset=".45" stop-color="#1678ae"/>
<stop offset=".72" stop-color="#0c4f82"/><stop offset="1" stop-color="#05284a"/>
</linearGradient>
<radialGradient id="s" cx="610" cy="-30" r="420" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="#f4fdff" stop-opacity=".95"/><stop offset=".25" stop-color="#bdf0ff" stop-opacity=".55"/>
<stop offset=".6" stop-color="#6fd0f0" stop-opacity=".12"/><stop offset="1" stop-color="#6fd0f0" stop-opacity="0"/>
</radialGradient>
<linearGradient id="r" x2="0" y2="1">
<stop offset="0" stop-color="#e6fbff" stop-opacity=".5"/><stop offset=".55" stop-color="#bfefff" stop-opacity=".14"/>
<stop offset="1" stop-color="#bfefff" stop-opacity="0"/>
</linearGradient>
<linearGradient id="b" x1="0" y1="2" x2="0" y2="92" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="#4d7189"/><stop offset=".16" stop-color="#2d4558"/><stop offset=".46" stop-color="#1a2833"/>
<stop offset=".7" stop-color="#30485a"/><stop offset=".9" stop-color="#7d97a5"/><stop offset="1" stop-color="#a9bfc9"/>
</linearGradient>
<linearGradient id="p" x1="110" y1="70" x2="240" y2="156" gradientUnits="userSpaceOnUse">
<stop offset="0" stop-color="#5f7a8a"/><stop offset=".22" stop-color="#cbdbe1"/><stop offset=".6" stop-color="#eef5f7"/><stop offset="1" stop-color="#dbe8ec"/>
</linearGradient>
<radialGradient id="v" cx=".55" cy=".35" r=".85">
<stop offset=".5" stop-color="#021a33" stop-opacity="0"/><stop offset="1" stop-color="#021a33" stop-opacity=".55"/>
</radialGradient>
<filter id="f" x="-.2" y="-.2" width="1.4" height="1.4"><feGaussianBlur stdDeviation="5"/></filter>
<filter id="c" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".011 .045" numOctaves="2" seed="5"/>
<feColorMatrix values="0 0 0 0 .92  0 0 0 0 .99  0 0 0 0 1  0 0 0 3 -1.45"/></filter>
<linearGradient id="cm" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<mask id="cf"><rect width="720" height="190" fill="url(#cm)"/></mask>
<filter id="g" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="1" seed="9"/>
<feColorMatrix values="0 0 0 0 .5  0 0 0 0 .6  0 0 0 0 .7  0 0 0 .9 -.4"/></filter>
<filter id="n"><feGaussianBlur stdDeviation=".55"/></filter>
<filter id="m"><feGaussianBlur stdDeviation=".9"/></filter>
<g id="k">${WHALE}</g>
</defs>
<rect width="720" height="450" fill="url(#w)"/>
<rect width="720" height="450" fill="url(#s)"/>
<g fill="#e9fbff" opacity=".22">${ripples}</g>
<rect width="720" height="190" filter="url(#c)" mask="url(#cf)" opacity=".5"/>
<g fill="url(#r)" filter="url(#f)">${rays}</g>
<use href="#k" transform="translate(604 392) rotate(4) scale(.2)" opacity=".38" filter="url(#f)"/>
<use href="#k" transform="translate(584 262) rotate(-8) scale(.32)" opacity=".82" filter="url(#m)"/>
<use href="#k" transform="translate(286 74) rotate(-3) scale(.82)" opacity=".95" filter="url(#n)"/>
<g fill="#dff6ff">${snow}</g>
<path d="M600 -2L640 -2L470 452L380 452Z" fill="url(#r)" opacity=".35" filter="url(#f)"/>
<rect width="720" height="450" fill="url(#v)"/>
<rect width="720" height="450" filter="url(#g)" opacity=".14"/>
</svg>`)
}

const PHOTO = buildPhoto()

/** Boulders for the shore picture: a row at the water line, a tide pool, and bigger ones in front.
    Each is a lumpy outline smoothed through the midpoints of its corners. */
function rocks() {
  const boulder = (cx: number, cy: number, rx: number, ry: number, seed: number) => {
    const pts: Array<[number, number]> = []
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + rnd(seed + i) * 0.3
      const k = 0.78 + rnd(seed + i + 20) * 0.34
      pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k * (Math.sin(a) > 0 ? 1.3 : 1)])
    }
    const mid = (i: number) => {
      const [x0, y0] = pts[i % 9]
      const [x1, y1] = pts[(i + 1) % 9]
      return `${f1((x0 + x1) / 2)} ${f1((y0 + y1) / 2)}`
    }
    let d = `M${mid(0)}`
    for (let i = 1; i <= 9; i++) d += `Q${f1(pts[i % 9][0])} ${f1(pts[i % 9][1])} ${mid(i)}`
    return `${d}Z`
  }
  let back = ''
  for (let i = 0, x = -6; x < 270; i++) {
    const r = 14 + rnd(i + 70) * 14
    back += boulder(x + r, 104 + rnd(i + 90) * 4, r, 8 + rnd(i + 110) * 4, i * 13)
    x += r * 1.6
  }
  const front = [boulder(18, 140, 40, 18, 400), boulder(176, 142, 44, 20, 430), boulder(236, 128, 34, 16, 460), boulder(120, 150, 30, 12, 490)].join('')
  return `<g filter="url(#rk)"><path d="M0 108H262V146H0Z" fill="#4a3e33"/><path d="${back}" fill="url(#t)"/></g>
<path d="M60 122C74 116 120 115 140 120C146 127 114 131 96 131C78 131 52 128 60 122Z" fill="#9cc0d3"/>
<path d="M70 122C86 119 112 119 130 121" stroke="#e8f2f5" stroke-width="1.6" fill="none" opacity=".8"/>
<path d="${front}" fill="url(#t)" filter="url(#rk)"/>
<path d="M190 116a3.4 2.6 0 1 0 .1 0M199 119a2.6 2 0 1 0 .1 0M28 126a3 2.2 0 1 0 .1 0" fill="#c45a3c"/>
</svg>`
}

/** The picture on the Marine Ecology card: a rocky shore at low tide, with fractal noise for the
    texture of the rocks and the chop on the water. */
const SHORE = uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 262 146" preserveAspectRatio="none">
<defs>
<linearGradient id="a" x2="0" y2="1"><stop offset="0" stop-color="#9fc6e2"/><stop offset="1" stop-color="#e9f1f0"/></linearGradient>
<linearGradient id="o" x2="0" y2="1"><stop offset="0" stop-color="#2a6489"/><stop offset=".6" stop-color="#3f849c"/><stop offset="1" stop-color="#7fb2b0"/></linearGradient>
<linearGradient id="t" x2="0" y2="1"><stop offset="0" stop-color="#b3a183"/><stop offset=".3" stop-color="#7a6a55"/><stop offset="1" stop-color="#2e261f"/></linearGradient>
<filter id="rk" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".11" numOctaves="4" seed="7"/>
<feColorMatrix values="0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  1.6 0 0 0 -.3"/><feBlend in2="SourceGraphic" mode="multiply"/><feComposite in2="SourceGraphic" operator="in"/></filter>
<filter id="wv" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".008 .16" numOctaves="3" seed="4"/>
<feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 2.4 -1.25"/><feComposite in2="SourceGraphic" operator="in"/></filter>
<filter id="hl" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="3" seed="2"/>
<feColorMatrix values="0 0 0 0 .2  0 0 0 0 .3  0 0 0 0 .22  1.4 0 0 0 -.2"/><feComposite in2="SourceGraphic" operator="in"/></filter>
</defs>
<rect width="262" height="146" fill="url(#a)"/>
<path d="M0 44C22 34 50 26 84 32C100 35 112 40 124 44H0Z" fill="#53665c"/>
<path d="M0 44C22 34 50 26 84 32C100 35 112 40 124 44H0Z" filter="url(#hl)"/>
<path d="M160 44C196 38 232 37 262 39V45H160Z" fill="#8597a0"/>
<rect y="43" width="262" height="60" fill="url(#o)"/>
<rect y="43" width="262" height="60" filter="url(#wv)" opacity=".55"/>
<path d="M0 100C14 95 30 96 44 92C60 96 76 90 96 94C118 98 136 92 160 97C182 92 206 96 226 93C242 95 254 92 262 94V104H0Z" fill="#eef5f2" opacity=".85"/>
${rocks()}
`)

/* ---- icons, drawn in the line style of Instructure UI's icons ---- */

const ICONS = {
  announce:
    'M3.1 6.4h8.7v8.2H3.1a1.5 1.5 0 0 1-1.5-1.5V7.9a1.5 1.5 0 0 1 1.5-1.5zM11.8 6.4l8.6-4.8v19l-8.6-6M20.4 7.4a3.3 3.3 0 0 1 0 6.6M5.8 14.6v7.6h4.4c-.7-2.2-.6-4.4.8-6',
  assign: 'M15 8.2V1.8H3.2v20.4H15v-2M6 4.8h6v3.8H6zM6 12h6.4M6 15.2h4M12.6 20.6l.6-3.6 7-7 2.6 2.6-7 7zM18.6 11.6l2.6 2.6',
  discuss: 'M1.6 7.6h13v10.6H7.8l-4 4v-4H1.6zM9.4 7.6v-6h13v11.2h-2v3.8l-3.8-3.8h-2M4.6 11.2h7M4.6 14.4h5',
  files: 'M1.6 3.6h7l2.4 2.8h11.4v14H1.6z',
} as const

/** Instructure UI's "more": three dots in a column. */
const MORE = 'M12 1.4a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2zM12 9.9a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2zM12 18.4a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2z'

const COURSES = [
  { k: 'reef', color: '#1770AB', title: 'Marine Ecology', code: 'BIO 214-02 FA26', term: 'Fall 2026', news: 2, pic: SHORE },
  { k: 'calc', color: '#D97900', title: 'Calculus II', code: 'MATH 221-03 FA26', term: 'Fall 2026', news: 1 },
]

export default function CanvasWhales({ after }: { after: boolean }) {
  return (
    <div className={`xm ${c} ${after ? 'on' : ''}`}>
      {after && <div className={`${c}-photo`} style={{ backgroundImage: PHOTO }} />}

      <div className={`${c}-mhead`}>
        <svg className={`${c}-burger`} width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <path d="M0 3.5h18M0 9h18M0 14.5h18" />
        </svg>
        <i className={`${c}-dot`} />
        <span className={`${c}-mtitle`}>Dashboard</span>
      </div>

      <div className={`${c}-dhead`}>
        <svg className={`${c}-opts`} width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <path d={MORE} />
        </svg>
      </div>

      {COURSES.map((k) => (
        <div key={k.k} className={`${c}-card ${c}-${k.k}`} style={{ '--cc': k.color } as CSSProperties}>
          <div className={`${c}-hero ${k.pic ? `${c}-img` : ''}`} style={k.pic ? { backgroundImage: k.pic } : undefined}>
            <svg className={`${c}-kebab`} width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
              <path d={MORE} />
            </svg>
          </div>
          <b className={`${c}-title`}>{k.title}</b>
          <span className={`${c}-code`}>{k.code}</span>
          <span className={`${c}-term`}>{k.term}</span>
          <div className={`${c}-acts`}>
            {(['assign', 'announce', 'discuss', 'files'] as const).map((a) => (
              <span key={a}>
                <svg className={`${c}-ic`} width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
                  <path d={ICONS[a]} />
                </svg>
                {a === 'announce' && k.news > 0 && <b className={`${c}-badge`}>{k.news}</b>}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
