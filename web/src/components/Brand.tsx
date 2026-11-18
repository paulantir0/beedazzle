// The TamperAgent mark: a browser window whose bottom-right corner is open, with a pencil editing it.
// Two colors: the frame takes currentColor, the pencil the accent. public/brand/mark.svg is the same drawing.

export const MARK_FRAME = 'M27 12.5V8a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v14a3 3 0 0 0 3 3h7.5M3 10.5h24'
export const MARK_PENCIL = 'M16 26l4.6-1.77 6.71-6.72-2.82-2.82-6.72 6.72z'

export function Mark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <path d={MARK_FRAME} fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" />
      <path d={MARK_PENCIL} fill="var(--color-brand-action)" />
    </svg>
  )
}

/** Mark + "tamperagent" set in TA Mono 600. */
export function Wordmark({ className, size = 24 }: { className?: string; size?: number }) {
  return (
    <span className={`brand ${className ?? ''}`}>
      <Mark size={size} className="brand-mark" />
      <span className="brand-text">tamperagent</span>
    </span>
  )
}
