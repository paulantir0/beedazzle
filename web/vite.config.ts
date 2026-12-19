import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type ProxyOptions } from 'vite'

// The API server (server/) in development. In production Caddy serves dist/ at beedazzle.app and
// proxies /api to the same server, so the session cookie stays first-party.
const api = 'http://127.0.0.1:8787'

// /ph is PostHog, forwarded by Caddy in production (ops/deploy/Caddyfile). With VITE_POSTHOG=1 the dev
// server forwards it the same way; VITE_POSTHOG_INGEST points events somewhere else (a local stand-in).
function posthogProxy(ingest: string): Record<string, ProxyOptions> {
  const assets = 'https://us-assets.i.posthog.com'
  const strip = (p: string) => p.replace(/^\/ph/, '')
  return {
    '/ph/static': { target: assets, changeOrigin: true, rewrite: strip },
    '/ph/array': { target: assets, changeOrigin: true, rewrite: strip },
    '/ph': { target: ingest, changeOrigin: true, rewrite: strip },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  // `--mode mock` (npm run dev:mock) or VITE_MOCK=1 answers /api from src/mock.ts in the browser.
  const mock = mode === 'mock' || env.VITE_MOCK === '1'
  // PostHog (src/lib/analytics.ts): on in the production build, off in development and the demo unless VITE_POSTHOG=1.
  const analytics = (mode === 'production' && !mock) || env.VITE_POSTHOG === '1'
  const ph = env.VITE_POSTHOG === '1' ? posthogProxy(env.VITE_POSTHOG_INGEST || 'https://us.i.posthog.com') : {}
  return {
    plugins: [react(), {
      name: 'record-room-data',
      apply: 'build',
      buildStart() {
        // This is an immutable mesh + images, never code or private playlist data.
        const source = readFileSync(new URL('../extension/featured/needle/record-room.bin', import.meta.url))
        const digest = createHash('sha256').update(source).digest('hex')
        this.emitFile({ type: 'asset', fileName: 'mod-sets/record-room-' + digest + '.bin', source })
      },
    }],
    define: {
      // A compile-time constant so production builds drop the mock entirely.
      __TA_MOCK__: JSON.stringify(mock),
      __BD_ANALYTICS__: JSON.stringify(analytics),
    },
    server: {
      port: 5197,
      strictPort: true,
      proxy: mock ? ph : { ...ph, '/api': api },
    },
    preview: {
      port: 5197,
      strictPort: true,
      proxy: { ...ph, '/api': api },
    },
  }
})
