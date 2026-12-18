/// <reference types="vite/client" />

/** True in `npm run dev:mock` / VITE_MOCK=1: /api calls are answered by src/mock.ts. */
declare const __TA_MOCK__: boolean

/** PostHog is on (src/lib/analytics.ts): the production build, or VITE_POSTHOG=1. */
declare const __BD_ANALYTICS__: boolean
