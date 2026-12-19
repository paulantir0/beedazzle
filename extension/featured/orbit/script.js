// First-party UI only. Observe the visible account card rather than guessing from a name, language or time zone.
const html = document.documentElement;
const paper = document.body;
const ns = 'http://www.w3.org/2000/svg';
function shape(parent, kind, attrs) {
  const e = document.createElementNS(ns, kind);
  for (const [key, v] of Object.entries(attrs)) e.setAttribute(key, v);
  parent.append(e);
  return e;
}
const art = document.createElement('div');
art.id = 'bd-orbit-art';
art.setAttribute('aria-hidden', 'true');
art.inert = true;
// The garden is painted at one physical pixel per tile, then nearest-neighbour
// scaled. Each plant is one canvas layer outside X's own interactive surface.
const sprig = ['..h', 'halh', '.dld..hh', '..dalhhl', '...dbld', '....dlh', '.....dl', '.......d'];
const ivy = ['hhl....', 'hhalah.', 'dllaall', 'dhlaall', '.dlhldd', '..dldl.', '...d..l'];
const bud = ['.pp..', 'pqqp.', 'qrsqp', '.ssq.', '..s..'];
const daisy = ['..qq...', '.qppq..', 'qpwqpqq', 'qpwwppq', '.qpwqq.', '.qqppq.', '...qq..'];
const amber = [
  '....yy....',
  '..ywwyy...',
  '.ywwwwwy..',
  'yooywywyy.',
  'oooyyooyyy',
  '.ttxxxxx..',
  '....qp....',
  '....qp....',
  '...pqqp...',
];
const green = {
  b: '#326443',
  d: '#184835',
  l: '#558d43',
  a: '#84bc52',
  h: '#b2db73',
  p: '#eeebb4',
  q: '#fff7d8',
  r: '#b29c63',
  s: '#dbac4b',
  w: '#ffba36',
  y: '#e88538',
  o: '#b54b2c',
  t: '#613523',
  x: '#88472f',
};
const shade = { ...green, d: '#133f32', l: '#246448', a: '#3f8653', h: '#7db66b' };
const lilac = { ...green, p: '#c9b0ee', q: '#ebe5ff', r: '#a481c8', s: '#895eae' };
const golden = { ...green, p: '#f9b743', q: '#ffe78f', r: '#bb642c', s: '#ef813d' };
function border(side, top) {
  const img = document.createElement('canvas');
  img.width = 104;
  img.height = top ? 178 : 102;
  img.className = 'bd-vine ' + (side ? 'east' : 'west') + ' ' + (top ? 'top' : 'bottom');
  const pen = img.getContext('2d');
  if (!pen) return;
  let seed = 700 + side * 743 + (top ? 82 : 0);
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const dot = (x, y, color, w = 1, h = 1) => {
    pen.fillStyle = color;
    pen.fillRect(Math.floor(x), Math.floor(y), w, h);
  };
  const stamp = (x, y, rows, palette, dir = 1, scale = 1) => {
    rows.forEach((line, j) => {
      for (let k = 0; k < line.length; k++)
        if (line[k] !== '.') dot(x + k * dir * scale, y + j * scale, palette[line[k]], scale, scale);
    });
  };
  if (top) {
    // A far canopy and near, climbing stems. Keep all the silhouettes irregular.
    for (let layer = 0; layer < 2; layer++) {
      // Separate the distant ivy from the foreground so they can descend
      // at slightly different speeds, as in the original launch-film layers.
      if (layer === 1) {
        const under = img.cloneNode(false);
        under.getContext('2d').drawImage(img, 0, 0);
        const back = new Image();
        back.alt = '';
        back.draggable = false;
        back.className = img.className + ' back';
        back.onerror = () => {
          pen.save();
          pen.globalCompositeOperation = 'destination-over';
          pen.drawImage(under, 0, 0);
          pen.restore();
          back.remove();
        };
        back.src = under.toDataURL();
        art.append(back);
        pen.clearRect(0, 0, img.width, img.height);
      }
      const theme = layer ? green : shade;
      for (let i = 0; i < (layer ? 6 : 9); i++) {
        const anchor = 3 + i * (layer ? 16 : 11);
        const reach = (layer ? 114 : 153) * (1 - anchor / 106) ** 1.56;
        const n = Math.floor((0.72 + rand() * 0.61) * reach) + 3;
        const phase = rand() * 5;
        for (let y = 0; y < n; y++) {
          const x = anchor + Math.sin(phase + y / 8) * 2.7 + Math.sin(phase + y / 23) * 1.9;
          dot(x, y, theme.b, 2, 1);
          dot(x, y, theme.a);
          if (y % 7 === 1) {
            const left = y % 14 > 4 ? -1 : 1;
            stamp(x, y - 1, ivy, theme, left);
            if (rand() < 0.26 || y > n - 10) stamp(x + left * 4, y + 3, sprig, theme, left);
          }
        }
        if (i % 3 !== 0 && n > 12) {
          const x = anchor + Math.sin(phase + n / 8) * 2.7 + Math.sin(phase + n / 23) * 1.9;
          const colors = layer === 0 || i % 2 === 0 ? lilac : golden;
          for (let j = 0; j < (i % 2 ? 4 : 7); j++) {
            dot(x, n + j * 3, theme.l, 1, 4);
            stamp(x - 2 + Math.round(Math.cos(j * 3) * (1.7 - j * 0.23)), n + j * 3, bud, colors);
          }
          if (i % 2 === 0) dot(x, n + 26, colors.q);
        }
      }
      for (let k = 0; k < 65; k++) {
        const x = rand() * 105;
        const y = rand() * 33 * (1 - x / 101) - 6;
        stamp(x, y, ivy, rand() < 0.4 ? shade : theme, rand() < 0.45 ? -1 : 1, rand() < 0.37 ? 2 : 1);
      }
    }
    for (let i = 0; i < 27; i++) {
      const x = rand() * 73 + 5,
        y = 42 + rand() * 116;
      if (x / 75 + y / 212 > 1.28) continue;
      dot(x, y, i % 2 ? '#fbdf8e' : '#88c36d');
      if (i % 7 === 2) {
        dot(x - 1, y, '#f8c963', 3, 1);
        dot(x, y - 1, '#fff9bb', 1, 3);
      }
    }
  } else {
    const frond = (x, y, length, slope, palette) => {
      for (let n = 0; n < length; n++) {
        const t = n / length;
        const at = x + slope * (t * length * 0.3 + t * t * length * 0.32);
        dot(at, y - n, palette.l, 2);
        if (n % 5 === 0) {
          const sz = 1 - t * 0.87;
          for (const side of [-1, 1])
            for (let j = 0; j < 10 * sz; j++) {
              dot(at + j * side, y - n - j * 0.72, palette.a, 1, Math.ceil((j < 3 ? 1 : 2.4) * sz));
              if (j > 1 && j < 7 * sz) dot(at + j * side, y - n - j * 0.72, palette.h);
            }
        }
      }
    };
    for (let i = 0; i < 11; i++) {
      const x = rand() * 86;
      frond(x, 103, (16 + rand() * 45) * (1 - x / 107), rand() * 1.8 - 1.03, shade);
    }
    frond(8, 105, side ? 74 : 67, 0.7, green);
    frond(9, 107, 50, 0.08, shade);
    frond(20, 108, 47, 0.88, shade);
    for (let i = 0; i < 13; i++) {
      const x = Math.round(rand() * 81);
      const h = (12 + rand() * 46) * (1 - x / 107);
      for (let y = 0; y < h; y++) {
        dot(x, 103 - y, green.l);
        if (y % 7 === 6) stamp(x, 101 - y, ivy, y % 3 === 0 ? green : shade, y % 2 ? -1 : 1);
      }
      stamp(x - 3, 100 - h, daisy, i % 3 === 0 ? golden : green);
    }
    for (let i = 0; i < 54; i++)
      stamp(rand() * 97, 96 + rand() * 5, ivy, i % 2 ? green : shade, rand() > 0.5 ? -1 : 1);
    stamp(side ? 48 : 7, 83, amber, green, 1, 2);
    stamp(side ? 62 : 23, 90, amber, green);
    for (let i = 0; i < 15; i++) {
      const x = 6 + rand() * 66,
        y = 29 + rand() * 53;
      dot(x, y, '#f3d889');
      if (i === 2 || i === 8) {
        dot(x - 1, y, '#fff095', 3, 1);
        dot(x, y - 1, '#fffccf', 1, 3);
      }
    }
  }
  art.append(img);
}
function pollen(side) {
  const layer = document.createElement('div');
  layer.className = 'bd-pollen ' + (side ? 'east' : 'west');
  layer.style.position = 'absolute';
  // Staggered, irregular specks that drift only in the empty margins.
  for (let i = 0; i < 14; i++) {
    const flake = document.createElement('i');
    const j = i * 2 + side;
    flake.style.left = 4 + ((j * 19.182) % 89) + '%';
    flake.style.setProperty('--phase', -((0.42271 * j) % 1) * 12 + 's');
    flake.style.setProperty('--seed', ((j * 37) % 69) + 12 + '%');
    flake.style.setProperty('--s', 1 + (j % 3) + 'px');
    layer.append(flake);
  }
  art.append(layer);
}
for (const side of [0, 1]) {
  border(side, true);
  border(side, false);
  pollen(side);
}
function fit() {
  const visible = (selector) => {
    const elem = document.querySelector(selector);
    return elem?.getClientRects().length ? elem : null;
  };
  const rail = visible('header[role=banner] nav');
  const feed = visible('[data-testid="primaryColumn"]') || visible('main');
  const aside = visible('[data-testid="sidebarColumn"]');
  const w = html.clientWidth;
  const boxes = [rail, feed, aside, visible('header[role=banner] [data-testid="SideNav_NewTweet_Button"]')]
    .filter(Boolean)
    .map((n) => n.getBoundingClientRect());
  const size = (key, margin) => {
    const px = Math.min(312, Math.max(0, Math.floor(margin) - 12)) + 'px';
    if (art.style.getPropertyValue(key) !== px) art.style.setProperty(key, px);
  };
  size('--west', boxes.length ? Math.min(...boxes.map((b) => b.left)) : 0);
  size('--east', boxes.length ? w - Math.max(...boxes.map((b) => b.right)) : 0);
}
const layout = new ResizeObserver(fit);
layout.observe(paper);
window.addEventListener('resize', fit);
paper.prepend(art);
const known = new Map(),
  relations = new Map(),
  records = new Map();
const requests = new Map();
const channelTag = /^#bd-orbit-([0-9a-f]{32})$/.exec(location.hash)?.[1];
const batchTag = /^#bd-orbit-([0-9a-f]{32})-visible$/.exec(location.hash)?.[1];
const initialAccount = /^\/(\w{1,15})\/about\/?$/i.exec(location.pathname)?.[1].toLowerCase();
const handle = (link) =>
  link?.origin === location.origin && /^\/[\w]{1,15}\/?$/.test(link.pathname)
    ? link.pathname.split('/')[1].toLowerCase()
    : null;
const getName = (root) => {
  for (const a of root?.querySelectorAll('a[href]') || []) {
    const name = handle(a);
    if (name) return name;
  }
};
const shown = (node) =>
  !!node?.isConnected &&
  !!node.getClientRects().length &&
  !node.closest('[hidden],[inert],[aria-hidden=true],[data-bd-flight-card]') &&
  (!node.checkVisibility || node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
const trusted = (event) =>
  event.isTrusted && event.button === 0 && !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey;

function remember(table, key, value) {
  if (!key || !value) return;
  if (table.size >= 200 && !table.has(key)) table.delete(table.keys().next().value);
  table.set(key, value);
}
const validLabel = (value) =>
  typeof value === 'string' &&
  value.length <= 65 &&
  /^[\p{L}][\p{L}\p{M}\s,.'’&()\-·]+$/u.test(value) &&
  !/[\x00-\x1f]/.test(value) &&
  !/^(?:account based in|unknown|not available|learn more|not specified|not shown)$/i.test(value.trim());

// When X prevents an embedded About view, the visitor can check the
// visible bylines together. Use a single ordinary X tab, no server or storage.
let separateTab = false, checking = false;
function checkVisible(record) {
  if (checking) return false;
  const names = new Set([record.account]);
  for (const { account, slot, line } of records.values()) {
    if (names.size >= 4) break;
    if (known.has(account) || requests.has(account) || !line.isConnected || !shown(slot) || getName(slot) !== account) continue;
    const r = line.getBoundingClientRect();
    if (r.bottom > 0 && r.top < innerHeight && r.width > 0) names.add(account);
  }
  const id = crypto.randomUUID().replaceAll('-', '');
  const channel = new BroadcastChannel('bd-orbit-' + id);
  const key = '#bd-orbit-' + id + '-visible';
  const remaining = [...names];
  let timer, finished = false;
  const stop = () => {
    if (finished) return;
    checking = false;
    finished = true;
    clearTimeout(timer);
    for (const user of names) if (requests.get(user) === stop) requests.delete(user);
    if (record.link.hash === key) record.link.hash = '';
    channel.close();
    queue();
  };
  checking = true;
  record.link.hash = key;
  for (const user of names) requests.set(user, stop);
  pending?.finish(null, 'cancel');
  queue();
  timer = setTimeout(stop, 55000);
  channel.onmessage = ({ data }) => {
    if (closed || data?.account !== remaining[0]) return;
    const user = remaining[0];
    if (data.stop) return stop();
    if (!validLabel(data.label) && data.missing !== true) return;
    remaining.shift();
    if (validLabel(data.label)) remember(known, user, data.label.trim());
    else remember(missed, user, Date.now() + 10 * 60000);
    requests.delete(user);
    while (remaining.length && (known.has(remaining[0]) ||
      ![...records.values()].some(r => r.account === remaining[0] && r.slot.isConnected && getName(r.slot) === r.account))) remaining.shift();
    channel.postMessage({ answer: user, next: remaining[0] || null });
    queue();
    if (!remaining.length) stop();
  };
  return true;
}
function checkPage(user, id) {
  const href = location.href;
  const channel = new BroadcastChannel('bd-orbit-' + id);
  const box = document.createElement('aside');
  box.setAttribute('aria-label','Garden account check');
  box.style.cssText = 'position:fixed;z-index:2147483601;bottom:28px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:16px;max-width:92vw;padding:10px 12px 10px 18px;background:#103b2c;color:#fff;box-shadow:0 3px 20px #0003;border-radius:22px;font:500 14px system-ui';
  const status = document.createElement('span');
  status.textContent = 'Garden is checking @' + user + ' on X';
  const cancel = document.createElement('button');
  cancel.textContent = 'Stop';
  cancel.type = 'button';
  cancel.style.cssText = 'border:none;padding:6px 12px;border-radius:18px;background:#e6f6ea;color:#183c2c;cursor:pointer;font:600 13px system-ui';
  box.append(status, cancel);
  paper.append(box);
  let replied = false, ended = false, timer, go;
  const stop = (notify = true) => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    clearTimeout(go);
    box.remove();
    if (notify) channel.postMessage({account:user,stop:true});
    channel.close();
    window.removeEventListener('pagehide', stop);
    document.removeEventListener('pointerdown', stop, true);
    document.removeEventListener('keydown', stop, true);
  };
  // Any interaction hands this tab back to the visitor.
  window.addEventListener('pagehide', stop);
  document.addEventListener('pointerdown', stop, true);
  document.addEventListener('keydown', stop, true);
  onCleanup(stop);
  function report(label) {
    if (replied || ended) return;
    if (href !== location.href) return stop();
    replied = true;
    clearTimeout(timer);
    timer = setTimeout(stop, 5500);
    channel.postMessage({account:user,label,missing:!label});
  }
  channel.onmessage = ({ data }) => {
    if (ended || !replied || data?.answer !== user || go || location.href !== href) return;
    if (data.next !== null && (typeof data.next !== 'string' || !/^\w{1,15}$/.test(data.next))) return;
    const next = data.next;
    status.textContent = next ? 'Checking @' + next + ' next' : 'Regions updated in your feed';
    go = setTimeout(() => {
      if (location.href !== href || closed) return stop();
      stop(false);
      if (next) location.replace('/' + next + '/about#bd-orbit-' + id + '-visible');
      else window.close();
    }, next ? 1200 : 450);
  };
  timer = setTimeout(() => {
    const main = document.querySelector('[data-testid=primaryColumn],main');
    if (!main || !accountsIn(main).has(user) || /too many requests|rate limit|verify you are human/i.test(main.innerText)) return stop();
    report(null);
  }, 9300);
  return report;
}

// A normal visible About tab returns only the exact account label it displays.
// One short-lived channel per requested handle. Nothing is saved across sessions.
function requestLabel(record, event) {
  event.stopPropagation();
  const { link, slot, account } = record;
  if (!event.isTrusted || !slot.isConnected || records.get(slot) !== record || getName(slot) !== account) {
    event.preventDefault();
    return;
  }
  if (!trusted(event) || !globalThis.BroadcastChannel || requests.size >= 8) return;
  if (separateTab && !known.has(account)) {
    if (!checkVisible(record)) event.preventDefault();
    return;
  }
  requests.get(account)?.();
  const id = crypto.randomUUID().replaceAll('-', '');
  const channel = new BroadcastChannel('bd-orbit-' + id);
  link.hash = 'bd-orbit-' + id;
  const timer = setTimeout(done, 90000);
  function done() {
    if (link.hash === '#bd-orbit-' + id) link.hash = '';
    clearTimeout(timer);
    channel.close();
    requests.delete(account);
    queue();
  }
  requests.set(account, done);
  queue();
  channel.onmessage = ({ data }) => {
    if (data?.account !== account || !validLabel(data.label)) return;
    remember(known, account, data.label.trim());
    done();
  };
}
const userCard = '[data-testid=UserCell],[data-testid=HoverCard]';
const basedIn = '[data-testid=accountBasedIn],[data-testid=AccountBasedIn],[data-testid=AccountLocation]';
const accountsIn = (scope) =>
  new Set(
    [...scope.querySelectorAll('span')]
      .filter((node) => !node.closest('article,[data-bd-flight-card],[data-testid=sidebarColumn]'))
      .filter((s) => /^@\w{1,15}$/.test(s.textContent.trim()) && shown(s))
      .map((s) => s.textContent.trim().slice(1).toLowerCase()),
  );
function readCountry(row) {
  if (!shown(row) || row.closest('article,[data-bd-flight-card],[data-testid=sidebarColumn]')) return;
  const lines = [...row.querySelectorAll('span,bdi')]
    .filter((t) => !t.querySelector('span,bdi') && shown(t))
    .map((t) => t.textContent.trim())
    .filter(Boolean);
  if (lines[0] !== 'Account based in') {
    lines.splice(
      0,
      lines.length,
      ...row.innerText
        .split(/\n+/)
        .map((x) => x.trim())
        .filter(Boolean),
    );
  }
  if (lines[0] === 'Account based in' && validLabel(lines[1])) return lines[1];
}
const reportBatch = batchTag && initialAccount && globalThis.BroadcastChannel && window === window.top ?
  checkPage(initialAccount, batchTag) : null;
let sent = false;
function visibleLabels() {
  // Some versions of X also expose the same explicit About field on a user card.
  // Never use free-form profile text, bios, tweet text or a generic profile location.
  for (const field of document.querySelectorAll('[data-testid=accountBasedIn],[data-testid=AccountBasedIn]')) {
    const box = field.closest(userCard);
    if (!box || box.closest('article') || !shown(box)) continue;
    const account = getName(box);
    if (!account) continue;
    const identities = accountsIn(box);
    if (identities.size !== 1 || !identities.has(account)) continue;
    const label = readCountry(field);
    if (label) remember(known, account, label);
  }
}
function accountCountry(doc, account) {
  // A redirect or a recycled page must never assign a different user's label.
  if (doc.location.origin !== location.origin || doc.location.pathname.toLowerCase().replace(/\/$/, '') !== '/' + account + '/about') return;
  for (const row of doc.querySelectorAll('[role=tab],[role=listitem],[role=button],' + basedIn)) {
    if (!row.textContent.includes('Account based in') || row.closest(userCard)) continue;
    const scope = row.closest('[role=dialog],[data-testid=primaryColumn],main');
    if (!scope) continue;
    const label = readCountry(row);
    if (!label) continue;
    const users = accountsIn(scope);
    if (users.size === 1 && users.has(account)) return label;
  }
}
function locationInfo() {
  const account = /^\/(\w{1,15})\/about\/?$/i.exec(location.pathname)?.[1].toLowerCase();
  if (!account) return;
  const label = accountCountry(document, account);
  if (!label) return;
  remember(known, account, label);
  if (reportBatch && account === initialAccount) reportBatch(label);
  if (channelTag && !sent && globalThis.BroadcastChannel) {
    const reply = new BroadcastChannel('bd-orbit-' + channelTag);
    reply.postMessage({ account, label });
    reply.close();
    sent = true;
  }
}

// Read the same X About view a click opens. No API keys, profile fields,
// background tabs, cross-site lookups, or persistent browsing history.
const seenAt = new Map(), missed = new Map(), unavailable = new Map(), starts = [];
let pending = null, wake = 0, nextAt = 0, failures = 0;
const viewport = window === window.top && location.origin === 'https://x.com' && 'IntersectionObserver' in window
  ? new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio > 0) seenAt.set(entry.target, Date.now());
        else seenAt.delete(entry.target);
      }
      plan();
    }) : null;

function watchLater(delay) {
  clearTimeout(wake);
  wake = setTimeout(plan, Math.max(40, delay));
}
function plan() {
  if (closed || !viewport || pending || separateTab || document.hidden || blocked() || location.pathname.endsWith('/about')) return;
  clearTimeout(wake);
  const now = Date.now();
  while (starts.length && starts[0] <= now - 60000) starts.shift();
  const allowed = Math.max(nextAt, starts.length >= 10 ? starts[0] + 60000 : 0);
  let defer = Infinity, pick, best = Infinity;
  for (const record of records.values()) {
    const {line, slot, account} = record;
    if (!seenAt.has(line) || known.has(account) || requests.has(account) || !line.isConnected) continue;
    const when = Math.max(allowed, seenAt.get(line) + 580, missed.get(account) || 0);
    if (when > now) {
      defer = Math.min(defer, when - now);
      continue;
    }
    const r = line.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= innerHeight || !shown(slot) || getName(slot) !== account) continue;
    const rank = Math.abs(r.top - innerHeight * .38);
    if (rank < best) { best = rank; pick = account; }
  }
  if (pick) loadAbout(pick);
  else if (isFinite(defer)) watchLater(defer);
}

function loadAbout(account) {
  const frame = document.createElement('iframe');
  frame.title = 'X account information';
  frame.tabIndex = -1;
  frame.inert = true;
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  frame.referrerPolicy = 'no-referrer';
  frame.style.cssText = 'position:fixed;top:0;left:0;width:760px;height:720px;clip-path:inset(0 759px 719px 0);opacity:0;pointer-events:none;border:0;z-index:-1';
  let notice = 'X did not load the account page.';
  const start = Date.now();
  starts.push(start);
  let tick;
  function finish(label, reason) {
    if (pending?.frame !== frame) return;
    clearTimeout(tick);
    pending = null;
    frame.remove();
    if (closed) return;
    if (label) {
      remember(known, account, label);
      missed.delete(account);
      unavailable.delete(account);
      failures = 0;
    } else if (reason !== 'cancel') {
      remember(unavailable, account, notice);
      remember(missed, account, Date.now() + 10 * 60000);
      if (++failures >= 3 || reason === 'limited') nextAt = Date.now() + 15 * 60000;
    }
    nextAt = Math.max(nextAt, start + 2000);
    queue();
    plan();
  }
  function check() {
    if (closed || document.hidden || !frame.isConnected || known.has(account) || requests.has(account)) return finish(null, 'cancel');
    if (![...records.values()].some(r => r.account === account && r.line.isConnected && seenAt.has(r.line))) return finish(null, 'cancel');
    if (Date.now() - start > 10500) return finish();
    try {
      const doc = frame.contentDocument;
      if (doc && doc.location.origin === location.origin && doc.body) {
        const label = accountCountry(doc, account);
        if (label) return finish(label);
        const scope = doc.querySelector('[data-testid=primaryColumn],main');
        notice = doc.location.pathname.toLowerCase().replace(/\/$/, '') !== '/' + account + '/about' ? 'X redirected the account page.' :
          !scope ? (doc.body.innerText.trim() ? 'X cannot display this page inside the feed.' : 'The account page did not finish loading.') :
          !scope.textContent.includes('Account based in') ? 'X did not show a country or region.' :
          !accountsIn(scope).has(account) ? 'X did not confirm this account handle.' : 'The account label was not clear.';
        if (doc.location.pathname.startsWith('/i/flow/') ||
          /rate limit exceeded|too many requests|verify you are human/i.test(doc.querySelector('main,[role=alert]')?.innerText || '')) return finish(null, 'limited');
      } else {
        notice = 'Check the visible authors in one X About tab.';
        if (Date.now() - start > 4200) {
          separateTab = !!globalThis.BroadcastChannel;
          return finish();
        }
      }
    } catch { notice = 'X did not allow the account lookup.'; return finish(); }
    tick = setTimeout(check, 220);
  }
  pending = {account, frame, finish};
  frame.src = location.origin + '/' + account + '/about';
  paper.append(frame);
  tick = setTimeout(check, 360);
  queue();
}
function activePage() {
  if (document.hidden) pending?.finish(null, 'cancel');
  else plan();
}
document.addEventListener('visibilitychange', activePage);

// Native controls are rechecked on click because X recycles timeline rows.
// Conflicting labels, owners or actions must never result in a delegated click.
const nativeControls = ':is(button,[role=button]):is([data-testid$="-follow"],[data-testid$="-unfollow"])';
const author = (article) =>
  [...article.querySelectorAll('[data-testid="User-Name"]')].find(
    (slot) => slot.closest('article') === article && !slot.parentElement.closest('[role="link"]') && !!getName(slot),
  );
function owner(btn) {
  if (!shown(btn) || btn.disabled || btn.closest('[aria-disabled=true],[aria-busy=true],[role=dialog],[role=menu]'))
    return;
  const box = btn.closest(userCard + ',[data-testid="UserProfileHeader_Items"],article[data-testid=tweet]');
  const label = btn.getAttribute('aria-label') || '';
  const named = /@(\w{1,15})\b/.exec(label)?.[1].toLowerCase();
  const state = btn.dataset.testid.endsWith('-unfollow') ? 'unfollow' : 'follow';
  if (state === 'follow' ? /^(?:Following|Unfollow)\b/i.test(label) : /^Follow\b/i.test(label)) return;
  let account;
  if (box) {
    if (box.matches('article')) {
      if (btn.closest('[role=link]')) return;
      account = getName(author(box));
    } else {
      account = getName(box.querySelector('[data-testid="User-Name"]') || box);
      if (!account && named && accountsIn(box).has(named)) account = named;
    }
  } else if (
    btn.closest('[data-testid=primaryColumn]') &&
    !btn.closest('article') &&
    /^\/\w{1,15}\/?$/.test(location.pathname) &&
    named === location.pathname.split('/')[1].toLowerCase()
  ) {
    account = named;
  }
  if (!account || (named && named !== account)) return;
  return account;
}
function findFollow() {
  const available = new Map();
  for (const btn of document.querySelectorAll(nativeControls)) {
    const account = owner(btn);
    if (!account) continue;
    const state = btn.dataset.testid.endsWith('-unfollow') ? 'unfollow' : 'follow';
    if (available.has(account) && available.get(account)?.state !== state) {
      available.set(account, null);
      continue;
    }
    available.set(account, { btn, state });
  }
  for (const [account, entry] of available) {
    if (!entry) relations.delete(account);
    else remember(relations, account, entry.state === 'unfollow' ? 'Following' : 'Not following');
  }
  return available;
}
function postMenu(article) {
  return [...article.querySelectorAll(':is(button,[role=button])[data-testid="caret"][aria-haspopup="menu"]')].find(
    (node) =>
      node.closest('article') === article &&
      !node.closest('[role=link],[aria-disabled=true]') &&
      !node.disabled &&
      shown(node),
  );
}
function blocked() {
  return [...document.querySelectorAll('dialog[open],[role=dialog][aria-modal=true]')].some(shown);
}
const clicks = new Map();
function quickFollow(event, record) {
  event.stopPropagation();
  const { slot, account, button } = record;
  if (
    !trusted(event) ||
    !slot.isConnected ||
    !button.isConnected ||
    button.hidden ||
    getName(slot) !== account ||
    records.get(slot) !== record ||
    slot.closest('article') !== button.closest('article') ||
    blocked()
  )
    return;
  if (button.dataset.action === 'menu') {
    // X owns the choice and any subsequent confirmation inside its menu.
    const menu = postMenu(slot.closest('article'));
    if (menu && menu === record.menu && menu.getAttribute('aria-expanded') !== 'true') menu.click();
    else queue();
    return;
  }
  if (button.dataset.action === 'profile') {
    window.open('/' + account, '_blank', 'noopener,noreferrer');
    return;
  }
  const current = findFollow().get(account);
  if (
    !current ||
    current.state !== button.dataset.action ||
    current.btn.closest('article') === slot.closest('article')
  ) {
    queue();
    return;
  }
  if (performance.now() - (clicks.get(account) ?? -Infinity) < 750) return;
  remember(clicks, account, performance.now());
  if (current.state === 'follow') button.classList.add('bd-fresh');
  current.btn.click();
  queue();
}
function placement(slot, article) {
  let node = slot;
  // The caret can share a row with several nested username wrappers.
  for (let host = slot.parentElement; host && host !== article; host = host.parentElement) {
    if (host.querySelector('[data-testid="tweetText"],[data-testid="tweetPhoto"],[role=group]')) break;
    if (host.querySelector('[data-testid="caret"]')) {
      const style = getComputedStyle(host);
      if (style.display.includes('flex') && style.flexDirection.startsWith('row')) node = host;
      break;
    }
  }
  return node;
}
function card(slot, account, anchor) {
  const line = document.createElement('div'),
    link = document.createElement('a'),
    tag = document.createElement('span'),
    button = document.createElement('button'),
    label = document.createElement('b');
  const record = { slot, line, account, anchor, link, label, tag, button };
  line.dataset.bdFlightCard = account;
  const globe = shape(link, 'svg', {
    width: 16,
    height: 16,
    viewBox: '0 0 20 20',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.6,
    'aria-hidden': true,
  });
  shape(globe, 'circle', { cx: 10, cy: 10, r: 8 });
  shape(globe, 'ellipse', { cx: 10, cy: 10, rx: 3.5, ry: 8 });
  shape(globe, 'path', { d: 'M2 10h16' });
  link.append(label);
  link.href = '/' + account + '/about';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.addEventListener('click', (e) => requestLabel(record, e));
  button.type = 'button';
  button.addEventListener('click', (e) => quickFollow(e, record));
  const clear = () => button.classList.remove('bd-fresh');
  button.addEventListener('pointerleave', clear);
  button.addEventListener('blur', clear);
  for (const type of ['keydown', 'keyup'])
    line.addEventListener(type, (e) => {
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
    });
  tag.setAttribute('aria-hidden', 'true');
  line.append(link, tag, button);
  anchor.after(line);
  return record;
}
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
function refresh(record, controls, article, self) {
  const { account, link, label, tag, button } = record;
  const country = known.get(account),
    busy = requests.has(account) || pending?.account === account;
  setText(label, country || (busy ? 'Checking X…' : separateTab ? 'Show regions' : missed.has(account) ? 'View on X' : 'View location'));
  const hint = separateTab && !country ? 'Check @' + account + ' and up to three other visible authors in one X About tab' : (country ? 'Account based in ' + country + ' · ' : unavailable.has(account) ? unavailable.get(account) + ' ' : '') + 'See @' + account + ' on X About (new tab)';
  if (link.title !== hint) {
    link.title = hint;
    link.setAttribute('aria-label', hint);
  }
  if (link.getAttribute('aria-busy') !== String(busy)) link.setAttribute('aria-busy', String(busy));
  const status = relations.get(account) || '';
  setText(tag, status);
  const native = controls.get(account);
  const inline =
    self === account || Array.from(article.querySelectorAll(nativeControls)).some((btn) => owner(btn) === account);
  if (button.hidden !== inline) button.hidden = inline;
  record.menu = !inline && !native ? postMenu(article) : null;
  const action = native?.state || (record.menu ? 'menu' : 'profile');
  const caption =
    action === 'follow'
      ? 'Follow'
      : action === 'unfollow'
        ? 'Following'
        : action === 'menu'
          ? status === 'Following'
            ? 'Following ▾'
            : 'Follow options ▾'
          : status === 'Following'
            ? 'Following ↗'
            : status === 'Not following'
              ? 'Follow ↗'
              : 'Profile ↗';
  const purpose =
    action === 'profile'
      ? 'View @' + account + ' on X (new tab)'
      : action === 'menu'
        ? 'Open X’s follow options for @' + account
        : (action === 'follow' ? 'Follow @' : 'Unfollow @') + account;
  if (button.dataset.action !== action) {
    button.dataset.action = action;
    if (action === 'menu') button.setAttribute('aria-haspopup', 'menu');
    else button.removeAttribute('aria-haspopup');
    if (action !== 'unfollow') button.classList.remove('bd-fresh');
  }
  if (button.title !== purpose) {
    button.title = purpose;
    button.setAttribute('aria-label', purpose);
  }
  setText(button, caption);
}
function update() {
  const rgb = getComputedStyle(paper).backgroundColor.match(/[\d.]+/g);
  const dark = rgb && rgb[3] !== '0' ? +rgb[0] < 110 : matchMedia('(prefers-color-scheme: dark)').matches;
  const mode = dark ? 'night' : 'day';
  if (html.dataset.bdOrbit !== mode) html.dataset.bdOrbit = mode;
  locationInfo();
  fit();
  if (blocked()) return;
  visibleLabels();
  const self = handle(document.querySelector('a[data-testid="AppTabBar_Profile_Link"]'));
  const controls = findFollow();
  const used = new Set();
  for (const article of document.querySelectorAll('article[data-testid=tweet]')) {
    const slot = author(article),
      account = getName(slot);
    if (!account || !shown(slot)) continue;
    const anchor = placement(slot, article);
    let record = records.get(slot);
    if (
      !record ||
      record.account !== account ||
      !record.line.isConnected ||
      record.anchor !== anchor ||
      record.line.closest('article') !== article
    ) {
      if (record) {
        viewport?.unobserve(record.line);
        seenAt.delete(record.line);
        record.line.remove();
      }
      record = card(slot, account, anchor);
      records.set(slot, record);
      viewport?.observe(record.line);
    }
    used.add(slot);
    refresh(record, controls, article, self);
  }
  for (const [slot, record] of records)
    if (!used.has(slot)) {
      record.line.remove();
      viewport?.unobserve(record.line);
      seenAt.delete(record.line);
      records.delete(slot);
    }
  plan();
}
let timer = 0,
  closed = false;
function queue() {
  if (!timer && !closed)
    timer = setTimeout(() => {
      timer = 0;
      update();
    }, 100);
}
const observer = new MutationObserver((changes) => {
  // Avoid observing our own label updates and X's per-second view counts.
  if (
    changes.some(({ target, type }) => {
      const node = target.nodeType === 1 ? target : target.parentElement;
      if (!node || node.closest('[data-bd-flight-card],#bd-orbit-art')) return false;
      return (
        type !== 'characterData' ||
        !!node.closest('[data-testid="User-Name"],[role=tab],' + nativeControls) ||
        location.pathname.endsWith('/about')
      );
    })
  )
    queue();
});
observer.observe(paper, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: [
    'data-testid',
    'href',
    'aria-disabled',
    'aria-label',
    'aria-hidden',
    'aria-haspopup',
    'disabled',
    'hidden',
    'open',
    'aria-modal',
  ],
});
const colorWatch = new MutationObserver(queue);
colorWatch.observe(paper, { attributes: true, attributeFilter: ['style', 'class'] });
window.addEventListener('popstate', queue);
window.addEventListener('pageshow', queue);
update();
onCleanup(() => {
  closed = true;
  viewport?.disconnect();
  pending?.finish(null, 'cancel');
  clearTimeout(wake);
  document.removeEventListener('visibilitychange', activePage);
  seenAt.clear();
  missed.clear();
  unavailable.clear();
  observer.disconnect();
  colorWatch.disconnect();
  clearTimeout(timer);
  layout.disconnect();
  window.removeEventListener('resize', fit);
  window.removeEventListener('popstate', queue);
  window.removeEventListener('pageshow', queue);
  art.remove();
  delete html.dataset.bdOrbit;
  for (const record of records.values()) record.line.remove();
  for (const done of requests.values()) done();
  records.clear();
  known.clear();
  relations.clear();
  clicks.clear();
});
