// Example mock: a Windows app changed while it runs, Calculator in Windows 11's dark theme. At this
// width the app puts its history beside the keys, as here. After, a script recolors every key through
// the app's own XAML tree, a hue further along for each step across and down. Nothing else changes.

import type { ExampleMeta } from '../types'
import './calculator-rainbow.css'

export const meta: ExampleMeta = {
  id: 'calculator-rainbow',
  order: 6,
  site: 'Calculator',
  ask: 'make my calculator rainbow',
}

const P = 'xm-calculator-rainbow-'

const KEYS = [
  ['%', 'CE', 'C', '⌫'],
  ['1/x', 'x²', '√x', '÷'],
  ['7', '8', '9', '×'],
  ['4', '5', '6', '−'],
  ['1', '2', '3', '+'],
  ['+/−', '0', '.', '='],
]

const HISTORY = [
  ['12 × 365 =', '4,380'],
  ['84 ÷ 7 =', '12'],
  ['19.99 × 3 =', '59.97'],
]

const isDigit = (key: string) => /^[0-9.]$/.test(key) || key === '+/−'

export default function CalculatorRainbow({ after }: { after: boolean }) {
  return (
    <div className={`xm xm-calculator-rainbow ${after ? 'on' : ''}`}>
      <div className={`${P}left`}>
        <div className={`${P}mode`}>
          <i className={`${P}menu`} />
          Standard
        </div>
        <div className={`${P}sum`}>
          <small>12 × 365 =</small>
          <b>4,380</b>
        </div>
        <div className={`${P}memory`}>
          <span className={`${P}off`}>MC</span>
          <span className={`${P}off`}>MR</span>
          <span>M+</span>
          <span>M−</span>
          <span>MS</span>
        </div>
        <div className={`${P}keys`}>
          {KEYS.flatMap((row, y) =>
            row.map((key, x) => (
              <span
                key={key}
                className={`${P}key ${isDigit(key) ? `${P}digit` : ''} ${key === '=' ? `${P}equals` : ''}`}
                style={after ? { background: `linear-gradient(135deg, hsl(${330 + (x + y) * 38} 78% 40%), hsl(${358 + (x + y) * 38} 76% 36%))` } : undefined}
              >
                {key === '⌫' ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M8.5 5H20a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 20 19H8.5L2.5 12zM11.5 9l6 6M17.5 9l-6 6" />
                  </svg>
                ) : (
                  key
                )}
              </span>
            )),
          )}
        </div>
      </div>
      <div className={`${P}right`}>
        <div className={`${P}tabs`}>
          <b>History</b>
          <span>Memory</span>
        </div>
        {HISTORY.map(([sum, total]) => (
          <div key={sum} className={`${P}past`}>
            <small>{sum}</small>
            <b>{total}</b>
          </div>
        ))}
      </div>
    </div>
  )
}
