// The agent's replies as Markdown: paragraphs, headings, lists (nested), quotes, rules, tables, code
// blocks with a Copy button, and inline bold, italic, strikethrough, code and links. It builds DOM
// nodes and never parses HTML, so a reply can't put markup or script on the panel; links open only
// for http(s) and mailto.

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const el = (tag, cls, ...children) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
};
const indent = (line) => line.match(/^\s*/)[0].replace(/\t/g, '    ').length;
const startsBlock = (line, next) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line)
  || ITEM.test(line) || (line.includes('|') && TABLE_RULE.test(next || '') && (next || '').includes('-'));

export function renderMarkdown(text) {
  const root = el('div', 'md');
  root.append(...blocks(String(text).replace(/\r\n?/g, '\n').split('\n')));
  return root;
}

function blocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = line.match(FENCE))) {
      const close = new RegExp(`^ {0,3}${m[1][0] === '`' ? '`' : '~'}{${m[1].length},}\\s*$`);
      const body = [];
      for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(lines[i]);
      i++;
      out.push(codeBlock(body.join('\n'), m[2]));
    } else if ((m = line.match(HEADING))) {
      out.push(el(`h${Math.min(m[1].length + 2, 6)}`, null, ...inline(m[2])));
      i++;
    } else if (RULE.test(line)) {
      out.push(el('hr'));
      i++;
    } else if (QUOTE.test(line)) {
      const body = [];
      for (; i < lines.length && lines[i].trim() && (QUOTE.test(lines[i]) || !startsBlock(lines[i], lines[i + 1])); i++) body.push(lines[i].replace(QUOTE, ''));
      out.push(el('blockquote', null, ...blocks(body)));
    } else if (ITEM.test(line)) {
      i = list(lines, i, out);
    } else if (line.includes('|') && TABLE_RULE.test(lines[i + 1] || '') && lines[i + 1].includes('-')) {
      i = table(lines, i, out);
    } else {
      const body = [line];
      for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1]); i++) body.push(lines[i]);
      out.push(el('p', null, ...inline(body.map((l) => l.trim()).join('\n'))));
    }
  }
  return out;
}

// A list and the lists inside it: an item's own lines (indented under it) are parsed as blocks.
function list(lines, i, out) {
  const first = lines[i].match(ITEM);
  const ordered = /\d/.test(first[2]);
  const base = indent(first[1]);
  const node = el(ordered ? 'ol' : 'ul');
  if (ordered && parseInt(first[2], 10) !== 1) node.start = parseInt(first[2], 10);
  const items = [];
  let blank = false;
  for (; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(ITEM);
    if (m && indent(m[1]) <= base + 1) {
      if (/\d/.test(m[2]) !== ordered) break;
      items.push({ lines: [m[3]], offset: indent(m[1]) + m[2].length + 1 });
      blank = false;
    } else if (!line.trim()) {
      blank = true;
      items.at(-1).lines.push('');
    } else if (indent(line) > base) {
      const item = items.at(-1);
      item.lines.push(line.replace(/\t/g, '    ').slice(Math.min(indent(line), item.offset)));
      blank = false;
    } else if (!blank && !startsBlock(line, lines[i + 1])) {
      items.at(-1).lines.push(line.trim());
    } else break;
  }
  for (const item of items) {
    while (item.lines.length && !item.lines.at(-1).trim()) item.lines.pop();
    node.append(el('li', null, ...blocks(item.lines)));
  }
  out.push(node);
  return i;
}

function table(lines, i, out) {
  const cells = (line) => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  const head = cells(lines[i]);
  const align = cells(lines[i + 1]).map((c) => (c.endsWith(':') ? (c.startsWith(':') ? 'center' : 'right') : ''));
  const row = (values, tag) => el('tr', null, ...head.map((_, k) => {
    const cell = el(tag, null, ...inline(values[k] ?? ''));
    if (align[k]) cell.style.textAlign = align[k];
    return cell;
  }));
  const body = el('tbody');
  for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) body.append(row(cells(lines[i]), 'td'));
  out.push(el('div', 'table', el('table', null, el('thead', null, row(head, 'th')), body)));
  return i;
}

function codeBlock(code, lang) {
  const copy = el('button', 'copy', 'Copy');
  copy.type = 'button';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Couldn’t copy';
    }
    setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
  });
  return el('div', 'code', el('div', 'code-head', el('span', null, lang || 'Code'), copy), el('pre', null, el('code', null, code)));
}

// Inline marks, earliest first; at the same place the one listed first wins.
const MARKS = [
  ['escape', /\\([\\`*_{}[\]()#+\-.!~|>])/],
  ['code', /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/],
  ['link', /\[((?:[^\][]|\[[^\]]*\])+)\]\(\s*<?([^\s()<>]+(?:\([^\s()]*\))?)>?(?:\s+"[^"]*")?\s*\)/],
  ['auto', /<((?:https?:\/\/|mailto:)[^\s<>]+)>/],
  ['url', /\bhttps?:\/\/[^\s<>]*[^\s<>.,:;"')\]!?*_~]/],
  ['strong', /\*\*(?=\S)([\s\S]*?\S)\*\*|(?<![\w])__(?=\S)([\s\S]*?\S)__(?![\w])/],
  ['del', /~~(?=\S)([\s\S]*?\S)~~/],
  ['em', /\*(?=[^\s*])((?:\*\*[\s\S]+?\*\*|[^*])*?[^\s*])\*(?!\*)|(?<![\w])_(?=\S)([^_]*?\S)_(?![\w])/],
];
const SAFE_URL = /^(https?:\/\/|mailto:)/i;

function inline(text) {
  const out = [];
  let rest = text;
  while (rest) {
    let best = null;
    for (const [kind, re] of MARKS) {
      const m = rest.match(re);
      if (m && (!best || m.index < best.m.index)) best = { kind, m };
    }
    if (!best) { out.push(...plain(rest)); break; }
    const { kind, m } = best;
    if (m.index) out.push(...plain(rest.slice(0, m.index)));
    out.push(mark(kind, m));
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

function mark(kind, m) {
  if (kind === 'escape') return document.createTextNode(m[1]);
  if (kind === 'code') return el('code', null, m[2].length > 2 && m[2].startsWith(' ') && m[2].endsWith(' ') ? m[2].slice(1, -1) : m[2]);
  if (kind === 'strong') return el('strong', null, ...inline(m[1] ?? m[2]));
  if (kind === 'em') return el('em', null, ...inline(m[1] ?? m[2]));
  if (kind === 'del') return el('del', null, ...inline(m[1]));
  const [label, href] = kind === 'link' ? [inline(m[1]), m[2]] : [[m[1] ?? m[0]], m[1] ?? m[0]];
  if (!SAFE_URL.test(href)) return el('span', null, ...label);
  const a = el('a', null, ...label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

// Text with its line breaks kept.
function plain(text) {
  const out = [];
  text.split('\n').forEach((part, k) => {
    if (k) out.push(el('br'));
    if (part) out.push(document.createTextNode(part));
  });
  return out;
}
