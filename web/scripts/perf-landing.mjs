// How much the landing costs the browser, after `npm run build`:
//   node scripts/perf-landing.mjs dist [--slow 4] [--runs 3] [--no-analytics]
// Serves the built site to headless Chrome (1280 x 800, no port, a throwaway profile) and traces, per
// run, in one fresh browser:
//   top     6 s at the top of the page, nothing touched (hero, bee-cats, the first row in view);
//   rows    6 s with both rows in the middle of the screen, drifting and wiping;
//   reveal  both rows dragged across their whole length, so every card comes into view;
//   scroll  wheel scrolling from above the rows to below them and back (with a rAF probe for slow frames);
//   below   4 s at the bottom of the page, with the rows off screen;
//   hidden  4 s with the tab in the background.
// Prints the medians over the runs: renderer main-thread busy time (ms per second), its longest task,
// main-thread frames and rAF callbacks per second, slow frames while scrolling, the animations still
// running, and the bytes the rows cost. --no-analytics leaves PostHog out (its bundle fails to load), to
// see the page's own share. --slow 4 is DevTools' 4x CPU slowdown.

import { gzipSync } from 'node:zlib'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch } from './chrome.mjs'

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : fallback
}
const dist = resolve(argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--')) || 'dist')
const slow = +flag('slow', 1)
const runs = +flag('runs', 3)
// PostHog's bundle: the chunk with session replay (rrweb) in it.
const analytics = argv.includes('--no-analytics') ? readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js') && readFileSync(join(dist, 'assets', f), 'utf8').includes('rrweb')) : []
const ORIGIN = 'https://bd.test'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!existsSync(join(dist, 'index.html'))) throw new Error(`No built site in ${dist}: run npm run build first.`)

async function trace(b, fn, { rafProbe = false } = {}) {
  const events = []
  const off = b.on((m) => {
    if (m.method === 'Tracing.dataCollected') events.push(...m.params.value)
  })
  const complete = new Promise((r) => {
    const stop = b.on((m) => {
      if (m.method === 'Tracing.tracingComplete') {
        stop()
        r()
      }
    })
  })
  await b.send('Tracing.start', { traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'toplevel', 'cc', 'blink'] }, transferMode: 'ReportEvents' })
  // Only while scrolling: a rAF loop of our own that notes slow frames (it would cost frames itself).
  if (rafProbe) await b.eval(`(() => { window.__f = []; let last = performance.now(); const tick = (t) => { window.__f.push(t - last); last = t; if (window.__run) requestAnimationFrame(tick) }; window.__run = true; requestAnimationFrame(tick) })()`)
  const t0 = Date.now()
  await fn()
  const secs = (Date.now() - t0) / 1000
  const frames = rafProbe ? await b.eval(`(() => { window.__run = false; const f = window.__f.slice(1); return { over25: f.filter((d) => d > 25).length, over50: f.filter((d) => d > 50).length, worst: Math.round(Math.max(0, ...f)) } })()`) : null
  await b.send('Tracing.end')
  await complete
  off()
  const threads = {}
  for (const e of events) if (e.ph === 'M' && e.name === 'thread_name') threads[`${e.pid}:${e.tid}`] = e.args.name
  const mains = Object.entries(threads).filter(([, n]) => n === 'CrRendererMain').map(([k]) => k)
  // The page's main thread is the busiest renderer main thread (an extension or spare renderer may exist).
  const busy = (k) => events.filter((e) => e.ph === 'X' && `${e.pid}:${e.tid}` === k && (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask')).reduce((a, e) => a + e.dur, 0)
  const main = mains.sort((a, b2) => busy(b2) - busy(a))[0]
  const on = (e) => `${e.pid}:${e.tid}` === main
  const tasks = events.filter((e) => e.ph === 'X' && on(e) && (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask'))
  const sum = (names) => events.filter((e) => e.ph === 'X' && on(e) && names.includes(e.name)).reduce((a, e) => a + (e.dur || 0), 0) / 1000 / secs
  const count = (names) => events.filter((e) => on(e) && (e.ph === 'X' || e.ph === 'B' || e.ph === 'I' || e.ph === 'i') && names.includes(e.name)).length / secs
  const r = {
    mainMsPerS: tasks.reduce((a, e) => a + e.dur, 0) / 1000 / secs,
    scriptMsPerS: sum(['FunctionCall', 'EvaluateScript', 'TimerFire', 'FireAnimationFrame', 'EventDispatch', 'v8.callFunction', 'FireIdleCallback']),
    styleLayoutMsPerS: sum(['UpdateLayoutTree', 'Layout']),
    paintMsPerS: sum(['Paint', 'PrePaint', 'Layerize', 'UpdateLayer', 'CommitLayers']),
    longestTaskMs: Math.max(0, ...tasks.map((e) => e.dur / 1000)),
    tasksOver50: tasks.filter((e) => e.dur > 50000).length,
    mainFramesPerS: count(['BeginMainThreadFrame', 'ProxyMain::BeginMainFrame', 'ThreadProxy::BeginMainFrame']),
    rafPerS: count(['FireAnimationFrame']),
  }
  if (frames) Object.assign(r, { rafOver25ms: frames.over25, rafOver50ms: frames.over50, worstFrameMs: frames.worst })
  for (const k in r) r[k] = +r[k].toFixed(1)
  return r
}

const running = `(() => {
  const by = {}
  for (const a of document.getAnimations()) {
    if (a.playState !== 'running') continue
    const t = a.effect && a.effect.target
    const where = t && t.closest ? (t.closest('.ex-rows') ? 'rows' : t.closest('.bee-layer') ? 'bees' : 'other') : 'other'
    by[where] = (by[where] || 0) + 1
  }
  return by
})()`

async function drag(b, x, y, dx, ms) {
  const steps = Math.round(ms / 16)
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
  for (let i = 1; i <= steps; i++) {
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + (dx * i) / steps, y, button: 'left', buttons: 1 })
    await sleep(16)
  }
  await sleep(150) // Held still before letting go, so it doesn't fling.
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + dx, y, button: 'left', buttons: 0, clickCount: 1 })
}

async function once() {
  const b = await launch({ width: 1280, height: 800 })
  await b.serve(dist, ORIGIN, { block: (path) => analytics.some((f) => path.endsWith(`/${f}`)) })
  const bytes = new Map()
  await b.send('Network.enable')
  b.on((m) => {
    if (m.method === 'Network.responseReceived') bytes.set(m.params.requestId, { url: m.params.response.url, type: m.params.response.mimeType, size: 0 })
    if (m.method === 'Network.loadingFinished' && bytes.has(m.params.requestId)) bytes.get(m.params.requestId).size = m.params.encodedDataLength
  })
  await b.goto(`${ORIGIN}/`)
  await b.send('Emulation.setCPUThrottlingRate', { rate: slow })
  // Settled: the bee-cats are up and every card in the rows is drawn, then a few quiet seconds.
  for (let i = 0; i < 120; i++) {
    const ready = await b.eval(`document.querySelectorAll('.bee-grab').length > 0 && document.querySelectorAll('.ex').length > 0 && [...document.querySelectorAll('.ex-view')].every((v) => v.firstElementChild)`)
    if (ready) break
    await sleep(250)
  }
  await sleep(3000)
  const out = {}
  out.top = await trace(b, () => sleep(6000))
  out.top.running = await b.eval(running)

  const rowsTop = await b.eval(`document.querySelector('.ex-rows').getBoundingClientRect().top + scrollY`)
  const rowsH = await b.eval(`document.querySelector('.ex-rows').getBoundingClientRect().height`)
  await b.eval(`window.scrollTo({ top: ${rowsTop + rowsH / 2 - 400}, behavior: 'instant' })`)
  await sleep(3000)
  out.rows = await trace(b, () => sleep(6000))
  out.rows.running = await b.eval(running)

  // Every card into view: drag each row by more than one full set.
  const rowBoxes = await b.eval(`[...document.querySelectorAll('.ex-row')].map((r) => { const x = r.getBoundingClientRect(); return [x.top + x.height / 2, r.querySelector('.ex-set').getBoundingClientRect().width] })`)
  out.reveal = await trace(b, async () => {
    await drag(b, 1100, rowBoxes[0][0] - 60, -900, 500)
    for (let i = 0; i < Math.ceil(rowBoxes[0][1] / 900); i++) await drag(b, 1100, rowBoxes[0][0] - 60, -900, 500)
    for (let i = 0; i < Math.ceil(rowBoxes[1][1] / 900); i++) await drag(b, 180, rowBoxes[1][0] - 60, 900, 500)
    await sleep(500)
  })

  await b.eval(`window.scrollTo({ top: ${Math.max(0, rowsTop - 900)}, behavior: 'instant' })`)
  await sleep(1500)
  out.scroll = await trace(b, async () => {
    for (const dy of [-1600, 1600, -1600, 1600]) await b.send('Input.synthesizeScrollGesture', { x: 640, y: 400, yDistance: dy, speed: 1600, gestureSourceType: 'mouse' })
  }, { rafProbe: true })

  await b.eval(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })`)
  await sleep(2000)
  out.below = await trace(b, () => sleep(4000))
  out.below.running = await b.eval(running)

  // The tab in the background: another tab in front of it.
  await b.eval(`window.scrollTo({ top: ${rowsTop + rowsH / 2 - 400}, behavior: 'instant' })`)
  await sleep(1000)
  const other = await b.send('Target.createTarget', { url: 'about:blank', background: false }).catch(() => null)
  await sleep(1500)
  const hidden = await b.eval('document.visibilityState')
  out.hidden = await trace(b, () => sleep(4000))
  out.hidden.visibility = hidden
  out.hidden.running = await b.eval(running)
  if (other) await b.send('Target.closeTarget', { targetId: other.targetId }).catch(() => {})

  out.bytes = [...bytes.values()].filter((r) => r.url.startsWith(ORIGIN))
  await b.close()
  return out
}

function gz(url) {
  const file = join(dist, new URL(url).pathname)
  if (!existsSync(file) || !/\.(js|css|html|svg)$/.test(file)) return null
  return gzipSync(readFileSync(file), { level: 9 }).length
}

const results = []
for (let i = 0; i < runs; i++) results.push(await once())
const median = (xs) => {
  const s = xs.slice().sort((a, c) => a - c)
  return s[Math.floor(s.length / 2)]
}
const summary = { dist, cpuSlowdown: slow, runs, analytics: !analytics.length }
for (const phase of ['top', 'rows', 'reveal', 'scroll', 'below', 'hidden']) {
  summary[phase] = {}
  for (const [k, v] of Object.entries(results[0][phase])) summary[phase][k] = typeof v === 'number' ? median(results.map((r) => r[phase][k])) : v
}
// What the rows cost to download: the examples chunk (JS + CSS, as sent compressed) and the pictures.
const rows = results[0].bytes.filter((r) => /\/assets\/(Rows|Examples)[-.]|\.webp$|examples\//.test(r.url))
summary.bytes = {
  rows: rows.map((r) => ({ file: new URL(r.url).pathname.split('/').pop(), bytes: r.size, gzip: gz(r.url) })),
  rowsTotal: rows.reduce((a, r) => a + (gz(r.url) ?? r.size), 0),
  pageTotal: results[0].bytes.reduce((a, r) => a + (gz(r.url) ?? r.size), 0),
}
console.log(JSON.stringify(summary, null, 1))
