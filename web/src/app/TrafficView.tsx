import { useState } from 'react'
import { api, ApiError, type TrafficPeriod, type TrafficReport } from '../api'
import { Empty } from '../components/Empty'
import { Icon } from '../components/Icon'
import { Loadable } from '../components/Loader'
import { usePoll } from '../lib/usePoll'
import { DashboardNotFound } from './DashboardNotFound'
import { ViewHeader } from './ViewHeader'
import { useShell } from './context'
import '../styles/app/traffic.css'

const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short', day: 'numeric' })
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' })
const num = (n: number) => n.toLocaleString('en-GB')
const pct = (n: number, total: number) => total ? ((100 * n) / total).toFixed(1) + '%' : '—'
const platforms = { macos: 'macOS', windows: 'Windows', linux: 'Linux', extension: 'Chrome extension' }
type Days = keyof TrafficReport['windows']

function downloadCSV(period: TrafficPeriod, days: Days, until: number) {
  const data = [
    'Period start (UTC),Period end (UTC),Visits,Unique visitors,Downloads,Unique downloaders',
    ...period.series.map((b, i, a) => [
      new Date(Math.max(b.at, period.from)).toISOString(), new Date(a[i + 1]?.at ?? until).toISOString(),
      b.visits, b.visitors, b.downloads, b.downloaders,
    ].join(',')),
  ]
  const url = URL.createObjectURL(new Blob([data.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'beedazzle-' + new Date(until).toISOString().slice(0, 10) + '-' + days + 'd.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Trend({ series, hourly }: { series: TrafficPeriod['series']; hourly: boolean }) {
  const [picked, setPicked] = useState<number>()
  const peak = Math.max(2, ...series.map(b => Math.max(b.visitors, b.downloaders)))
  const step = 10 ** Math.max(0, Math.floor(Math.log10(peak)) - 1)
  const max = Math.ceil(peak / (2 * step)) * step * 2
  const active = series.find(b => b.at === picked) ?? series[series.length - 1]
  const label = (at: number) => hourly ? time.format(at) : date.format(at)
  const every = Math.ceil(series.length / 6)

  return (
    <section className="traffic-trend" aria-label="Traffic trend">
      <div className="traffic-caption">
        <h2>{hourly ? 'Hourly' : 'Daily'} activity</h2>
        <div className="traffic-key" aria-live="polite">
          <span>{label(active.at)}</span>
          <span><i />Visitors <b>{num(active.visitors)}</b></span>
          <span><i />Downloaders <b>{num(active.downloaders)}</b></span>
        </div>
      </div>
      <div className="traffic-plot">
        <div className="traffic-y" aria-hidden="true">
          <span>{num(max)}</span><span>{num(max / 2)}</span><span>0</span>
        </div>
        <div className="traffic-bars">
          {series.map((b, i) => (
            <button key={b.at} className={'traffic-bar' + (active.at === b.at ? ' selected' : '')}
              aria-label={label(b.at) + ', unique visitors ' + b.visitors + ', unique downloaders ' + b.downloaders}
              onMouseEnter={() => setPicked(b.at)} onFocus={() => setPicked(b.at)} onClick={() => setPicked(b.at)}>
              <span style={{ height: (b.visitors / max) * 100 + '%', minHeight: b.visitors ? 2 : 0 }} />
              <span style={{ height: (b.downloaders / max) * 100 + '%', minHeight: b.downloaders ? 2 : 0 }} />
              {i % every === 0 && <small>{label(b.at)}</small>}
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

export function TrafficView() {
  const { me } = useShell()
  const allowed = Boolean(me.can_read_traffic)
  const { data, error, reload } = usePoll(api.traffic, [], 60_000, allowed)
  const [days, setDays] = useState<Days>(7)
  const period = data?.windows[days]
  if (!allowed || (error instanceof ApiError && [401, 404].includes(error.status))) return <DashboardNotFound />

  return (
    <div className="view">
      <ViewHeader title="Site traffic">
        {data && period && (
          <button className="btn btn-sm" onClick={() => downloadCSV(period, days, data.generatedAt)}>
            <Icon name="download" /> Export CSV
          </button>
        )}
      </ViewHeader>
      <Loadable ready={Boolean(data || error)} label="Loading traffic">
        {!data || !period ? (
          <Empty title="Report unavailable" hint={error?.message}
            action={<button className="btn btn-sm" onClick={() => void reload()}>Try again</button>} />
        ) : (
          <div className="traffic">
            <div className="traffic-toolbar">
              <div role="group" aria-label="Date range" className="traffic-period">
                {([1, 7, 30] as const).map(d => (
                  <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{d === 1 ? 'Today' : d + ' days'}</button>
                ))}
              </div>
              <span>From {date.format(period.from)}, {time.format(period.from)} · Updated {date.format(data.generatedAt)}, {time.format(data.generatedAt)} UTC</span>
            </div>
            {(error || Date.now() - data.generatedAt > 15 * 60_000) && (
              <p className="traffic-warning" role="status">Updates are delayed. Showing the last available report.</p>
            )}
            <dl className="traffic-totals">
              <div><dt>Unique visitors</dt><dd>{num(period.visitors)}</dd></div>
              <div><dt>Visits</dt><dd>{num(period.visits)}</dd></div>
              <div><dt>Unique downloaders</dt><dd>{num(period.downloaders)}</dd></div>
              <div><dt>Conversion</dt><dd>{pct(period.converted, period.visitors)}</dd></div>
            </dl>
            {period.visitors || period.downloaders
              ? <Trend key={days} series={period.series} hourly={days === 1} />
              : <Empty title="No visits or downloads in this period." hint="The report refreshes every five minutes." />}
            <div className="traffic-breakdown">
              <section>
                <h2>Downloads by platform</h2>
                <table>
                  <thead><tr><th>Platform</th><th>Unique</th><th>Total</th></tr></thead>
                  <tbody>{period.platforms.map(p => (
                    <tr key={p.name}><th scope="row">{platforms[p.name]}</th><td>{num(p.downloaders)}</td><td>{num(p.downloads)}</td></tr>
                  ))}</tbody>
                  <tfoot><tr><th scope="row">All platforms</th><td>{num(period.downloaders)}</td><td>{num(period.downloads)}</td></tr></tfoot>
                </table>
              </section>
              <section>
                <h2>Where visitors came from</h2>
                {period.sources.length ? (
                  <table>
                    <thead><tr><th>First source</th><th>Visitors</th><th>Downloaded</th></tr></thead>
                    <tbody>{period.sources.map(s => (
                      <tr key={s.name}><th scope="row">{s.name}</th><td>{num(s.visitors)}</td><td>{num(s.converted)}</td></tr>
                    ))}</tbody>
                    <tfoot><tr><th scope="row">All sources</th><td>{num(period.visitors)}</td><td>{num(period.converted)}</td></tr></tfoot>
                  </table>
                ) : <p>No public page visits in this period.</p>}
              </section>
            </div>
            <details className="traffic-notes">
              <summary>How these numbers are counted</summary>
              <p>Visits start with a public page load after 30 minutes of inactivity or at the start of the selected period. The report excludes known bots, dashboard pages and release checks. In-page navigation can be invisible to the server.</p>
              <p>Unique counts estimate clients by IP address and browser or installer. Network changes can split one person, and shared networks can merge people. Each client counts once per period, even across multiple days or platforms.</p>
              <p>Downloads count full archives sent by the server, including matching terminal installs. A transfer can’t confirm installation. Conversion is the share of visitors who later downloaded with the same client during this period. Direct downloads can appear without a preceding visit.</p>
              <p>The chart and CSV count unique clients within each time interval. Summing those counts can exceed the period total. The report refreshes every five minutes and covers the available server logs, up to 30 UTC days.</p>
            </details>
          </div>
        )}
      </Loadable>
    </div>
  )
}
