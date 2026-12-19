import type { ActorType, EventKind, Scope } from '../api'

/** Scopes in plain words (Connect, Security, OAuth consent). */
export const SCOPE_TEXT: Record<Scope, { label: string; text: string }> = {
  read: { label: 'Read', text: 'See pages, open tabs and screenshots' },
  act: { label: 'Act', text: 'Click, type, navigate and open or close tabs' },
  mods: { label: 'Changes', text: 'Save and delete changes' },
  code: { label: 'Code', text: 'Run JavaScript and raw DevTools commands on pages' },
  network: { label: 'Network', text: 'Read network requests and console logs' },
  sensitive: { label: 'Sensitive', text: 'Read cookies' },
}

/** The activity filter. Query values are the API's kinds; labels are what people read. */
export const KIND_OPTIONS: { value: '' | EventKind; label: string }[] = [
  { value: '', label: 'All activity' },
  { value: 'auth', label: 'Sign-in' },
  { value: 'agent', label: 'Agents' },
  { value: 'browser', label: 'Browsers' },
  { value: 'security', label: 'Security' },
  { value: 'mods', label: 'Changes' },
  { value: 'servers', label: 'Servers' },
]

export const ACTOR_TYPE: Record<ActorType, string> = {
  web: 'Website',
  agent: 'Agent token',
  oauth: 'Connector',
  browser: 'Browser',
  system: 'BeeDazzle',
}

/** What an agent's tool call did, as a verb phrase ("read the page"). Unknown tools fall back to their name. */
export const TOOL_TEXT: Record<string, string> = {
  get_page: 'Read the page',
  query_page: 'Searched the page',
  screenshot: 'Took a screenshot',
  list_tabs: 'Listed open tabs',
  open_tab: 'Opened a tab',
  close_tab: 'Closed a tab',
  activate_tab: 'Switched tabs',
  navigate: 'Navigated',
  reload_tab: 'Reloaded a tab',
  find: 'Looked for text',
  act: 'Acted on the page',
  cookies: 'Read cookies',
  toggle_mod: 'Switched a change on or off',
  batch: 'Ran several tools',
  status: 'Checked the connection',
  browsers: 'Listed browsers',
  click: 'Clicked',
  type: 'Typed',
  scroll: 'Scrolled',
  run_js: 'Ran JavaScript',
  cdp: 'Sent a DevTools command',
  network_log: 'Read network requests',
  console_log: 'Read the console',
  get_cookies: 'Read cookies',
  list_mods: 'Listed saved changes',
  save_mod: 'Saved a change',
  delete_mod: 'Deleted a change',
  wait_for_message: 'Waited for a message',
  reply: 'Replied in the panel',
}

/** Short names for the actions in last_action (IPs view). */
export const ACTION_TEXT: Record<string, string> = {
  signin: 'Signed in',
  signin_failed: 'Failed sign-in',
  signout: 'Signed out',
  token_created: 'Created a token',
  token_revoked: 'Revoked a token',
  session_revoked: 'Signed out a session',
  sessions_revoked: 'Signed out other sessions',
  browser_linked: 'Linked a browser',
  browser_unlinked: 'Unlinked a browser',
  browser_connected: 'Browser connected',
  browser_disconnected: 'Browser disconnected',
  link_denied: 'Denied a browser link',
  browser_link_denied: 'Denied a browser link',
  oauth_authorized: 'Allowed a connector',
  oauth_denied: 'Denied a connector',
  tool_call: 'Agent tool call',
  mcp: 'Agent request',
  me: 'Checked its sign-in',
  dashboard: 'Opened the dashboard',
  oauth_token: 'Connector signed in',
  oauth_refresh: 'Connector renewed its access',
  dictation: 'Used dictation',
  mods_sync: 'Synced changes',
  mod_saved: 'Saved a change',
  mod_deleted: 'Deleted a change',
  new_ip_alert: 'New IP address alert',
  ip_trusted: 'Marked an IP address as known',
  settings_updated: 'Changed alert settings',
  settings_changed: 'Changed settings',
  panic: 'Disconnected everything',
  desktop_linked: 'Signed in on a computer',
  desktop_link_denied: 'Denied a sign-in',
  desktop_unlinked: 'Signed out a computer',
  'dictation.start': 'Started dictation',
  'dictation.end': 'Stopped dictation',
  ai: 'Used BeeDazzle AI',
  ai_credits_granted: 'Got free BeeDazzle AI credits',
  ai_key_added: 'Added your own AI key',
  ai_key_removed: 'Removed your own AI key',
  ai_chat_deleted: 'Deleted a BeeDazzle AI chat',
  ai_chats_deleted: 'Deleted your BeeDazzle AI chat history',
  server_created: 'Created a server',
  server_deleted: 'Deleted a server',
  server_exposed: 'Put a server on the web',
  server_key_created: 'Made an SSH key for a server',
  server_key_revoked: 'Revoked an SSH key',
  server_taken_down: 'BeeDazzle took a server down',
  plan_started: 'Started a plan',
  plan_changed: 'Changed plan',
  plan_ended: 'Plan ended',
  payment_failed: 'A payment didn’t go through',
  credits_bought: 'Bought credits',
  credits_refunded: 'Credits refunded',
  credits_disputed: 'Credits taken back after a disputed payment',
  credits_restored: 'Credits returned after a dispute',
}

export function actionText(action: string | null | undefined): string {
  if (!action) return '—'
  return ACTION_TEXT[action] ?? action.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
}

/** "Chrome on macOS" from a user agent string. Good enough for telling sessions apart. */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return 'Unknown device'
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /CriOS\//.test(ua)
          ? 'Chrome'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'Browser'
  const os = /iPhone|iPad|iPod/.test(ua)
    ? /iPad/.test(ua)
      ? 'iPad'
      : 'iPhone'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /CrOS/.test(ua)
            ? 'ChromeOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : ''
  return os ? `${browser} on ${os}` : browser
}

export function str(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}

export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}
