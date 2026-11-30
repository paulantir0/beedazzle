# beedazzle.app

The landing page, sign-in, and dashboard for BeeDazzle: Vite, React 19, react-router, TypeScript.
It talks only to the website API in [`../docs/API.md`](../docs/API.md), through one fetch wrapper
(`src/api.ts`) that sends relative `/api/...` requests with the `ta_session` cookie.

![Landing](../docs/screenshots/landing.png)

## Run it

```
npm install
npm run dev        # http://localhost:5197, /api proxied to the server on 127.0.0.1:8787
npm run dev:mock   # same, but every /api call is answered in the browser with demo data
npm run build      # typecheck, then build to dist/
```

`VITE_MOCK=1 npm run dev` is the same as `npm run dev:mock`.

In plain `dev` the browser's `Origin` is `http://localhost:5197`, so the server's Origin check has
to allow it in development.

## Light and dark

Every page follows the system setting unless the theme toggle (landing nav, docs bar, dashboard
header) pins Light or Dark. The choice is kept in `localStorage` under `bd-theme`;
`public/theme.js` applies it before the first paint (a file, because the CSP allows no inline
script) and `src/lib/theme.ts` keeps it in step after that. Colors are `light-dark()` pairs in
`src/styles/tokens.css`, switched by `color-scheme`, which `[data-theme]` sets.

## Mock mode

`src/mock.ts` stands in for the server: demo user `demo@example.com`, six sites, about forty
events across five IPs from the documentation ranges, two sessions, two browsers and three tokens.
It keeps state in memory (a full reload starts over) and remembers only whether you signed out.

- Sign-in codes: any six digits work except `000000`. `/signin?token=expired` shows an expired link.
- `/link?code=ABCD-EFGH` shows a link request; codes starting with `ZZZZ` are expired.
- `/oauth/consent?request=anything` asks for Claude; put `chatgpt` in the id for ChatGPT.

Production builds compile the mock out (`__TA_MOCK__` is a build-time constant).

## Deploy

`dist/` is static. Caddy serves it at `beedazzle.app`, proxies `/api/*` to the server so the
session cookie stays first-party, and falls back to `index.html` for client routes (`/signin`,
`/link`, `/oauth/consent`, `/dashboard/*`).

## Layout

| | |
|---|---|
| `src/api.ts` | Types for every endpoint, the fetch wrapper, `ApiError` |
| `src/mock.ts` | The in-browser demo server |
| `src/pages/` | Landing, sign-in (code and magic link), browser linking, OAuth consent, 404 |
| `src/app/` | The dashboard shell and its views: Sites, Activity, IPs, Security, Connect, Settings |
| `src/components/` | Icons, copy buttons and snippets, inline confirm, loaders, the brand mark, the landing sketch |
| `src/styles/` | `tokens.css` and `base.css` (the design system), `app/*.css`, `landing.css` |
| `public/` | The TA Mono font files and the favicon |

## Screenshots

| | |
|---|---|
| ![Sites](../docs/screenshots/sites.png) | ![Activity](../docs/screenshots/activity.png) |
| ![IPs](../docs/screenshots/ips.png) | ![Security](../docs/screenshots/security.png) |
| ![Connect](../docs/screenshots/connect.png) | |
