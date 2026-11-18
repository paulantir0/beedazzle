// The landing sketch: one page outline twice. "before" is cluttered; in "after" a pencil strikes the
// sidebar, the text column widens and a dark-mode toggle appears, on a calm 10s loop.
// Pure SVG + CSS (landing.css, .ba-*). Under reduced motion the after state is drawn, still.

const W = 260 // window width
const LINES_BEFORE = [148, 140, 150, 132, 96, 0, 146, 152, 138, 84]
const LINES_AFTER = [228, 216, 234, 206, 150, 0, 224, 236, 214, 132]

function Frame({ x, label, domain }: { x: number; label: string; domain: string }) {
  return (
    <>
      <text className="ba-label" x={x} y={11}>
        {label}
      </text>
      <rect className="ba-frame" x={x + 0.5} y={22.5} width={W - 1} height={209} rx={6} />
      <line className="ba-frame" x1={x + 0.5} x2={x + W - 0.5} y1={44.5} y2={44.5} />
      <rect className="ba-fill" x={x + 12} y={29} width={112} height={9} rx={4.5} />
      <text className="ba-url" x={x + 19} y={36}>
        {domain}
      </text>
      <rect className="ba-fill" x={x + 12} y={54} width={W - 24} height={10} rx={2} />
    </>
  )
}

function Sidebar({ x, className = '' }: { x: number; className?: string }) {
  const sx = x + 176
  return (
    <g className={className}>
      <rect className="ba-box" x={sx} y={76} width={72} height={48} rx={3} />
      <path className="ba-cross" d={`M${sx} 76l72 48M${sx + 72} 76l-72 48`} />
      <rect className="ba-box" x={sx} y={132} width={72} height={30} rx={3} />
      <rect className="ba-box" x={sx} y={170} width={72} height={30} rx={3} />
      <rect className="ba-fill" x={sx} y={208} width={50} height={6} rx={3} />
    </g>
  )
}

function lineY(i: number) {
  return 94 + i * 11 + (i > 5 ? 4 : 0)
}

export function BeforeAfter() {
  const ax = 300
  return (
    <svg className="ba" viewBox="0 0 560 236" role="img" aria-labelledby="ba-title">
      <title id="ba-title">A web page before and after a mod: the sidebar is gone, the text is wider, and a dark mode toggle is added.</title>

      {/* before */}
      <Frame x={0} label="before" domain="news.example.com" />
      <rect className="ba-head" x={12} y={76} width={110} height={7} rx={2} />
      {LINES_BEFORE.map((w, i) => (w ? <rect key={i} className="ba-line" x={12} y={lineY(i)} width={w} height={4} rx={2} /> : null))}
      <Sidebar x={0} />

      <text className="ba-arrow" x={280} y={132} textAnchor="middle">
        →
      </text>

      {/* after */}
      <Frame x={ax} label="after" domain="news.example.com" />
      <g className="ba-after">
        <rect className="ba-head ba-grow" x={ax + 12} y={75} width={150} height={9} rx={2} style={{ ['--from' as string]: 110 / 150 }} />
        {LINES_AFTER.map((w, i) =>
          w ? <rect key={i} className="ba-line ba-grow" x={ax + 12} y={lineY(i)} width={w} height={5} rx={2.5} style={{ ['--from' as string]: LINES_BEFORE[i] / w }} /> : null,
        )}
        <Sidebar x={ax} className="ba-gone" />
        <path className="ba-strike" d={`M${ax + 252} 80L${ax + 172} 206`} pathLength={1} />
        <g className="ba-toggle">
          <rect x={ax + W - 36} y={55.5} width={18} height={8} rx={4} />
          <circle cx={ax + W - 22} cy={59.5} r={2.5} />
        </g>
        <path className="ba-pencil" d="M0 0l9.2-3.54 13.42-13.44-5.64-5.64-13.44 13.44z" />
      </g>
    </svg>
  )
}
