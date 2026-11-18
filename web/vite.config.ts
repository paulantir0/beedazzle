import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// The API server (server/) in development. In production Caddy serves dist/ at tamperagent.com and
// proxies /api to the same server, so the session cookie stays first-party.
const api = 'http://127.0.0.1:8787'

export default defineConfig(({ mode }) => {
  // `--mode mock` (npm run dev:mock) or VITE_MOCK=1 answers /api from src/mock.ts in the browser.
  const mock = mode === 'mock' || loadEnv(mode, process.cwd(), 'VITE_').VITE_MOCK === '1'
  return {
    plugins: [react()],
    define: {
      // A compile-time constant so production builds drop the mock entirely.
      __TA_MOCK__: JSON.stringify(mock),
    },
    server: {
      port: 5197,
      strictPort: true,
      proxy: mock ? undefined : { '/api': api },
    },
    preview: {
      port: 5197,
      strictPort: true,
      proxy: { '/api': api },
    },
  }
})
