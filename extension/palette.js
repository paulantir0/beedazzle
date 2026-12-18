// The keybind menu (Ctrl+Shift+K by default; change it at chrome://extensions/shortcuts). Injected
// into the page as a content script; everything lives in a closed shadow root so the page's styles
// can't reach it and it can't break the page. Pressing the shortcut again closes it.
// It is a sheet of frosted glass that drops in from the top with a honey glow around it; the glow
// fades once the menu has landed and comes back while the agent is working on a message. Like
// beedazzle.app it is white with black type and honey yellow for the things to press, and it follows
// the system setting: near-black with white type in dark mode.
(() => {
  if (window.__beedazzlePalette) return window.__beedazzlePalette.toggle();

  const host = document.createElement('beedazzle-menu');
  host.style.cssText = 'all: initial; position: fixed; inset: 0 0 auto 0; z-index: 2147483647; display: block; pointer-events: none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; }
  .wrap {
    --label: #000000; --secondary: #5f5f59; --separator: #e9e9e5; --fill: rgba(0,0,0,.05); --sel: #fff3bd;
    --material: rgba(255,255,255,.9); --solid: #ffffff; --edge: rgba(0,0,0,.1); --tint: #ffd739; --tint-hover: #f3ca27; --on-tint: #000000;
    --track: #dcdcd6; --knob: #ffffff; --knob-shadow: 0 1px 2px rgba(0,0,0,.25); --ok: #1f8a3b; --bad: #b42318; --focus: #000000;
    --key: #ffffff; --key-edge: #d4d4ce; --hc-secondary: #3d3d38; --hc-edge: rgba(0,0,0,.45);
    --shadow: 0 24px 60px rgba(0,0,0,.16), 0 4px 14px rgba(0,0,0,.08);
    --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "URW Palladio L", P052, Georgia, serif;
    pointer-events: auto; position: fixed; top: 14px; left: 0; right: 0; margin: 0 auto;
    width: min(600px, calc(100vw - 24px)); border-radius: 14px; color: var(--label); color-scheme: light;
    font: 400 15px/20px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", "Segoe UI", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
    animation: drop 460ms cubic-bezier(.2,.85,.25,1);
  }
  @media (prefers-color-scheme: dark) {
    .wrap {
      --label: #f6f6f2; --secondary: #a3a39b; --separator: rgba(255,255,255,.1); --fill: rgba(255,255,255,.08); --sel: rgba(255,215,57,.14);
      --material: rgba(18,18,16,.92); --solid: #141412; --edge: rgba(255,255,255,.14); --tint-hover: #ffe164;
      --track: rgba(255,255,255,.18); --knob: #a3a39b; --knob-shadow: none; --ok: #7fd491; --bad: #ff9a8b; --focus: #ffd739;
      --key: rgba(255,255,255,.06); --key-edge: rgba(255,255,255,.14); --hc-secondary: #d0d0c8; --hc-edge: rgba(255,255,255,.5);
      --shadow: 0 24px 60px rgba(0,0,0,.5), 0 4px 14px rgba(0,0,0,.35);
      color-scheme: dark;
    }
  }
  /* .wrap only ever animates transform: opacity on an ancestor of .sheet would stop its backdrop blur from
     seeing the page. The reduced-motion fade is on .sheet itself for the same reason. */
  @keyframes drop { from { transform: translateY(calc(-100% - 24px)); } }
  @keyframes fade { from { opacity: 0; } }

  /* The glow: one rotating wheel of honey, shown twice. .halo is blurred and spills past the edge; .rim is masked
     down to a 2px ring. Both are invisible until .wrap has .lit, and only spin while they are visible. */
  .aura { position: absolute; overflow: hidden; pointer-events: none; opacity: 0; transition: opacity 700ms ease; }
  .wrap.lit .aura { opacity: 1; transition-duration: 300ms; }
  .halo { inset: -6px; border-radius: 20px; filter: blur(18px) saturate(130%); }
  .rim { inset: -2px; border-radius: 16px; padding: 2px; mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0); }
  .aura i {
    position: absolute; left: 50%; top: 50%; width: 160%; aspect-ratio: 1; margin: -80% 0 0 -80%;
    background: conic-gradient(#ffd739, #ffc21a, #ffe98a, #ffb81f, #fff0b3, #ffcc33, #ffd739);
    animation: spin 5s linear infinite paused;
  }
  .wrap.lit .aura i { animation-play-state: running; }
  @keyframes spin { to { transform: rotate(1turn); } }

  .sheet {
    position: relative; border-radius: inherit; overflow: hidden; border: 1px solid var(--edge); background: var(--material);
    -webkit-backdrop-filter: blur(40px) saturate(140%); backdrop-filter: blur(40px) saturate(140%); box-shadow: var(--shadow);
  }
  .ask { display: flex; align-items: center; gap: 12px; padding: 12px 12px 8px 16px; }
  .mark { width: 28px; height: 28px; flex: none; }
  input.q { flex: 1; min-width: 0; height: 36px; border: 0; outline: 0; background: transparent; color: var(--label); font: 400 19px/24px var(--serif); letter-spacing: -.01em; }
  input.q::placeholder { color: var(--secondary); }
  button { font: inherit; color: inherit; cursor: pointer; }
  .send { width: 30px; height: 30px; flex: none; display: grid; place-items: center; padding: 0; border: 0; border-radius: 50%; background: var(--tint); color: var(--on-tint); transition: background-color 160ms ease, transform 160ms ease; }
  .send:not(:disabled):hover { background: var(--tint-hover); }
  .send svg { width: 14px; height: 14px; }
  .send:disabled { background: var(--fill); color: var(--secondary); cursor: default; }
  .send:not(:disabled):active { transform: scale(.92); }
  .status { display: flex; align-items: center; gap: 7px; padding: 0 16px 12px; font-size: 12px; line-height: 16px; color: var(--secondary); }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--secondary); flex: none; }
  .dot.ok { background: var(--ok); } .dot.bad { background: var(--bad); }
  .status .keys { margin-left: auto; display: flex; gap: 4px; }
  kbd { min-width: 18px; padding: 0 5px; border: 1px solid var(--key-edge); border-bottom-width: 2px; border-radius: 4px; background: var(--key); color: var(--secondary); font-family: inherit; font-size: 11px; line-height: 14px; font-weight: 500; text-align: center; }
  .replies { max-height: 200px; overflow-y: auto; padding: 4px 0; border-top: 1px solid var(--separator); }
  .replies:empty { display: none; }
  .reply { padding: 6px 16px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .reply.me { color: var(--secondary); font-size: 13px; line-height: 18px; }
  .reply.err { color: var(--bad); font-size: 13px; line-height: 18px; }
  .head { display: flex; justify-content: space-between; padding: 10px 16px 4px; border-top: 1px solid var(--separator); font-size: 12px; line-height: 16px; font-weight: 600; color: var(--secondary); }
  ul { list-style: none; margin: 0; padding: 0 8px 8px; max-height: 264px; overflow-y: auto; }
  li { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 6px 8px; border-radius: 8px; }
  li:hover { background: var(--fill); }
  li.sel { background: var(--sel); }
  .name { flex: 1; min-width: 0; }
  .name b { font-weight: 500; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .name span { display: block; font-size: 13px; line-height: 18px; color: var(--secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  /* On is a honey track with a black knob; off is a grey track with a pale one. */
  .switch { position: relative; width: 40px; height: 24px; flex: none; padding: 0; border: 0; border-radius: 12px; background: var(--track); transition: background-color 200ms ease; }
  .switch::after { content: ""; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--knob); box-shadow: var(--knob-shadow); transition: transform 200ms cubic-bezier(.3,.7,.3,1), background-color 200ms ease; }
  .switch[aria-checked="true"] { background: var(--tint); }
  .switch[aria-checked="true"]::after { transform: translateX(16px); background: #000000; box-shadow: none; }
  .empty { padding: 2px 8px 6px; color: var(--secondary); font-size: 13px; line-height: 18px; }
  .foot { display: flex; gap: 4px; padding: 6px 8px; border-top: 1px solid var(--separator); }
  .ghost { height: 30px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: var(--label); font-size: 13px; font-weight: 500; }
  .ghost:hover { background: var(--fill); }
  .foot .close { margin-left: auto; color: var(--secondary); }
  .foot .close:hover { color: var(--label); }
  :focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  .reply.crew { display: flex; align-items: center; gap: 8px; padding-top: 4px; padding-bottom: 4px; }
  .clawd { width: 32px; height: 32px; flex: none; background: center / contain no-repeat; animation: bob 1.6s ease-in-out infinite; }
  .clawd.once { animation: hop .45s ease-out 2; }
  @keyframes bob { 50% { transform: translateY(-3px) rotate(-5deg); } }
  @keyframes hop { 40% { transform: translateY(-6px) scale(1.06); } }
  @media (prefers-reduced-motion: reduce) {
    .wrap { animation: none; }
    .sheet { animation: fade 200ms ease; }
    .aura i, .clawd { animation: none; }
    .send, .switch, .switch::after { transition: none; }
  }
  @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
    .sheet { background: var(--solid); -webkit-backdrop-filter: none; backdrop-filter: none; }
    .wrap { --secondary: var(--hc-secondary); --edge: var(--hc-edge); }
  }
</style>
<div class="wrap" role="dialog" aria-label="BeeDazzle">
  <div class="aura halo" aria-hidden="true"><i></i></div>
  <div class="aura rim" aria-hidden="true"><i></i></div>
  <div class="sheet">
    <form class="ask">
      <svg class="mark" viewBox="3 3 34 34" aria-hidden="true"><rect x="3" y="3" width="34" height="34" rx="9" fill="#ffd739"/><path fill="#000" d="M12 10h9c7 0 9 8 3 10 8 2 6 11-2 11H12zm6 4v5h3c3 0 3-5 0-5zm0 9v5h4c3 0 3-5 0-5z"/></svg>
      <input class="q" type="text" autocomplete="off" spellcheck="false" placeholder="Ask your agent to change this page" aria-label="Ask your agent to change this page" maxlength="4000">
      <button class="send" type="submit" aria-label="Ask" title="Ask" disabled><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13V3.5M3.75 7.5L8 3.25l4.25 4.25" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    </form>
    <div class="status"><span class="dot"></span><span class="label">Connecting…</span><span class="keys"><kbd>↑</kbd><kbd>↓</kbd><kbd>Space</kbd><kbd>Esc</kbd></span></div>
    <div class="replies" aria-live="polite"></div>
    <div class="head"><span>Changes on this site</span><span class="count"></span></div>
    <ul role="listbox" aria-label="Changes on this site"></ul>
    <div class="foot"><button class="ghost panel" type="button">Open panel</button><button class="ghost close" type="button">Close</button></div>
  </div>
</div>`;

  const $ = (s) => root.querySelector(s);
  const input = $('input.q');
  const list = $('ul');
  const replies = $('.replies');
  let mods = [];
  let sel = -1;

  // Lights the glow for `ms`, then lets it fade. One timer, so a later call replaces an earlier one.
  const wrap = $('.wrap');
  const LANDING = 1800; // the sweep as the menu drops in
  const WORKING = 90000; // the longest it stays lit waiting for the agent
  const ANSWERED = 1400; // a last turn when the answer arrives
  let dim = 0;
  function glow(ms) {
    wrap.classList.add('lit');
    clearTimeout(dim);
    dim = setTimeout(() => wrap.classList.remove('lit'), ms);
  }

  const send = (msg) => chrome.runtime.sendMessage(msg).catch((e) => ({ ok: false, error: String(e?.message || e) }));

  function addReply(text, cls = '') {
    const div = document.createElement('div');
    div.className = `reply ${cls}`;
    div.textContent = text;
    replies.append(div);
    replies.scrollTop = replies.scrollHeight;
  }

  // The bee-cat next to a line: it bobs while the agent works and hops when it answers.
  function crewLine(text, once = false) {
    const div = document.createElement('div');
    div.className = 'reply me crew';
    const clawd = document.createElement('span');
    clawd.setAttribute('aria-hidden', 'true');
    setClawd(clawd, once);
    const t = document.createElement('span');
    t.textContent = text;
    div.append(clawd, t);
    replies.append(div);
    replies.scrollTop = replies.scrollHeight;
    return div;
  }
  function setClawd(el, once) {
    el.className = `clawd${once ? ' once' : ''}`;
    el.style.backgroundImage = `url("${chrome.runtime.getURL('icons/cat-bee.png')}")`;
  }
  let waiting = null;

  function renderStatus(state) {
    const s = state?.status ?? {};
    const dot = $('.dot');
    let label;
    if (state?.mode === 'api') label = s.provider === 'BeeDazzle' ? 'Using BeeDazzle AI' : `Using your ${s.provider || 'own'} API key`;
    else if (state?.mode === 'cloud' && !s.linked) label = 'Not linked: link this browser in Advanced settings';
    else if (!s.connected) label = state?.mode === 'local' ? 'Local bridge not running' : state?.mode === 'cloud' ? 'Reconnecting to BeeDazzle…' : 'Not connected to the BeeDazzle app';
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
    const r = await send({ type: 'beedazzle-toggle-mod', id: m.id, enabled: m.enabled });
    if (r?.ok === false) {
      m.enabled = !m.enabled;
      renderMods();
      addReply(r.error, 'err');
    }
  }

  async function refresh() {
    const state = await send({ type: 'beedazzle-palette-state' });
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
    const r = await send({ type: 'beedazzle-chat', text });
    if (r?.ok === false) return addReply(r.error, 'err');
    waiting = crewLine(r?.agentListening ? 'Sent. Your agent is on it.' : 'Sent. It will be picked up when your agent next listens.');
    glow(WORKING);
  });
  input.addEventListener('input', () => ($('.send').disabled = !input.value.trim()));
  $('.close').addEventListener('click', () => toggle_(false));
  $('.panel').addEventListener('click', () => send({ type: 'beedazzle-open-panel' }));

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
    if (msg?.type === 'beedazzle-reply' && host.isConnected) {
      const clawd = waiting?.querySelector('.clawd');
      if (clawd) setClawd(clawd, true);
      waiting = null;
      glow(ANSWERED);
      addReply(msg.text);
      refresh();
    }
  });

  function toggle_(show = !host.isConnected) {
    if (show) {
      document.documentElement.append(host);
      document.addEventListener('mousedown', outside, true);
      sel = -1;
      glow(waiting ? WORKING : LANDING);
      refresh();
      setTimeout(() => input.focus(), 0);
      send({ type: 'beedazzle-track', event: 'palette_opened' }); // usage analytics: that it opened, nothing more
    } else {
      host.remove();
      document.removeEventListener('mousedown', outside, true);
    }
  }

  window.__beedazzlePalette = { toggle: () => toggle_() };
  toggle_(true);
})();
