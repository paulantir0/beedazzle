// Runs in a named isolated world (Electron or WebKit). No native bridge is exposed.
(async () => {
  const version = '0.10.0';
  const previous = globalThis.BeeDazzleHarness;
  if (previous?.version === version) return;
  if (previous) {
    const result = await previous.invoke('apply_mods', { mods: [] });
    if (result?.isError) throw new Error('Reconnect the app to update its reconstruction runtime.');
    previous.dispose?.();
  }
  const running = new Map();
  const clean = id => {
    const old = running.get(id);
    if (!old) return;
    for (const fn of old.cleanups.reverse()) { try { fn(); } catch {} }
    if (old.sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== old.sheet);
    old.style?.remove(); running.delete(id);
  };
  const keepStyles = () => {
    for (const { sheet, style } of running.values()) {
      if (sheet && !document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      if (style && !style.isConnected) (document.head || document.documentElement)?.append(style);
    }
  };
  const safeHTML = el => {
    const copy = el.cloneNode(true);
    for (const input of copy.querySelectorAll('input,textarea,[contenteditable]')) { input.removeAttribute('value'); input.textContent = '[editable content omitted]'; }
    if (copy.matches('input,textarea,[contenteditable]')) { copy.removeAttribute('value'); copy.textContent = '[editable content omitted]'; }
    for (const e of copy.querySelectorAll('script,style')) e.remove();
    return copy.outerHTML.slice(0, 6000);
  };
  async function invoke(name, args = {}, scripts = {}) {
    try {
      if (name === 'apply_mods') {
        const mods = args.mods.filter(m => m.enabled !== false);
        const wanted = new Set(mods.map(m => m.id));
        for (const id of running.keys()) if (!wanted.has(id)) clean(id);
        for (const mod of mods) {
          const signature = JSON.stringify([mod.css, mod.js]);
          if (running.get(mod.id)?.signature === signature) continue;
          clean(mod.id);
          const record = { signature, cleanups: [], style: null, sheet: null };
          running.set(mod.id, record);
          try {
            if (mod.css?.trim()) {
              if (typeof CSSStyleSheet !== 'undefined' && 'adoptedStyleSheets' in document) {
                // CSSOM sheets work with strict app CSP without changing that
                // policy. Ordinary injected <style> tags may be silently blocked.
                const sheet = new CSSStyleSheet(); sheet.replaceSync(mod.css);
                document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]; record.sheet = sheet;
              } else {
                const style = document.createElement('style'); style.dataset.beedazzleMod = mod.id; style.textContent = mod.css;
                (document.head || document.documentElement).append(style); record.style = style;
              }
            }
            if (mod.js?.trim()) {
              if (!mod.js.includes('onCleanup(')) throw new Error('JavaScript reconstruction must register onCleanup(fn) so Undo can restore the UI.');
              const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
              const execute = scripts[mod.id] || new AsyncFunction('onCleanup', 'storage', mod.js);
              const prefix = 'beedazzle:mod:' + mod.id + ':';
              const storage = {
                get(key, fallback = null) { const raw = localStorage.getItem(prefix + key); return raw === null ? fallback : JSON.parse(raw); },
                set(key, value) { localStorage.setItem(prefix + key, JSON.stringify(value)); },
                delete(key) { localStorage.removeItem(prefix + key); }
              };
              await execute(fn => { if (typeof fn !== 'function') throw new Error('Cleanup must be a function.'); record.cleanups.push(fn); }, storage);
            }
          } catch (e) { clean(mod.id); throw e; }
        }
        keepStyles();
        return { content: JSON.stringify({ applied: [...running.keys()] }) };
      }
      if (name === 'query_page') {
        const found = [...document.querySelectorAll(args.selector)];
        return { content: JSON.stringify({ count: found.length, elements: found.slice(0, args.limit || 5).map(safeHTML) }) };
      }
      if (name === 'get_page') {
        const root = args.selector ? document.querySelector(args.selector) : document.body;
        if (!root) throw new Error('Page is loading, or the selector did not match.');
        const max = Math.min(args.max_chars || 30000, 40000), lines = [];
        let length = 0;
        function walk(el, depth = 0) {
          if (length >= max || depth > 18 || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG'].includes(el.tagName)) return;
          const attrs = ['id','class','role','aria-label','data-bd-sidebar','data-bd-document','data-bd-messages','data-testid'].filter(a => el.hasAttribute(a)).map(a => `${a}=${JSON.stringify(el.getAttribute(a)?.slice(0, 160))}`).join(' ');
          const direct = el.matches('input,textarea,[contenteditable=true]') ? '[editable content omitted]' : [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join(' ').trim().slice(0, 250);
          const line = `${' '.repeat(depth)}<${el.tagName.toLowerCase()} ${attrs}> ${direct}`;
          lines.push(line); length += line.length;
          if (!el.matches('input,textarea,[contenteditable=true]')) for (const child of el.children) walk(child, depth + 1);
        }
        walk(root);
        return { content: JSON.stringify({ url: location.href, title: document.title, outline: lines.join('\n').slice(0, max), truncated: length >= max }) };
      }
      throw new Error('Unsupported harness operation.');
    } catch (e) { return { content: e.message || String(e), isError: true }; }
  }
  let observer;
  globalThis.BeeDazzleHarness = { version, invoke, dispose() { observer?.disconnect(); for (const id of running.keys()) clean(id); delete globalThis.BeeDazzleHarness; } };
  if (typeof MutationObserver !== 'undefined') { observer = new MutationObserver(keepStyles); observer.observe(document, { childList: true, subtree: true }); }
})();
