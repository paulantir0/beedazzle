// A small DevTools-protocol driver for headless Chrome, used by render-examples.mjs and
// perf-landing.mjs. Each launch gets a throwaway profile and talks over a pipe (no port), so it never
// touches anyone's own Chrome and several can run at once. CHROME=/path/to/chrome picks the binary.

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'

const CANDIDATES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']

function chromeBinary() {
  if (process.env.CHROME) return process.env.CHROME
  for (const c of CANDIDATES) {
    if (c.startsWith('/')) {
      if (existsSync(c)) return c
      continue
    }
    for (const dir of (process.env.PATH || '').split(':')) if (dir && existsSync(join(dir, c))) return join(dir, c)
  }
  throw new Error('No Chrome found. Set CHROME=/path/to/chrome.')
}

export async function launch({ width = 1280, height = 800, scale = 1 } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'bd-headless-'))
  const args = [
    '--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
    '--remote-debugging-pipe', `--window-size=${width},${height}`, '--mute-audio', '--lang=en-US', 'about:blank',
  ]
  // DevTools over a pipe: fd 3 into Chrome, fd 4 out of it.
  const proc = spawn(chromeBinary(), args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const toChrome = proc.stdio[3]
  const fromChrome = proc.stdio[4]
  let id = 0
  const pending = new Map()
  const listeners = new Set()
  let buf = ''
  fromChrome.on('data', (chunk) => {
    buf += chunk.toString('utf8')
    let i
    while ((i = buf.indexOf('\0')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i))
      buf = buf.slice(i + 1)
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) rej(new Error(`${msg.error.message} ${msg.error.data || ''}`))
        else res(msg.result)
      } else if (msg.method) for (const l of listeners) l(msg)
    }
  })
  const raw = (method, params = {}, sessionId) =>
    new Promise((res, rej) => {
      const n = ++id
      pending.set(n, { res, rej })
      toChrome.write(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0')
    })
  const ver = await raw('Browser.getVersion')
  let targets = []
  for (let k = 0; k < 40 && !targets.length; k++) {
    targets = (await raw('Target.getTargets')).targetInfos.filter((t) => t.type === 'page')
    if (!targets.length) await new Promise((r) => setTimeout(r, 250))
  }
  const session = (await raw('Target.attachToTarget', { targetId: targets[0].targetId, flatten: true })).sessionId
  const send = (method, params = {}) => raw(method, params, session)
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
  await send('Network.setUserAgentOverride', { userAgent: ver.userAgent.replace('HeadlessChrome', 'Chrome') })

  const api = {
    send,
    on(f) {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    /** Answers every request to `origin` from the files in `dirs` (the first one a built site: unknown
        paths get its index.html). Paths for which `block(path)` is true fail, as if offline. */
    async serve(dirs, origin, { block = () => false } = {}) {
      dirs = [dirs].flat()
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.txt': 'text/plain' }
      await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
      api.on(async (m) => {
        if (m.method !== 'Fetch.requestPaused') return
        const { requestId, request } = m.params
        try {
          if (!request.url.startsWith(origin)) return void (await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }))
          const path = decodeURIComponent(new URL(request.url).pathname)
          if (block(path)) return void (await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }))
          if (path.startsWith('/api/') || path.startsWith('/ph/')) return void (await send('Fetch.fulfillRequest', { requestId, responseCode: 404, body: '' }))
          let file, body
          for (const dir of dirs) {
            file = join(dir, path)
            body = await readFile(file).catch(() => null)
            if (body) break
          }
          if (!body) {
            file = join(dirs[0], 'index.html')
            body = await readFile(file).catch(() => null)
            if (!body) return void (await send('Fetch.fulfillRequest', { requestId, responseCode: 404, body: '' }))
          }
          await send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: types[extname(file)] || 'application/octet-stream' }], body: body.toString('base64') })
        } catch (e) {
          console.error('serve', e.message)
        }
      })
    },
    async goto(url, wait = 0) {
      const loaded = new Promise((r) => {
        const off = api.on((m) => {
          if (m.method === 'Page.loadEventFired') {
            off()
            r()
          }
        })
        setTimeout(r, 30000)
      })
      await send('Page.navigate', { url })
      await loaded
      if (wait) await new Promise((r) => setTimeout(r, wait))
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails))
      return r.result.value
    },
    async close() {
      try {
        await raw('Browser.close')
      } catch {
        /* Already gone. */
      }
      await new Promise((r) => {
        proc.once('exit', r)
        setTimeout(() => {
          proc.kill('SIGTERM')
          r()
        }, 2000)
      })
      rmSync(profile, { recursive: true, force: true })
    },
  }
  return api
}
