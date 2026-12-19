// Record room. Spotify owns the original playlist and playback. The non-WebGL layout is a fallback.
// Only Spotify handles audio, library ownership and playback. No catalogue requests.
const node = (tag, cls = '', text = '') => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};
const icons = {
  vinyl:
    'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM6 12a6 6 0 0 1 6-6m6 6a6 6 0 0 1-6 6',
  back: 'M20 12H4m7-7-7 7 7 7',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  up: 'M5 15l7-7 7 7',
  down: 'M5 9l7 7 7-7',
  reset: 'M4 12a8 8 0 1 1 16 0 8 8 0 1 1-16 0ZM9 15l2-4 4-2-2 4z',
};
function button(label, icon, click, show = false) {
  const e = node('button');
  e.type = 'button';
  e.title = label;
  e.setAttribute('aria-label', label);
  if (icon) {
    const ns = 'http://www.w3.org/2000/svg',
      s = document.createElementNS(ns, 'svg'),
      p = document.createElementNS(ns, 'path');
    for (const [k, v] of Object.entries({
      viewBox: '0 0 24 24',
      width: 17,
      height: 17,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'stroke-width': 1.8,
      'aria-hidden': true,
    }))
      s.setAttribute(k, v);
    p.setAttribute('d', icons[icon]);
    s.append(p);
    e.append(s);
  }
  if (!icon || show) e.append(label);
  e.onclick = click;
  return e;
}
function image(src) {
  const i = node('img');
  i.alt = '';
  i.draggable = false;
  i.decoding = 'async';
  if (src) i.src = src;
  return i;
}
function city(canvas) {
  const c = canvas.getContext('2d');
  const w = (canvas.width = 1700),
    h = (canvas.height = 640);
  let seed = 314;
  const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const sunset = c.createRadialGradient(930, 400, 6, 930, 400, 430);
  sunset.addColorStop(0, '#fff4c3cc');
  sunset.addColorStop(1, '#ffb68000');
  c.fillStyle = sunset;
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#fff2c5';
  c.beginPath();
  c.arc(930, 399, 24, 0, 7);
  c.fill();
  for (let layer = 0; layer < 3; layer++) {
    const paint = ['#62435e7d', '#423453c7', '#261e31'][layer];
    for (let x = -5; x < w;) {
      const wid = 30 + r() * 73,
        top = 410 - 145 * r() ** 2 + layer * 59 + 60 * Math.cos(x / 150);
      c.fillStyle = paint;
      c.fillRect(x, top, wid, h - top);
      if (r() > 0.64) {
        c.fillRect(x + 4, top - 12, wid * 0.46, 12);
        c.fillRect(x + 10, top - 40, 1.5, 39);
      }
      for (let sx = x + 3; sx < x + wid - 7; sx += 9)
        for (let sy = top + 8; sy < h; sy += 10) {
          if (r() > 0.24) continue;
          c.fillStyle = r() > 0.45 ? '#f6b87894' : '#ffedd48a';
          c.fillRect(sx, sy, 4 + r() * 2, 3);
        }
      x += wid + 2 + r() * 8;
    }
  }
}
function furnish(scene) {
  const covers = [];
  // All planes are measured in world coordinates. The collision limits keep the camera in the aisle.
  function flat(cls, x, y, z, width, height, ry = 0, rx = 0, obj = node('div')) {
    obj.className = cls;
    obj.style.width = width + 'px';
    obj.style.height = height + 'px';
    obj.style.transform =
      'translate3d(' +
      (x - width / 2) +
      'px,' +
      (y - height / 2) +
      'px,' +
      z +
      'px) rotateY(' +
      ry +
      'deg) rotateX(' +
      rx +
      'deg)';
    scene.append(obj);
    return obj;
  }
  function sleeve(x, y, z, size, angle, tilt) {
    const e = button('Select record', null, () => choose(+e.dataset.number));
    e.tabIndex = -1;
    e.textContent = '';
    flat('cover', x, y, z, size, size, angle, tilt, e);
    e.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    covers.push(e);
  }
  flat('boards', 0, 0, -260, 1484, 2090, 0, 90);
  flat('ceiling', 0, -544, -260, 1484, 2090, 0, -90);
  const glass = flat('glass', 0, -272, -1280, 1484, 548);
  const skyline = node('canvas', 'skyline');
  glass.append(skyline);
  city(skyline);
  for (const [x, z, drop, size] of [
    [0, -945, 149, 62],
    [-325, -552, 105, 77],
    [325, -552, 105, 77],
    [-349, -111, 149, 80],
    [349, -111, 149, 80],
  ]) {
    flat('brass', x, -544 + drop / 2, z, 3, drop);
    flat('bulb', x, -544 + drop, z, size, size);
  }
  flat('vinyl', 0, -92, -1230, 1470, 184);
  flat('walnut', 0, -175, -1199, 1470, 96, 0, 90);
  flat('walnut', 0, -168, -1150, 1470, 17);
  for (let j = -2; j <= 2; j++) sleeve(j * 155, -245, -1198, 135, 0, -7);
  for (const side of [-1, 1]) {
    flat('walnut', side * 735, -271, -240, 2100, 544, -90 * side);
    for (let j = 0; j < 4; j++) {
      const y = -61 - 112 * j;
      flat('vinyl', side * 692, y, -232, 2010, 111, -90 * side);
      flat('walnut', side * 652, y + 54, -232, 2010, 13, -90 * side);
      flat('brass', side * 649, y + 47, -232, 2010, 2, -90 * side);
    }
    for (let j = 0; j < 6; j++) sleeve(side * 643, -287, -1040 + j * 218, 99, -side * 90, 0);
    for (let j = 0; j < 3; j++) {
      const z = -818 + j * 409,
        x = side * 284;
      flat('shadow', x, -0.5, z, 304, 343, 0, 90);
      flat('walnut', x, -58, z + 171, 301, 116);
      flat('walnut', x, -58, z - 171, 301, 116, 180);
      for (const edge of [-1, 1]) flat('walnut', x + edge * 149, -57, z, 342, 116, edge * 90);
      flat('walnut', x, -116, z, 302, 344, 0, 90);
      flat('brass', x, -111, z + 172, 297, 4);
      flat('label', x, -74, z + 172, 72, 20).textContent = String(2 * j + (side < 0 ? 1 : 2)).padStart(2, '0');
      for (let k = -1; k <= 1; k++) {
        const a = x + k * 93;
        flat('walnut', a, -141, z + 153, 92, 51);
        flat('walnut', a + 44, -136, z, 343, 48, 90);
        flat('walnut', a - 44, -136, z, 343, 48, -90);
        flat('vinyl', a, -156, z - 20, 88, 246, 0, 90).style.backgroundPosition = j * 11 + 'px';
        flat('brass', a, -160, z + 153, 90, 3);
        sleeve(a, -171, z + 131, 88, 0, -10);
      }
    }
  }
  return covers;
}
function camera(hall, scene, signal) {
  const stage = scene.parentNode,
    keys = new Set(),
    taps = new Map();
  let x = 0,
    z = 516,
    yaw = 0,
    pitch = -3,
    pointer,
    frame = 0,
    prev = 0;
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  function draw() {
    const d = Math.min(hall.clientWidth * 0.75, hall.clientHeight * 0.94);
    stage.style.perspective = d + 'px';
    scene.style.transform =
      'translateZ(' +
      d +
      'px) rotateX(' +
      pitch +
      'deg) rotateY(' +
      yaw +
      'deg) translate3d(' +
      -x +
      'px,242px,' +
      -z +
      'px)';
  }
  const resize = new ResizeObserver(draw);
  resize.observe(hall);
  const watch = (el, event, fn) => el.addEventListener(event, fn, { signal });
  function move(dx, dz) {
    const a = (yaw * Math.PI) / 180;
    x = clamp(x + dx * Math.cos(a) - dz * Math.sin(a), -100, 100);
    z = clamp(z + dz * Math.cos(a) + dx * Math.sin(a), -1098, 550);
    draw();
  }
  function update(t) {
    frame = 0;
    const dt = clamp(t - prev, 0, 46);
    prev = t;
    // Preserve a brief key press even when both events precede the next paint.
    const active = (...a) => (a.some((c) => keys.has(c) || taps.has(c)) ? 1 : 0);
    const dx = active('d', 'ArrowRight') - active('a', 'ArrowLeft');
    const dz = active('s', 'ArrowDown') - active('w', 'ArrowUp');
    if (dx || dz) move(dx * dt * 0.27, dz * dt * 0.44);
    for (const [key, left] of taps) {
      if (dt >= left) taps.delete(key);
      else taps.set(key, left - dt);
    }
    if (keys.size || taps.size) frame = requestAnimationFrame(update);
  }
  const room = hall.parentElement;
  function key(e, down) {
    if (
      !['w', 'a', 's', 'd', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey
    )
      return;
    if (!room.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (down) {
      if (!keys.has(e.key)) taps.set(e.key, 65);
      keys.add(e.key);
      if (!frame) {
        prev = performance.now();
        frame = requestAnimationFrame(update);
      }
    } else keys.delete(e.key);
  }
  watch(room, 'keydown', (e) => key(e, true));
  watch(room, 'keyup', (e) => key(e, false));
  const stop = () => {
    taps.clear();
    keys.clear();
  };
  watch(room, 'focusout', stop);
  watch(window, 'blur', stop);
  watch(hall, 'wheel', (e) => {
    if (e.ctrlKey || e.target.closest('button')) return;
    e.preventDefault();
    move(0, clamp(e.deltaY, -110, 110) * -0.86);
  });
  watch(hall, 'pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    hall.focus();
    hall.setPointerCapture(e.pointerId);
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw, pitch };
  });
  watch(hall, 'pointermove', (e) => {
    if (!pointer || e.pointerId !== pointer.id) return;
    yaw = clamp(pointer.yaw + (pointer.x - e.clientX) * 0.16, -70, 70);
    pitch = clamp(pointer.pitch + (e.clientY - pointer.y) * 0.12, -25, 30);
    draw();
  });
  watch(hall, 'lostpointercapture', () => {
    pointer = null;
  });
  signal.addEventListener(
    'abort',
    () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    },
    { once: true },
  );
  draw();
  const pad = node('div', 'keys');
  for (const [label, ico, dx, dz] of [
    ['Left', 'prev', -83, 0],
    ['Walk forward', 'up', 0, -220],
    ['Walk back', 'down', 0, 220],
    ['Right', 'next', 83, 0],
    ['Reset view', 'reset', 0, 0],
  ]) {
    pad.append(
      button(label, ico, () => {
        if (!dx && !dz) {
          x = yaw = 0;
          z = 516;
          pitch = -3;
        }
        move(dx, dz);
        hall.focus();
      }),
    );
  }
  return pad;
}
const surface = ':is(main,[role="main"])';
const rowSelector = surface + ' [data-testid="tracklist-row"]',
  barSelector = surface + ' [data-testid="action-bar-row"]';
const toggle = button('Record room', 'vinyl', openRoom, false);
toggle.append(node('span', 'bd-text', '3D'), node('span', 'bd-long', 'Record room'));
toggle.title = '3D Record room';
toggle.id = 'bd-crates-toggle';
// A desktop reconnect can replace the isolated JS context while its old
// document is still open. Retire only our own previous mounted instance.
const takeover = 'beedazzle-record-replaced';
document.dispatchEvent(new Event(takeover));
document.addEventListener(takeover, teardown, { once: true });
const now = () => location.pathname + location.search + location.hash;
const imageURL = (row) =>
  Array.from(row.querySelectorAll('img'))
    .map((t) => t.currentSrc || t.src)
    .find(
      (src) =>
        /^https:\/\/[a-z0-9.-]+\.(scdn\.co|spotifycdn\.com)\//i.test(src) ||
        (location.hostname === 'xpui.app.spotify.com' && /^spotify:image:[a-f0-9]{40}$/i.test(src)),
    );
const artists = (row) =>
  Array.from(
    row.querySelectorAll(
      'a[href^="/artist/"],a[href^="spotify:artist:"],a[href^="https://open.spotify.com/artist/"]',
    ),
    (n) => n.textContent.trim(),
  )
    .filter(Boolean)
    .join(', ');
// Desktop 1.2.95 renders Liked Songs titles as text. Identify a loaded row by its
// position and metadata. Recheck the same fields before using the real Play button.
function textTrack(row) {
  if (location.hostname !== 'xpui.app.spotify.com') return;
  const position = row.closest('[aria-rowindex]')?.getAttribute('aria-rowindex');
  const a = row.querySelector('[aria-colindex="2"] > div > [data-encore-id="text"][dir="auto"]');
  if (!a || !/^\d+$/.test(position) || !row.querySelector('[aria-colindex="1"] button')) return;
  const album = row.querySelector('a[href^="/album/"],a[href^="spotify:album:"]')?.getAttribute('href');
  const duration = row.querySelector('[aria-colindex]:last-child > [data-encore-id="text"]')?.textContent;
  return { a, id: JSON.stringify([position, a.textContent.trim(), artists(row), album, duration]) };
}
function trackLink(row) {
  const a = row.querySelector(
    'a[href^="/track/"],a[href^="spotify:track:"],a[data-testid="internal-track-link"],a[href^="https://open.spotify.com/track/"]',
  );
  if (!a) return textTrack(row);
  const raw = a.getAttribute('href') || '';
  const uri = /^spotify:track:([A-Za-z0-9]+)$/.exec(raw);
  if (uri) return { id: uri[1], a };
  if (a.origin !== location.origin && a.origin !== 'https://open.spotify.com') return;
  if (!raw.startsWith('/track/') && !raw.startsWith('https://open.spotify.com/track/')) return;
  const path = /^\/track\/([A-Za-z0-9]+)\/?$/.exec(a.pathname);
  if (path) return { id: path[1], a };
}
function tracks() {
  const unique = new Map();
  for (const row of document.querySelectorAll(rowSelector)) {
    const track = trackLink(row);
    if (!track || !row.getClientRects().length) continue;
    const { a, id } = track;
    const title = a.textContent.trim();
    // A playlist can contain the same track in multiple positions.
    const slot = row.closest('[aria-rowindex]')?.getAttribute('aria-rowindex') || id;
    if (!title || unique.has(slot)) continue;
    const artist = artists(row);
    const artwork = imageURL(row);
    unique.set(slot, { id, title, artist, artwork, row });
  }
  return [...unique.values()];
}
// Spotify can shrink the middle pane independently of the window.
const sizeToggle = new ResizeObserver(([entry]) => {
  if (entry.target === toggle.parentElement) toggle.toggleAttribute('data-compact', entry.contentRect.width < 545);
});
let current,
  waiting = 0;
function refresh() {
  waiting = 0;
  if (current && current.key !== now() && !current.keepPage?.()) closeRoom();
  if (current?.studio) current.sync?.();
  const anchor = document.querySelector(barSelector);
  if (!anchor || !document.querySelector(rowSelector)) {
    sizeToggle.disconnect();
    toggle.remove();
    return;
  }
  if (toggle.parentElement !== anchor) {
    sizeToggle.disconnect();
    toggle.toggleAttribute('data-compact', anchor.clientWidth < 545);
    anchor.prepend(toggle);
    sizeToggle.observe(anchor);
  }
  if (current && !current.studio) updateControls();
}
const listener = new MutationObserver((batch) => {
  if (current?.studio && batch.some((m) => (m.target.parentElement || m.target)?.closest?.('[data-testid=now-playing-bar]'))) current.sync?.();
  if (!waiting && batch.some((m) => m.type !== 'characterData' && !current?.root.contains(m.target))) waiting = setTimeout(refresh, 165);
});
listener.observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
  attributeFilter: ['href', 'aria-disabled', 'aria-label', 'disabled', 'src'],
});
refresh();
function closeRoom() {
  if (!current) return;
  const { root, controller, scrollTop, scroller, resize } = current;
  current = null;
  controller.abort();
  resize.disconnect();
  root.remove();
  if (scroller?.isConnected) scroller.scrollTop = scrollTop;
  if (toggle.isConnected) toggle.focus({ preventScroll: true });
}
function standardRoom() {
  if (current) return;
  const records = tracks();
  if (!records.length) return;
  const root = node('section');
  root.id = 'bd-crates';
  root.setAttribute('aria-label', 'Record room');
  const controller = new AbortController(),
    { signal } = controller;
  const hall = node('div', 'hall');
  hall.tabIndex = 0;
  hall.setAttribute('role', 'group');
  hall.setAttribute(
    'aria-label',
    'Record room. Use WASD or the arrow keys to move. Drag to look around. Escape to return.',
  );
  const stage = node('div', 'stage'),
    scene = node('div', 'room');
  stage.append(scene);
  hall.append(stage);
  const head = node('div', 'head'),
    foot = node('div', 'foot');
  head.append(button('Back to playlist', 'back', closeRoom), node('b', '', 'Record room'));
  hall.append(head, foot);
  const aside = node('aside'),
    jacket = node('div', 'jacket'),
    meta = node('div', 'sleeve');
  meta.setAttribute('aria-live', 'polite');
  const controls = node('div', 'controls'),
    play = button('Play', null, playCurrent);
  play.className = 'play';
  controls.append(
    button('Previous record', 'prev', () => choose(current.index - 1)),
    play,
    button('Next record', 'next', () => choose(current.index + 1)),
  );
  const library = node('div', 'library'),
    amount = node('span'),
    more = button('Next crate', null, nextCrate);
  library.append(amount, more);
  const list = node('div', 'list');
  list.setAttribute('aria-label', 'Tracks in this crate');
  const note = node('p');
  note.setAttribute('role', 'status');
  note.hidden = true;
  aside.append(jacket, meta, controls, library, list, note);
  root.append(hall, aside);
  document.body.append(root);
  let scroller = records[0].row.parentElement;
  while (
    scroller &&
    scroller !== document.body &&
    !(/auto|scroll/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)
  )
    scroller = scroller.parentElement;
  if (scroller === document.body) scroller = null;
  const place = () => {
    const player = document.querySelector('[data-testid="now-playing-bar"],footer');
    const r = player?.getBoundingClientRect();
    const h = r && r.y > innerHeight * 0.45 && r.y < innerHeight ? innerHeight - r.y : 90;
    root.style.setProperty('--player', Math.min(160, h) + 'px');
  };
  const resize = new ResizeObserver(place);
  resize.observe(document.documentElement);
  place();
  current = {
    key: now(),
    root,
    controller,
    resize,
    play,
    records,
    index: 0,
    jacket,
    meta,
    amount,
    more,
    list,
    note,
    covers: furnish(scene),
    scroller,
    scrollTop: scroller?.scrollTop,
  };
  foot.append(camera(hall, scene, signal), node('span', '', 'WASD to walk    ·    Drag to look around'));
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRoom();
      }
    },
    { capture: true, signal },
  );
  populate();
  hall.focus({ preventScroll: true });
}
function populate() {
  const { list, amount, covers, records, more, scroller } = current;
  more.hidden = !scroller;
  amount.textContent = records.length + (records.length === 1 ? ' track' : ' tracks');
  list.replaceChildren();
  for (const [i, track] of records.entries()) {
    const item = button(track.title, null, () => choose(i));
    const caption = node('span');
    caption.append(node('strong', '', track.title), node('small', '', track.artist));
    item.replaceChildren(image(track.artwork), caption);
    list.append(item);
  }
  // Place the first records at eye level, then the crates and shelves. No fake catalogue entries.
  const priority = [
    ...covers.slice(0, 5),
    ...covers.slice(11, 20).reverse(),
    ...covers.slice(26, 35).reverse(),
    ...covers.slice(5, 11),
    ...covers.slice(20, 26),
  ];
  for (const [i, e] of priority.entries()) {
    const index = i % records.length,
      track = records[index];
    e.hidden = i >= records.length;
    e.dataset.number = index;
    e.title = track.title + ' · ' + track.artist;
    e.setAttribute('aria-label', e.title);
    e.replaceChildren(track.artwork ? image(track.artwork) : node('span', '', track.title));
  }
  choose(0, false);
}
function choose(num, animate = true) {
  if (!current) return;
  const { records, meta, jacket, covers, list, note } = current;
  const i = (num + records.length) % records.length;
  const track = records[i];
  current.index = i;
  note.hidden = true;
  for (const c of covers) c.setAttribute('aria-pressed', String(+c.dataset.number === i));
  Array.from(list.children).forEach((item, k) => item.setAttribute('aria-current', String(i === k)));
  const selected = list.children[i];
  if (selected) selected.scrollIntoView({ block: 'nearest' });
  meta.replaceChildren(node('h2', '', track.title), node('p', '', track.artist));
  jacket.replaceChildren(image(track.artwork));
  if (animate && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
    jacket.getAnimations().forEach((a) => a.cancel());
    jacket.animate(
      [
        { transform: 'translateY(9px) rotate(-2deg)', opacity: 0.54 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 280, easing: 'cubic-bezier(.23,1,.35,1)' },
    );
  }
  updateControls();
}
function control(track) {
  // Fail closed when Spotify recycles a virtualized row. Never start a different song.
  if (!track?.row.isConnected || trackLink(track.row)?.id !== track.id) return null;
  return track.row.querySelector(
    ':is([aria-colindex="1"] button,button[data-testid="play-button"]):not(:disabled,[aria-disabled="true"])',
  );
}
function updateControls() {
  const { records, index, play } = current,
    button = control(records[index]);
  const label = button?.getAttribute('aria-label') || '';
  const display = !button ? 'Not in view' : /^pause\b/i.test(label) ? 'Pause' : 'Play';
  if (play.textContent !== display) play.textContent = display;
  if (play.disabled !== !button) play.disabled = !button;
  play.setAttribute('aria-label', label || display);
}
function playCurrent() {
  if (!current) return;
  const b = control(current.records[current.index]);
  if (b) b.click();
  updateControls();
}
function nextCrate() {
  const view = current;
  const { scroller, more, records, controller, note } = view;
  if (!scroller || more.disabled) return;
  const reset = scroller.scrollTop + scroller.clientHeight + 8 >= scroller.scrollHeight;
  more.disabled = true;
  const last = records.at(-1).row;
  const region = scroller.getBoundingClientRect();
  const distance = last.isConnected ? last.getBoundingClientRect().top - region.top - 120 : scroller.clientHeight;
  const past = scroller.scrollTop;
  scroller.scrollTop = reset ? view.scrollTop : past + Math.max(200, distance);
  let tries = 0;
  const pending = setInterval(() => {
    if (!current || current !== view) {
      clearInterval(pending);
      return;
    }
    const batch = tracks();
    if (batch.length && batch.some((b) => !records.some((r) => b.id === r.id))) {
      const first = reset ? 0 : batch.findIndex((b) => !records.some((r) => b.id === r.id));
      clearInterval(pending);
      view.records = batch;
      more.disabled = false;
      populate();
      choose(first);
      more.textContent =
        scroller.scrollTop + scroller.clientHeight + 8 >= scroller.scrollHeight ? 'First crate' : 'Next crate';
    } else if (++tries >= 20) {
      clearInterval(pending);
      scroller.scrollTop = past;
      more.disabled = false;
      note.hidden = false;
      note.textContent = 'No more tracks loaded. Scroll the playlist and reopen the room.';
    }
  }, 100);
  controller.signal.addEventListener('abort', () => clearInterval(pending), { once: true });
}
function teardown() {
  document.removeEventListener(takeover, teardown);
  listener.disconnect();
  sizeToggle.disconnect();
  clearTimeout(waiting);
  closeRoom();
  toggle.remove();
}
onCleanup(teardown);

// Spotify virtualizes the list. Keep references to the original row coordinates,
// so that sorting, filtering and reusing a row can never redirect playback.
function scrollerFor(row) {
  let p = row.parentElement;
  while (p && p !== document.body) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
    p = p.parentElement;
  }
  return null;
}
function dateAdded(text) {
  if (!text) return 0;
  const m = /^(\d+|an?|one)\s+(minute|hour|day|week|month|year)s?\s+ago/i.exec(text);
  if (m)
    return (
      Date.now() -
      (Number(m[1]) || 1) *
        60000 *
        { minute: 1, hour: 60, day: 1440, week: 10080, month: 43830, year: 525960 }[m[2].toLowerCase()]
    );
  if (/^today/i.test(text)) return Date.now();
  if (/^yesterday/i.test(text)) return Date.now() - 86400000;
  return Date.parse(text) || 0;
}
function recordBook(firstSet, scroll, signal) {
  const native = new Map(),
    grid = firstSet[0].row.closest('[data-testid="track-list"],[role=grid]');
  const name = grid?.getAttribute('aria-label') || document.querySelector('main h1')?.innerText || 'Liked Songs';
  const count = Number(grid?.getAttribute('aria-rowcount'));
  const offset = count > 0 && firstSet[0].row.closest('[aria-rowindex]') ? 2 : 0;
  const total = Math.max(firstSet.length, count - 1 || 0);
  const pos = (r, k) =>
    offset ? Number(r.closest('[aria-rowindex]')?.getAttribute('aria-rowindex')) - offset : k;
  const where = firstSet[0].row.getBoundingClientRect();
  const itemHeight = where.height || 56;
  const sourceTop = scroll
    ? scroll.scrollTop + where.top - scroll.getBoundingClientRect().top - pos(firstSet[0].row, 0) * itemHeight
    : 0;
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  let serial = Promise.resolve(),
    stopped = false,
    update = () => {},
    scanning,
    order = null;
  let rows = native;
  const get = (i) => rows.get(i);
  const report = (batch) => {
    const live = new Map();
    for (const [k, t] of batch.entries()) {
      const j = pos(t.row, k);
      if (!(j >= 0 && j < total)) continue;
      if (!native.has(j)) {
        const album = t.row.querySelector(
          'a[href^="/album/"],a[href^="spotify:album:"],a[href^="https://open.spotify.com/album/"]',
        );
        const duration = t.row.querySelector('[aria-colindex]:last-child')?.textContent?.match(/(\d+):(\d\d)/);
        const date = t.row.querySelector('time,[aria-colindex="4"] [data-encore-id="text"]');
        const day = date?.getAttribute('datetime') || date?.textContent?.trim() || '';
        native.set(j, {
          source: j,
          title: t.title,
          artist: t.artist,
          artwork: t.artwork,
          id: t.id,
          album: album?.textContent?.trim() || '',
          release: album?.getAttribute('href') || t.id,
          added: dateAdded(day),
          day,
          duration: duration ? 60 * Number(duration[1]) + Number(duration[2]) : 0,
        });
      }
      const stored = native.get(j);
      if (stored.id === t.id && stored.title === t.title && stored.artist === t.artist) {
        if (t.artwork && !stored.artwork) stored.artwork = t.artwork;
        live.set(j, t);
      }
    }
    return live;
  };
  const seen = report(firstSet);
  const playing = playingInfo();
  const first = [...seen.keys()].find((j) => matchesSong(playing, get(j))) ?? seen.keys().next().value ?? 0;
  const safe = () => !signal.aborted && !stopped && (!grid || grid.isConnected);
  async function at(j, live = false) {
    if (!safe() || j < 0 || j >= total) return null;
    if (!live && native.has(j)) return native.get(j);
    if (!scroll || !offset || live) {
      const page = report(tracks());
      if (page.has(j)) return page.get(j);
      if (!scroll || !offset) return null;
    }
    scroll.scrollTop = Math.max(0, sourceTop + itemHeight * j - scroll.clientHeight * 0.43);
    for (let n = 0; n < 23 && safe(); n++) {
      await wait(n < 4 ? 36 : 82);
      if (!safe()) return null;
      const page = report(tracks());
      if (page.has(j)) {
        update();
        return page.get(j);
      }
    }
    return null;
  }
  function queue(fn) {
    const job = serial.then(fn);
    serial = job.catch(() => {});
    return job;
  }
  const ensure = (j) => (rows.has(j) ? Promise.resolve(get(j)) : queue(() => at(order ? order[j] : j)));
  function play(j, valid) {
    const target = get(j);
    if (!target) return Promise.resolve(false);
    return queue(async () => {
      if (!valid()) return false;
      const n = target.source;
      const t = await at(n, true);
      if (!valid() || !safe() || !t || target.id !== t.id || pos(t.row, n) !== n) return false;
      const b = control(t);
      if (!b || t.title !== target.title || t.artist !== target.artist) return false;
      if (!/^pause\b/i.test(b.ariaLabel || '')) b.click();
      return true;
    });
  }
  function collect() {
    if (scanning) return scanning;
    if (!scroll || !offset || !safe() || native.size === total) return Promise.resolve();
    scanning = (async () => {
      let failures = 0;
      for (let j = 0; j < total && safe() && failures < 3; j++) {
        if (native.has(j)) continue;
        if (document.hidden) break;
        await wait(106);
        if (!safe()) break;
        if (!(await ensure(j))) failures++;
        else failures = 0;
      }
    })().finally(() => {
      scanning = null;
      if (safe()) update();
    });
    return scanning;
  }
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  function sort(field, dir) {
    if (!field) {
      rows = native;
      order = null;
      return true;
    }
    if (native.size !== total) return false;
    const values = Array.from(native.values());
    const numeric = field === 'added' || field === 'duration';
    if (!values.some((v) => v[field])) return false;
    values.sort((a, b) => {
      if (!a[field] || !b[field]) return Number(!!b[field]) - Number(!!a[field]) || a.source - b.source;
      const cmp = numeric ? a[field] - b[field] : collator.compare(a[field], b[field]);
      return dir * cmp || a.source - b.source;
    });
    order = values.map((t) => t.source);
    rows = new Map(values.entries());
    return true;
  }
  return {
    name,
    total,
    get first() {
      return order ? 0 : first;
    },
    get,
    ensure,
    play,
    collect,
    sort,
    get rows() {
      return rows;
    },
    subscribe(fn) {
      update = fn;
    },
    prepare(j) {
      for (const n of [j, j + 1, j - 1, j + 4, j - 4])
        if (n >= 0 && n < total && !get(n)) ensure(n).catch(() => {});
    },
    close() {
      stopped = true;
      native.clear();
      rows.clear();
    },
  };
}
function matchesSong(a, b) {
  if (!a?.title || !b?.title) return false;
  // A track URL wins, but Spotify also links a playing title to its album.
  // In that layout compare actual track and artist, never the shared album ID.
  if (a.id && b.id && !a.id.startsWith('[') && !b.id.startsWith('[')) return a.id === b.id;
  const first = (s) => s?.split(',')[0].trim();
  return a.title === b.title && first(a.artist) === first(b.artist);
}
function playingInfo() {
  const toggle = document.querySelector('[data-testid=control-button-playpause]');
  const bar = toggle?.closest('[data-testid=now-playing-bar],footer') || document.querySelector('[data-testid=now-playing-bar]') || document;
  const widget = bar.querySelector('[data-testid=now-playing-widget-v2],[data-testid=now-playing-widget]') || (bar !== document && bar);
  const playing = /pause/i.test(toggle?.ariaLabel || '');
  if (!widget) return {playing};
  const link = trackLink(widget);
  const caption = widget.querySelector('[data-testid=context-item-info-title],[data-testid=context-item-link]') || link?.a;
  const byline = widget.querySelector('[data-testid=now-playing-widget-v2-byline],[data-testid=context-item-info-subtitles]');
  return {
    id: link?.id,
    title: caption?.textContent.trim(),
    artist: artists(byline || widget) || byline?.textContent.trim() || '',
    artwork: imageURL(widget),
    playing,
  };
}
function glyph(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  const p = document.createElementNS(svg.namespaceURI, 'path');
  for (const [k, v] of Object.entries({
    d: icons[name],
    'stroke-width': '1.85',
    stroke: 'currentColor',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }))
    p.setAttribute(k, v);
  svg.append(p);
  return svg;
}
function pill(text, icon, fn, caption = text) {
  const b = button(text, null, fn);
  b.replaceChildren();
  if (icon) b.append(glyph(icon));
  if (caption) b.append(caption);
  return b;
}
const ico = {
  grid: 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
  play: 'M6 4L20 12L6 20Z',
  pause: 'M7 4v16m10-16v16',
  tune: 'M3 7h5m4 0h9M3 17h10m4 0h4M8 5h4v4H8ZM13 15h4v4h-4Z',
  lift: 'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',
  cube: 'M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5m-9 5v10',
  list: 'M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5',
  full: 'M8 4H4v4M16 4h4v4M20 16v4h-4M4 16v4h4',
  close: 'm5 5 14 14M19 5 5 19',
  check: 'm4 12 6 6L20 6',
  mouse: 'M12 2a7 7 0 0 0-7 7v6a7 7 0 1 0 14 0V9a7 7 0 0 0-7-7Zm0 4v5',
  stack: 'M4 3v18M9 3v18M15 4l5 16',
  queue: 'M4 4h16v5H4zM4 14h16M4 20h16',
  point: 'M12 3v18M3 12h18',
  more: 'M5 12h.1M12 12h.1M19 12h.1',
  out: 'M7 17 17 7M8 7h9v9',
  search: 'M10 3a7 7 0 1 0 0 14 7 7 0 1 0 0-14Zm5 12 6 6',
};
Object.assign(icons, ico);

function openRoom() {
  if (current) return;
  const start = tracks();
  if (!start.length) return;
  const local = location.origin === 'https://xpui.app.spotify.com';
  const web = location.origin === 'https://open.spotify.com';
  if (!local && !web) return standardRoom();
  launchStudio(start, local);
}
async function launchStudio(start, local) {
  const controller = new AbortController(),
    { signal } = controller;
  const listen = (target, name, fn, opts = {}) => target.addEventListener(name, fn, { ...opts, signal });
  const root = node('section');
  root.id = 'bd-vinyl';
  root.setAttribute('aria-label', 'Record room');
  const hall = node('div', 'v-room'),
    canvas = node('canvas'),
    rail = node('nav', 'v-rail'),
    side = node('aside', 'v-side');
  hall.tabIndex = 0;
  hall.setAttribute('role', 'group');
  hall.setAttribute(
    'aria-label',
    '3D record shop. Walk with WASD or click the floor. V toggles free look. Esc releases the cursor. Click a bin to browse. L returns to List.',
  );
  canvas.setAttribute('aria-label', 'Record shop');
  canvas.tabIndex = -1;
  rail.setAttribute('aria-label', 'Your Library');
  side.setAttribute('aria-label', 'Music library');
  const scroller = scrollerFor(start[0].row),
    scrollTop = scroller?.scrollTop;
  let book = recordBook(start, scroller, signal);
  let engine,
    mode = 'walk',
    idx = book.first,
    info = playingInfo(),
    lastInfo = '',
    tab = 'queue',
    playRequest = 0,
    kicked,
    kickTime = 0,
    following = false,
    selectedAlbum = '',
    lastNotice,
    refreshHandle,
    queued,
    hidden = false;
  let wallOpen = false,
    stageReady = false,
    bin = 21,
    hot = null,
    held = false,
    selection = null,
    hoverTimer,
    lookup = 0;
  let order = '',
    direction = 1,
    sortVersion = 0,
    replacing = false,
    filterVersion = 0,
    sorting = false;
  const box = (key, els = []) => {
    const x = node('div', 'v-' + key);
    x.append(...els);
    return x;
  };
  const overlay = node('div', 'v-title'),
    art = document.querySelector(surface + ' [data-testid="playlist-image"] img');
  const mini = art ? image(art.currentSrc || art.src) : node('span', 'v-icon', '♥');
  const title = node('strong', '', book.name),
    count = node('span', '', book.total.toLocaleString() + ' songs');
  const offer = node('div', 'v-hint'),
    notice = node('div', 'v-notice'),
    flag = box('preview');
  notice.setAttribute('role', 'status');
  flag.setAttribute('aria-label', 'Record preview');
  function tell(s) {
    clearTimeout(lastNotice);
    notice.textContent = s;
    notice.hidden = !s;
    lastNotice = setTimeout(() => {
      notice.hidden = true;
    }, 2700);
  }
  const focus = () => {
    if (root.isConnected) hall.focus({ preventScroll: true });
  };
  const action = (fn) => () => {
    fn();
    focus();
  };
  const list = pill('Back to playlist', 'list', closeRoom, 'List'),
    three = pill('3D', 'cube', action(homeView));
  list.title = 'List • Leave 3D (L)';
  three.title = '3D • Reset view (R)';
  three.setAttribute('aria-pressed', 'true');
  overlay.append(box('switch', [list, three]), mini, box('pair', [title, count]));
  const full = pill(
    'Expand view',
    'full',
    action(() => {
      root.classList.remove('v-drawer');
      const on = root.classList.toggle('v-expanded');
      full.ariaPressed = String(on);
      full.title = on ? 'Restore view (F)' : 'Expand view (F)';
      resizeStage();
    }),
    '',
  );
  const reopen = pill('Show queue', 'queue', () => showTab('albums'), 'Albums');
  const leave = pill('Exit 3D', 'close', closeRoom);
  const adjust = pill(
    'Camera controls',
    'tune',
    () => {
      prefs.hidden = !prefs.hidden;
      adjust.ariaExpanded = String(!prefs.hidden);
    },
    '',
  );
  const tools = box('tools', [reopen, adjust, full, leave]);
  const prefs = box('prefs');
  prefs.hidden = true;
  prefs.setAttribute('aria-label', 'Camera controls');
  const range = node('input');
  range.type = 'range';
  range.min = 35;
  range.max = 190;
  range.step = 5;
  range.value = 100;
  range.ariaLabel = 'Look sensitivity';
  const val = node('span', '', '100%');
  range.oninput = () => {
    if (engine) engine.look.speed = Number(range.value) / 100;
    val.textContent = range.value + '%';
  };
  prefs.append(box('prefrow', [node('strong', '', 'Look sensitivity'), val]), range);
  for (const [key, label] of [
    ['reverseX', 'Invert horizontal'],
    ['reverseY', 'Invert vertical'],
  ]) {
    const row = node('label', 'v-prefrow', label),
      input = node('input');
    input.type = 'checkbox';
    input.onchange = () => {
      if (engine) engine.look[key] = input.checked;
    };
    row.append(input);
    prefs.append(row);
  }
  prefs.append(
    pill(
      'Reset camera',
      'reset',
      action(() => {
        range.value = 100;
        range.oninput();
        for (const input of prefs.querySelectorAll('input[type=checkbox]')) {
          input.checked = false;
          input.onchange();
        }
        prefs.hidden = true;
        adjust.ariaExpanded = 'false';
        homeView();
      }),
    ),
    node(
      'p',
      '',
      'Press V to look around hands-free. Esc releases the cursor. Walk with WASD or click the floor. Scroll for the next bin or record. Shift + scroll skips bins. G opens the album wall, T the stereo. Press R to reset or L to exit.',
    ),
  );
  listen(root, 'pointerdown', (e) => {
    if (free && e.target !== canvas && !e.target.closest?.('.v-freelook')) stopLooking();
    if (!prefs.contains(e.target) && !adjust.contains(e.target)) {
      prefs.hidden = true;
      adjust.ariaExpanded = 'false';
    }
  });
  const loading = box('opening', [glyph('vinyl', 42), node('strong', '', book.name)]);
  hall.append(canvas, loading, overlay, tools, prefs, offer, flag, notice);
  flag.hidden = notice.hidden = true;
  const albumNav = pill('Browse albums', 'stack', () => showTab('albums'), '');
  rail.append(albumNav);
  for (const row of document.querySelectorAll(
    '#Desktop_LeftSidebar_Id [role="row"],[data-testid="library-container"] [role="row"]',
  )) {
    const original = row.querySelector('[role="button"]:not([data-testid="play-button"])');
    const pic = row.querySelector('img[data-testid="entity-image"]');
    if (!original || !pic?.src || rail.childElementCount > 16) continue;
    const label =
      original.getAttribute('aria-label') ||
      row.querySelector('[dir="auto"]')?.innerText ||
      row.innerText.split('\n')[0] ||
      'Open playlist';
    const b = pill(
      label,
      null,
      () => {
        if (!original.isConnected) {
          tell('Return to the list to open your library.');
          return;
        }
        closeRoom();
        original.click();
      },
      '',
    );
    b.append(image(pic.currentSrc || pic.src));
    if (label.includes(book.name)) b.className = 'v-current';
    rail.append(b);
  }

  const tabs = box('tabs'),
    upNext = pill('Queue', null, () => showTab('queue')),
    albums = pill('Albums', null, () => showTab('albums')),
    songs = pill('Tracks', null, () => showTab('tracks'));
  const exit = pill(
    'Close queue',
    'close',
    action(() => {
      hidden = true;
      root.classList.remove('v-drawer');
      resizeStage();
    }),
    '',
  );
  tabs.append(upNext, albums, songs, exit);
  const nowPlaying = box('current'),
    search = box('search'),
    filter = node('input');
  filter.type = 'search';
  filter.placeholder = 'Search songs, artists, albums';
  filter.ariaLabel = 'Find an album or track';
  search.append(glyph('search', 16), filter);
  const queueLabel = node('strong'),
    more = pill('Find an album', 'more', () => showTab('albums'), '');
  const queueTitle = box('queueTitle', [queueLabel, more]),
    queue = box('queue');
  const sort = node('select'),
    genres = node('select');
  const arrow = pill('Reverse order', 'up', () => sortLibrary(sort.value || 'added', -direction), '');
  sort.ariaLabel = 'Sort by';
  genres.ariaLabel = 'Genre or mood';
  for (const [key, label] of [
    ['', 'Sort by'],
    ['artist', 'Artist'],
    ['album', 'Album'],
    ['title', 'Title'],
    ['added', 'Date added'],
    ['duration', 'Duration'],
  ])
    sort.add(new Option(label, key));
  sort.onchange = () => sortLibrary(sort.value, sort.value === 'added' ? -1 : 1);
  const sortBox = box('sort', [sort, arrow, genres]);
  let listKey = '', listInfo, listed = 0;
  const sections = box('sections', [sortBox, search, nowPlaying, queueTitle, queue]);
  side.append(tabs, sections);
  root.append(rail, hall, side);
  const stereoSync = mountTransport(root, signal, playSelected, () => following || matches(playingInfo(), book.get(idx)));
  function resizeStage() {
    const bar = document.querySelector('[data-testid="now-playing-bar"]'),
      nav = document.querySelector('[data-testid="global-nav-bar"]');
    const top =
      nav?.getBoundingClientRect().bottom ||
      document.getElementById('main-view')?.getBoundingClientRect().top ||
      0;
    const bottom = bar?.getBoundingClientRect().top;
    root.style.top = roomClamp(top, 0, innerHeight * 0.3) + 'px';
    root.style.bottom = (bottom > innerHeight * 0.42 ? innerHeight - bottom + 8 : 88) + 'px';
    root.classList.toggle('v-noqueue', hidden);
    if (innerWidth >= 940) root.classList.remove('v-drawer');
    root.classList.toggle('v-narrow', innerWidth < 940);
    root.classList.toggle('v-short', root.clientHeight < 495);
    engine?.resize();
  }
  const resize = new ResizeObserver(resizeStage);
  const handle = (current = { root, controller, resize, scroller, scrollTop, key: now(), studio: true });
  document.body.append(root);
  resizeStage();
  for (const s of ['[data-testid="now-playing-bar"]', '[data-testid="global-nav-bar"]']) {
    const el = document.querySelector(s);
    if (el) resize.observe(el);
  }
  listen(window, 'resize', resizeStage);
  listen(signal, 'abort', () => {
    clearTimeout(lastNotice);
    clearTimeout(refreshHandle);
    clearTimeout(queued);
    clearTimeout(hoverTimer);
    book.close();
  });

  const describe = (t) => t?.title?.split(/ \(feat\.| - Remaster/i)[0] || '';
  const matches = matchesSong;
  const playerLabel = () => {
    const j = matchPlaying();
    engine?.updatePlayer(j !== undefined ? { ...book.get(j), playing: info.playing } : info);
  };
  const matchPlaying = () => [...book.rows].find(([, t]) => matches(info, t))?.[0];
  const format = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  const playIcon = (t, j, label) => {
    const on = matches(info, t) && info.playing;
    const b = pill((on ? 'Pause ' : 'Play ') + label, on ? 'pause' : 'play', () => playAt(j, on), '');
    b.className = 'v-rowplay';
    return b;
  };
  function line(t, j, album = false) {
    const label = album ? t.album || describe(t) : describe(t);
    const b = node('button', 'v-line');
    b.type = 'button';
    b.title = label + ' · ' + t.artist;
    const img = t.artwork ? image(t.artwork) : glyph('vinyl', 36);
    if (j >= 0 && t.artwork) img.loading = 'lazy';
    const secondary =
      order === 'added' && t.day && !album
        ? t.day + ' · ' + t.artist
        : order === 'duration' && t.duration && !album
          ? format(t.duration) + ' · ' + t.artist
          : t.artist || book.name;
    b.append(img, box('pair', [node('strong', '', label), node('span', '', secondary)]));
    if (j < 0) {
      b.classList.add('v-playing');
      b.onclick = action(() => {
        visitPlayer();
      });
      return b;
    }
    b.dataset.pos = j;
    if (j === idx && mode !== 'walk') b.setAttribute('aria-current', 'true');
    if (matches(info, t)) b.classList.add('v-playing');
    b.onclick = action(() => {
      if (album) {
        selectedAlbum = t.release;
        filter.value = '';
        drawQueue();
        queue.scrollTop = 0;
      }
      if (innerWidth < 940) root.classList.remove('v-drawer');
      engine?.select(j);
    });
    return box('row', [b, playIcon(t, j, label)]);
  }
  function showTab(which, release = '') {
    tab = which;
    selectedAlbum = release;
    filter.value = '';
    hidden = false;
    root.classList.remove('v-expanded');
    root.classList.toggle('v-drawer', innerWidth < 940);
    resizeStage();
    queue.scrollTop = 0;
    if (which !== 'queue') book.collect();
    drawQueue();
  }
  function drawQueue() {
    if (signal.aborted) return;
    const album = tab === 'albums',
      term = filter.value.trim().toLowerCase();
    // Flipping and picking up records must not rebuild thousands of controls.
    const signature = JSON.stringify([
      tab,
      term,
      order,
      direction,
      selectedAlbum,
      book.name,
      filterVersion,
      sortVersion,
    ]);
    const reuse = tab !== 'queue' && listKey === signature;
    if (reuse) {
      const current = queue.querySelector('[aria-current]');
      if (current && (mode === 'walk' || +current.dataset.pos !== idx)) current.removeAttribute('aria-current');
      if (mode !== 'walk') queue.querySelector('[data-pos="' + idx + '"]')?.setAttribute('aria-current', 'true');
      // Retain artwork, scroll, and focus. Only refresh the old and new
      // player controls when the native metadata or its pause state changes.
      if (listInfo !== info) {
        for (const [j,t] of book.rows) {
          if (!matches(t, info) && !matches(t, listInfo)) continue;
          const b = queue.querySelector('[data-pos="' + j + '"]');
          if (!b) continue;
          b.classList.toggle('v-playing', matches(t, info));
          const old = b.nextElementSibling, play = playIcon(t, j, b.querySelector('strong').textContent);
          const active = old === document.activeElement;
          old.replaceWith(play);
          if (active) play.focus({preventScroll:true});
        }
        listInfo = info;
      }
      if (listed === book.rows.size) return;
    }
    listKey = signature;
    listed = book.rows.size;
    listInfo = info;
    nowPlaying.hidden = tab !== 'queue' || !info.title;
    search.hidden = tab === 'queue';
    for (const [b, t] of [
      [albums, 'albums'],
      [upNext, 'queue'],
      [songs, 'tracks'],
    ])
      b.ariaPressed = String(t === tab);
    if (!nowPlaying.hidden) nowPlaying.replaceChildren(node('strong', '', 'Now playing'), line(info, -1));
    const frag = document.createDocumentFragment();
    const sorted = [...book.rows].sort((a, b) => a[0] - b[0]);
    if (selectedAlbum || book.albumTracks) {
      book.albumTracks = selectedAlbum
        ? sorted.filter(([, t]) => t.release === selectedAlbum).map(([i]) => i)
        : null;
      engine?.refresh();
      if (engine && mode === 'browse') drawTools();
    }
    if (tab !== 'queue') {
      const seen = new Set();
      const record = selectedAlbum && sorted.find(([, v]) => v.release === selectedAlbum)?.[1];
      const heading = album ? 'Albums' : 'Tracks';
      queueLabel.textContent = record?.album || heading + ' in ' + book.name;
      more.title = more.ariaLabel = selectedAlbum ? 'All albums' : 'Search';
      more.onclick = () => {
        if (selectedAlbum) {
          selectedAlbum = '';
          drawQueue();
          queue.scrollTop = 0;
        } else filter.focus();
      };
      more.replaceChildren(glyph(selectedAlbum ? 'back' : 'search', 16));
      // New Spotify pages may arrive out of order. Insert only new rows.
      let cursor = reuse ? queue.firstElementChild : null;
      for (const [j, t] of sorted) {
        if (selectedAlbum && t.release !== selectedAlbum) continue;
        if (term && ![t.album, t.title, t.artist].some((s) => s?.toLowerCase().includes(term))) continue;
        const group = album && !selectedAlbum && !term;
        if (group && seen.has(t.release)) continue;
        seen.add(t.release);
        if (cursor && +cursor.firstElementChild?.dataset.pos === j) cursor = cursor.nextElementSibling;
        else if (cursor) queue.insertBefore(line(t, j, group), cursor);
        else frag.append(line(t, j, group));
      }
      if (reuse) {
        while (cursor) {
          const stale = cursor;
          cursor = cursor.nextElementSibling;
          stale.remove();
        }
        queue.append(frag);
        if (queue.childElementCount) return;
      }
      if (!frag.childElementCount)
        frag.append(node('p', '', book.rows.size < book.total ? 'Loading records…' : 'No matching tracks'));
    } else {
      queueLabel.textContent = (order ? 'Sorted in ' : 'Next from ') + book.name;
      more.title = more.ariaLabel = 'See all tracks';
      more.replaceChildren(glyph('more', 18));
      more.onclick = () => showTab('tracks');
      const n = Math.max(
          0,
          sorted.findIndex(([k]) => k === idx),
        ),
        used = new Set();
      const add = (d) => {
        const pair = sorted[(n + d + sorted.length) % sorted.length];
        if (!pair) return;
        const [j, t] = pair;
        if (used.has(j) || matches(t, info)) return;
        used.add(j);
        frag.append(line(t, j));
      };
      for (let d = 0; d < Math.min(sorted.length, 35); d++) add(d);
    }
    queue.replaceChildren(frag);
  }
  function subscribe() {
    book.subscribe(() => {
      clearTimeout(queued);
      queued = setTimeout(() => {
        if (signal.aborted) return;
        engine?.refresh();
        if (following) reconcile();
        if (wallOpen) refreshPage();
        if (tab !== 'queue' || book.rows.size < 86 || book.rows.size === book.total) drawQueue();
        if (sorting) tell('Sorting ' + book.rows.size.toLocaleString() + ' / ' + book.total.toLocaleString());
      }, 65);
    });
    clearTimeout(refreshHandle);
    if (book.total <= 1200) refreshHandle = setTimeout(() => book.collect(), 1100);
  }
  async function sortLibrary(field, dir) {
    if (replacing) return;
    const run = ++sortVersion,
      source = book;
    if (field && book.rows.size < book.total) {
      sorting = true;
      tell('Gathering tracks for the sort…');
      await book.collect();
    }
    if (signal.aborted || book !== source || run !== sortVersion) return;
    sorting = false;
    const previous = book.get(idx);
    if (!book.sort(field, dir)) {
      sort.value = order;
      tell(
        book.total !== book.rows.size
          ? 'Spotify hasn’t loaded the whole list. Try again.'
          : 'This column is hidden in Spotify.',
      );
      return;
    }
    resetPreview();
    order = sort.value = field;
    direction = dir;
    selectedAlbum = '';
    filter.value = '';
    arrow.replaceChildren(glyph(dir === 1 ? 'up' : 'down', 16));
    arrow.title = dir === 1 ? 'Descending' : 'Ascending';
    const mapped = [...book.rows].find(([, t]) => t === previous)?.[0];
    const stay = mode === 'walk' ? null : mapped;
    engine?.changeBook(book, stay);
    notice.hidden = true;
    if (tab === 'queue') showTab('tracks');
    else drawQueue();
    queue.scrollTop = 0;
    focus();
  }
  const genreButtons = () =>
    [...document.querySelectorAll(surface + ' [role=listbox] button[role=checkbox][data-encore-id=chip]')].filter(
      (b) => !b.closest('[data-testid=tracklist-row]') && b.textContent.trim(),
    );
  const activeGenre = () =>
    genreButtons()
      .find((b) => b.getAttribute('aria-checked') === 'true')
      ?.textContent.trim() || '';
  const names = new Set();
  function listGenres() {
    for (const b of genreButtons()) names.add(b.textContent.trim());
    genres.hidden = !names.size;
    genres.replaceChildren(new Option(activeGenre() ? 'All genres' : 'Genre', ''));
    for (const name of names) genres.add(new Option(name, name));
    genres.value = activeGenre();
  }
  async function setGenre(name) {
    if (replacing || !engine) return;
    const old = activeGenre();
    if (name === old) return;
    const run = ++filterVersion;
    sortVersion++;
    sorting = false;
    replacing = true;
    genres.disabled = sort.disabled = arrow.disabled = true;
    const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const safe = () => !signal.aborted && run === filterVersion;
    const find = (s) => genreButtons().find((b) => b.textContent.trim() === s);
    const previous = book;
    const snap = () =>
      document
        .querySelector(rowSelector)
        ?.closest('[role=grid],[data-testid=track-list]')
        ?.getAttribute('aria-rowcount') +
      '|' +
      document.querySelector(rowSelector)?.textContent;
    try {
      resetPreview();
      tell(name ? 'Opening ' + name + '…' : 'Opening all genres…');
      previous.close();
      engine.clear();
      if (old && (!name || !find(name))) {
        const b = find(old);
        if (b?.getAttribute('aria-checked') === 'true') b.click();
        for (let i = 0; i < 24 && safe() && (activeGenre() || (name && !find(name))); i++) await wait(75);
      }
      if (!safe()) return;
      if (name && find(name)?.getAttribute('aria-checked') === 'false') find(name).click();
      if (scroller?.isConnected) scroller.scrollTop = 0;
      let last = '',
        stable = 0;
      for (let i = 0; i < 50 && safe(); i++) {
        await wait(85);
        if (!safe()) return;
        const stamp = snap();
        stable = stamp === last ? stable + 1 : 0;
        last = stamp;
        if (stable >= 4 && i >= 5 && tracks().length && activeGenre() === name) break;
      }
      if (!safe()) return;
      const next = tracks();
      if (!next.length) {
        closeRoom();
        return;
      }
      const newScroll = scrollerFor(next[0].row);
      book = recordBook(next, newScroll, signal);
      handle.scroller = newScroll;
      handle.scrollTop = 0;
      handle.key = now();
      selection = null;
      selectedAlbum = '';
      filter.value = '';
      order = sort.value = '';
      direction = 1;
      arrow.replaceChildren(glyph('up', 16));
      count.textContent = book.total.toLocaleString() + ' songs' + (activeGenre() ? ' · ' + activeGenre() : '');
      listGenres();
      subscribe();
      engine.changeBook(book);
      showTab('tracks');
      focus();
      notice.hidden = true;
      if (activeGenre() !== name) tell('Spotify didn’t apply that filter.');
    } finally {
      replacing = false;
      sync();
      genres.disabled = sort.disabled = arrow.disabled = false;
    }
  }
  genres.onchange = () => setGenre(genres.value);
  listGenres();
  filter.oninput = () => {
    selectedAlbum = '';
    drawQueue();
    queue.scrollTop = 0;
  };

  // While the native player is outside the loaded rows, keep its actual
  // label on the deck. Never let a late page replace a deliberately cued disc.
  function visitPlayer() {
    if (!engine || replacing) return;
    const j = matchPlaying();
    following = j == null && !!info.title;
    engine.deck(j ?? idx);
  }
  function reconcile() {
    const j = matchPlaying();
    following = j == null;
    if (!following) engine?.setRecord(j);
  }
  function spin() {
    engine?.setPlaying((following || matches(info, book.get(idx))) && info.playing, following);
  }
  function sync() {
    if (replacing || signal.aborted) return;
    const next = playingInfo(),
      key = JSON.stringify(next);
    if (lastInfo === key) return;
    const old = info;
    info = next;
    lastInfo = key;
    playerLabel();
    if ((mode === 'deck' || mode === 'transfer') && info.title && (info.id !== old.id || info.title !== old.title || info.artist !== old.artist)) {
      kicked = null;
      reconcile();
    }
    spin();
    if (stageReady) {
      drawQueue();
      drawTools();
      stereoSync();
      if (hot) preview(hot, true);
    }
  }
  handle.sync = sync;
  handle.keepPage = () => replacing && handle.key.split(/[?#]/)[0] === location.pathname;
  async function playAt(j, pause) {
    const t = book.get(j);
    if (replacing || !engine || !t) return;
    if (kicked === t && performance.now() - kickTime < 1400 && !pause && !matches(playingInfo(), t)) return;
    const request = ++playRequest, source = book, previous = idx, from = mode;
    const valid = () => !signal.aborted && !replacing && request === playRequest && book === source &&
      source.get(j) === t && idx === previous && (mode === from || (from === 'transfer' && mode === 'deck'));
    const live = playingInfo(), same = matches(live, t);
    // Preserve the intent of the button that was actually pressed. Pause and
    // resume never restart a row or throw away a listener's camera angle.
    if (pause ?? (same && live.playing)) {
      if (same && live.playing) document.querySelector('[data-testid=control-button-playpause]')?.click();
      sync();
      return;
    }
    if (same) {
      const toggle = document.querySelector('[data-testid=control-button-playpause]');
      if (!live.playing) {
        if (!toggle || toggle.matches(':disabled,[aria-disabled=true]')) return tell('Playback is unavailable in Spotify.');
        toggle.click();
      }
    } else if (!(await source.play(j, valid))) {
      if (valid()) tell('Spotify couldn’t confirm this track. Select it again in List.');
      return;
    }
    if (!valid()) return;
    following = false;
    if (!same) {
      kicked = t;
      kickTime = performance.now();
    }
    root.classList.remove('v-drawer');
    if (mode !== 'deck' || j !== idx) engine.turntable(j);
    sync();
    stereoSync();
  }
  function playSelected() {
    return playAt(idx, false);
  }
  function press(k, down) {
    offer.querySelector('[data-key="' + k + '"]')?.classList.toggle('v-down', down);
    if (!replacing) {
      if (wallOpen && down && k !== 'shift') leaveWall();
      engine?.key(k, down);
    }
  }
  function resetPreview() {
    ++lookup;
    clearTimeout(hoverTimer);
    clearTimeout(linger);
    clearTimeout(hoverAt);
    hot = null;
    selection = null;
    flag.hidden = true;
    engine?.light();
  }
  function showPlaying(t, j) {
    const pause = matches(info, t) && info.playing;
    const play = pill(
      pause ? 'Pause' : 'Play',
      pause ? 'pause' : 'play',
      action(() => playAt(j, pause)),
    );
    play.className = 'v-play';
    return play;
  }
  function preview(a, force = false) {
    if (!a || replacing || mode !== 'walk') return;
    if (
      !force &&
      hot &&
      hot.bin === a.bin &&
      hot.index === a.index &&
      hot.stereo === a.stereo &&
      hot.wall === a.wall
    )
      return;
    hot = a;
    flag.hidden = false;
    flag.replaceChildren();
    engine.light(a.wall !== undefined ? -1 : (a.bin ?? -1), a.wall ?? -1, !!a.stereo);
    const run = ++lookup;
    const j = a.stereo ? (matchPlaying() ?? idx) : a.index;
    const t = book.get(j);
    if (!t) {
      flag.append(node('span', '', 'Loading bin ' + (a.bin + 1) + '…'));
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(async () => {
        if (run !== lookup || signal.aborted) return;
        const next = await book.ensure(j);
        if (run === lookup && !signal.aborted) {
          if (next) preview(a, true);
          else resetPreview();
        }
      }, 95);
      return;
    }
    const code =
      a.wall !== undefined ? 'Album wall' : a.stereo ? 'Stereo' : 'Bin ' + String(a.bin + 1).padStart(2, '0');
    const cover = pill(
      a.stereo ? 'Open stereo' : a.wall !== undefined ? 'Open album' : 'Browse bin ' + (a.bin + 1),
      null,
      action(() => {
        if (a.stereo) return visitPlayer();
        if (a.wall !== undefined) {
          openAlbum(t);
        }
        engine.selectBin(a.bin, j, a.wall !== undefined);
      }),
      '',
    );
    cover.append(
      t.artwork ? image(t.artwork) : glyph('vinyl', 41),
      box('pair', [
        node('small', '', code),
        node('strong', '', a.wall !== undefined ? t.album || describe(t) : describe(t)),
        node('span', '', t.artist || t.album),
      ]),
    );
    cover.title = t.album || t.title;
    flag.append(cover, showPlaying(t, j));
    if (a.stereo) flag.append(pill('Open player', 'vinyl', action(openStereo), 'Open'));
    flag.dataset.pos = String(j);
    flag.dataset.bin = a.stereo ? 'stereo' : String(a.bin);
  }
  function changeBay(dir, at) {
    if (!engine || replacing) return;
    if (mode !== 'walk') return engine.nextBin(dir);
    const a = engine.walkBins(dir, at ?? hot?.bin);
    if (a) {
      selection = a.bin;
      preview(a);
    }
  }
  function openAlbum(t) {
    showTab('albums', t.release);
    if (innerWidth < 940) root.classList.remove('v-drawer');
  }
  function refreshPage() {
    const label = offer.querySelector('.v-pages');
    if (!label || !engine) return;
    const [here, total] = engine.wallInfo();
    label.textContent = here + ' / ' + total;
    for (const b of label.parentNode.querySelectorAll('button')) b.disabled = total < 2;
  }
  function leaveWall() {
    if (wallOpen) {
      wallOpen = false;
      drawTools();
    }
  }
  function homeView() {
    stopLooking();
    resetPreview();
    leaveWall();
    engine?.reset();
  }
  function pageWall(dir) {
    resetPreview();
    engine.gallery(dir);
    refreshPage();
  }
  const visitWall = () => {
    if (!engine || replacing) return;
    resetPreview();
    engine.gallery(0);
    wallOpen = true;
    drawTools();
    focus();
    if (engine.wallInfo()[1] > 1) tell('Scroll through albums or select a cover');
  };
  const openStereo = () => {
    if (engine && !replacing) {
      if (mode === 'walk' || mode === 'deck') visitPlayer();
      else engine.turntable();
    }
  };
  const walkOut = () => {
    resetPreview();
    engine?.walkAway();
    focus();
  };
  // Mouse look is explicit. Keep the ordinary cursor for controls, touch and
  // accessibility. Hosts that refuse pointer lock still support hover-to-look.
  let free = false,
    locked = false,
    ignoreEscapeUntil = 0;
  function stopLooking() {
    if (!free) return;
    free = locked = held = false;
    engine.look.track = null;
    engine.clear();
    root.classList.remove('v-free');
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    if (!signal.aborted) drawTools();
  }
  function toggleLooking() {
    if (free) return stopLooking();
    if (!engine || replacing || mode !== 'walk' || wallOpen || held) return;
    prefs.hidden = true;
    adjust.ariaExpanded = 'false';
    focus();
    resetPreview();
    free = true;
    root.classList.add('v-free');
    engine.look.track = (hit) => {
      if (hit) preview(hit);
      else if (hot && selection === null) resetPreview();
    };
    engine.look.track(engine.aim(0.5, 0.5));
    drawTools();
    if (canvas.requestPointerLock && !document.pointerLockElement) {
      try {
        Promise.resolve(canvas.requestPointerLock())
          .then(() => {
            if ((!free || signal.aborted) && document.pointerLockElement === canvas) document.exitPointerLock();
          })
          .catch(() => {
            /* Hover fallback stays active. */
          });
      } catch {}
    }
  }
  listen(document, 'pointerlockchange', () => {
    if (document.pointerLockElement === canvas) {
      if (!free) document.exitPointerLock();
      else locked = true;
    } else if (locked) {
      ignoreEscapeUntil = performance.now() + 180;
      stopLooking();
    }
  });
  listen(document, 'mousemove', (e) => {
    if (!free || !engine || (!locked && e.target !== canvas) || !(e.movementX || e.movementY)) return;
    selection = null;
    engine.turnBy(e.movementX, e.movementY);
  });
  listen(root, 'dragstart', (e) => e.preventDefault());
  listen(document, 'visibilitychange', () => {
    if (document.hidden) stopLooking();
    else if (stageReady && !replacing && (book.total <= 1200 || tab !== 'queue')) book.collect();
  });
  listen(signal, 'abort', stopLooking);
  function drawTools() {
    offer.replaceChildren();
    const add = (name, icon, fn, text = name) => pill(name, icon, action(fn), text);
    const walkButton = () => add('Walk away', 'back', walkOut);
    if (wallOpen && mode === 'walk') {
      const pages = box('bins', [
        add('Previous albums', 'prev', () => pageWall(-1), ''),
        node('span', 'v-pages'),
        add('Next albums', 'next', () => pageWall(1), ''),
      ]);
      offer.append(
        add('Return to aisle', 'back', homeView),
        pages,
        add('Go to stereo', 'vinyl', openStereo, 'Stereo'),
      );
      refreshPage();
      return;
    }
    if (mode === 'approach') {
      offer.append(
        add('Skip walk', 'next', () => engine.use()),
        walkButton(),
      );
      return;
    }
    if (mode === 'walk') {
      const walk = box('pad');
      for (const [k, label] of [
        ['w', 'Walk forward'],
        ['a', 'Move left'],
        ['s', 'Walk back'],
        ['d', 'Move right'],
      ]) {
        const b = pill(label, null, () => {}, k.toUpperCase());
        b.dataset.key = k;
        b.onpointerdown = (e) => {
          e.preventDefault();
          b.setPointerCapture(e.pointerId);
          focus();
          resetPreview();
          press(k, true);
        };
        b.onlostpointercapture = () => press(k, false);
        b.onclick = (e) => {
          if (e.detail === 0) {
            press(k, true);
            press(k, false);
          }
        };
        walk.append(b);
      }
      const note = pill('Free look', 'mouse', toggleLooking, '');
      note.className = 'v-freelook';
      note.append(node('span', '', free ? 'Cursor' : 'Free look'), node('kbd', '', free ? 'Esc' : 'V'));
      note.setAttribute('aria-pressed', String(free));
      note.setAttribute('aria-keyshortcuts', 'V');
      note.title = free ? 'Release cursor (Esc or V)' : 'Look around without holding the mouse (V)';
      const commands = box('walkbuttons', [
        add('Browse records', 'stack', () => engine.use(), 'Browse'),
        add('Go to stereo', 'vinyl', openStereo, 'Stereo'),
      ]);
      const bins = box('steps', [
        add('Previous bin', 'prev', () => changeBay(-1), ''),
        node('span', '', 'Bins'),
        add('Next bin', 'next', () => changeBay(1), ''),
      ]);
      offer.append(walk, note, commands, bins, add('Album wall', 'grid', visitWall));
      return;
    }
    if (mode === 'transfer') {
      offer.append(walkButton());
      return;
    }
    const nav = box('nav'),
      t = following ? info : book.get(idx);
    if (mode === 'browse') {
      const bins = box('bins', [
        add('Previous bin', 'prev', () => changeBay(-1), ''),
        node(
          'span',
          '',
          book.albumTracks?.includes(idx)
            ? book.albumTracks.indexOf(idx) + 1 + ' / ' + book.albumTracks.length
            : 'Bin ' + (bin + 1),
        ),
        add('Next bin', 'next', () => changeBay(1), ''),
      ]);
      const flips = box('flips', [
        add('Previous record', 'prev', () => engine.flipBy(-1), ''),
        add('Next record', null, () => engine.flipBy(1), 'Flip'),
        add('Next sleeve', 'next', () => engine.flipBy(1), ''),
      ]);
      nav.append(
        bins,
        flips,
        add('Pick up', 'lift', () => engine.use()),
        add('View turntable', 'vinyl', openStereo, 'Stereo'),
      );
    } else if (mode === 'inspect') {
      nav.append(
        add('Put back', 'down', () => engine.back()),
        add('Previous record', 'prev', () => engine.flipBy(-1), ''),
        add('Next record', 'next', () => engine.flipBy(1), ''),
        add('View turntable', 'vinyl', openStereo, 'Turntable'),
      );
    } else {
      nav.append(
        add('Change camera', 'cube', () => engine.angleChange(), 'Change view'),
        add('Back to records', 'stack', () => engine.select(idx), 'Back to bin'),
      );
    }
    offer.append(nav);
    if (t) {
      const tag = box('tag', [
        t.artwork ? image(t.artwork) : glyph('vinyl'),
        box('pair', [node('strong', '', describe(t)), node('span', '', t.artist)]),
      ]);
      offer.append(tag);
      if (mode !== 'deck') offer.append(showPlaying(t, idx));
    }
    offer.append(walkButton());
  }
  function changed(value) {
    const old = idx;
    idx = value.idx;
    mode = value.mode;
    if (mode !== 'deck' && mode !== 'transfer') following = false;
    if (selectedAlbum && mode !== 'walk' && book.get(idx)?.release !== selectedAlbum) selectedAlbum = '';
    bin = value.bin;
    root.dataset.mode = mode;
    root.dataset.bin = String(bin);
    canvas.dataset.record = String(idx);
    if (mode !== 'walk') {
      stopLooking();
      wallOpen = false;
      resetPreview();
    }
    spin();
    drawTools();
    drawQueue();
    if (tab === 'queue' && idx !== old) queue.scrollTop = 0;
    if (mode === 'deck') stereoSync();
  }
  function escape() {
    if (free) return stopLooking();
    if (performance.now() < ignoreEscapeUntil) return;
    if (!prefs.hidden) {
      prefs.hidden = true;
      adjust.ariaExpanded = 'false';
      focus();
      return;
    }
    if (root.classList.contains('v-narrow') && root.classList.contains('v-drawer')) {
      root.classList.remove('v-drawer');
      focus();
      return;
    }
    if (wallOpen) return homeView();
    if (!engine || mode === 'walk') return closeRoom();
    engine.back();
  }
  const moveKeys = ['w', 'a', 's', 'd', 'arrowleft', 'arrowright', 'arrowdown', 'arrowup', 'shift'];
  listen(
    document,
    'keydown',
    (e) => {
      if (!root.contains(e.target) && e.target !== document.body) return;
      if (e.target.matches?.('input,select')) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          prefs.hidden = true;
          focus();
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if ((k === 'enter' || k === ' ') && e.target.closest?.('button')) return;
      if (
        !moveKeys.includes(k) &&
        !['escape', 'e', 'enter', 'r', 'q', 'f', 'p', 'b', 'l', '[', ']', 't', 'g', 'v'].includes(k)
      )
        return;
      e.stopPropagation();
      e.preventDefault();
      if (k === 'escape') {
        if (!e.repeat) escape();
        return;
      }
      if (k === 'l') {
        closeRoom();
        return;
      }
      if (!engine || replacing) return;
      if (moveKeys.includes(k)) {
        if (k !== 'shift' && !free) resetPreview();
        if (!e.repeat || mode === 'walk') press(k, true);
        return;
      }
      if (e.repeat) return;
      if (k === 'v') return toggleLooking();
      if (k !== 'p' && k !== '[' && k !== ']') stopLooking();
      if (k === 'e' || k === 'enter') {
        if (mode === 'walk' && hot) flag.querySelector('button')?.click();
        else if (wallOpen) preview(engine.aim(0.5, 0.5));
        else if (mode === 'inspect') playSelected();
        else engine.use();
      }
      if (k === 'q') wallOpen ? homeView() : walkOut();
      if (k === 'r') homeView();
      if (k === 'b') showTab(tab === 'albums' ? 'queue' : 'albums');
      if (k === 'f') full.click();
      if (k === 't') openStereo();
      if (k === 'g') visitWall();
      if (k === 'p') playAt(hot?.stereo ? (matchPlaying() ?? idx) : (hot?.index ?? idx));
      if (k === '[' || k === ']') (wallOpen ? pageWall : changeBay)(k === '[' ? -1 : 1);
    },
    { capture: true },
  );
  listen(
    document,
    'keyup',
    (e) => {
      const k = e.key.toLowerCase();
      if (moveKeys.includes(k)) press(k, false);
    },
    { capture: true },
  );
  listen(window, 'blur', () => {
    stopLooking();
    held = false;
    engine?.clear();
    for (const b of offer.querySelectorAll('.v-down')) b.classList.remove('v-down');
  });
  const xy = (e) => {
    if (free) return [0.5, 0.5];
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.x) / r.width, (e.clientY - r.y) / r.height];
  };
  let pointerStart = null;
  listen(canvas, 'pointerdown', (e) => {
    if (!engine || replacing || e.button !== 0 || held) return;
    pointerStart = xy(e);
    e.preventDefault();
    if (!free) canvas.setPointerCapture(e.pointerId);
    held = true;
    focus();
    engine.startDrag(...xy(e));
  });
  let linger, hoverAt;
  listen(signal, 'abort', () => {
    clearTimeout(linger);
    clearTimeout(hoverAt);
  });
  listen(canvas, 'pointermove', (e) => {
    if (!engine || replacing || free) return;
    const [x, y] = xy(e);
    if (held) {
      if (pointerStart && Math.hypot(x - pointerStart[0], y - pointerStart[1]) > 0.007) pointerStart = null;
      resetPreview();
      return engine.drag(x, y);
    }
    const a = engine.aim(x, y);
    canvas.style.cursor = mode === 'walk' && !a ? 'grab' : 'pointer';
    clearTimeout(hoverAt);
    if (a && (a.bin !== hot?.bin || a.wall !== hot?.wall || a.stereo !== hot?.stereo) && !flag.hidden) {
      hoverAt = setTimeout(() => preview(a), 60);
    } else if (a) preview(a);
    clearTimeout(linger);
    if (!a && selection === null && !flag.hidden) linger = setTimeout(resetPreview, 1150);
  });
  listen(flag, 'pointerenter', () => {
    clearTimeout(linger);
    clearTimeout(hoverAt);
  });
  listen(canvas, 'pointerup', (e) => {
    if (!held) return;
    held = false;
    const point = xy(e),
      target = engine.aim(...point);
    if (free && target) {
      stopLooking();
      engine.startDrag(...point);
    }
    if (pointerStart && Math.hypot(point[0] - pointerStart[0], point[1] - pointerStart[1]) < 0.007) {
      if (mode === 'inspect' && Math.hypot(point[0] - 0.5, point[1] - 0.5) < 0.37) {
        engine.release(0, 0, true);
        return playSelected();
      }
      if (target?.stereo) {
        engine.release(0, 0, true);
        openStereo();
        return;
      }
      if (target?.wall !== undefined) {
        openAlbum(target.track);
      }
    }
    engine.release(...point);
    if (wallOpen && !engine.atWall()) leaveWall();
  });
  listen(canvas, 'pointercancel', () => {
    held = false;
    engine?.release(0, 0, true);
  });
  let wheel = 0,
    next = 0;
  listen(
    canvas,
    'wheel',
    (e) => {
      if (e.ctrlKey || !engine || replacing) return;
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() < next) return;
      wheel += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(wheel) < 19) return;
      const dir = wheel > 0 ? 1 : -1;
      wheel = 0;
      next = performance.now() + (mode === 'walk' ? 152 : 178);
      if (mode === 'walk') {
        const a = engine.aim(...xy(e));
        if (a?.wall !== undefined || (engine.atWall() && !a)) {
          pageWall(dir);
          if (a) preview(engine.aim(...xy(e)));
        } else changeBay(dir, selection ?? a?.bin);
      } else if (mode === 'deck') engine.zoom(dir);
      else if (e.shiftKey) engine.nextBin(dir);
      else if (mode !== 'transfer') engine.flipBy(-dir);
    },
    { passive: false },
  );
  // Browser and desktop editions use identical, immutable data. The cache is
  // scoped to this Spotify origin. Validate every read before decoding a mesh.
  async function portableRoom() {
    const { url, bytes, integrity } = roomAsset;
    const verified = async (response) => {
      if (!response?.ok || Number(response.headers.get('Content-Length')) > bytes) return;
      const data = await response.blob();
      if (signal.aborted || data.size !== bytes) return;
      const buffer = await data.arrayBuffer();
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
      if ('sha256-' + btoa(String.fromCharCode(...hash)) === integrity) return new Uint8Array(buffer);
    };
    loading.lastChild.textContent = 'Opening Record room…';
    let cache;
    try {
      cache = await caches.open('beedazzle-record-room-v1');
      const hit = await cache.match(url);
      if (hit) {
        const data = await verified(hit);
        if (data) return data;
        await cache.delete(url);
      }
    } catch { /* Storage is optional in private windows. */ }
    // No user data or page URL is sent, and the response can never be code.
    for (let attempt = 0; !signal.aborted && attempt < 2; attempt++) {
      loading.lastChild.textContent = attempt ? 'Reconnecting to the record shop…' : 'Loading the record shop…';
      try {
        const response = await fetch(url, {
          mode: 'cors',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          cache: attempt ? 'reload' : 'default',
          integrity,
          signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
        });
        const data = await verified(response);
        if (signal.aborted) return;
        if (!data) continue;
        if (cache) {
          try {
            await cache.put(url, new Response(data, {
              headers: { 'Content-Length': String(bytes), 'Content-Type': 'application/octet-stream' },
            }));
            for (const req of await cache.keys()) {
              if (req.url !== url && /^https:\/\/beedazzle\.app\/mod-sets\/record-room-[0-9a-f]{64}\.bin$/.test(req.url)) {
                await cache.delete(req);
              }
            }
          } catch { /* A full cache must not prevent walking into the room. */ }
        }
        return data;
      } catch { /* A broken transfer gets one clean retry. */ }
    }
    if (!signal.aborted) throw Error('The 3D shop is offline. Reopen Record room to try again.');
  }
  focus();
  sync();
  drawQueue();
  try {
    let pack;
    if (local) {
      for (let n = 0; n < 14 && !signal.aborted && !globalThis.__bdRecordRoomSet; n++)
        await new Promise((r) => setTimeout(r, 45));
      pack = globalThis.__bdRecordRoomSet;
    } else {
      try {
        // The 0.10 worker doesn't know this message and may never reply.
        pack = await Promise.race([
          globalThis.chrome?.runtime?.sendMessage?.({ beedazzle: 'record-room' }),
          new Promise((resolve) => setTimeout(resolve, 1800)),
        ]);
      } catch {
        /* Older extensions have no scene reader. */
      }
    }
    if (signal.aborted) return;
    if (!pack || typeof pack !== 'string') pack = await portableRoom();
    if (signal.aborted) return;
    engine = await buildStore(canvas, pack, signal, book, changed, tell);
    pack = null;
    if (signal.aborted) return;
    stageReady = true;
    root.dataset.ready = 'yes';
    loading.remove();
    playerLabel();
    drawTools();
    spin();
    book.prepare(idx);
    subscribe();
  } catch (err) {
    if (signal.aborted) return;
    console.warn('[Record room]', String(err.message).slice(0, 250));
    closeRoom();
    standardRoom();
  }
}

// Reuse the native player's controls. Only a user action starts playback or changes level.
function mountTransport(root, signal, playSelected, isCurrent) {
  const host = root.querySelector('.v-room'),
    dock = node('div', 'v-transport');
  dock.setAttribute('role', 'group');
  dock.ariaLabel = 'Turntable controls';
  host.append(dock);
  const live = () => !signal.aborted && root.dataset.mode === 'deck';
  const find = (id) => document.querySelector('[data-testid="' + id + '"]');
  const enabled = (b) => b && !b.matches(':disabled,[aria-disabled="true"]');
  const current = () => !isCurrent || !!isCurrent();
  const row = node('div', 'v-mixer'),
    time = node('div', 'v-timeline'),
    vol = node('div', 'v-level');
  dock.append(row, time);
  const icon = (path, solid) => {
    const g = glyph('point', 17),
      p = g.firstChild;
    g.setAttribute('aria-hidden', 'true');
    p.setAttribute('d', path);
    if (solid) {
      p.setAttribute('fill', 'currentColor');
      p.setAttribute('stroke-width', '1');
    }
    return g;
  };
  const draw = (b, label, path, solid = true) => {
    if (b.ariaLabel === label && b.firstChild) return;
    b.title = b.ariaLabel = label;
    b.replaceChildren(icon(path, solid));
  };
  const skip = (id, name, d) => {
    const b = pill(
      name,
      null,
      () => {
        const a = find(id);
        if (live() && enabled(a)) a.click();
      },
      '',
    );
    draw(b, name, d);
    return b;
  };
  const back = 'control-button-skip-back',
    next = 'control-button-skip-forward',
    toggle = 'control-button-playpause',
    sound = 'volume-bar-toggle-mute-button';
  const prev = skip(back, 'Previous track', 'M4 4h2v16H4z M20 4v16L8 12z');
  const fwd = skip(next, 'Next track', 'M18 4h2v16h-2z M4 4l12 8-12 8z');
  const main = pill(
    'Play record',
    null,
    () => {
      if (!live()) return;
      if (!current()) return playSelected?.();
      const b = find(toggle);
      if (enabled(b)) b.click();
    },
    '',
  );
  main.className = 'v-motor';
  const mute = skip(sound, 'Mute', '');
  mute.replaceChildren();
  row.append(prev, main, fwd, vol);
  const before = node('span'),
    after = node('span');
  function slider(id, name, isSeek) {
    const el = node('input');
    el.type = 'range';
    el.ariaLabel = name;
    el.title = name;
    const source = () => find(id)?.querySelector('input[type=range]');
    const valid = (b) => enabled(b) && Number(b.max) > Number(b.min) && (!isSeek || current());
    const fill = () => el.style.setProperty('--level', ((el.value - el.min) / (el.max - el.min)) * 100 + '%');
    const send = () => {
      const b = source();
      if (!live() || !valid(b) || el.max !== b.max || el.min !== b.min) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(b, el.value);
      for (const type of ['input', 'change']) b.dispatchEvent(new Event(type, { bubbles: true }));
    };
    el.oninput = () => {
      fill();
      if (!isSeek) send();
    };
    if (isSeek) el.onchange = send;
    function refresh(text) {
      const b = source();
      el.hidden = !valid(b);
      if (el.hidden || el.matches(':active')) return;
      for (const key of ['min', 'max', 'step', 'value']) if (el[key] !== b[key]) el[key] = b[key];
      el.ariaValueText = text || Math.round(b.value * 100) + '%';
      fill();
    }
    return { el, refresh };
  }
  const level = slider('volume-bar', 'Volume', false),
    seek = slider('playback-progressbar', 'Seek', true);
  time.append(before, seek.el, after);
  vol.append(mute, level.el);
  function sync() {
    if (!live() || document.hidden) return;
    const on = current(),
      playing = on && playingInfo().playing;
    prev.disabled = !enabled(find(back));
    fwd.disabled = !enabled(find(next));
    main.disabled = on ? !enabled(find(toggle)) : !playSelected;
    draw(
      main,
      playing ? 'Pause' : on ? 'Play' : 'Play record',
      playing ? 'M6 4h4v16H6z M14 4h4v16h-4z' : 'M6 3l14 9-14 9z',
    );
    const btn = find(sound);
    mute.hidden = !btn;
    mute.disabled = !enabled(btn);
    level.refresh();
    const off = level.el.hidden ? /unmute/i.test(btn?.ariaLabel) : +level.el.value === 0;
    draw(
      mute,
      off ? 'Unmute' : 'Mute',
      'M3 9h4l6-5v16l-6-5H3z ' + (off ? 'M17 10l5 5m0-5-5 5' : 'M16 9q3 3 0 6m3-9q6 6 0 12'),
      false,
    );
    vol.hidden = mute.hidden && level.el.hidden;
    const pos = find('playback-position')?.textContent,
      end = find('playback-duration')?.textContent;
    seek.refresh(pos);
    time.hidden = seek.el.hidden || !pos || !end;
    if (!time.hidden) {
      if (before.textContent !== pos) before.textContent = pos;
      if (after.textContent !== end) after.textContent = end;
    }
  }
  let timer;
  const refresh = () => {
    clearInterval(timer);
    if (live() && !document.hidden) {
      sync();
      timer = setInterval(sync, 300);
    }
  };
  const observer = new MutationObserver(refresh);
  observer.observe(root, { attributes: true, attributeFilter: ['data-mode'] });
  document.addEventListener('visibilitychange', refresh, { signal });
  signal.addEventListener(
    'abort',
    () => {
      observer.disconnect();
      clearInterval(timer);
      dock.remove();
    },
    { once: true },
  );
  refresh();
  return sync;
}
