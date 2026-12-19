// Next up. Work only with the issue list Linear has rendered in this window.
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const box = (className, ...children) => el('div', { className }, ...children);
const text = (label, className = '') => el('span', { textContent: label, className });
const btn = (name, onclick, className = '') => el('button', { type: 'button', onclick, className }, name);
function svg(parent, tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  parent?.append(node);
  return node;
}
const glyphs = {
  disk: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 3v18M4.2 7.5l15.6 9m0-9-15.6 9',
  shuffle:
    'M3 6h2c5 0 8 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3.7-1.8 5.3-4M14 9c1.4-1.9 2.6-3 4-3h3m-3-3 3 3-3 3',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M14 4v16',
  calendar: 'M9 19H5q-2 0-2-2V6q0-2 2-2h12q2 0 2 2v4M7 2v4m8-4v4M3 9h16M17 13v8m-4-4h8',
  check: 'm5 12 4.5 4.5L19 7',
  done: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0m-13 0 3 3 5-6',
  close: 'm6 6 12 12M6 18 18 6',
  all: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m3 9 3 3 5-6',
  empty: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2',
};
function icon(name, size = 16) {
  const node = svg(null, 'svg', {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'stroke-width': 1.7,
    'aria-hidden': true,
  });
  svg(node, 'path', { d: glyphs[name] });
  return node;
}
function describe(button, label) {
  button.title = label;
  button.setAttribute('aria-label', label);
}

const colors = ['#9f85ff', '#fda563', '#79d8ff', '#f48ac7', '#55dcab', '#fba262', '#8ab9ff', '#a895ff'];
const scope = ':is(main,[role="main"],[data-testid="issue-row"],[data-testid="issue-list"])';
const paths = scope + ' a[href*="/issue/"]:not([download])';
const tidy = (value) => (value || '').replace(/\s+/g, ' ').trim();
function parseIssue(anchor) {
  if (
    anchor.protocol !== location.protocol ||
    anchor.origin !== location.origin ||
    anchor.username ||
    anchor.password
  )
    return;
  const match = /^\/([a-z0-9_-]+)\/issue\/([a-z0-9_-]+-\d+)(?:\/|$)/i.exec(anchor.pathname);
  if (
    !match ||
    (location.protocol === 'https:' &&
      location.pathname.split('/')[1] &&
      location.pathname.split('/')[1] !== match[1])
  )
    return;
  if (
    anchor.closest('nav,aside,dialog,[aria-hidden="true"],[inert],[hidden],[role="dialog"]') ||
    !anchor.getClientRects().length ||
    getComputedStyle(anchor).visibility !== 'visible'
  )
    return;
  return match[2].toUpperCase();
}
function issueTitle(row, anchor, id) {
  const named = row.querySelector('[data-testid="issue-title"],[data-issue-title]');
  const titled = [...row.querySelectorAll('span[title]')].find(
    (s) =>
      s.title === tidy(s.textContent) &&
      s.title.toUpperCase() !== id &&
      !s.closest('[data-testid*="label"],[data-testid*="assignee"]'),
  );
  if (named && tidy(named.textContent)) return tidy(named.textContent);
  if (titled) return titled.title;
  const label = (anchor.innerText || anchor.getAttribute('aria-label') || anchor.title || row.innerText || '')
    .split('\n')
    .map((s) => tidy(s).replace(new RegExp('^' + id + '(?:$|\\b\\s*[-:·]?\\s*)', 'i'), ''))
    .find(Boolean);
  return label || id;
}
function field(row, key) {
  const item = row.querySelector(
    '[data-testid="issue-' +
      key +
      '" i],[data-testid="' +
      key +
      '" i],[aria-label^="' +
      key +
      ':" i],[aria-label^="' +
      key +
      ', " i]',
  );
  if (!item) return '';
  const value = tidy(
    item.innerText || item.getAttribute('aria-label') || item.title || item.querySelector('img')?.alt,
  );
  return value.replace(new RegExp('^' + key + '[:,]?\\s*', 'i'), '').slice(0, 96);
}
function list() {
  const unique = new Map();
  for (const anchor of document.querySelectorAll(paths)) {
    const id = parseIssue(anchor);
    if (!id || unique.has(id)) continue;
    const row = anchor.closest('[data-testid="issue-row"],[role="row"],[role="listitem"],li') || anchor;
    const title = issueTitle(row, anchor, id);
    unique.set(id, {
      id,
      title,
      anchor,
      href: anchor.href,
      color: colors[unique.size % colors.length],
      status: field(row, 'status'),
      assignee: field(row, 'assignee'),
      labelName: field(row, 'label'),
    });
  }
  return [...unique.values()];
}

const trigger = btn('Next up', open, 'bd-next');
trigger.id = 'bd-next-open';
trigger.prepend(icon('disk', 15));
trigger.title = 'Spin the issue wheel';
trigger.setAttribute('aria-haspopup', 'dialog');
trigger.setAttribute('aria-expanded', 'false');
trigger.setAttribute('aria-controls', 'bd-next');
const dialog = el('dialog', { id: 'bd-next', className: 'bd-next' });
dialog.setAttribute('aria-label', 'Pick the next Linear issue');
const close = btn('', () => dialog.close(), 'ghost');
describe(close, 'Back to issues (Esc)');
close.append(icon('close', 19));
const selectAll = btn(
  '',
  () => {
    if (frame) return;
    const checked = pool.length !== rows.length;
    for (const row of rows) row.checkbox.checked = checked;
    redraw();
  },
  'ghost',
);
const groupName = text('Issues'),
  count = text('', 'dim'),
  items = box('issues');
const left = box('pool', box('heading', groupName, count, selectAll), items);
const odds = box('odds');
const wheel = box('wheel');
const rim = svg(wheel, 'svg', { viewBox: '-370 -370 740 740', 'aria-hidden': 'true', class: 'face' });
const rotor = svg(rim, 'g', { class: 'rotor' });
const windowLabel = svg(null, 'text', { class: 'readout', 'text-anchor': 'middle', x: 186, y: 0 });
const windowKey = svg(windowLabel, 'tspan', { class: 'code', x: 186, y: -6, 'font-size': 17 });
const windowTitle = svg(windowLabel, 'tspan', { class: 'caption', x: 186, y: 20, 'font-size': 19 });
const pointer = svg(rim, 'g', { class: 'pointer' });
svg(pointer, 'path', {
  d: 'M5 -17L-31 -1V1L5 17L11 13V-13Z',
  'stroke-width': 4.5,
  'stroke-linejoin': 'round',
});
svg(pointer, 'circle', { cx: 2, cy: 0, r: 3.85 });
const spin = btn('', take, 'spin');
const busy = box('busy');
busy.append(icon('disk', 22));
spin.append(box('ready', icon('shuffle', 19), text('Spin')), busy, box('done', icon('check', 27)));
describe(spin, 'Spin');
wheel.append(spin);
const stage = box(
  'stage',
  box('heading', icon('shuffle', 15), text('Random selection')),
  box('rotary', wheel),
  odds,
);
const rail = box('rail'),
  total = text('', 'dim');
const preview = box('preview', text('At the pointer', 'sub'), rail, total);
const result = box('result'),
  details = el('dl');
const go = el('a', { className: 'active', textContent: 'Open issue', hidden: true });
const replay = btn('Spin again', take, 'secondary');
const schedule = btn('Add to Calendar', openCalendar, 'calendar');
schedule.prepend(icon('calendar'));
const next = box(
  'next',
  box('heading', icon('done'), text('Up next')),
  text('', 'key'),
  result,
  details,
  box('controls', schedule, go, replay),
);
const pickedId = next.querySelector('.key');
const status = box('sr');
status.setAttribute('role', 'status');
const calendar = el('form', { className: 'plan', hidden: true });
const right = box(
  'details',
  box('heading', icon('panel'), text('Details'), close),
  box('wrap', preview, next, calendar),
  status,
);
dialog.append(box('layout', left, stage, right));
document.body.append(trigger, dialog);

const motion = matchMedia('(prefers-reduced-motion: reduce)');
let rows = [],
  pool = [],
  winner,
  frame = 0,
  angle = 0,
  lastIndex = -1;
let locationKey = '',
  pending = 0,
  hover,
  rack = [],
  spans = [],
  intro = [];
const events = new AbortController();
const { signal } = events;
const mod = (n, limit) => ((n % limit) + limit) % limit;
const rad = (deg) => (deg * Math.PI) / 180;
const xy = (deg, r) => [Math.cos(rad(deg)) * r, Math.sin(rad(deg)) * r];
const arc = (a, b, radius) =>
  'M' + xy(a, radius) + 'A' + radius + ' ' + radius + ' 0 ' + Number(b - a > 180) + ' 1 ' + xy(b, radius);
const ticks = svg(null, 'path', {
  class: 'marks',
  d: Array.from({ length: 80 }, (_, i) => 'M' + xy(i * 4.5, 351) + 'L' + xy(i * 4.5, i % 5 ? 355 : 358)).join(
    '',
  ),
});
rim.prepend(ticks);

// Size radial captions once. Only the rotor, pointer and three tickets move while spinning.
const measure = document.createElement('canvas').getContext('2d');
function fit(value, size, width) {
  measure.font = '580 ' + size + 'px Inter, system-ui, sans-serif';
  if (measure.measureText(value).width <= width) return value;
  const letters = Array.from(value.slice(0, 72));
  while (letters.length && measure.measureText(letters.join('') + '…').width > width) letters.pop();
  return letters.join('').trimEnd() + '…';
}
function section(item, i, step) {
  const group = svg(rotor, 'g', { transform: 'rotate(' + i * step + ')' });
  const segment = svg(group, 'g', { class: 'segment' });
  segment.style.setProperty('--cue', item.color);
  const half = step * 0.5;
  const outside =
    pool.length === 1 ? 'M-335 0a335 335 0 1 1 670 0a335 335 0 1 1-670 0Z' : arc(-half, half, 335) + 'L0 0Z';
  svg(segment, 'path', { d: outside, class: 'slice' });
  const border = half - Math.min(0.7, step * 0.05);
  svg(segment, 'path', { d: arc(-border, border, 333.6), class: 'edge' });
  const dash = Math.min(7.82, 0.27 * step);
  svg(segment, 'path', { d: arc(-dash, dash, 326), class: 'stripe' });
  if (pool.length > 36) return { segment };
  const label = svg(segment, 'g', {});
  const caption = svg(label, 'text', { 'text-anchor': 'middle' });
  const both = pool.length <= 15;
  const maxSize = pool.length <= 10 ? 21.9 : 17;
  measure.font = '580 ' + maxSize + 'px Inter, system-ui, sans-serif';
  const size = Math.min(maxSize, Math.max(16, (maxSize * 212) / measure.measureText(item.title).width));
  const keySize = both ? 15 : pool.length > 26 ? 14 : 18;
  const code = svg(caption, 'tspan', { class: 'code', 'font-size': keySize, x: 0, y: both ? -8 : 6 });
  code.textContent = fit(item.id, keySize, 212);
  if (both) {
    const title = svg(caption, 'tspan', { class: 'caption', 'font-size': size, x: 0, y: 20 });
    title.textContent = fit(item.title, size, 214);
  }
  return { segment, label };
}
function orient() {
  for (const [i, item] of spans.entries()) {
    if (!item.label) continue;
    const deg = angle + (i * 360) / pool.length;
    const direction = Math.cos(rad(deg)) < -0.001 ? 180 : 0;
    if (item.direction === direction) continue;
    item.direction = direction;
    item.label.setAttribute('transform', 'translate(208 0) rotate(' + direction + ')');
  }
}
function paint() {
  rotor.replaceChildren();
  spans = [];
  windowLabel.remove();
  if (!pool.length) return;
  const step = 360 / pool.length;
  if (pool.length <= 36) spans = pool.map((r, i) => section(r, i, step));
  else {
    // At high counts the individual text would be subpixel. Keep every division
    // at its correct angle, with names on the pointer and in the issue list.
    svg(rotor, 'circle', { r: 335, class: 'slice' });
    rim.insertBefore(windowLabel, pointer);
    const lanes = colors.map(() => []);
    for (const [i] of pool.entries()) {
      const deg = i * step;
      lanes[i % colors.length].push('M' + xy(deg, 287) + 'L' + xy(deg, 329));
    }
    const width = Math.max(0.5, Math.min(15, 1370 / pool.length));
    lanes.forEach((lane, i) =>
      svg(rotor, 'path', { d: lane.join(''), stroke: colors[i], 'stroke-width': width, opacity: 0.76 }),
    );
    // A notch aligns the winning ticket with its exact mark in the ring.
    svg(rotor, 'path', { d: 'M272 0H331', class: 'needle', 'stroke-width': Math.max(2, width) });
  }
  orient();
}
function dot(item) {
  const node = text('', 'dot');
  node.style.setProperty('--cue', item.color);
  return node;
}
function ticket(offset) {
  const key = text('', 'key'),
    name = text('', 'ticketName'),
    point = text('', 'dot');
  const label = box('ticket', point, key, name);
  label.setAttribute('aria-hidden', 'true');
  rail.append(label);
  return { label, name, key, point, offset };
}
function move(deg, paused = false) {
  angle = deg;
  rotor.setAttribute('transform', 'rotate(' + angle + ')');
  if (!pool.length) return;
  if (spans.length <= 36) orient();
  const at = (-angle * pool.length) / 360;
  const slot = Math.round(at),
    i = mod(slot, pool.length);
  if (i !== lastIndex) {
    hover?.removeAttribute('data-current');
    if (lastIndex >= 0) spans[lastIndex]?.segment.removeAttribute('data-over');
    hover = pool[i].node;
    hover.toggleAttribute('data-current', !paused);
    spans[i]?.segment.toggleAttribute('data-over', !paused);
    lastIndex = i;
    if (pool.length > 36) {
      windowKey.textContent = fit(pool[i].id, 17, 171);
      windowTitle.textContent = fit(pool[i].title, 19, 171);
      rotor.querySelector('.needle').setAttribute('transform', 'rotate(' + (i * 360) / pool.length + ')');
    }
    for (const t of rack) {
      const item = pool[mod(slot + t.offset, pool.length)];
      t.point.style.setProperty('--cue', item.color);
      t.key.textContent = item.id;
      t.name.textContent = item.title;
      t.label.title = item.title;
    }
  }
  for (const t of rack) {
    const distance = slot + t.offset - at;
    t.label.style.transform = 'translateY(' + (distance * 100 - 50) + '%)';
    t.label.style.opacity = Math.max(0, 1 - Math.abs(distance) * 0.64);
  }
  // Deflect the pointer as the rim passes a boundary. Its tip stays fixed on the axis.
  const phase = mod(0.5 - at, 1);
  const kick = paused || pool.length > 60 ? 0 : -14 * Math.exp(-phase * 8) * Math.cos(phase * 16);
  pointer.setAttribute('transform', 'translate(' + (winner ? 375 : 369) + ' 0) rotate(' + kick + ')');
}
function clearIntro() {
  for (const animation of intro) animation.cancel();
  intro = [];
  dialog.querySelectorAll('.fly').forEach((node) => node.remove());
}
function entrance() {
  if (motion.matches || !spans.length || spans.length > 12 || dialog.clientWidth < 950) return;
  const bounds = dialog.getBoundingClientRect();
  for (const [i, item] of pool.entries()) {
    const from = item.node.getBoundingClientRect();
    const to = spans[i].label.getBoundingClientRect();
    if (from.bottom > bounds.bottom || !to.width) continue;
    const chip = box('fly', dot(item), text(item.title));
    const width = Math.min(from.width, 214);
    Object.assign(chip.style, {
      left: from.x - bounds.x + 'px',
      top: from.y - bounds.y + 'px',
      width: width + 'px',
      height: from.height + 'px',
      borderColor: item.color,
    });
    dialog.append(chip);
    const x = to.x + to.width / 2 - from.x - width / 2;
    const y = to.y + to.height / 2 - from.y - from.height / 2;
    const rot = mod(angle + (i * 360) / pool.length + 90, 180) - 90;
    const timing = { duration: 415, delay: i * 24, easing: 'cubic-bezier(.2,.62,.27,1)', fill: 'both' };
    const fly = chip.animate(
      [
        { transform: 'translate(0,0)', opacity: 0 },
        { opacity: 1, offset: 0.14 },
        { transform: 'translate(' + x * 0.48 + 'px,' + (y * 0.38 - 40) + 'px)', opacity: 0.84, offset: 0.52 },
        { transform: 'translate(' + x + 'px,' + y + 'px) scale(.68) rotate(' + rot + 'deg)', opacity: 0 },
      ],
      timing,
    );
    fly.onfinish = () => chip.remove();
    intro.push(fly, spans[i].segment.animate([{ opacity: 0 }, { opacity: 1 }], timing));
  }
}
function redraw() {
  clearIntro();
  winner = null;
  hover = null;
  lastIndex = -1;
  pool = rows.filter((r) => r.checkbox.checked);
  angle = pool.length < 3 ? 0 : (-Math.round(0.375 * pool.length) * 360) / pool.length;
  for (const row of rows) {
    row.node.removeAttribute('data-picked');
    row.node.removeAttribute('data-current');
  }
  paint();
  dialog.dataset.phase = 'ready';
  go.hidden = next.hidden = calendar.hidden = true;
  go.removeAttribute('href');
  preview.hidden = false;
  spin.disabled = !pool.length;
  describe(spin, 'Spin');
  const all = pool.length === rows.length;
  selectAll.replaceChildren(icon(all ? 'all' : 'empty', 15));
  describe(selectAll, all ? 'Clear selection' : 'Select all');
  count.textContent = all ? String(rows.length) : pool.length + ' / ' + rows.length;
  total.textContent = pool.length + (pool.length === 1 ? ' issue' : ' issues') + (all ? '' : ' included');
  odds.textContent = !pool.length
    ? 'Select an issue to spin.'
    : pool.length === 1
      ? 'One issue selected.'
      : 'Each issue has a 1 in ' + pool.length + ' chance.';
  status.textContent = odds.textContent;
  rail.replaceChildren();
  rack = pool.length === 0 ? [] : pool.length === 1 ? [ticket(0)] : [-2, -1, 0, 1, 2].map(ticket);
  if (pool.length === 2) for (const t of rack) t.label.hidden = t.offset < 0 || t.offset > 1;
  if (!pool.length) rail.append(box('empty', text('No issues selected')));
  move(angle, true);
}
function random(n) {
  const a = new Uint32Array(1),
    range = 2 ** 32;
  const ceiling = range - (range % n);
  do crypto.getRandomValues(a);
  while (a[0] >= ceiling);
  return a[0] % n;
}
function results(index, target) {
  frame = 0;
  winner = pool[index];
  move(target, true);
  winner.node.setAttribute('data-picked', '');
  winner.node.removeAttribute('data-current');
  const chosen = spans[index]?.segment;
  if (chosen) {
    chosen.removeAttribute('data-over');
    chosen.setAttribute('data-won', '');
    if (pool.length > 1) chosen.setAttribute('transform', 'translate(7 0)');
  }
  const y = winner.node.offsetTop;
  if (y < items.scrollTop || y + winner.node.offsetHeight > items.scrollTop + items.clientHeight) {
    items.scrollTop = Math.max(0, y - items.clientHeight / 2);
  }
  pickedId.textContent = winner.id;
  result.textContent = winner.title;
  details.replaceChildren();
  for (const [name, value] of [
    ['Status', winner.status],
    ['Assignee', winner.assignee],
    ['Label', winner.labelName],
  ]) {
    if (!value) continue;
    const fieldValue = el('dd', { title: value }, value);
    if (name === 'Label') fieldValue.prepend(dot(winner));
    details.append(el('dt', {}, name), fieldValue);
  }
  details.hidden = !details.childElementCount;
  go.href = winner.href;
  go.hidden = spin.disabled = selectAll.disabled = next.hidden = false;
  preview.hidden = true;
  for (const r of rows) r.checkbox.disabled = false;
  describe(spin, 'Spin again');
  dialog.dataset.phase = 'won';
  status.textContent = 'Up next. ' + winner.id + ' ' + winner.title;
  if (document.activeElement === document.body || document.activeElement === dialog)
    go.focus({ preventScroll: true });
}
function take() {
  if (frame || !pool.length || !dialog.open) return;
  clearIntro();
  if (winner) {
    winner.node.removeAttribute('data-picked');
    const old = spans[lastIndex]?.segment;
    old?.removeAttribute('data-won');
    old?.removeAttribute('transform');
    winner = null;
  }
  next.hidden = go.hidden = calendar.hidden = true;
  preview.hidden = false;
  spin.disabled = selectAll.disabled = true;
  for (const row of rows) row.checkbox.disabled = true;
  dialog.dataset.phase = 'spinning';
  status.textContent = 'Picking from ' + pool.length + ' issues';
  const index = random(pool.length);
  const target = (-index * 360) / pool.length;
  if (motion.matches || pool.length === 1) return results(index, target);
  const from = angle;
  const travel = 720 + mod(target - from, 360);
  const start = performance.now();
  // The film's 2.39 second spin. Time, rather than frame count, drives every marker.
  function update(now) {
    if (!dialog.open || signal.aborted) return;
    const t = Math.min(1, Math.max(0, (now - start) / 2390)),
      ramp = 0.124;
    const swept = t < ramp ? (t * t) / (2 * ramp) : t - ramp / 2;
    const progress = 1 - Math.pow(Math.max(0, 1 - swept / (1 - ramp / 2)), 2.173);
    if (t === 1 || motion.matches) return results(index, target);
    move(from + travel * progress);
    frame = requestAnimationFrame(update);
  }
  frame = requestAnimationFrame(update);
}

// Calendar export happens only on request. Include a canonical link, never a URL query or an invitee.
const startAt = el('input', { type: 'datetime-local', required: true });
const duration = el(
  'select',
  {},
  ...[15, 30, 45, 60, 90].map((n) =>
    el('option', { textContent: n + ' min', value: String(n), selected: n === 30 }),
  ),
);
const download = el('button', { type: 'submit', textContent: 'Save .ics', className: 'calendar' });
const cancel = btn(
  'Cancel',
  () => {
    calendar.hidden = true;
    next.hidden = false;
    schedule.focus();
  },
  'secondary',
);
const eventName = el('strong');
calendar.append(
  box('heading', icon('calendar'), text('Add to Calendar')),
  eventName,
  el('label', {}, 'Starts', startAt),
  el('label', {}, 'Duration', duration),
  text('Download a calendar file to import. No invitations are sent.', 'dim'),
  box('controls', download, cancel),
);
let fileUrl, revokeTimer;
function clearExport() {
  clearTimeout(revokeTimer);
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = null;
}
function openCalendar() {
  if (frame || !winner) return;
  const future = new Date((Math.floor(Date.now() / 1800000) + 1) * 1800000);
  startAt.value = new Date(future.getTime() - future.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  eventName.textContent = winner.id + ' · ' + winner.title;
  next.hidden = true;
  calendar.hidden = false;
  startAt.focus();
}
function fold(line) {
  let result = '',
    length = 0;
  for (const char of line) {
    const n = char.codePointAt(0),
      bytes = n <= 127 ? 1 : n <= 2047 ? 2 : n <= 65535 ? 3 : 4;
    if (length + bytes > 75) {
      result += '\r\n ';
      length = 1;
    }
    result += char;
    length += bytes;
  }
  return result;
}
calendar.onsubmit = (event) => {
  event.preventDefault();
  const start = new Date(startAt.value);
  if (!winner || Number.isNaN(+start) || !calendar.reportValidity()) return;
  const end = new Date(+start + Number(duration.value) * 60000);
  const stamp = (date) => date.toISOString().split('.')[0].replace(/[-:]/g, '') + 'Z';
  const title = tidy(winner.title).replace(/[,;\\]/g, '\\$&');
  const url = new URL(winner.href);
  const link =
    url.protocol === 'https:' ? ['URL:' + url.origin + url.pathname.split('/').slice(0, 4).join('/')] : [];
  const file = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//BeeDazzle//Next up//EN',
    'BEGIN:VEVENT',
    'UID:' + crypto.randomUUID() + '@beedazzle.local',
    'DTSTAMP:' + stamp(new Date()),
    'DTSTART:' + stamp(start),
    'DTEND:' + stamp(end),
    'SUMMARY:' + winner.id + ' ' + title,
    ...link,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n');
  clearExport();
  fileUrl = URL.createObjectURL(new Blob([file], { type: 'text/calendar;charset=utf-8' }));
  el('a', { href: fileUrl, download: winner.id + '.ics' }).click();
  revokeTimer = setTimeout(clearExport, 15000);
  cancel.click();
};
go.onclick = (e) => {
  if (!winner || go.hidden || location.href !== locationKey) {
    e.preventDefault();
    dialog.close();
    return;
  }
  const anchor = winner.anchor;
  // Virtualized rows can be reused between spinning and opening. In that case
  // the link still leads to the captured issue instead of clicking the reused row.
  if (
    anchor.isConnected &&
    anchor.href === winner.href &&
    parseIssue(anchor) === winner.id &&
    !e.metaKey &&
    !e.ctrlKey &&
    !e.shiftKey &&
    !e.altKey
  ) {
    e.preventDefault();
    dialog.close();
    anchor.click();
  } else dialog.close();
};

let view;
function place() {
  const main = view?.getBoundingClientRect();
  const header = view?.querySelector(
    '[role="tablist"],[data-testid="issue-views"],[data-testid="issues-toolbar"]',
  );
  const bar = header?.getBoundingClientRect();
  const tabs = header?.querySelectorAll('[role="tab"],a,button');
  const last = tabs?.[tabs.length - 1]?.getBoundingClientRect();
  const top = Math.ceil(bar?.bottom || 0);
  const fitted =
    main &&
    bar?.height >= 18 &&
    main.width > 900 &&
    main.left >= 0 &&
    top < innerHeight * 0.42 &&
    main.right <= innerWidth + 1 &&
    Math.min(innerHeight, main.bottom) - top >= 390;
  dialog.toggleAttribute('data-fitted', !!fitted);
  if (fitted) {
    dialog.style.setProperty('--x', Math.floor(main.left) + 'px');
    dialog.style.setProperty('--y', top + 'px');
    dialog.style.setProperty('--w', Math.floor(main.width) + 'px');
    dialog.style.setProperty('--h', Math.floor(Math.min(innerHeight, main.bottom) - top) + 'px');
  }
  // Occupy an empty patch beside the view tabs only when no existing control would be covered.
  const x = Math.ceil(last?.right || 0) + 8,
    y = Math.round((bar?.top || 0) + (bar?.height || 0) / 2);
  const free =
    fitted &&
    last?.width &&
    x + 116 < main.right &&
    y >= 16 &&
    [4, 48, 96, 112].every(
      (dx) =>
        !document
          .elementsFromPoint(x + dx, y)
          .some(
            (e) =>
              e !== trigger &&
              !trigger.contains(e) &&
              !dialog.contains(e) &&
              e.matches(
                'a,button,[tabindex],[role="button"],[role="tab"],input,select,[contenteditable="true"]',
              ),
          ),
    );
  trigger.toggleAttribute('data-inline', !!free);
  if (free) {
    trigger.style.left = x + 'px';
    trigger.style.top = y - 14 + 'px';
  } else {
    trigger.style.removeProperty('left');
    trigger.style.removeProperty('top');
  }
  trigger.lastChild.data = free ? 'Issue wheel' : 'Next up';
}
function open() {
  if (dialog.open || signal.aborted) return;
  if (frame || rows.length) release();
  rows = list();
  if (!rows.length) {
    refresh();
    return;
  }
  locationKey = location.href;
  const first = rows[0].status;
  groupName.textContent = first && rows.every((r) => r.status === first) ? first : 'Issues';
  const fragment = document.createDocumentFragment();
  for (const item of rows) {
    item.checkbox = el('input', { type: 'checkbox', checked: true, onchange: redraw });
    item.checkbox.setAttribute('aria-label', item.id + ' ' + item.title);
    item.node = el(
      'label',
      { title: item.id + ' · ' + item.title },
      item.checkbox,
      dot(item),
      el('small', { textContent: item.id }),
      text(item.title, 'name'),
      icon('check', 15),
    );
    fragment.append(item.node);
  }
  items.replaceChildren(fragment);
  place();
  dialog.showModal();
  trigger.setAttribute('aria-expanded', 'true');
  redraw();
  spin.focus({ preventScroll: true });
  entrance();
}
function release() {
  if (dialog.open) return;
  cancelAnimationFrame(frame);
  frame = 0;
  clearIntro();
  selectAll.disabled = false;
  rows = [];
  pool = [];
  spans = [];
  rack = [];
  items.replaceChildren();
  rotor.replaceChildren();
  rail.replaceChildren();
  details.replaceChildren();
  pickedId.textContent = result.textContent = status.textContent = eventName.textContent = '';
  go.removeAttribute('href');
  trigger.setAttribute('aria-expanded', 'false');
  winner = hover = null;
  if (!signal.aborted && location.href === locationKey && document.activeElement === document.body) {
    trigger.focus({ preventScroll: true });
  }
}
dialog.addEventListener('close', release);
dialog.addEventListener('click', (e) => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
});
dialog.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape' && !calendar.hidden) {
    e.preventDefault();
    cancel.click();
  }
});
function refresh() {
  pending = 0;
  if (dialog.open && location.href !== locationKey) dialog.close();
  const found = [...document.querySelectorAll(paths)].find(parseIssue);
  trigger.hidden =
    !found || !!document.querySelector('[role="dialog"][aria-modal="true"],dialog[open]:not(#bd-next)');
  if (!found) {
    if (dialog.open) dialog.close();
    return;
  }
  view = found.closest('main,[role="main"]');
  const ink = getComputedStyle(found).color;
  const light = /^(ok)?l(ch|ab)\(/.test(ink)
    ? parseFloat(ink.split('(')[1]) > (ink.startsWith('ok') ? 0.5 : 50)
    : parseFloat(ink.split('(')[1]) > 135;
  for (const node of [dialog, trigger]) node.toggleAttribute('data-night', light);
  if (!dialog.open) place();
}
function updateSoon() {
  if (!pending) pending = setTimeout(refresh, 146);
}
const observer = new MutationObserver((records) => {
  if (records.some((record) => !dialog.contains(record.target) && !trigger.contains(record.target)))
    updateSoon();
});
observer.observe(document.body, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ['href', 'hidden', 'aria-hidden'],
});
observer.observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['class', 'style', 'data-theme'],
});
window.addEventListener('resize', place, { signal });
window.addEventListener('popstate', updateSoon, { signal });
window.addEventListener('hashchange', updateSoon, { signal });
refresh();
onCleanup(() => {
  observer.disconnect();
  events.abort();
  clearTimeout(pending);
  clearExport();
  if (dialog.open) dialog.close();
  release();
  dialog.remove();
  trigger.remove();
});
