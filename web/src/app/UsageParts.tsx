import type { ReactNode } from 'react'
import type { AiChat, AiRequest, CreditKind } from '../api'
import { Ago } from '../components/Ago'
import { Icon } from '../components/Icon'

// What the Usage page (UsageView) and an opened chat (UsageChatView) share: amounts, the section
// frame and the table of requests.

export const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const countFmt = new Intl.NumberFormat()
export const tokenFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })

/** What a request, a day, a model or a chat cost: "$0.03", or the fraction of a cent most requests cost ("0.4¢"). */
export function cost(n: number): string {
  if (n <= 0) return '$0.00'
  if (n >= 0.01) return usdFmt.format(n)
  return n < 0.001 ? '<0.1¢' : `${(n * 100).toFixed(1)}¢`
}

export const plural = (n: number, word: string) => `${countFmt.format(n)} ${word}${n === 1 ? '' : 's'}`

/** How a request, or a whole chat, was paid for. */
export const VIA: Record<AiChat['via'], string> = { credits: 'Credits', own_key: 'Your key', both: 'Credits and your key' }

const CREDITS: Record<CreditKind, string> = { free: 'Free', monthly: 'Monthly', prepaid: 'Prepaid' }

/** Which credits paid a request ("Free credits", "Monthly + prepaid credits"), or how, from servers before plans. */
export function paidWith(r: AiRequest): string {
  if (r.via !== 'credits' || !r.paid_by?.length) return VIA[r.via]
  const [first, ...rest] = r.paid_by.map((k) => CREDITS[k])
  return `${[first, ...rest.map((x) => x.toLowerCase())].join(' + ')} credits`
}

export function Section({
  id,
  anchor,
  title,
  lede,
  action,
  className,
  children,
}: {
  id: string
  anchor?: string
  title: ReactNode
  lede?: ReactNode
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section id={anchor} aria-labelledby={id} className={`sec ${className ?? ''}`}>
      <div className="sec-head">
        <div className="section-head">
          <h2 id={id} className="section-title">
            {title}
          </h2>
          {lede ? <p className="section-lede">{lede}</p> : null}
        </div>
        {action ? <div className="sec-action">{action}</div> : null}
      </div>
      {children}
    </section>
  )
}

/**
 * Requests, one row each: when, the model (and `sub`, a line under it), how it was paid for, tokens,
 * cost and whether it worked. `when` replaces the relative time.
 */
export function RequestsTable({ requests, when, sub }: { requests: AiRequest[]; when?: (r: AiRequest) => ReactNode; sub?: (r: AiRequest) => ReactNode }) {
  return (
    <table className="settings-table usage-table recent-table">
      <thead>
        <tr>
          <th scope="col" className="c-when">
            When
          </th>
          <th scope="col">Model</th>
          <th scope="col" className="c-via hide-sm">
            Paid with
          </th>
          <th scope="col" className="c-num c-tokens hide-sm">
            Tokens in / out
          </th>
          <th scope="col" className="c-num">
            Cost
          </th>
          <th scope="col" className="c-status">
            <span className="visually-hidden">Result</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {requests.map((r) => (
          <tr key={r.id} className={r.ok ? undefined : 'failed'}>
            <td className="c-when">{when ? when(r) : <Ago ts={r.at} />}</td>
            <td>
              <span className="cell-text">{r.label || r.model}</span>
              {r.ok ? null : <span className="cell-sub usage-error">{r.error ?? 'The request failed.'}</span>}
              {sub?.(r)}
              <span className="cell-sub show-sm">
                {paidWith(r)} · {tokenFmt.format(r.input_tokens)} in / {tokenFmt.format(r.output_tokens)} out
              </span>
            </td>
            <td className="c-via hide-sm">{paidWith(r)}</td>
            <td className="c-num c-tokens hide-sm">
              {tokenFmt.format(r.input_tokens)} / {tokenFmt.format(r.output_tokens)}
            </td>
            <td className="c-num">{cost(r.usd)}</td>
            <td className="c-status">
              {r.ok ? (
                <>
                  <Icon name="check" size={14} />
                  <span className="visually-hidden">Done</span>
                </>
              ) : (
                <span className="tag tag-danger">Failed</span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
