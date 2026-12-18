import type { ReactNode } from 'react'

/** One titled block of a dashboard page (Security's sessions, browsers, IP addresses…). */
export function Section({ id, anchor, title, count, lede, action, children }: { id: string; anchor?: string; title: string; count?: number; lede?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="sec" id={anchor}>
      <div className="sec-head">
        <div className="section-head">
          <h2 id={id} className="section-title">
            {title}
            {count ? <span className="section-count">{count}</span> : null}
          </h2>
          {lede ? <p className="section-lede">{lede}</p> : null}
        </div>
        {action ? <div className="sec-action">{action}</div> : null}
      </div>
      {children}
    </section>
  )
}
