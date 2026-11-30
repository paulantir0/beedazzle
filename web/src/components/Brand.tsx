// The TamperAgent mark: a white wrench crossed with a paintbrush, cut out of a purple tile like a stencil. It keeps
// its own colors in both themes. Every shape is stroked in the tile color, which makes the gaps between the parts
// and where the brush passes over the wrench; the tools only overlap at their handles, so neither head is cut.
// One drawing, two cuts: the detailed one (paint drip, hanging hole, three bristle points) from 40px up, and a
// plainer one with wider gaps below that. public/brand/mark.svg and favicon.svg are the same two cuts;
// extension/icons/ holds copies, and scripts/render-icons.sh makes the extension's PNGs from them.

// Both tools are drawn upright around x=16, then turned 45 degrees each way.
const WRENCH =
  'M13.5 2.49V8.4h5V2.49A6.6 6.6 0 0 1 19.2 14.37V27.6a3.2 3.2 0 0 1-6.4 0V14.37A6.6 6.6 0 0 1 13.5 2.49z'
const HANDLE = 'M13.6 14.6h4.8l.8 12.6a3.2 3.2 0 0 1-6.4 0z'
const BRISTLES = 'M10.2 10.8L9.6 3.2l2.2-1.5 2.1 1.5L16 1.7l2.1 1.5 2.1-1.5 2.2 1.5-.6 7.6z'
const BRISTLES_PLAIN = 'M10.2 10.8L9.6 3.4l3.2-1.9 3.2 1.9 3.2-1.9 3.2 1.9-.6 7.4z'
const DRIP = 'M27.4 16.6c1 1.4 1.5 2 1.5 2.8a1.5 1.5 0 0 1-3 0c0-.8.5-1.4 1.5-2.8z'

export function Mark({ size = 24, className }: { size?: number; className?: string }) {
  const detailed = size >= 40
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="7" fill="var(--color-mark-tile)" />
      <g
        transform={`translate(16 16) scale(${detailed ? 0.88 : 1}) translate(-16 -16)`}
        fill="var(--color-mark-shape)"
        stroke="var(--color-mark-tile)"
        strokeWidth={detailed ? 1.7 : 2.1}
        strokeLinejoin="round"
      >
        <g transform="translate(15.23 19.32) scale(.88) translate(-16 -15.6)">
          <path transform="rotate(-45 16 15.6) translate(0 -4.2)" d={WRENCH} />
          <g transform="rotate(45 16 15.6) translate(0 -4.2)">
            <path d={HANDLE} />
            {detailed && <circle cx="16" cy="26.4" r="1" fill="var(--color-mark-tile)" stroke="none" />}
            <rect x="10.2" y="10.8" width="11.6" height="3.8" />
            <path d={detailed ? BRISTLES : BRISTLES_PLAIN} />
          </g>
        </g>
        {detailed && <path stroke="none" d={DRIP} />}
      </g>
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
