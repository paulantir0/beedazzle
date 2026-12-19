// Purely visual. Calendar still receives all of its own pointer and keyboard events.
const main = ':is(main,[role=main]) [role=grid]';
const day = '[role=gridcell][data-column-index]';
const selector = day + ' [data-eventid][data-eventchip][role=button]';
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const contrast = matchMedia('(forced-colors: active)');
const solid = matchMedia('(prefers-reduced-transparency: reduce)');
const scope = new AbortController();
const html = document.documentElement;
const clamp = (v, low, high) => Math.max(low, Math.min(v, high));
const translate = (x, y) => 'translate3d(' + x + 'px,' + y + 'px,0)';
function watch(node, event, fn) {
  node.addEventListener(event, fn, { signal: scope.signal, capture: true, passive: true });
}

const locale = navigator.language;
function formatter(language) {
  return new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
}
let fmt;
try {
  fmt = formatter(html.lang || locale);
} catch {
  fmt = formatter(locale);
}
const asDate = (m) => new Date(Date.UTC(2000, 0, 1, 0, m));
const clock = (m) => fmt.format(asDate(m));
function range(start, end) {
  const a = clock(start),
    b = clock(end);
  if (!/^en(?:-|$)/i.test(fmt.resolvedOptions().locale) || !fmt.resolvedOptions().hour12) return a + ' – ' + b;
  const short = (t) =>
    t
      .replace(/:00(?=\s)/, '')
      .replace(/\s/g, '')
      .toLowerCase();
  const same = a.slice(-2) === b.slice(-2);
  return (same ? short(a).slice(0, -2) : short(a)) + ' – ' + short(b);
}

let drag = null,
  frame = 0,
  scan = 0,
  grid = null,
  timed = null;
const leaving = new Set();
const dayMinutes = 1440;
const inHours = (r) => r.height >= 320 && r.height <= 11520 && r.width > 0;
// Calendar's column includes its closing grid line. Preserve fractional pixels at
// every zoom level, and don't use the visible (scrolled) part as a whole day.
const minuteScale = (r) => (r.height - 1) / dayMinutes;
function updateView() {
  scan = 0;
  if (drag && !drag.grid.isConnected) finish();
  const found =
    !contrast.matches &&
    !solid.matches &&
    [...document.querySelectorAll(main + ' ' + day)].find((d) => inHours(d.getBoundingClientRect()));
  timed = found || null;
  grid = timed?.closest('[role=grid]');
  if (timed) html.dataset.bdAlpine = 'hours';
  else delete html.dataset.bdAlpine;
}
function scanView() {
  if (!scan) scan = requestAnimationFrame(updateView);
}
// Calendar is a single-page app. Follow grid replacements, not event contents.
const changes = new MutationObserver((batch) => {
  if (scan) return;
  if ((timed && !timed.isConnected) || (grid && !grid.isConnected)) return scanView();
  for (const entry of batch) {
    for (const node of entry.addedNodes) {
      if (node.nodeType === 1 && (node.matches(day) || node.querySelector(day))) return scanView();
    }
  }
});
changes.observe(document.body, { childList: true, subtree: true });
updateView();

// Never serialize or clone an event or its controls. Use a painted title only,
// skipping visually hidden screen-reader summaries, icons and hidden labels.
function eventLabel(chip) {
  const rect = chip.getBoundingClientRect();
  const iter = document.createTreeWalker(chip, NodeFilter.SHOW_TEXT);
  let fallback = '';
  for (let n; (n = iter.nextNode());) {
    const text = n.textContent.trim().slice(0, 180);
    if (!text) continue;
    const excluded = n.parentElement.closest('svg,button,[hidden],[role=img],time');
    if (excluded && excluded !== chip) continue;
    const span = document.createRange();
    span.selectNodeContents(n);
    const r = span.getBoundingClientRect();
    if (
      r.height < 5 ||
      r.right <= rect.left ||
      r.left >= rect.right ||
      r.bottom <= rect.top ||
      r.top >= rect.bottom
    )
      continue;
    let visible = true;
    for (let node = n.parentElement; node && node !== chip; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (
        style.visibility === 'hidden' ||
        style.opacity === '0' ||
        style.clip !== 'auto' ||
        style.clipPath !== 'none'
      ) {
        visible = false;
        break;
      }
    }
    if (!visible) continue;
    if (n.parentElement.closest('[data-event-title], [itemprop=name], strong, b')) return text;
    if (!fallback && !/^\d{1,2}(?::\d{2})?\s*(am|pm)?\s*[-–—]\s*\d{1,2}(?::\d{2})?\s*(am|pm)?$/i.test(text))
      fallback = text;
  }
  return fallback;
}
function takeCard() {
  const { chip, height, offset, grip } = drag;
  const card = document.createElement('div');
  card.id = 'bd-alpine-card';
  card.inert = true;
  card.setAttribute('aria-hidden', 'true');
  card.toggleAttribute('data-short', height < 39);
  const label = document.createElement('strong');
  label.textContent = eventLabel(chip);
  card.append(label, document.createElement('span'));
  card.style.height = height + 'px';
  card.style.transformOrigin = grip * 100 + '% ' + offset + 'px';
  document.body.append(card);
  drag.card = card;
}
function takeGuide() {
  const guide = document.createElement('div');
  guide.id = 'bd-alpine-drop';
  guide.inert = true;
  guide.setAttribute('aria-hidden', 'true');
  guide.append(document.createElement('span'));
  document.body.append(guide);
  drag.guide = guide;
  if (!motion.matches) {
    takeCard();
    guide.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 105, easing: 'ease-out' });
  }
}
function release(node, frames, ease) {
  if (!node) return;
  if (!ease || node.hidden) return node.remove();
  leaving.add(node);
  const end = node.animate(frames, { duration: 225, easing: 'cubic-bezier(.22,.72,.30,1)', fill: 'forwards' });
  end.onfinish = end.oncancel = () => {
    leaving.delete(node);
    node.remove();
  };
}
function clearLeaving() {
  for (const node of leaving) {
    node.getAnimations().forEach((a) => a.cancel());
    node.remove();
  }
  leaving.clear();
}
function finish(e) {
  if (!drag || (e?.pointerId != null && e.pointerId !== drag.id)) return;
  cancelAnimationFrame(frame);
  frame = 0;
  // A very fast flick can end between two animation frames.
  const drop = e?.type === 'pointerup' && drag.moved;
  if (drop) {
    drag.x = e.clientX;
    drag.y = e.clientY;
    locate(performance.now(), true);
    if (!drag) return;
  }
  const { guide, card, chip } = drag;
  drag = null;
  delete chip.dataset.bdCarry;
  if (!guide) return;
  const ease = drop && !motion.matches && !guide.hidden;
  release(guide, [{ opacity: 1 }, { opacity: 0.82, offset: 0.48 }, { opacity: 0 }], ease);
  if (card) {
    const slot = guide.style.transform;
    release(
      card,
      [
        { transform: card.style.transform, opacity: 1 },
        { transform: slot + ' rotate(0deg) scale(.987)', opacity: 1, offset: 0.56 },
        { transform: slot + ' rotate(0deg) scale(1.006)', opacity: 0.94, offset: 0.79 },
        { transform: slot + ' rotate(0deg) scale(1)', opacity: 0 },
      ],
      ease,
    );
  }
}
// The grab point remains directly under the pointer. Only the tilt and the
// tiny lift animate. A damped spring gives hand reversals a short counter-swing.
function swing(d, now, left, width) {
  const dt = clamp(now - d.lastTick, 1, 45);
  const dx = d.x - d.lastX,
    dy = d.y - d.lastY;
  // Keep the same short pendulum arc across the edge of a wide day column.
  // Distance drives the phase so stopping halfway never starts an idle loop.
  const reach = Math.min(1, 235 / width);
  const hours = Math.abs(d.y - d.startY) / d.hourHeight;
  const arc = Math.sin(0.52 + 1.81 * hours) - 0.18 * Math.sin(0.64 + 4.01 * hours);
  const speed = (dy * 25 * arc - dx * 6) / Math.max(8, now - d.lastMove);
  d.lastTick = now;
  if (dx || dy) {
    d.lastMove = now;
    d.lastX = d.x;
    d.lastY = d.y;
    d.aim = reach * clamp(speed, -4.2, 4.2);
  }
  if (now - d.lastMove > 34) d.aim = 0;
  // Substeps make a slow compositor and a fast display settle in the same time.
  const steps = Math.ceil(dt / 8),
    delta = dt / (1000 * steps);
  for (let i = 0; i < steps; i++) {
    d.spin += (540 * (d.aim - d.tilt) - 30 * d.spin) * delta;
    d.tilt = clamp(d.tilt + d.spin * delta, -4.2, 4.2);
  }
  if (!d.aim && Math.abs(d.tilt) < 0.018 && Math.abs(d.spin) < 0.4) d.tilt = d.spin = 0;
  const rise = clamp((now - d.start) / 145, 0, 1);
  const scale = 1 + reach * 0.038 * (1 - Math.pow(1 - rise, 3));
  const card = d.card;
  card.style.width = width + 'px';
  card.style.transform = translate(left, d.y - d.offset) + ' scale(' + scale + ') rotate(' + d.tilt + 'deg)';
  if (d.tilt || d.spin || d.aim || rise < 1) schedule();
}
function columnAt(x, y, grid) {
  for (const cell of grid.querySelectorAll(day)) {
    const r = cell.getBoundingClientRect();
    if (!inHours(r) || x < r.left || x >= r.right || y < r.top || y > r.bottom) continue;
    let top = Math.max(0, r.top),
      bottom = Math.min(innerHeight, r.bottom);
    for (let p = cell.parentElement; p; p = p.parentElement) {
      if (p === grid || /scroll|auto|hidden|clip/.test(getComputedStyle(p).overflowY)) {
        const b = p.getBoundingClientRect();
        top = Math.max(top, b.top);
        bottom = Math.min(bottom, b.bottom);
        if (x < b.left || x >= b.right || y < top || y > bottom) return;
      }
      if (p === grid) break;
    }
    return { r, top, bottom };
  }
}
function locate(now, final = false) {
  frame = 0;
  const d = drag;
  if (!d) return;
  if (!d.grid.isConnected) return finish();
  const { x, y, grid, chip, offset, height, duration } = d;
  const slot = columnAt(x, y, grid);
  if (!slot) {
    if (d.guide) d.guide.hidden = true;
    if (d.card) d.card.hidden = true;
    delete chip.dataset.bdCarry;
    return;
  }
  const { r, top, bottom } = slot;
  const px = minuteScale(r);
  const minute = clamp(Math.round((y - offset - r.top) / (px * 15)) * 15, 0, dayMinutes - duration);
  const snap = r.top + minute * px;
  const left = Math.round(r.left + 2),
    width = Math.max(20, r.width - 12);
  const cardX = motion.matches ? left : x - d.grip * width;
  if (!d.guide) takeGuide();
  if (!chip.hasAttribute('data-bd-carry')) chip.dataset.bdCarry = '';
  const guide = d.guide;
  guide.hidden = false;
  // Ease the outline between adjacent quarter-hours, keeping the numerical hint
  // latched. Snap immediately on release, column changes, jumps or scrolling.
  const jump =
    final || motion.matches || d.left !== left || d.origin !== r.top || Math.abs(snap - d.slot) > px * 15.5;
  if (jump || !Number.isFinite(d.slot)) d.slot = snap;
  if (d.slot !== snap) {
    d.slot += (snap - d.slot) * (1 - Math.exp(-clamp(now - d.lastTick, 1, 60) / 22));
    if (Math.abs(snap - d.slot) < 0.3) d.slot = snap;
    else schedule();
  }
  d.left = left;
  d.origin = r.top;
  const line = Math.round(clamp(d.slot, top, bottom));
  const h = Math.max(1, Math.min(d.slot + height, bottom) - line);
  guide.style.width = width + 'px';
  guide.style.height = h + 'px';
  guide.style.transform = translate(left, line);
  if (minute !== d.minute) {
    d.minute = minute;
    guide.firstChild.textContent = clock(minute);
    if (d.card) d.card.lastChild.textContent = range(minute, minute + duration);
  }
  // The badge follows the outside edge of both the level outline and swinging
  // card. In day view there may be no adjacent column, so use the open space above.
  const roomLeft = Math.min(left, cardX),
    roomRight = innerWidth - Math.max(left, cardX) - width;
  const side = roomLeft > 125 ? 'left' : roomRight > 125 ? 'right' : 'inside';
  guide.dataset.side = side;
  const gap = 23 + Math.max(0, side === 'right' ? cardX - left : left - cardX);
  guide.style.setProperty('--badge-gap', gap + 'px');
  guide.style.setProperty(
    '--badge-y',
    (side === 'inside' ? (line > top + 54 ? -47 : h + 16) : Math.max(-17, top + 2 - line)) + 'px',
  );
  if (d.card) {
    d.card.hidden = false;
    if (!final) swing(d, now, cardX, width);
    else if (!d.card.style.width) {
      d.card.style.width = width + 'px';
      d.card.style.transform = translate(cardX, y - offset);
    }
  }
}
function schedule() {
  if (drag?.moved && !frame) frame = requestAnimationFrame(locate);
}
watch(document, 'pointerdown', (e) => {
  if (!e.isPrimary || e.button !== 0 || e.pointerType === 'touch' || contrast.matches || solid.matches) return;
  finish();
  clearLeaving();
  const chip = e.target.closest?.(selector);
  if (!chip || !chip.closest(main) || chip.matches('[aria-disabled=true],[disabled]')) return;
  const control = e.target.closest(
    '[data-dragsource-type="3"],[data-resize-handle],a,button,[contenteditable="true"],[role=menu]',
  );
  if (control && control !== chip) return;
  const r = chip.getBoundingClientRect(),
    offset = e.clientY - r.top;
  const column = chip.closest(day).getBoundingClientRect();
  if (!inHours(column) || r.width < 12 || r.height < 8 || offset < 0 || offset > r.height - 5) return;
  const duration = clamp(Math.round((r.height + 2) / minuteScale(column) / 5) * 5, 5, dayMinutes);
  const now = performance.now();
  drag = {
    id: e.pointerId,
    chip,
    grid: chip.closest('[role=grid]'),
    height: r.height,
    hourHeight: 60 * minuteScale(column),
    duration,
    offset,
    grip: clamp((e.clientX - r.left) / r.width, 0, 1),
    tilt: 0,
    spin: 0,
    aim: 0,
    lastX: e.clientX,
    lastY: e.clientY,
    lastMove: now,
    lastTick: now,
    startX: e.clientX,
    startY: e.clientY,
  };
});
watch(document, 'pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!(e.buttons & 1)) return finish();
  if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5) return;
  if (!drag.moved) drag.start = performance.now();
  drag.moved = true;
  drag.x = e.clientX;
  drag.y = e.clientY;
  schedule();
});
watch(document, 'scroll', schedule);
watch(motion, 'change', finish);
for (const query of [contrast, solid])
  watch(query, 'change', () => {
    finish();
    updateView();
  });
for (const event of ['pointerup', 'pointercancel', 'visibilitychange', 'dragend']) watch(document, event, finish);
for (const event of ['blur', 'pagehide', 'resize']) {
  watch(window, event, (e) => {
    if (e.target !== window) return;
    finish();
    if (event === 'resize') scanView();
  });
}
watch(document, 'keydown', (e) => {
  if (e.key === 'Escape') finish();
});
onCleanup(() => {
  scope.abort();
  changes.disconnect();
  cancelAnimationFrame(scan);
  finish();
  clearLeaving();
  delete html.dataset.bdAlpine;
});
