// The BeeDazzle mark: a honey-yellow rounded tile with a black "B". It keeps its own colors in both
// themes. Drawn from public/brand/beedazzle.svg (the original, a 40-unit box with a margin round the
// tile); here the box is cropped to the tile so it fills whatever size it is given. The same drawing
// is in public/brand/mark.svg and favicon.svg, and the PNGs next to them are renders of it.

const B = 'M12 10h9c7 0 9 8 3 10 8 2 6 11-2 11H12zm6 4v5h3c3 0 3-5 0-5zm0 9v5h4c3 0 3-5 0-5z'

export function Mark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="3 3 34 34" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="34" height="34" rx="9" fill="var(--color-mark-tile)" />
      <path d={B} fill="var(--color-mark-shape)" />
    </svg>
  )
}

/** Mark + "BeeDazzle" set in Fraunces. */
export function Wordmark({ className, size = 24 }: { className?: string; size?: number }) {
  return (
    <span className={`brand ${className ?? ''}`}>
      <Mark size={size} className="brand-mark" />
      <span className="brand-text">BeeDazzle</span>
    </span>
  )
}
