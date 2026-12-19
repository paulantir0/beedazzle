// Talking to the BeeDazzle Chrome extension from beedazzle.app. The extension lists
// https://beedazzle.app/* in externally_connectable, so on this site (and only with the extension
// installed) the page has chrome.runtime.sendMessage(EXTENSION_ID, …):
//   { type: 'beedazzle-hub-hello' }  →  { ok, version, user_scripts, installed: { [repo_id]: { version, sha, enabled } } }
//   { type: 'beedazzle-hub-install', handle, slug, version, sha }  →  the extension fetches that exact
//     version itself, refuses it if its sha isn't the one this page showed (sha_mismatch), and opens its
//     own window with the code and the sites. It answers once the
//     person decides (that can take minutes): { ok: true, installed: true, version, sha, repo_id } or
//     { ok: false, code, error }.
// The page never sends code to the extension: it only names a version, so what gets installed is what
// the extension fetched and showed. In the demo build (VITE_MOCK) an extension is simulated;
// ?ext=none pretends there is none, ?ext=cancel that the person cancels, ?ext=noscripts that Chrome's
// "Allow User Scripts" is off.

import { useCallback, useEffect, useState } from 'react'

export const STORE_EXTENSION_ID = 'jmoopafffmkmfelghfnokdpeinhifgba'

/** The store build's id; a development copy's id can be set in localStorage 'bd-extension-id'. */
export function extensionId(): string {
  try {
    return localStorage.getItem('bd-extension-id') || STORE_EXTENSION_ID
  } catch {
    return STORE_EXTENSION_ID
  }
}

export interface InstalledMod {
  version: number
  sha: string
  enabled: boolean
}

export interface ExtensionHello {
  ok: true
  version: string
  /** Chrome's "Allow User Scripts" is on, so installed mods can run. */
  user_scripts: boolean
  installed: Record<string, InstalledMod>
}

export type InstallCode = 'cancelled' | 'not_found' | 'sha_mismatch' | 'not_site' | 'busy' | 'failed' | 'no_extension'

export type InstallResult =
  | { ok: true; installed: true; version: number; sha: string; repo_id: string }
  | { ok: false; code: InstallCode; error: string }

/** What each failure means, in words. */
export const INSTALL_ERRORS: Record<InstallCode, string> = {
  cancelled: 'You cancelled in the BeeDazzle window, so nothing was installed.',
  not_found: 'The extension could not find this version. It may have been removed.',
  sha_mismatch: 'The code the extension downloaded was not the code shown here, so it did not install it. Try again in a minute.',
  not_site: 'This mod is for the BeeDazzle app, not for Chrome.',
  busy: 'The extension is already asking about another install. Finish that one first.',
  failed: 'The extension could not install it.',
  no_extension: 'The BeeDazzle extension did not answer. Make sure it is installed and turned on, then reload this page.',
}

type SendMessage = (id: string, message: unknown, callback: (response: unknown) => void) => void
interface ChromeRuntime {
  sendMessage?: SendMessage
  lastError?: { message?: string }
}

function runtime(): ChromeRuntime | null {
  const chrome = (globalThis as { chrome?: { runtime?: ChromeRuntime } }).chrome
  return chrome?.runtime?.sendMessage ? chrome.runtime : null
}

/** One message to the extension; null when there is none, it errors, or it doesn't answer within `timeout` ms. */
function send<T>(message: unknown, timeout: number): Promise<T | null> {
  const rt = runtime()
  if (!rt?.sendMessage) return Promise.resolve(null)
  return new Promise((resolve) => {
    let done = false
    const timer = timeout > 0 ? window.setTimeout(() => finish(null), timeout) : 0
    function finish(value: T | null) {
      if (done) return
      done = true
      window.clearTimeout(timer)
      resolve(value)
    }
    try {
      rt.sendMessage!(extensionId(), message, (response) => {
        // Reading lastError keeps Chrome from logging "Unchecked runtime.lastError" when nobody listens.
        if (rt.lastError) return finish(null)
        finish((response ?? null) as T | null)
      })
    } catch {
      finish(null)
    }
  })
}

/* ---------------------------------------------------------------- the demo build's extension */

const mockInstalled: Record<string, InstalledMod> = {}

function mockMode(): string {
  try {
    return new URLSearchParams(window.location.search).get('ext') ?? ''
  } catch {
    return ''
  }
}

async function mockHello(): Promise<ExtensionHello | null> {
  await new Promise((r) => setTimeout(r, 120))
  if (mockMode() === 'none') return null
  return { ok: true, version: '0.11.1', user_scripts: mockMode() !== 'noscripts', installed: { ...mockInstalled } }
}

async function mockInstall(handle: string, slug: string, version: number, sha: string): Promise<InstallResult> {
  if (mockMode() === 'none') return { ok: false, code: 'no_extension', error: INSTALL_ERRORS.no_extension }
  await new Promise((r) => setTimeout(r, 1200))
  if (mockMode() === 'cancel') return { ok: false, code: 'cancelled', error: 'Cancelled' }
  const { hub } = await import('./api')
  try {
    const [page, v] = await Promise.all([hub.repo(handle, slug), hub.version(handle, slug, version)])
    if (page.repo.kind !== 'site') return { ok: false, code: 'not_site', error: 'Not a site mod' }
    if (v.sha !== sha) return { ok: false, code: 'sha_mismatch', error: 'Different code' }
    mockInstalled[page.repo.id] = { version, sha: v.sha, enabled: true }
    return { ok: true, installed: true, version, sha: v.sha, repo_id: page.repo.id }
  } catch {
    return { ok: false, code: 'not_found', error: 'Not found' }
  }
}

/* ---------------------------------------------------------------- API */

/** Is the extension there, and what has it installed from the hub? null: no extension (or too old to answer). */
export function hello(): Promise<ExtensionHello | null> {
  if (__TA_MOCK__) return mockHello()
  return send<ExtensionHello>({ type: 'beedazzle-hub-hello' }, 1500).then((r) => (r && r.ok ? { ...r, installed: r.installed ?? {} } : null))
}

/**
 * Asks the extension to install this version, pinned to the sha this page showed. Resolves when the
 * person has decided in the extension's window.
 */
export async function installInExtension(handle: string, slug: string, version: number, sha: string): Promise<InstallResult> {
  if (__TA_MOCK__) return mockInstall(handle, slug, version, sha)
  if (!runtime()) return { ok: false, code: 'no_extension', error: INSTALL_ERRORS.no_extension }
  // No timeout: the person may read the code for a while before deciding.
  const r = await send<InstallResult>({ type: 'beedazzle-hub-install', handle, slug, version, sha }, 0)
  if (!r) return { ok: false, code: 'no_extension', error: INSTALL_ERRORS.no_extension }
  return r
}

export type ExtensionState = { status: 'checking' } | { status: 'none' } | { status: 'ready'; hello: ExtensionHello }

/** The extension's state, checked on mount and again whenever the tab comes back into view. */
export function useExtension(): { ext: ExtensionState; refresh: () => void } {
  const [ext, setExt] = useState<ExtensionState>({ status: 'checking' })
  const refresh = useCallback(() => {
    void hello().then((h) => setExt(h ? { status: 'ready', hello: h } : { status: 'none' }))
  }, [])
  useEffect(() => {
    refresh()
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])
  return { ext, refresh }
}

/** True when the page can reach an extension at all (it may still be too old to answer). */
export function hasExtensionChannel(): boolean {
  return __TA_MOCK__ ? mockMode() !== 'none' : runtime() !== null
}
