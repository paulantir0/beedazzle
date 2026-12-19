// The MCP tools agents see. `scope` is the token permission a tool needs; `where` says whether the
// server answers it or forwards it to the user's linked browser (the extension runs it).

const TAB = { type: 'integer', description: 'Tab id from list_tabs. Default: the tab the user is looking at.' };
const BROWSER = { type: 'string', description: 'Browser id from browsers. Default: the most recently active linked browser.' };
const obj = (properties, required = []) => ({ type: 'object', properties: { ...properties, browser_id: BROWSER }, required, additionalProperties: false });

const STEP = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['click', 'dblclick', 'hover', 'type', 'fill', 'press', 'select', 'check', 'uncheck', 'scroll', 'focus', 'wait_for', 'wait'] },
    selector: { type: 'string', description: 'CSS selector. Use text=Some label to match visible text.' },
    text: { type: 'string', description: 'For type/fill: the text. For wait_for with no selector: text to wait for.' },
    key: { type: 'string', description: 'For press: a key such as Enter, Escape, Tab, ArrowDown, or a combination like Control+a.' },
    value: { type: 'string', description: 'For select: the option value or label.' },
    x: { type: 'number' },
    y: { type: 'number', description: 'For scroll: pixels (or use selector to scroll it into view).' },
    timeout_ms: { type: 'integer', description: 'For wait_for/wait. Default 5000, max 20000.' },
  },
  required: ['action'],
  additionalProperties: false,
};

export const TOOLS = [
  // ---- server-side ----
  { name: 'status', scope: 'read', where: 'server', description: 'Which browsers are linked and connected, and your token\'s permissions. Call first if anything fails.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'browsers', scope: 'read', where: 'server', description: 'List the user\'s linked browsers (id, name, connected, last seen).', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'wait_for_message', scope: 'read', where: 'server', description: 'Wait for the next message the user types in the BeeDazzle panel or keybind menu. Returns the message with its page and that page\'s saved mods, or a note that none arrived in time.', inputSchema: { type: 'object', properties: { timeout_seconds: { type: 'integer', minimum: 1, maximum: 300, description: 'Default 60.' } }, additionalProperties: false } },
  { name: 'batch', scope: 'read', where: 'server', description: 'Run several tool calls in one round trip, in order. Each needs its own permission. Returns every result.', inputSchema: { type: 'object', properties: { calls: { type: 'array', maxItems: 25, items: { type: 'object', properties: { tool: { type: 'string' }, args: { type: 'object' } }, required: ['tool'], additionalProperties: false } }, stop_on_error: { type: 'boolean', description: 'Default false.' } }, required: ['calls'], additionalProperties: false } },

  // ---- chat ----
  { name: 'reply', scope: 'read', where: 'browser', description: 'Show a message from you in the user\'s BeeDazzle chat.', inputSchema: obj({ text: { type: 'string' } }, ['text']) },

  // ---- tabs ----
  { name: 'list_tabs', scope: 'read', where: 'browser', description: 'Every open tab in every window (id, title, URL, active) and which one the user is looking at.', inputSchema: obj({}) },
  { name: 'open_tab', scope: 'act', where: 'browser', description: 'Open a URL in a new tab.', inputSchema: obj({ url: { type: 'string' }, active: { type: 'boolean', description: 'Default true.' } }, ['url']) },
  { name: 'navigate', scope: 'act', where: 'browser', description: 'Load a URL in a tab, or go back/forward. Waits for the page to load.', inputSchema: obj({ url: { type: 'string', description: 'A URL, or "back" / "forward".' }, tab_id: TAB }, ['url']) },
  { name: 'activate_tab', scope: 'act', where: 'browser', description: 'Switch to a tab and bring its window to the front.', inputSchema: obj({ tab_id: TAB }, ['tab_id']) },
  { name: 'close_tab', scope: 'act', where: 'browser', description: 'Close a tab.', inputSchema: obj({ tab_id: TAB }, ['tab_id']) },
  { name: 'reload_tab', scope: 'act', where: 'browser', description: 'Reload a tab and wait for it to load.', inputSchema: obj({ tab_id: TAB, bypass_cache: { type: 'boolean' } }) },

  // ---- reading ----
  { name: 'get_page', scope: 'read', where: 'browser', description: 'Read a tab: mode "outline" (default) is a compact DOM with selector-friendly attributes; "text" is the visible text. Scope it with selector. Output is capped at max_chars (default 40000).', inputSchema: obj({ tab_id: TAB, mode: { type: 'string', enum: ['outline', 'text'] }, selector: { type: 'string' }, max_chars: { type: 'integer', minimum: 1000, maximum: 200000 } }) },
  { name: 'query_page', scope: 'read', where: 'browser', description: 'outerHTML of elements matching a CSS selector (each cut at 3000 characters) and the match count.', inputSchema: obj({ selector: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 }, tab_id: TAB }, ['selector']) },
  { name: 'find', scope: 'read', where: 'browser', description: 'Find visible elements containing some text; returns a unique CSS selector, tag, text and position for each. Fastest way to target "the Subscribe button".', inputSchema: obj({ text: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 }, tab_id: TAB }, ['text']) },
  { name: 'screenshot', scope: 'read', where: 'browser', description: 'A JPEG of a tab as the user sees it. full_page captures the whole scrollable page; selector crops to one element; scale shrinks it (default 1, max 1). Background tabs are captured without switching to them.', inputSchema: obj({ tab_id: TAB, full_page: { type: 'boolean' }, selector: { type: 'string' }, scale: { type: 'number', minimum: 0.2, maximum: 1 }, quality: { type: 'integer', minimum: 30, maximum: 95 } }) },

  // ---- acting ----
  { name: 'act', scope: 'act', where: 'browser', description: 'Interact with a page through real input events: a list of steps (click, type, fill, press, select, check, scroll, hover, wait_for…) run in order; stops at the first failure and reports which step failed. Returns the URL and title after.', inputSchema: obj({ steps: { type: 'array', minItems: 1, maxItems: 50, items: STEP }, tab_id: TAB }, ['steps']) },
  { name: 'run_js', scope: 'code', where: 'browser', description: 'Run JavaScript in a tab and get back what it returns, as JSON (cut at 100000 characters). The code is the body of an async function: use return; await works. world "main" sees the page\'s own variables; the default isolated world sees only the DOM.', inputSchema: obj({ code: { type: 'string' }, world: { type: 'string', enum: ['isolated', 'main'] }, tab_id: TAB }, ['code']) },

  // ---- mods ----
  { name: 'list_mods', scope: 'read', where: 'browser', description: 'Saved mods with their code: those that apply to a tab, or every mod with all: true.', inputSchema: obj({ all: { type: 'boolean' }, tab_id: TAB }) },
  { name: 'save_mod', scope: 'mods', where: 'browser', description: 'Create or revise a mod (CSS and/or JS that runs on every matching page until removed) and apply it to the tab now. Reports any error it threw. Pass id to revise. description is a one-line summary the user sees on their dashboard.', inputSchema: obj({ id: { type: 'string' }, name: { type: 'string' }, description: { type: 'string' }, matches: { type: 'array', items: { type: 'string' }, description: 'Chrome match patterns, e.g. ["https://www.youtube.com/*"].' }, css: { type: 'string' }, js: { type: 'string', description: 'Body of an async function; onCleanup(fn) registers undo steps.' }, tab_id: TAB }, ['name', 'matches']) },
  { name: 'toggle_mod', scope: 'mods', where: 'browser', description: 'Turn a mod on or off without deleting it.', inputSchema: obj({ id: { type: 'string' }, enabled: { type: 'boolean' } }, ['id', 'enabled']) },
  { name: 'delete_mod', scope: 'mods', where: 'browser', description: 'Delete a mod and undo it on open tabs.', inputSchema: obj({ id: { type: 'string' } }, ['id']) },

  // ---- debugging ----
  { name: 'network_log', scope: 'network', where: 'browser', description: 'Network requests of a tab (URL, method, status, type, size, timing, and with include_headers the headers). Capture starts on the first call (Chrome shows a "debugging" bar while it runs); reload or interact, then call again. Filter by url substring or status. Use cdp Network.getResponseBody for a body.', inputSchema: obj({ tab_id: TAB, filter: { type: 'string' }, status_min: { type: 'integer' }, limit: { type: 'integer', minimum: 1, maximum: 500 }, include_headers: { type: 'boolean' }, clear: { type: 'boolean' }, stop: { type: 'boolean' } }) },
  { name: 'console_log', scope: 'network', where: 'browser', description: 'Console messages and uncaught exceptions of a tab, with source locations. Capture starts on the first call, like network_log.', inputSchema: obj({ tab_id: TAB, level: { type: 'string', enum: ['all', 'error', 'warning', 'info', 'log', 'debug'] }, limit: { type: 'integer', minimum: 1, maximum: 500 }, clear: { type: 'boolean' } }) },
  { name: 'cdp', scope: 'code', where: 'browser', description: 'Send a raw Chrome DevTools Protocol command to a tab (e.g. Network.getResponseBody, Performance.getMetrics, Emulation.setDeviceMetricsOverride, DOM.getDocument) and get its result.', inputSchema: obj({ method: { type: 'string' }, params: { type: 'object' }, tab_id: TAB }, ['method']) },
  { name: 'cookies', scope: 'sensitive', where: 'browser', description: 'Cookies Chrome would send to a URL (name, domain, path, expiry, flags; values only with include_values).', inputSchema: obj({ url: { type: 'string' }, include_values: { type: 'boolean' } }, ['url']) },
];

// ---- agent servers (servers.js): Linux servers BeeDazzle runs for the user; listed only when servers are on ----
const SERVER = { type: 'string', description: 'The server\'s name (or id) from server_list.' };
const srv = (properties, required = []) => ({ type: 'object', properties: { server: SERVER, ...properties }, required: ['server', ...required], additionalProperties: false });
TOOLS.push(
  { name: 'server_list', scope: 'servers', where: 'server', description: 'The user\'s servers (state, web address, service, hours used), what their plan allows, and hours left this period.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'server_create', scope: 'servers', where: 'server', description: 'Create and start a small Linux server (Debian with Node, Python and git; you are root) for this job. kind "keep" (default) stops by itself when unused and keeps /root, starting again on the next web request, SSH connection or tool call; "ephemeral" is deleted when unused for 30 minutes or after 24 hours. Servers count against the user\'s plan while they run.', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Lower-case letters, digits and dashes, starting with a letter; part of its web address.' }, kind: { type: 'string', enum: ['keep', 'ephemeral'] }, size: { type: 'string', enum: ['small', 'medium'], description: 'Default: the smallest the plan has.' } }, required: ['name'], additionalProperties: false } },
  { name: 'server_exec', scope: 'servers', where: 'server', description: 'Run a shell command on a server (sh -c, as root, in /root unless cwd) and get its exit code, stdout and stderr (each cut at 100 KB). Starts the server if it is stopped. For anything that must keep running use server_service. Outbound connections go only to public web addresses (ports 80 and 443, through the proxy in HTTP(S)_PROXY).', inputSchema: srv({ command: { type: 'string' }, cwd: { type: 'string' }, timeout_seconds: { type: 'integer', minimum: 1, maximum: 300, description: 'Default 60.' }, stdin: { type: 'string' } }, ['command']) },
  { name: 'server_write_file', scope: 'servers', where: 'server', description: 'Write a file on a server (up to 1 MB; folders are made). Relative paths are under /root, the only folder a kept server keeps while stopped.', inputSchema: srv({ path: { type: 'string' }, content: { type: 'string' }, encoding: { type: 'string', enum: ['utf8', 'base64'] }, mode: { type: 'string', description: 'Octal, default 644.' } }, ['path', 'content']) },
  { name: 'server_service', scope: 'servers', where: 'server', description: 'Set the command that runs as the server\'s service: started now (again, if you set the same one: that is how to run new code), started again if it exits, and every time the server wakes. Its output goes to server_logs. An empty command removes the service. Install what it needs under /root (npm install in its folder), since only /root is kept.', inputSchema: srv({ command: { type: 'string' }, cwd: { type: 'string', description: 'Default /root. Made if it isn\'t there.' }, env: { type: 'object', description: 'Environment variables for the service.' } }, ['command']) },
  { name: 'server_logs', scope: 'servers', where: 'server', description: 'The last lines of the service\'s output.', inputSchema: srv({ lines: { type: 'integer', minimum: 1, maximum: 1000, description: 'Default 100.' } }) },
  { name: 'server_expose', scope: 'servers', where: 'server', description: 'Put a port of the server on the web at its own https address (WebSockets work); requests wake a stopped server. Anyone with the address can reach it, so the service must check who is calling. port 0 takes it off the web.', inputSchema: srv({ port: { type: 'integer', minimum: 0, maximum: 65535 } }, ['port']) },
  { name: 'server_ssh', scope: 'servers', where: 'server', description: 'A new SSH key for the server: host, port, user, the private key (shown once) and the ssh command. Connecting wakes a stopped server. scp, sftp and rsync work too.', inputSchema: srv({ name: { type: 'string', description: 'What the key is for, shown on the dashboard.' } }) },
  { name: 'server_start', scope: 'servers', where: 'server', description: 'Start a stopped server (the other server tools start it too).', inputSchema: srv({}) },
  { name: 'server_stop', scope: 'servers', where: 'server', description: 'Stop a server now. A kept server keeps /root and its web address; an ephemeral one is deleted.', inputSchema: srv({}) },
  { name: 'server_delete', scope: 'servers', where: 'server', description: 'Delete a server with its files, web address and SSH keys.', inputSchema: srv({}) },
);

export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

export const SERVER_INSTRUCTIONS = `BeeDazzle connects you to the user's own Chrome: read and act on any tab, save mods (CSS/JS that keeps changing a site on every visit), and debug pages (network, console, DevTools protocol).

Chat loop: wait_for_message, do the work, reply in a sentence or two, wait again.
Be efficient: batch several calls into one; find gives selectors for "the X button"; get_page mode "text" for reading; screenshot to check visual changes; prefer CSS mods for visual changes and MutationObserver in JS mods for pages that re-render.
Page tools default to the tab the user is looking at; pass tab_id for others (list_tabs).
The tabs are signed in as the user. Act only as far as the request needs; never enter passwords or payment details, and don't send page data elsewhere.`;
