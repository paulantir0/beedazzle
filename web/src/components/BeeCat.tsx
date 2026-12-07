// The bee-cat (Diana's mascot, web/src/assets/beedazzle/bee-cat.png) for small status moments.
// public/brand/cat-bee.png is a 256px copy made by scripts/render-icons.sh. `mood` moves it with CSS
// (styles/app/setup.css); under reduced motion it holds still.

export type BeeCatMood = 'idle' | 'look' | 'wave' | 'cheer'

export function BeeCat({ mood = 'idle', size = 48, className = '' }: { mood?: BeeCatMood; size?: number; className?: string }) {
  return <img className={`bee-cat-mini bee-cat-${mood} ${className}`} src="/brand/cat-bee.png" alt="" aria-hidden="true" width={size} height={size} draggable={false} />
}
