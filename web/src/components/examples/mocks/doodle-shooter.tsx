// Example mock: Doodle Shooter (doodleshooter.vercel.app), a browser shooter drawn in blue ballpoint
// on ruled notebook paper, mid-wave in a 720px window, measured on the real game: the hatched city
// under its dome, red stick-figure enemies, the held rifle, and the handwritten HUD (score, wave,
// enemies left, the hatched HP bar, the magazine with its grenades and tally marks, the weapon list).
// Before, the game's own crosshair is four thin red ticks that get lost in the hatching; after, a
// bright green crosshair and an FPS counter at the top. The scene is one picture in the CSS; the
// numbers are invented.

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

/** The weapon list, written a little crooked, as in the game: number, name, ammo, left and top. */
const SLOTS: Array<[n: number, name: string, ammo: string, left: number, top: number]> = [
  [1, 'RIFLE', '23/140', 548, 223],
  [2, 'SHOTGUN', '6/36', 534, 259],
  [3, 'SNIPER', '5/25', 552, 288],
  [4, 'KATANA', '∞', 546, 317],
]

export default function DoodleShooter({ after }: { after: boolean }) {
  return (
    <div className={`xm ${c} ${after ? 'on' : ''}`}>
      <div className={`${c}-score`}>
        SCORE <b>1250</b>
      </div>
      <div className={`${c}-wave`}>
        WAVE <b>3</b>
      </div>
      <div className={`${c}-left`}>
        <b>5</b> enemies left
      </div>

      <div className={`${c}-hp`}>
        HP
        <i className={`${c}-bar`}>
          <i />
        </i>
        84
      </div>
      <div className={`${c}-ammo`}>
        <b>23</b>
        <span>/140</span>
        <i className={`${c}-nade`} />
        <i className={`${c}-nade`} />
        <i className={`${c}-nade`} />
        <i className={`${c}-nade ${c}-used`} />
      </div>
      <i className={`${c}-tally`} />

      {SLOTS.map(([n, name, ammo, left, top]) => (
        <div key={n} className={`${c}-slot ${n === 1 ? `${c}-on` : ''}`} style={{ left, top, width: 692 - left }}>
          <i>{n}</i>
          {name}
          <span>{ammo}</span>
        </div>
      ))}
      <div className={`${c}-weapon`}>RIFLE</div>
      <div className={`${c}-hint`}>auto · hold to spray</div>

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
