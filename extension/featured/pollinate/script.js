// The native Like control owns the action. No account data or network access.
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const live = new Map();
const golds = ['#ffbf27', '#ffd247', '#ffae31', '#ffdb65'];
// Match the launch film on the first Like. Advance the sequence on
// subsequent Likes, without replacing or sampling the website's random stream.
let seed = 513;
const rand = (lo, hi) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return lo + (seed / 4294967296) * (hi - lo);
};
// The film accelerates lift-off and gives the last wing beats a little more
// time. Each entry gives screen milliseconds per 100 ms of the source flight.
const timing = [0, 89.61, 181.72, 276.28, 373.17, 472.25, 573.29, 676.02, 780.1, 885.15, 990.76, 1096.48];
function screenTime(ms) {
  const i = Math.min(timing.length - 2, Math.floor(ms / 100));
  return timing[i] + (timing[i + 1] - timing[i]) * (ms / 100 - i);
}
const ns = 'http://www.w3.org/2000/svg';
function draw(parent, tag, attributes) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}
function bee(parent, scale, side, i) {
  // A small woodcut silhouette. The thorax banks separately from the flight path.
  const icon = draw(parent, 'svg', { viewBox: '-14 -14 28 28', width: scale, height: scale, fill: 'none' });
  icon.style.overflow = 'visible';
  const ink = '#241c26',
    cream = '#fff8dd';
  const pen = { stroke: ink, 'stroke-width': 1.25, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  const g = draw(icon, 'g', { transform: 'scale(' + side + ' 1)' });
  draw(g, 'path', { d: 'M-7 2l-5 2 4 1M4-2Q5-8 9-7M6 0Q9-5 12-4', ...pen });
  const wing = draw(g, 'g', {});
  draw(wing, 'path', { d: 'M0 0C-4-1-12-8-8-10C-3-13 2-5 0 0Z', fill: '#c9f2ff', ...pen });
  draw(wing, 'path', { d: 'M0-1C0-5 1-12 5-10C9-8 5-3 0-1Z', fill: '#f2fcff', ...pen });
  wing.style.transformBox = 'fill-box';
  wing.style.transformOrigin = '50% 94%';
  const stroke = rand(33, 52),
    phase = i * 11;
  const wingFrame = (ms) => {
    const fold = 1 - Math.abs(1 - (((ms + phase) / stroke) % 2));
    return {
      offset: screenTime(ms) / screenTime(1000),
      transform: 'scaleY(' + (1 - 0.7 * fold) + ') skewX(' + -14 * fold + 'deg)',
    };
  };
  const beats = [wingFrame(0)];
  for (let ms = stroke - (phase % stroke); ms < 1000; ms += stroke) beats.push(wingFrame(ms));
  beats.push(wingFrame(1000));
  wing.animate(beats, { duration: screenTime(1000) });
  draw(g, 'path', { d: 'M-9 3C-9-3-2-5 4-3C10-2 10 5 5 7C1 9-7 8-9 3Z', fill: golds[i % 4], ...pen });
  draw(g, 'path', {
    d: 'M-6.4-1.6Q-8 3-4 6.9L-1 7.6Q-5.3 2-3.6-3ZM-.8-3.3Q-2 3 2.3 7.7L4.7 7Q.6 3 1.7-3.4Z',
    fill: ink,
  });
  draw(g, 'circle', { cx: 5.4, cy: 1.1, r: 1.24, fill: ink });
  draw(g, 'circle', { cx: 5.7, cy: 0.7, r: 0.38, fill: cream });
  draw(g, 'path', { d: 'M3.9 4h1.5', stroke: '#ee7943', 'stroke-width': 1.1, 'stroke-linecap': 'round' });
}
const like = '[data-testid="like"]';
const post = '[data-testid="tweet"], article';
const row = '[role="group"], ' + post;
function available(button) {
  return (
    button?.isConnected &&
    button.matches(like) &&
    !button.closest(':disabled, [aria-disabled="true"], [inert], [data-testid="unlike"]') &&
    button.getAttribute('aria-pressed') !== 'true'
  );
}
// X's hit target includes the count. Centre on the painted heart even when
// the button uses a CSS sprite or contains a hidden accessibility icon.
function heartRect(button) {
  const bounds = button.getBoundingClientRect();
  if (!bounds.width || !bounds.height || getComputedStyle(button).visibility === 'hidden') return;
  for (const node of button.querySelectorAll('svg, [role="img"], canvas')) {
    const rect = node.getBoundingClientRect();
    if (rect.width >= 8 && rect.height >= 8 && getComputedStyle(node).visibility !== 'hidden') return rect;
  }
  for (let n = button.firstElementChild; n; n = n.firstElementChild) {
    if (n.textContent.trim() || n.matches('[data-testid="app-text-transition-container"]')) continue;
    const rect = n.getBoundingClientRect();
    if (rect.width >= 10 && rect.height >= 10 && Math.abs(rect.width - rect.height) <= 6) return rect;
  }
  return bounds;
}
function startPoint(button) {
  const r = heartRect(button);
  if (!r) return;
  const x = r.x + r.width / 2,
    y = r.y + r.height / 2;
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return;
  const anchor = button.closest(row) || button;
  const box = anchor.getBoundingClientRect();
  return { x, y, anchor, offsetX: x - box.x, offsetY: y - box.y };
}
function remove(layer) {
  if (!live.delete(layer)) return;
  layer.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
  layer.remove();
}
// Follow the action row when the feed is scrolled, including inside a drawer.
// Nothing runs between gestures. The compositor handles the flight itself.
let scrollFrame = 0;
function align() {
  if (scrollFrame || !live.size) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    for (const [layer, { anchor, offsetX, offsetY }] of live) {
      if (!anchor.isConnected) {
        remove(layer);
        continue;
      }
      const box = anchor.getBoundingClientRect();
      layer.style.left = box.x + offsetX + 'px';
      layer.style.top = box.y + offsetY + 'px';
    }
  });
}
function burst(origin) {
  if (motion.matches || !origin) return;
  if (live.size >= 3) remove(live.keys().next().value);
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.setAttribute('data-bd-pollinate', '');
  layer.inert = true;
  const narrow = innerWidth < 520;
  const zoom = narrow ? 1 : 1.17;
  layer.style.cssText =
    'all:initial;display:block;pointer-events:none;position:fixed;z-index:2147483645;width:0;height:0;isolation:isolate;overflow:visible;left:' +
    origin.x +
    'px;top:' +
    origin.y +
    'px;transform:scale(' +
    zoom +
    ')';
  const ring = document.createElement('i');
  ring.style.cssText =
    'position:absolute;left:-14px;top:-14px;width:28px;height:28px;border-radius:50%;border:1.4px solid #ffb329';
  layer.append(ring);
  ring.animate(
    [
      { transform: 'scale(.42)', opacity: 1 },
      { transform: 'scale(2.1)', opacity: 0 },
    ],
    { duration: screenTime(345), easing: 'ease-out', fill: 'forwards' },
  );
  const count = narrow ? 8 : 11;
  const radius = Math.min(151, innerWidth * 0.245, innerHeight * 0.31);
  // Near a viewport edge, bend the fan inward instead of clipping the leads.
  const tuck = (value, limit, reach) =>
    Math.max(0, reach - value / zoom) - Math.max(0, reach - (limit - value) / zoom);
  const tuckX = tuck(origin.x, innerWidth, radius * 1.14);
  const tuckY = tuck(origin.y, innerHeight, radius * 1.04);
  const spin = rand(-0.18, 0.18);
  // Three nearer bees clear the action row first. Every flight has its own
  // takeoff, excursion and landing. Parametric curves keep the velocity continuous.
  const smooth = (v) => {
    v = Math.min(1, Math.max(0, v));
    return v * v * (3 - 2 * v);
  };
  for (let i = 0; i < count * 2; i++) {
    const full = i < count;
    const lead = full && (count === 11 ? [2, 6, 10] : [2, 5, 7]).includes(i);
    // Clear the Like count in the tighter mobile layout.
    const theta =
      spin + (narrow ? 0.58 : 0) + ((i + (full ? 0.12 : 0.57) + rand(-0.19, 0.19)) * Math.PI * 2) / count;
    const length = radius * (lead ? rand(0.97, 1.1) : full ? rand(0.62, 0.9) : rand(0.32, 0.76));
    const dx = Math.cos(theta) * length,
      dy = Math.sin(theta) * length * 0.84;
    // Keep the small pen strokes crisp when the compositor rotates a layer.
    const density = full && devicePixelRatio < 1.5 ? 2 : 1;
    const size =
      density * (lead ? (count === 11 ? rand(38, 45) : rand(26, 31)) : full ? rand(19, 27) : rand(3, 6));
    const part = document.createElement('div');
    part.style.cssText =
      'position:absolute;pointer-events:none;display:grid;place-items:center;will-change:transform,opacity;' +
      'left:' +
      -size / 2 +
      'px;top:' +
      -size / 2 +
      'px;width:' +
      size +
      'px;height:' +
      size +
      'px';
    if (lead) part.style.zIndex = '2';
    if (full) bee(part, size, Math.sign(dx) || 1, i);
    else
      part.style.cssText +=
        ';border-radius:55% 8%;background:' + ['#ffe1a1', '#ffb745', '#fbe8ba', '#f68878'][i % 4];
    layer.append(part);
    const curl = rand(-0.16, 0.16);
    const drift = rand(-19, 19);
    const climb = full ? rand(18, 46) : rand(-15, -4);
    const phase = rand(0, Math.PI * 2);
    const pitch = Math.sin(theta) * 25 * (Math.sign(dx) || 1);
    const rotate = rand(-180, 180);
    const duration = lead ? rand(916, 974) : full ? rand(738, 889) : rand(352, 595);
    const delay = lead ? 0 : full ? rand(5, 67) : rand(0, 27);
    const onset = screenTime(delay);
    const flight = screenTime(duration + delay) - onset;
    const fade = full ? rand(0.55, 0.71) : 0.38;
    // Web Animations runs the sampled path on the compositor. No per-frame JS.
    const steps = Math.ceil(duration * (full ? 0.06 : 0.035));
    const path = Array.from({ length: steps + 1 }, (_, j) => {
      const t = j / steps;
      const travel = 1 - (1 - t) ** (lead ? 3.5 : 3);
      const arc = Math.sin(Math.PI * t) * curl;
      const glide = smooth(t / 0.49);
      const x = (dx + tuckX) * travel - dy * arc + drift * t * t;
      const y = (dy + tuckY) * travel + dx * arc - climb * t * t + glide * Math.sin(phase + t * 8.4) * 5.8;
      const angle = full ? pitch * (1 - t) + Math.sin(t * 8 + phase) * 12 : rotate + 420 * t;
      const exit = smooth((t - fade) / (1 - fade));
      const scale =
        (0.12 + 0.88 * (1 - (1 - Math.min(1, t / 0.34)) ** 2.4) + 0.12 * Math.sin(t * 12) * Math.exp(-2 * t)) *
        (1 - 0.49 * exit);
      return {
        offset: (screenTime(delay + duration * t) - onset) / flight,
        opacity: smooth(t / 0.07) * (1 - exit),
        transform:
          'translate3d(' +
          x.toFixed(2) +
          'px,' +
          y.toFixed(2) +
          'px,0) rotate(' +
          angle.toFixed(2) +
          'deg) scale(' +
          (scale / density).toFixed(4) +
          ')',
      };
    });
    part.animate(path, { duration: flight, delay: onset, fill: 'both' });
  }
  // Insert the completed SVGs once so the native action row only pays for one layout.
  document.documentElement.append(layer);
  live.set(layer, origin);
  const clock = layer.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 1010 });
  clock.onfinish = () => remove(layer);
}
let pending;
function cancelShortcut() {
  if (!pending) return;
  pending.observer.disconnect();
  clearTimeout(pending.timeout);
  pending = null;
}
function click(e) {
  if (motion.matches || e.button !== 0 || e.defaultPrevented) return;
  const button = e.composedPath().find((node) => node instanceof Element && node.matches(like));
  if (!available(button)) return;
  cancelShortcut();
  burst(startPoint(button));
}
// Enter, Space and taps already dispatch a click. X's L shortcut can update
// the focused row directly. Watch just that row and only for this keystroke.
function shortcut(e) {
  if (pending && e.isTrusted && !e.repeat) cancelShortcut();
  if (
    motion.matches ||
    !e.isTrusted ||
    e.repeat ||
    e.altKey ||
    e.metaKey ||
    e.ctrlKey ||
    e.defaultPrevented ||
    e.key.toLowerCase() !== 'l' ||
    !(e.target instanceof Element) ||
    e.target.isContentEditable ||
    e.target.closest('input, textarea, select, [role="textbox"]')
  )
    return;
  const article = e.target.closest(post);
  if (!article) return;
  const button = [...article.querySelectorAll(like)].find((node) => node.closest(post) === article);
  if (!available(button)) return;
  const point = startPoint(button);
  if (!point) return;
  const controls = button.closest('[role="group"]');
  const group = controls && article.contains(controls) ? controls : article;
  const observer = new MutationObserver(() => {
    if (!article.isConnected) return cancelShortcut();
    const liked =
      button.matches('[data-testid="unlike"], [aria-pressed="true"]') ||
      (!button.isConnected &&
        [...group.querySelectorAll('[data-testid="unlike"]')].some((node) => node.closest(post) === article));
    if (!liked) return;
    cancelShortcut();
    burst(point);
  });
  observer.observe(group, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-testid', 'aria-pressed'],
  });
  pending = { observer, timeout: setTimeout(cancelShortcut, 650) };
}
function clear() {
  cancelShortcut();
  cancelAnimationFrame(scrollFrame);
  scrollFrame = 0;
  for (const layer of live.keys()) remove(layer);
}
document.addEventListener('click', click, { capture: true, passive: true });
document.addEventListener('keydown', shortcut, { capture: true, passive: true });
document.addEventListener('scroll', align, { capture: true, passive: true });
document.addEventListener('visibilitychange', clear);
window.addEventListener('resize', clear);
window.addEventListener('pagehide', clear);
motion.addEventListener('change', clear);
onCleanup(() => {
  document.removeEventListener('click', click, true);
  document.removeEventListener('keydown', shortcut, true);
  document.removeEventListener('scroll', align, true);
  document.removeEventListener('visibilitychange', clear);
  window.removeEventListener('resize', clear);
  window.removeEventListener('pagehide', clear);
  motion.removeEventListener('change', clear);
  clear();
});
