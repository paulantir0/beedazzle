// Light and dark. By default the site follows the system setting; the theme toggle can pin Light or
// Dark, remembered in localStorage. public/theme.js applies a saved choice before the first paint
// (it has to be a file: the site's CSP allows no inline script) and this module keeps it in step
// afterwards, in this tab and in others. The colors themselves are light-dark() pairs in tokens.css,
// switched by color-scheme, which [data-theme] sets.

import { useSyncExternalStore } from 'react'

export type ThemeChoice = 'system' | 'light' | 'dark'

/** Also read by public/theme.js. */
const KEY = 'bd-theme'
/** The browser chrome color for each theme: the page canvas. Also in index.html and public/theme.js. */
const BAR = { light: '#ffffff', dark: '#0b0b0c' } as const

const listeners = new Set<() => void>()

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

let current: ThemeChoice = read()

function apply(choice: ThemeChoice) {
  const root = document.documentElement
  if (choice === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', choice)
  document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.setAttribute('content', choice === 'system' ? 'light dark' : choice)
  // Two theme-color metas, one per system scheme. A pinned theme gives both the same color.
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const scheme = meta.media.includes('dark') ? 'dark' : 'light'
    meta.content = BAR[choice === 'system' ? scheme : choice]
  }
}

export function setTheme(choice: ThemeChoice) {
  try {
    if (choice === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, choice)
  } catch {
    /* storage blocked: the choice lasts until the page is closed */
  }
  current = choice
  apply(choice)
  listeners.forEach((fn) => fn())
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  // Another tab changed it.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY && e.key !== null) return
    current = read()
    apply(current)
    listeners.forEach((l) => l())
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(fn)
    window.removeEventListener('storage', onStorage)
  }
}

export function useTheme(): ThemeChoice {
  return useSyncExternalStore(subscribe, () => current)
}

apply(current)
