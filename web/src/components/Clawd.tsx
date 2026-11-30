// One bee from the crew sheets (public/crew: original BeeDazzle art, made by scripts/bees/), looping one
// animation with CSS steps. Small status moments only: the landing scene has its own engine.
// Under reduced motion it holds the first frame.

export type ClawdSheet = 'captain' | 'flag' | 'bow' | 'headphones' | 'lookout'
export type ClawdAnim = 'idle' | 'look' | 'wave' | 'cheer'

const ROW: Record<ClawdAnim, number> = { idle: 0, look: 2, wave: 3, cheer: 5 }

export function Clawd({ sheet, anim = 'idle', size = 48, className = '' }: { sheet: ClawdSheet; anim?: ClawdAnim; size?: number; className?: string }) {
  return (
    <span
      className={`clawd clawd-${anim} ${className}`}
      aria-hidden="true"
      style={{
        ['--s' as string]: `${size}px`,
        ['--row' as string]: ROW[anim],
        backgroundImage: `url(/crew/${sheet}.webp)`,
      }}
    />
  )
}
