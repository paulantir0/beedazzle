// Functions injected into the page with chrome.scripting.executeScript. Each must be
// self-contained: Chrome serializes the function body and runs it inside the tab.

// A compact outline of the page's DOM (or of the first element matching `selector`): tags, the
// attributes useful for selectors, and short text. Scripts, styles and SVG internals are left out.
export function pageOutline(maxChars, selector) {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'IFRAME']);
  const ATTRS = ['id', 'class', 'role', 'aria-label', 'data-testid', 'name', 'type', 'placeholder', 'href', 'title', 'alt', 'value'];
  const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
  let out = '';
  let truncated = false;
  const root = selector ? document.querySelector(selector) : document.body || document.documentElement;
  if (!root) return { url: location.href, title: document.title, outline: '', truncated: false, error: `Nothing matches ${selector}` };

  function walk(node, depth) {
    if (out.length > maxChars) {
      truncated = true;
      return;
    }
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.replace(/\s+/g, ' ').trim();
      if (text) out += ' '.repeat(depth) + clip(text, 120) + '\n';
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || SKIP.has(node.tagName)) return;
    const tag = node.tagName.toLowerCase();
    let attrs = '';
    for (const name of ATTRS) {
      const value = node.getAttribute(name);
      if (value) attrs += ` ${name}="${clip(value.replace(/\s+/g, ' '), name === 'class' ? 80 : 60)}"`;
    }
    if (tag === 'svg') {
      out += ' '.repeat(depth) + `<svg${attrs}/>\n`;
      return;
    }
    out += ' '.repeat(depth) + `<${tag}${attrs}>\n`;
    if (node.shadowRoot) for (const child of node.shadowRoot.childNodes) walk(child, depth + 1);
    for (const child of node.childNodes) walk(child, depth + 1);
  }

  walk(root, 0);
  return { url: location.href, title: document.title, outline: out, truncated };
}

// The visible text of the page (or of one element), cut at maxChars.
export function pageText(maxChars, selector) {
  const root = selector ? document.querySelector(selector) : document.body;
  if (!root) return { url: location.href, title: document.title, text: '', error: `Nothing matches ${selector}` };
  const text = (root.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
  return { url: location.href, title: document.title, text: text.slice(0, maxChars), truncated: text.length > maxChars };
}

// The real HTML of up to `limit` elements matching a CSS selector.
export function queryPage(selector, limit) {
  let elements;
  try {
    elements = [...document.querySelectorAll(selector)];
  } catch (e) {
    return { error: `Invalid selector: ${e.message}` };
  }
  return {
    count: elements.length,
    elements: elements.slice(0, limit).map((el) => {
      const html = el.outerHTML;
      return html.length > 3000 ? html.slice(0, 3000) + '…(cut at 3000 characters)' : html;
    }),
  };
}

// Visible elements whose text (or label) contains `text`, smallest first, each with a selector
// that uniquely matches it. Used by `find` and by act's "text=" selectors.
export function findText(text, limit) {
  const needle = String(text).toLowerCase().trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0;
  };
  const labelOf = (el) => [el.innerText, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('placeholder'), el.value, el.alt]
    .filter((x) => typeof x === 'string').join(' ').replace(/\s+/g, ' ').trim();
  const cssPath = (el) => {
    if (el.id && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`;
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      if (node.id && document.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      const tag = node.tagName.toLowerCase();
      const siblings = node.parentElement ? [...node.parentElement.children].filter((c) => c.tagName === node.tagName) : [];
      parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag);
    }
    return parts.join(' > ');
  };
  const hits = [];
  for (const el of document.querySelectorAll('body *')) {
    if (['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName)) continue;
    const label = labelOf(el);
    if (!label || !label.toLowerCase().includes(needle) || !visible(el)) continue;
    hits.push({ el, label });
  }
  // Keep the innermost matches: drop elements that contain another match.
  const inner = hits.filter((h) => !hits.some((o) => o !== h && h.el.contains(o.el)));
  const interactive = (el) => el.matches('a, button, input, select, textarea, [role=button], [role=link], [role=menuitem], [role=tab], [onclick], [tabindex]');
  inner.sort((a, b) => Number(interactive(b.el)) - Number(interactive(a.el)) || a.label.length - b.label.length);
  return {
    count: inner.length,
    matches: inner.slice(0, limit).map(({ el, label }) => {
      const r = el.getBoundingClientRect();
      return {
        selector: cssPath(el), tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), text: label.slice(0, 160),
        interactive: interactive(el), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2),
      };
    }),
  };
}

// Scrolls an element into view and reports where its center is (CSS pixels), for real mouse
// events. `text=Label` selects by visible text.
export function locate(selector) {
  let el = null;
  if (selector.startsWith('text=')) {
    const needle = selector.slice(5).toLowerCase().trim();
    let best = null;
    for (const node of document.querySelectorAll('body *')) {
      const label = [node.innerText, node.getAttribute('aria-label'), node.value].filter((x) => typeof x === 'string').join(' ').toLowerCase();
      if (!label.includes(needle)) continue;
      const r = node.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (!best || best.contains(node)) best = node;
    }
    el = best;
  } else {
    try {
      el = document.querySelector(selector);
    } catch (e) {
      return { error: `Invalid selector: ${e.message}` };
    }
  }
  if (!el) return { error: `Nothing matches ${selector}` };
  el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  return {
    x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height,
    tag: el.tagName.toLowerCase(), type: el.type ?? null, checked: el.checked ?? null, disabled: !!el.disabled,
    dpr: devicePixelRatio,
  };
}

// Helpers act runs in the page for steps that don't need real input events.
export function pageStep(step) {
  const find = (s) => {
    if (!s) return document.activeElement;
    try {
      return document.querySelector(s);
    } catch {
      return null;
    }
  };
  const el = find(step.selector);
  switch (step.action) {
    case 'focus':
      if (!el) return { error: `Nothing matches ${step.selector}` };
      el.focus();
      return { ok: true };
    case 'select': {
      if (!el || el.tagName !== 'SELECT') return { error: `${step.selector} is not a <select>` };
      const want = String(step.value ?? '');
      const opt = [...el.options].find((o) => o.value === want) ?? [...el.options].find((o) => o.label.trim().toLowerCase() === want.toLowerCase());
      if (!opt) return { error: `No option "${want}" in ${step.selector}` };
      el.value = opt.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true };
    }
    case 'prepare_fill': {
      if (!el) return { error: `Nothing matches ${step.selector}` };
      el.focus();
      if (typeof el.select === 'function') el.select();
      else if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
      return { ok: true };
    }
    case 'scroll':
      if (step.selector) {
        if (!el) return { error: `Nothing matches ${step.selector}` };
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
      } else {
        scrollBy({ left: step.x ?? 0, top: step.y ?? 600, behavior: 'instant' });
      }
      return { ok: true, scrollY: Math.round(scrollY) };
    case 'probe': {
      if (step.selector) return { found: !!el };
      return { found: (document.body?.innerText ?? '').toLowerCase().includes(String(step.text ?? '').toLowerCase()) };
    }
  }
  return { error: `Unknown step ${step.action}` };
}
