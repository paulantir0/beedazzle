// The keybind menu (Ctrl+Shift+K by default; change it at chrome://extensions/shortcuts). Injected
// into the page as a content script; everything lives in a closed shadow root so the page's styles
// can't reach it and it can't break the page. Pressing the shortcut again closes it.
(() => {
  if (window.__tamperagentPalette) return window.__tamperagentPalette.toggle();

  const host = document.createElement('tamperagent-menu');
  host.style.cssText = 'all: initial; position: fixed; inset: 0 0 auto 0; z-index: 2147483647; display: block; pointer-events: none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; }
  .wrap {
    --canvas: #ffffff; --surface: #fafafa; --ink: #111111; --muted: #666666; --border: #e5e5e5; --border-strong: #c9c2b7;
    --action: #2c4a7c; --action-ink: #ffffff; --hover: rgba(17,17,17,.04); --focus: #0969da; --ok: #166534; --bad: #b42318;
    --shadow: 0 8px 24px rgba(0,0,0,.08), 0 1px 2px rgba(0,0,0,.05);
    pointer-events: auto; position: fixed; top: 12px; left: 50%; transform: translateX(-50%);
    width: min(560px, calc(100vw - 24px)); background: var(--canvas); color: var(--ink);
    border: 1px solid var(--border); border-radius: 6px; box-shadow: var(--shadow);
    font: 400 14px/20px Inter, system-ui, -apple-system, "Segoe UI", sans-serif; font-feature-settings: 'cv11', 'ss01';
    -webkit-font-smoothing: antialiased; overflow: hidden;
    animation: enter 160ms cubic-bezier(.16,1,.3,1);
  }
  @media (prefers-color-scheme: dark) {
    .wrap { --canvas: #11110f; --surface: #1b1a17; --ink: #f2eee6; --muted: #b8b0a4; --border: #34312b; --border-strong: #5a554b;
      --action: #9db9ea; --action-ink: #11110f; --hover: rgba(242,238,230,.05); --focus: #75b7ff; --ok: #9be5a6; --bad: #ffb4a8;
      --shadow: 0 8px 24px rgba(0,0,0,.32); }
  }
  @media (prefers-reduced-motion: reduce) { .wrap { animation: none; } }
  @keyframes enter { from { opacity: 0; transform: translate(-50%, -4px); } }
  .ask { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 12px; border-bottom: 1px solid var(--border); }
  .mark { width: 14px; height: 14px; flex: none; color: var(--action); }
  input.q { flex: 1; min-width: 0; height: 32px; border: 0; outline: 0; background: transparent; color: var(--ink); font: inherit; }
  input.q::placeholder { color: var(--muted); }
  button { font: inherit; color: inherit; cursor: pointer; }
  .send { height: 28px; padding: 0 10px; border-radius: 4px; border: 1px solid var(--action); background: var(--action); color: var(--action-ink); font-weight: 500; font-size: 13px; }
  .send:disabled { opacity: .5; cursor: default; }
  .status { display: flex; align-items: center; gap: 6px; padding: 6px 12px; font-size: 12px; line-height: 16px; color: var(--muted); border-bottom: 1px solid var(--border); background: var(--surface); }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--muted); flex: none; }
  .dot.ok { background: var(--ok); } .dot.bad { background: var(--bad); }
  .status .keys { margin-left: auto; }
  kbd { font: 500 11px/16px ui-monospace, Menlo, monospace; padding: 0 4px; border: 1px solid var(--border); border-radius: 4px; color: var(--muted); }
  .replies { max-height: 180px; overflow-y: auto; border-bottom: 1px solid var(--border); }
  .replies:empty { display: none; }
  .reply { padding: 8px 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .reply.me { color: var(--muted); font-size: 13px; }
  .reply.err { color: var(--bad); font-size: 13px; }
  .head { padding: 8px 12px 4px; font-size: 12px; line-height: 16px; color: var(--muted); display: flex; justify-content: space-between; }
  ul { list-style: none; margin: 0; padding: 0 0 4px; max-height: 240px; overflow-y: auto; }
  li { display: flex; align-items: center; gap: 10px; min-height: 36px; padding: 4px 12px; border-radius: 0; }
  li:hover, li.sel { background: var(--hover); }
  .name { flex: 1; min-width: 0; }
  .name b { font-weight: 500; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .name span { display: block; font-size: 12px; line-height: 16px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .switch { position: relative; width: 28px; height: 16px; border-radius: 8px; border: 1px solid var(--border-strong); background: var(--surface); flex: none; padding: 0; }
  .switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 10px; height: 10px; border-radius: 50%; background: var(--muted); transition: transform 120ms cubic-bezier(.2,0,0,1); }
  .switch[aria-checked="true"] { background: var(--action); border-color: var(--action); }
  .switch[aria-checked="true"]::after { transform: translateX(12px); background: var(--action-ink); }
  .empty { padding: 4px 12px 10px; color: var(--muted); font-size: 13px; }
  .foot { display: flex; gap: 4px; padding: 6px 8px; border-top: 1px solid var(--border); background: var(--surface); }
  .ghost { height: 28px; padding: 0 8px; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--muted); font-size: 13px; }
  .ghost:hover { color: var(--ink); background: var(--hover); }
  :focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .reply.crew { display: flex; align-items: center; gap: 8px; padding-top: 4px; padding-bottom: 4px; }
  .clawd { width: 32px; height: 32px; flex: none; background-repeat: no-repeat; background-size: 384px 192px; background-position: 0 calc(-32px * var(--row)); animation: play 1s steps(12) infinite; }
  .clawd.once { animation-iteration-count: 2; }
  @keyframes play { from { background-position-x: 0; } to { background-position-x: -384px; } }
  @media (prefers-reduced-motion: reduce) { .clawd { animation: none; } }
</style>
<div class="wrap" role="dialog" aria-label="TamperAgent">
  <form class="ask">
    <svg class="mark" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M1.5 5.5h13" stroke="currentColor" stroke-width="1.4"/><path d="M5 11l4.5-4.5 1.5 1.5L6.5 12.5H5z" fill="currentColor"/></svg>
    <input class="q" type="text" autocomplete="off" spellcheck="false" placeholder="Ask your agent to change this page" aria-label="Ask your agent to change this page" maxlength="4000">
    <button class="send" type="submit" disabled>Ask</button>
  </form>
  <div class="status"><span class="dot"></span><span class="label">Connecting…</span><span class="keys"><kbd>↑</kbd> <kbd>↓</kbd> <kbd>Space</kbd> <kbd>Esc</kbd></span></div>
  <div class="replies" aria-live="polite"></div>
  <div class="head"><span>Changes on this site</span><span class="count"></span></div>
  <ul role="listbox" aria-label="Changes on this site"></ul>
  <div class="foot"><button class="ghost panel" type="button">Open panel</button><button class="ghost close" type="button">Close</button></div>
</div>`;

  const $ = (s) => root.querySelector(s);
  const input = $('input.q');
  const list = $('ul');
  const replies = $('.replies');
  let mods = [];
  let sel = -1;

  const send = (msg) => chrome.runtime.sendMessage(msg).catch((e) => ({ ok: false, error: String(e?.message || e) }));

  function addReply(text, cls = '') {
    const div = document.createElement('div');
    div.className = `reply ${cls}`;
    div.textContent = text;
    replies.append(div);
    replies.scrollTop = replies.scrollHeight;
  }

  // A Clawd from the crew next to a line: the one in headphones listens while the agent works,
  // the captain cheers when it answers.
  function crewLine(text, who, row, once = false) {
    const div = document.createElement('div');
    div.className = 'reply me crew';
    const clawd = document.createElement('span');
    clawd.setAttribute('aria-hidden', 'true');
    setClawd(clawd, who, row, once);
    const t = document.createElement('span');
    t.textContent = text;
    div.append(clawd, t);
    replies.append(div);
    replies.scrollTop = replies.scrollHeight;
    return div;
  }
  function setClawd(el, who, row, once) {
    el.className = `clawd${once ? ' once' : ''}`;
    el.style.backgroundImage = `url("${chrome.runtime.getURL(`crew/${who}.webp`)}")`;
    el.style.setProperty('--row', row);
  }
  let waiting = null;

  function renderStatus(state) {
    const s = state?.status ?? {};
    const dot = $('.dot');
    let label;
    if (state?.mode === 'api') label = 'Claude answers with your API key';
    else if (state?.mode === 'cloud' && !s.linked) label = 'Not linked: open the panel to link this browser';
    else if (!s.connected) label = state?.mode === 'local' ? 'Local bridge not running' : 'Reconnecting to TamperAgent…';
    else label = s.agentListening ? 'Your agent is listening' : 'Connected. No agent is listening right now; messages wait for it.';
    dot.className = `dot ${state?.mode === 'api' || (s.connected && s.agentListening) ? 'ok' : s.connected ? '' : 'bad'}`;
    $('.label').textContent = label;
  }

  function renderMods() {
    $('.count').textContent = mods.length ? String(mods.length) : '';
    list.replaceChildren();
    if (!mods.length) {
      const p = document.createElement('div');
      p.className = 'empty';
      p.textContent = 'No changes here yet. Ask for one above.';
      list.append(p);
      return;
    }
    mods.forEach((m, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.classList.toggle('sel', i === sel);
      const name = document.createElement('div');
      name.className = 'name';
      const b = document.createElement('b');
      b.textContent = m.name;
      name.append(b);
      if (m.description) {
        const d = document.createElement('span');
        d.textContent = m.description;
        name.append(d);
      }
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'switch';
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', String(m.enabled));
      sw.setAttribute('aria-label', `${m.enabled ? 'Turn off' : 'Turn on'} ${m.name}`);
      sw.addEventListener('click', () => toggle(i));
      li.addEventListener('click', (e) => e.target === li && toggle(i));
      li.append(name, sw);
      list.append(li);
    });
  }

  async function toggle(i) {
    const m = mods[i];
    if (!m) return;
    m.enabled = !m.enabled;
    renderMods();
    const r = await send({ type: 'tamperagent-toggle-mod', id: m.id, enabled: m.enabled });
    if (r?.ok === false) {
      m.enabled = !m.enabled;
      renderMods();
      addReply(r.error, 'err');
    }
  }

  async function refresh() {
    const state = await send({ type: 'tamperagent-palette-state' });
    renderStatus(state);
    mods = state?.mods ?? [];
    if (sel >= mods.length) sel = mods.length - 1;
    renderMods();
  }

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    $('.send').disabled = true;
    addReply(text, 'me');
    const r = await send({ type: 'tamperagent-chat', text });
    if (r?.ok === false) addReply(r.error, 'err');
    else waiting = crewLine(r?.agentListening ? 'Sent. Your agent is on it.' : 'Sent. It will be picked up when your agent next listens.', 'headphones', 3);
  });
  input.addEventListener('input', () => ($('.send').disabled = !input.value.trim()));
  $('.close').addEventListener('click', () => toggle_(false));
  $('.panel').addEventListener('click', () => send({ type: 'tamperagent-open-panel' }));

  host.addEventListener('keydown', (e) => {
    e.stopPropagation(); // keep the page's own shortcuts out of the menu
    if (e.key === 'Escape') return toggle_(false);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!mods.length) return;
      sel = e.key === 'ArrowDown' ? Math.min(sel + 1, mods.length - 1) : sel - 1;
      if (sel < 0) {
        sel = -1;
        input.focus();
      } else {
        list.children[sel]?.querySelector('.switch')?.focus();
      }
      renderMods();
      if (sel >= 0) list.children[sel]?.querySelector('.switch')?.focus();
    }
  }, true);
  host.addEventListener('keyup', (e) => e.stopPropagation(), true);
  host.addEventListener('keypress', (e) => e.stopPropagation(), true);

  // Clicking outside closes it.
  const outside = (e) => {
    if (!e.composedPath().includes(host)) toggle_(false);
  };

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'tamperagent-reply' && host.isConnected) {
      const clawd = waiting?.querySelector('.clawd');
      if (clawd) setClawd(clawd, 'captain', 5, true);
      waiting = null;
      addReply(msg.text);
      refresh();
    }
  });

  function toggle_(show = !host.isConnected) {
    if (show) {
      document.documentElement.append(host);
      document.addEventListener('mousedown', outside, true);
      sel = -1;
      refresh();
      setTimeout(() => input.focus(), 0);
    } else {
      host.remove();
      document.removeEventListener('mousedown', outside, true);
    }
  }

  window.__tamperagentPalette = { toggle: () => toggle_() };
  toggle_(true);
})();
