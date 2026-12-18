// Example mock: Doodle Shooter (doodleshooter.vercel.app), a browser shooter drawn in blue ballpoint on ruled
// notebook paper, in a 720px window a few seconds into the first wave, standing still: the dome's beams, the crane,
// the hatched city, a red stick-figure enemy, the held rifle, and the handwritten HUD (score, wave, enemies left, the
// hatched HP bar, the magazine with its grenades and tally marks, the weapon list). Before, the game's own crosshair
// is four thin red ticks that get lost in the hatching; after, a bright green crosshair and an FPS counter at the top.
// The scene and the HUD's drawn parts are one picture in the CSS; only the HUD's words are elements.

import type { ExampleMeta } from '../types'
import './doodle-shooter.css'

export const meta: ExampleMeta = {
  id: 'doodle-shooter',
  order: 11,
  site: 'doodleshooter.vercel.app',
  ask: 'give me a custom crosshair and an fps counter',
  what: 'A bright green crosshair you can see on any wall, and an FPS counter at the top.',
  kind: ['CSS', 'JS'],
}

const c = 'xm-doodle-shooter'

/** The HUD's words: class suffix and text. Where each sits, its size and lean are in the CSS. */
const WORDS: Array<[cls: string, text: string]> = [
  ['score', 'SCORE'],
  ['score-n', '0'],
  ['wave', 'WAVE'],
  ['wave-n', '1'],
  ['left-n', '7'],
  ['left', 'enemies left'],
  ['hp', 'HP'],
  ['hp-n', '120'],
  ['mag', '35'],
  ['reserve', '/175'],
  ['n1', '1'],
  ['w1', 'RIFLE'],
  ['a1', '35/175'],
  ['n2', '2'],
  ['w2', 'SHOTGUN'],
  ['a2', '6/36'],
  ['n3', '3'],
  ['w3', 'SNIPER'],
  ['a3', '5/25'],
  ['n4', '4'],
  ['w4', 'KATANA'],
  ['a4', '∞'],
  ['weapon', 'RIFLE'],
  ['hint', 'auto · put the red dot on them'],
]

export default function DoodleShooter({ after }: { after: boolean }) {
  return (
    <div className={`xm ${c} ${after ? 'on' : ''}`}>
      {WORDS.map(([cls, text]) => (
        <span key={cls} className={`${c}-${cls}`}>
          {text}
        </span>
      ))}

      {after ? (
        <>
          <svg className={`${c}-cross`} viewBox="0 0 80 80" aria-hidden="true">
            <path d="M40 4V26M40 54V76M4 40H26M54 40H76M40 37.5V42.5M37.5 40H42.5" />
            <circle cx="40" cy="40" r="20" />
          </svg>
          <div className={`${c}-fps`}>
            <b>144</b> FPS
            <span>6.9 ms</span>
            <svg viewBox="0 0 96 20" aria-hidden="true">
              <path d="M0 13L6 12L12 14L18 11L24 13L30 12L36 6L42 12L48 13L54 11L60 12L66 14L72 12L78 13L84 9L90 12L96 12" />
            </svg>
          </div>
        </>
      ) : (
        <i className={`${c}-ticks`} />
      )}
    </div>
  )
}
