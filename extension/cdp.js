// Chrome DevTools Protocol through chrome.debugger: real input events (act), screenshots of any
// tab, network and console capture, and raw commands. While attached, Chrome shows a "TamperAgent
// started debugging this browser" bar; we detach after a minute of quiet unless a capture is on.
import { locate, pageStep } from './page-tools.js';

const sessions = new Map(); // tabId -> { network: Map, netOrder: [], console: [], capture: {network, console}, idle }
const NET_MAX = 500;
const CONSOLE_MAX = 500;

function session(tabId) {
  let s = sessions.get(tabId);
  if (!s) {
    s = { network: new Map(), netOrder: [], console: [], capture: { network: false, console: false }, idle: null, attached: false };
    sessions.set(tabId, s);
  }
  return s;
}

async function attach(tabId) {
  const s = session(tabId);
  if (!s.attached) {
    try {
      await chrome.debugger.attach({ tabId }, '1.3');
    } catch (e) {
      if (!/already attached/i.test(String(e?.message))) throw new Error(`Can't debug this tab: ${e?.message || e}`);
    }
    s.attached = true;
  }
  touch(tabId);
  return s;
}

// Detach after 60s without use, unless network or console capture is running.
function touch(tabId) {
  const s = sessions.get(tabId);
  if (!s) return;
  clearTimeout(s.idle);
  if (s.capture.network || s.capture.console) return;
  s.idle = setTimeout(() => detach(tabId), 60_000);
}

export async function detach(tabId) {
  const s = sessions.get(tabId);
  sessions.delete(tabId);
  clearTimeout(s?.idle);
  if (s?.attached) await chrome.debugger.detach({ tabId }).catch(() => {});
}

export async function send(tabId, method, params = {}) {
  await attach(tabId);
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

chrome.debugger.onDetach.addListener(({ tabId }) => {
  const s = sessions.get(tabId);
  if (s) {
    clearTimeout(s.idle);
    sessions.delete(tabId);
  }
});
chrome.tabs.onRemoved.addListener((tabId) => sessions.delete(tabId));

chrome.debugger.onEvent.addListener(({ tabId }, method, p) => {
  const s = sessions.get(tabId);
  if (!s) return;
  if (s.capture.network && method.startsWith('Network.')) {
    if (method === 'Network.requestWillBeSent') {
      if (s.network.size >= NET_MAX) s.network.delete(s.netOrder.shift());
      s.netOrder.push(p.requestId);
      s.network.set(p.requestId, {
        id: p.requestId, url: p.request.url, method: p.request.method, type: p.type, started: p.wallTime * 1000,
        request_headers: p.request.headers, status: null, mime: null, size: null, ms: null, failed: null, ts: p.timestamp,
      });
    } else {
      const r = s.network.get(p.requestId);
      if (!r) return;
      if (method === 'Network.responseReceived') {
        r.status = p.response.status;
        r.mime = p.response.mimeType;
        r.response_headers = p.response.headers;
        r.remote = p.response.remoteIPAddress ?? null;
        r.from_cache = !!p.response.fromDiskCache;
      } else if (method === 'Network.loadingFinished') {
        r.size = p.encodedDataLength;
        r.ms = Math.round((p.timestamp - r.ts) * 1000);
      } else if (method === 'Network.loadingFailed') {
        r.failed = p.errorText + (p.blockedReason ? ` (${p.blockedReason})` : '');
        r.ms = Math.round((p.timestamp - r.ts) * 1000);
      }
    }
  }
  if (s.capture.console) {
    let entry = null;
    if (method === 'Runtime.consoleAPICalled') {
      const frame = p.stackTrace?.callFrames?.[0];
      entry = {
        level: p.type === 'warning' ? 'warning' : p.type === 'error' || p.type === 'assert' ? 'error' : ['info', 'debug'].includes(p.type) ? p.type : 'log',
        text: p.args.map((a) => a.value ?? a.unserializableValue ?? a.description ?? a.type).join(' ').slice(0, 2000),
        source: frame ? `${frame.url}:${frame.lineNumber + 1}:${frame.columnNumber + 1}` : null,
      };
    } else if (method === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails;
      entry = { level: 'error', text: `Uncaught ${d.exception?.description ?? d.text}`.slice(0, 4000), source: d.url ? `${d.url}:${d.lineNumber + 1}:${d.columnNumber + 1}` : null };
    } else if (method === 'Log.entryAdded') {
      entry = { level: p.entry.level === 'verbose' ? 'debug' : p.entry.level, text: p.entry.text.slice(0, 2000), source: p.entry.url ?? null };
    }
    if (entry) {
      s.console.push({ at: Date.now(), ...entry });
      if (s.console.length > CONSOLE_MAX) s.console.shift();
    }
  }
});

// ---------- network and console ----------

export async function networkLog(tabId, o) {
  const s = await attach(tabId);
  if (o.stop) {
    s.capture.network = false;
    await send(tabId, 'Network.disable').catch(() => {});
    touch(tabId);
    return { content: 'Network capture stopped.' };
  }
  if (!s.capture.network) {
    s.capture.network = true;
    clearTimeout(s.idle);
    await send(tabId, 'Network.enable', { maxPostDataSize: 0 });
    return { content: 'Network capture started for this tab. Reload it (reload_tab) or interact, then call network_log again to read the requests.' };
  }
  let list = s.netOrder.map((id) => s.network.get(id)).filter(Boolean);
  if (o.filter) list = list.filter((r) => r.url.includes(o.filter));
  if (o.status_min) list = list.filter((r) => (r.status ?? 0) >= o.status_min || r.failed);
  list = list.slice(-(o.limit ?? 100));
  const rows = list.map((r) => ({
    id: r.id, method: r.method, url: r.url.length > 300 ? r.url.slice(0, 300) + '…' : r.url, type: r.type, status: r.status ?? (r.failed ? 'failed' : 'pending'),
    error: r.failed, mime: r.mime, bytes: r.size, ms: r.ms, remote: r.remote, cache: r.from_cache || undefined,
    ...(o.include_headers ? { request_headers: r.request_headers, response_headers: r.response_headers } : {}),
  }));
  if (o.clear) {
    s.network.clear();
    s.netOrder = [];
  }
  return { content: JSON.stringify({ count: rows.length, total_captured: s.netOrder.length, requests: rows }) };
}

export async function consoleLog(tabId, o) {
  const s = await attach(tabId);
  if (!s.capture.console) {
    s.capture.console = true;
    clearTimeout(s.idle);
    await send(tabId, 'Runtime.enable');
    await send(tabId, 'Log.enable');
    return { content: 'Console capture started for this tab. Messages logged from now on are kept; reload or interact, then call console_log again.' };
  }
  let list = s.console;
  if (o.level && o.level !== 'all') list = list.filter((e) => e.level === o.level);
  list = list.slice(-(o.limit ?? 100));
  if (o.clear) s.console = [];
  return { content: JSON.stringify({ count: list.length, messages: list }) };
}

// ---------- screenshots ----------

export async function captureTab(tab, o) {
  const quality = o.quality ?? 70;
  const scale = o.scale ?? 1;
  // The visible tab of its window, without any debugger bar, is the fast path.
  if (tab.active && !o.full_page && !o.selector) {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality });
    return scale < 1 ? shrink(dataUrl, scale, quality) : dataUrl.slice(dataUrl.indexOf(',') + 1);
  }
  const params = { format: 'jpeg', quality, captureBeyondViewport: !!o.full_page, fromSurface: true };
  if (o.full_page) {
    const m = await send(tab.id, 'Page.getLayoutMetrics');
    const size = m.cssContentSize ?? m.contentSize;
    params.clip = { x: 0, y: 0, width: Math.min(size.width, 4000), height: Math.min(size.height, 16000), scale };
  } else if (o.selector) {
    const [{ result: r }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: locate, args: [o.selector] });
    if (!r || r.error) throw new Error(r?.error ?? 'Could not find the element.');
    const m = await send(tab.id, 'Page.getLayoutMetrics');
    const vp = m.cssVisualViewport ?? m.visualViewport;
    params.clip = { x: vp.pageX + r.x - r.width / 2, y: vp.pageY + r.y - r.height / 2, width: Math.max(r.width, 1), height: Math.max(r.height, 1), scale };
  } else if (scale < 1) {
    const m = await send(tab.id, 'Page.getLayoutMetrics');
    const vp = m.cssVisualViewport ?? m.visualViewport;
    params.clip = { x: vp.pageX, y: vp.pageY, width: vp.clientWidth, height: vp.clientHeight, scale };
  }
  const shot = await Promise.race([
    send(tab.id, 'Page.captureScreenshot', params),
    new Promise((_, reject) => setTimeout(() => reject(new Error('Chrome did not render the tab in time. Try activate_tab first.')), 12000)),
  ]);
  return shot.data;
}

async function shrink(dataUrl, scale, quality) {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: quality / 100 });
  const bytes = new Uint8Array(await out.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ---------- act: real input events ----------

const KEYS = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' }, Tab: { code: 'Tab', keyCode: 9 }, Escape: { code: 'Escape', keyCode: 27 },
  Backspace: { code: 'Backspace', keyCode: 8 }, Delete: { code: 'Delete', keyCode: 46 }, Space: { code: 'Space', keyCode: 32, key: ' ', text: ' ' },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 }, ArrowDown: { code: 'ArrowDown', keyCode: 40 }, ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 }, Home: { code: 'Home', keyCode: 36 }, End: { code: 'End', keyCode: 35 },
  PageUp: { code: 'PageUp', keyCode: 33 }, PageDown: { code: 'PageDown', keyCode: 34 },
};
const MODIFIERS = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Command: 4, Shift: 8 };

async function press(tabId, combo) {
  const parts = combo.split('+');
  const keyName = parts.pop();
  const mods = parts.reduce((m, p) => m | (MODIFIERS[p] ?? 0), 0);
  const k = KEYS[keyName] ?? (keyName.length === 1
    ? { key: keyName, code: /[a-z]/i.test(keyName) ? `Key${keyName.toUpperCase()}` : /\d/.test(keyName) ? `Digit${keyName}` : '', keyCode: keyName.toUpperCase().charCodeAt(0), text: mods & ~8 ? undefined : keyName }
    : null);
  if (!k) throw new Error(`Unknown key "${keyName}"`);
  const base = { key: k.key ?? keyName, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, modifiers: mods };
  await send(tabId, 'Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...base, ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) });
  await send(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

async function mouse(tabId, x, y, { clickCount = 1, hoverOnly = false } = {}) {
  await send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  if (hoverOnly) return;
  for (let i = 1; i <= clickCount; i++) {
    await send(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: i });
    await send(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: i });
  }
}

const inPage = async (tabId, func, ...args) => (await chrome.scripting.executeScript({ target: { tabId }, func, args }))[0]?.result;

async function at(tabId, selector) {
  const r = await inPage(tabId, locate, selector);
  if (!r) throw new Error('The page did not answer.');
  if (r.error) throw new Error(r.error);
  if (r.disabled) throw new Error(`${selector} is disabled.`);
  return r;
}

export async function act(tab, steps) {
  const done = [];
  for (const [i, step] of steps.entries()) {
    try {
      switch (step.action) {
        case 'click':
        case 'dblclick':
        case 'hover': {
          const r = step.selector ? await at(tab.id, step.selector) : { x: step.x, y: step.y };
          if (r.x == null) throw new Error('Give a selector, or x and y.');
          await mouse(tab.id, r.x, r.y, { clickCount: step.action === 'dblclick' ? 2 : 1, hoverOnly: step.action === 'hover' });
          break;
        }
        case 'type':
        case 'fill': {
          if (step.selector) {
            const r = await at(tab.id, step.selector);
            await mouse(tab.id, r.x, r.y);
          }
          if (step.action === 'fill') {
            const p = await inPage(tab.id, pageStep, { action: 'prepare_fill', selector: step.selector });
            if (p?.error) throw new Error(p.error);
            if (!step.text) await press(tab.id, 'Backspace');
          }
          if (step.text) await send(tab.id, 'Input.insertText', { text: step.text });
          break;
        }
        case 'press':
          if (!step.key) throw new Error('press needs key.');
          await press(tab.id, step.key);
          break;
        case 'check':
        case 'uncheck': {
          const r = await at(tab.id, step.selector);
          if (r.checked !== (step.action === 'check')) await mouse(tab.id, r.x, r.y);
          break;
        }
        case 'select':
        case 'focus':
        case 'scroll': {
          const r = await inPage(tab.id, pageStep, step);
          if (r?.error) throw new Error(r.error);
          break;
        }
        case 'wait':
          await new Promise((res) => setTimeout(res, Math.min(step.timeout_ms ?? 1000, 20000)));
          break;
        case 'wait_for': {
          const until = Date.now() + Math.min(step.timeout_ms ?? 5000, 20000);
          let found = false;
          while (Date.now() < until) {
            const r = await inPage(tab.id, pageStep, { action: 'probe', selector: step.selector, text: step.text }).catch(() => null);
            if (r?.found) {
              found = true;
              break;
            }
            await new Promise((res) => setTimeout(res, 250));
          }
          if (!found) throw new Error(`Timed out waiting for ${step.selector ?? `"${step.text}"`}.`);
          break;
        }
        default:
          throw new Error(`Unknown action "${step.action}".`);
      }
      done.push(step.action);
    } catch (e) {
      const t = await chrome.tabs.get(tab.id).catch(() => tab);
      return { content: JSON.stringify({ ok: false, failed_step: i + 1, action: step.action, error: String(e?.message || e), completed: done, url: t.url, title: t.title }), isError: true };
    }
  }
  await new Promise((res) => setTimeout(res, 150));
  const t = await chrome.tabs.get(tab.id).catch(() => tab);
  return { content: JSON.stringify({ ok: true, completed: done.length, url: t.url, title: t.title }) };
}
