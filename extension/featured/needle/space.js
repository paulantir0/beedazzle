// Interactive version of the film set. Metres, Z up, Y towards the turntable.
// The scene is static data. Record titles and covers come from the current playlist.
function readSet(encoded) {
  if (!encoded || encoded.length > 24 * 1024 * 1024) throw Error('Update BeeDazzle to open the 3D set.');
  const bytes =
    encoded instanceof Uint8Array
      ? encoded
      : typeof Uint8Array.fromBase64 === 'function'
        ? Uint8Array.fromBase64(encoded)
        : Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0) !== 0x42445231) throw Error('Unexpected room data.');
  let offset = dv.getUint32(4, true) + 8;
  if (offset > 100000) throw Error('Invalid record room header.');
  const config = JSON.parse(new TextDecoder().decode(bytes.subarray(8, offset)));
  const files = new Map();
  for (const [key, length] of config.files) {
    if (!Number.isInteger(length) || length <= 0 || offset + length > bytes.length)
      throw Error('The set is incomplete.');
    files.set(key, bytes.subarray(offset, (offset += length)));
  }
  if (offset !== bytes.length || config.verts > 1e6 || config.indices > 2e6) throw Error('Unexpected set size.');
  return { config, files };
}
const roomClamp = (v, l = 0, h = 1) => Math.min(h, Math.max(l, v));
const roomMix = (a, b, t) => a + (b - a) * t;
function roomStep(t, lo = 0, hi = 1) {
  let s = roomClamp((t - lo) / (hi - lo));
  return s * s * s * (10 + s * (6 * s - 15));
}
const binY = (b) => [-2.23, 0.991, 4.806, 8.6][Math.floor((b % 32) / 8)] + ((b % 8) - 3.5) * 0.357;
const binSide = (b) => (b < 32 ? 1 : -1);
async function buildStore(display, pack, signal, book, changed, notice) {
  const { config, files } = readSet(pack);
  pack = null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let count = book.total;
  const indexOf = (j) => ((j % count) + count) % count;
  const toText = (j) => String(indexOf(j) + 1).padStart(3, '0');
  const split = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  const keys = new Set();
  const gl = display.getContext('webgl2', {
    antialias: false,
    alpha: false,
    depth: true,
    stencil: false,
    powerPreference: 'high-performance',
    premultipliedAlpha: false,
  });
  if (!gl) throw Error('This room needs WebGL 2.');
  let active = true,
    raf = 0,
    sizing;
  const bitmap = async (name) => {
    const img = await createImageBitmap(
      new Blob([files.get(name)], {
        type: 'image/webp',
      }),
    );
    if (signal.aborted) {
      img.close();
      throw Error('Closed');
    }
    return img;
  };
  const labelFont = 'SpotifyMixUI, system-ui, sans-serif';

  const pi = Math.PI,
    TAU = pi * 2,
    sin = Math.sin,
    cos = Math.cos,
    min = Math.min,
    max = Math.max;
  const clamp = (u, a = 0, b = 1) => min(b, max(a, u));
  const mix = (a, b, t) => a + (b - a) * t;
  function fade(t, a = 0, b = 1) {
    let u = clamp((t - a) / (b - a));
    return u * u * (3 - 2 * u);
  }
  function ease(t, a = 0, b = 1) {
    let u = clamp((t - a) / (b - a));
    return u * u * u * (10 + u * (6 * u - 15));
  }
  const mix3 = (a, b, q) => a.map((x, i) => mix(x, b[i], q));
  const sub = (p, q) => p.map((v, i) => v - q[i]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];

  const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
  const device = gl.getExtension('WEBGL_debug_renderer_info');
  const software =
    device && /swiftshader|llvmpipe|software/i.test(gl.getParameter(device.UNMASKED_RENDERER_WEBGL));
  let drawW = 0,
    drawH = 0;
  function shader(type, source) {
    const x = gl.createShader(type);
    gl.shaderSource(x, source);
    gl.compileShader(x);
    if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(x));
    return x;
  }
  function pipeline(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    const uniforms = {};
    for (let j = 0; j < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); j++) {
      const n = gl.getActiveUniform(p, j).name;
      uniforms[n.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, n);
    }
    return { p, u: uniforms };
  }
  function bindTexture(index, t) {
    gl.activeTexture(gl.TEXTURE0 + index);
    gl.bindTexture(gl.TEXTURE_2D, t);
  }
  function imageTexture(img, repeat = false, lod = 4) {
    const t = gl.createTexture();
    bindTexture(9, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    if (anisotropy && !software)
      gl.texParameterf(
        gl.TEXTURE_2D,
        anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
        min(lod, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)),
      );
    gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }
  function catalogueTag(j) {
    const can = document.createElement('canvas');
    can.width = 640;
    can.height = 214;
    const ctx = can.getContext('2d', { alpha: false });
    const rect = (x, y, w, h) => ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#fdf6e8';
    rect(0, 0, 640, 214);
    ctx.fillStyle = '#211e1c';
    rect(8, 8, 624, 3);
    rect(8, 202, 624, 3);
    rect(8, 124, 624, 2);
    ctx.beginPath();
    ctx.arc(61, 67, 39, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#fff7e5';
    ctx.lineCap = 'round';
    ctx.lineWidth = 5;
    for (let m = 0; m < 3; m++) {
      ctx.beginPath();
      ctx.moveTo(35 + m * 2, 53 + m * 12);
      ctx.quadraticCurveTo(60, 42 + m * 12, 86 - 3 * m, 57 + 12 * m);
      ctx.stroke();
    }
    ctx.font = '800 36px SpotifyMixUI,Arial';
    ctx.textAlign = 'left';
    const text = book.get(j).title.split(' (feat.')[0].toUpperCase();
    ctx.fillText(text.length > 24 ? text.slice(0, 24) + '…' : text, 123, 64, 353);
    ctx.font = '600 17px SpotifyMixUI,Arial';
    ctx.fillText(book.name.toUpperCase().slice(0, 24).split('').join(' ') + '   /   S T E R E O', 123, 100, 349);
    ctx.font = '800 62px Georgia,serif';
    ctx.textAlign = 'right';
    ctx.fillText(toText(j), 614, 91, 126);
    let n = 2489 * j + 301,
      x = 20;
    while (x < 301) {
      n = (Math.imul(n, 184785) + 363806) >>> 0;
      let q = 1 + (n & 7);
      rect(x, 140, q, 51);
      x += q + 3 + ((n >> 3) & 3);
    }
    ctx.font = '700 29px SpotifyMixUI,Arial';
    ctx.fillText(split(book.get(j).duration) + '     ·     33⅓', 614, 175);
    return imageTexture(can, false, 4);
  }
  const tex = {},
    cache = new Map(),
    stampColor = ['#e5ab77', '#edc692', '#d4b683', '#cea16e', '#e2ad81'];
  const mainTitle = (t) => t.title.split(/ \(feat\.| - Remaster/i)[0];
  function vinylLabel(j, t = book.get(j)) {
    if (!t) return tex.label;
    const can = document.createElement('canvas');
    can.width = can.height = 768;
    const c = can.getContext('2d', { alpha: false });
    c.fillStyle = stampColor[j % 5];
    c.fillRect(0, 0, 768, 768);
    c.fillStyle = '#37261e';
    c.strokeStyle = '#69442f';
    c.textAlign = 'center';
    for (const n of [41, 132, 134, 354, 360, 371]) {
      c.lineWidth = n === 41 ? 2 : 1;
      c.beginPath();
      c.arc(384, 384, n, 0, TAU);
      c.stroke();
    }
    c.fillStyle = '#39271e';
    c.beginPath();
    c.arc(384, 86, 29, 0, TAU);
    c.fill();
    c.strokeStyle = '#e7c08d';
    c.lineWidth = 4;
    c.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.moveTo(365 + i * 2, 78 + i * 7);
      c.quadraticCurveTo(384, 72 + i * 7, 402 - i * 2, 82 + i * 7);
      c.stroke();
    }
    const type = (text, x, y, size, width, serif = false) => {
      c.font = 'bold ' + size + 'px ' + (serif ? 'Georgia, serif' : labelFont);
      c.fillText(text, x, y, width);
    };
    type(mainTitle(t), 384, 192, 72, 475, true);
    type((t.artist || book.name).toUpperCase().split('').join(' '), 384, 240, 21, 410);
    type('A', 147, 379, 54, 110, true);
    type('STEREO', 147, 416, 13, 110);
    type('33⅓', 622, 385, 44, 114, true);
    type('RPM', 621, 418, 16, 110);
    type(book.name.toUpperCase(), 384, 585, 25, 460, true);
    type(
      t.duration ? 'BD  /  ' + toText(j) + '     ·     ' + split(t.duration) : 'B E E D A Z Z L E     /     3 3 ⅓',
      384,
      626,
      20,
      402,
    );
    return imageTexture(can, false, 6);
  }
  let stamp = 0;
  function releaseSlot(q) {
    if (q.tex) gl.deleteTexture(q.tex);
    if (q.tag) gl.deleteTexture(q.tag);
  }
  // Use only Spotify's own image scheme/CDN and keep the original row's URL as fallback.
  // A desktop playlist thumbnail has 64 pixels, which is too small to fill a sleeve.
  function largeArt(src, size) {
    if (
      !/^(?:spotify:image:|https:\/\/i\.scdn\.co\/image\/)ab67616d0000(?:4851|1e02|b273)[a-f0-9]{24}$/i.test(src)
    )
      return src;
    return src.replace(/ab67616d0000[a-f0-9]{4}/i, 'ab67616d0000' + (size === 640 ? 'b273' : '1e02'));
  }
  async function photo(src) {
    const img = new Image();
    img.decoding = 'async';
    if (src.startsWith('https://')) img.crossOrigin = 'anonymous';
    img.src = src;
    await img.decode();
    return img;
  }
  function handLabel(t) {
    const img = document.createElement('canvas');
    img.width = img.height = 512;
    const ctx = img.getContext('2d'),
      g = ctx.createLinearGradient(0, 0, 512, 512);
    g.addColorStop(0, '#505850');
    g.addColorStop(1, '#171615');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = '#f2ebd6';
    ctx.font = 'bold 45px Georgia';
    ctx.fillText(mainTitle(t), 31, 362, 450);
    ctx.font = '24px ' + labelFont;
    ctx.fillText(t.artist || book.name, 32, 413, 445);
    return img;
  }
  function putCover(slot, img, quality) {
    if (slot.tex) gl.deleteTexture(slot.tex);
    slot.tex = imageTexture(img, false, 6);
    slot.quality = quality;
    invalidate();
  }
  async function loadJacket(t, slot, j) {
    const valid = () => active && cache.get(j) === slot;
    if (!t.artwork) {
      if (valid()) putCover(slot, handLabel(t), 0);
      return;
    }
    const src = largeArt(t.artwork, 640);
    if (src !== t.artwork)
      photo(t.artwork)
        .then((img) => {
          if (valid() && !slot.tex) putCover(slot, img, img.width);
        })
        .catch(() => {});
    try {
      const img = await photo(src);
      if (valid()) putCover(slot, img, img.width);
    } catch {
      if (valid() && !slot.tex) putCover(slot, handLabel(t), 0);
    }
  }
  // Each physical bin has its own front sleeve. Its image, hover card and
  // click target come from the same (possibly reordered) library index.
  const faces = new Map(),
    frontQueue = [];
  let faceJobs = 0;
  function clearFaces() {
    for (const slot of faces.values()) releaseSlot(slot);
    faces.clear();
    frontQueue.length = 0;
  }
  function pumpFaces() {
    while (active && frontQueue.length && faceJobs < 3) {
      const slot = frontQueue.shift();
      const { key, artwork } = slot;
      if (faces.get(key) !== slot) continue;
      faceJobs++;
      photo(artwork)
        .then((img) => {
          if (!active || slot !== faces.get(key)) return;
          putCover(slot, img, img.width);
        })
        .catch(() => {})
        .finally(() => {
          faceJobs--;
          pumpFaces();
        });
    }
  }
  function frontTexture(b) {
    const key = face(b);
    return coverTexture(key, Math.abs(py - binY(b)) < 1.2 || b === litBin);
  }
  function coverTexture(key, near) {
    const t = book.get(key);
    if (!t?.artwork) return null;
    const high = cache.get(key)?.tex;
    if (high) return high;
    let slot = faces.get(key);
    if (slot) slot.used = stamp;
    if (!slot || (near && !slot.near)) {
      const old = slot?.tex;
      slot = { key, near, used: ++stamp, tex: old, artwork: near ? largeArt(t.artwork, 300) : t.artwork };
      faces.set(key, slot);
      if (near) frontQueue.unshift(slot);
      else frontQueue.push(slot);
      if (faces.size > 112) {
        const oldest = [...faces.values()].sort((a, b) => a.used - b.used).slice(0, 14);
        for (const item of oldest) {
          releaseSlot(item);
          faces.delete(item.key);
        }
      }
      pumpFaces();
    }
    return slot.tex;
  }
  function preloadArt(j) {
    j = indexOf(j);
    if (cache.has(j)) {
      cache.get(j).stamp = ++stamp;
      return;
    }
    const t = book.get(j);
    if (!t) return;
    const slot = { tex: null, stamp: ++stamp, tag: catalogueTag(j) };
    cache.set(j, slot);
    loadJacket(t, slot, j).catch(() => {
      if (active) {
        slot.blocked = true;
        invalidate();
      }
    });
    if (cache.size > 22) {
      for (const [i, old] of [...cache].sort((a, b) => a[1].stamp - b[1].stamp).slice(0, 4)) {
        releaseSlot(old);
        cache.delete(i);
      }
    }
  }
  let discSlot = -1,
    disc,
    onPlayer,
    playerKey = '',
    liveSpin = false,
    external = false;
  // Keep the spine stack, the next pick and the high-resolution texture cache
  // in the same order. An album may have tracks spread across the playlist.
  function neighbor(j, d) {
    const tracks = book.albumTracks;
    const at = tracks ? tracks.indexOf(j) : -1;
    if (at < 0) return indexOf(j + d);
    const n = tracks.length;
    return tracks[(((at + d) % n) + n) % n];
  }
  function sleeveAssets() {
    for (const d of [4, -4, 3, -3, 2, -2, 1, -1, 0]) preloadArt(neighbor(idx, d));
    if (discSlot !== idx && book.get(idx)) {
      if (disc && disc !== tex.label) gl.deleteTexture(disc);
      disc = vinylLabel(idx);
      discSlot = idx;
    }
  }

  function target(w, h, depth = true, samples = 0) {
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const texture = samples ? null : gl.createTexture();
    const buffers = [];
    function attach(slot, type) {
      const rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, type, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, slot, gl.RENDERBUFFER, rb);
      buffers.push(rb);
    }
    if (samples) attach(gl.COLOR_ATTACHMENT0, gl.RGBA8);
    else {
      bindTexture(9, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1 + Math.floor(Math.log2(max(w, h))), gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    }
    if (depth) attach(gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw Error('Could not allocate the colour buffer');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return {
      w,
      h,
      fbo,
      texture,
      dispose() {
        if (texture) gl.deleteTexture(texture);
        for (const x of buffers) gl.deleteRenderbuffer(x);
        gl.deleteFramebuffer(fbo);
      },
    };
  }
  let viewport,
    reflex,
    resolve,
    swift,
    MSAA = 0,
    fast = false,
    after = 0,
    queued = null;
  function fit() {
    const maxPixels = software ? 1060000 : 3350000;
    const w = max(144, display.clientWidth),
      h = max(120, display.clientHeight);
    const ratio = min(2, Math.max(1.14, devicePixelRatio || 1), Math.sqrt(maxPixels / w / h));
    const sw = Math.ceil(w * ratio),
      sh = Math.ceil(h * ratio);
    if (drawW === sw && drawH === sh) return;
    drawW = display.width = sw;
    drawH = display.height = sh;
    MSAA = software ? 0 : min(sw * sh > 1800000 ? 2 : 4, gl.getParameter(gl.MAX_SAMPLES));
    viewport?.dispose();
    reflex?.dispose();
    resolve?.dispose();
    swift?.dispose();
    viewport = target(sw, sh, true, MSAA);
    resolve = MSAA ? target(sw, sh, false) : null;
    reflex = target(max(64, sw >> 1), max(64, sh >> 1), true);
    if (software) {
      const r = min(1, Math.sqrt(190000 / (sw * sh)));
      swift = target(Math.round(sw * r), Math.round(sh * r), true);
    }
    invalidate();
  }
  async function geoLoader() {
    const stream = new Blob([files.get('geometry')]).stream().pipeThrough(new DecompressionStream('gzip'));
    const buf = await new Response(stream).arrayBuffer();
    if (buf.byteLength !== config.verts * 20 + config.indices * 4 || signal.aborted)
      throw Error('Record room geometry unavailable.');
    const bytes = new Uint8Array(buf);

    const v = config.verts;
    const corners = new Uint8Array(v * 20);
    for (let i = 0; i < 20; i++) {
      let k = i * v;
      for (let j = i; j < corners.length; j += 20) corners[j] = bytes[k++];
    }
    const indices = new Uint32Array(buf, v * 20, config.indices);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    for (const [slot, n, type, normalized, ptr] of [
      [0, 4, gl.UNSIGNED_SHORT, false, 0],
      [1, 4, gl.BYTE, true, 8],
      [2, 2, gl.UNSIGNED_SHORT, true, 12],
      [3, 4, gl.UNSIGNED_BYTE, true, 16],
    ]) {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, n, type, normalized, 20, ptr);
    }
    gl.bindVertexArray(null);
    return vao;
  }
  function sleeveMesh() {
    const v = [];
    function quad(points, n, id) {
      const uv = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ];
      for (const i of [0, 1, 2, 0, 2, 3]) v.push(...points[i], id, ...n, 0, ...uv[i]);
    }
    const w = 0.158,
      r = 0.00341;
    quad(
      [
        [-w, -r, -w],
        [w, -r, -w],
        [w, -r, w],
        [-w, -r, w],
      ],
      [0, -1, 0],
      91,
    );
    quad(
      [
        [w, r, -w],
        [-w, r, -w],
        [-w, r, w],
        [w, r, w],
      ],
      [0, 1, 0],
      93,
    );
    for (let k of [-1, 1]) {
      quad(
        [
          [-w, -r, w * k],
          [w, -r, w * k],
          [w, r, w * k],
          [-w, r, w * k],
        ],
        [0, 0, k],
        92,
      );
      quad(
        [
          [w * k, -r, -w],
          [w * k, r, -w],
          [w * k, r, w],
          [w * k, -r, w],
        ],
        [k, 0, 0],
        92,
      );
    }
    const radius = 0.153;
    quad(
      [
        [-radius, 0, -radius],
        [radius, 0, -radius],
        [radius, 0, radius],
        [-radius, 0, radius],
      ],
      [0, -1, 0],
      94,
    );
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    for (const [slot, n, ptr] of [
      [0, 4, 0],
      [1, 4, 16],
      [2, 2, 32],
    ]) {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, n, gl.FLOAT, false, 40, ptr);
    }
    gl.bindVertexArray(null);
    return vao;
  }
  const flat =
    '#version 300 es\nprecision highp float;\nout vec2 uv;\nvoid main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uv=p;gl_Position=vec4(p*2.-1.,0.,1.);}';
  let stage, post, roomVAO, vinylVAO, quadVAO;
  const trackLights = new Float32Array(config.lamps.length * 3);
  let clock = 0,
    lastTick = 0,
    redraw = true;
  let elevation = 0,
    desired = 0,
    orbit = 0.072,
    tilt = -0.391,
    zoom = 0.33;
  let handleX = 0,
    handleY = 0,
    glideH = orbit,
    glideV = tilt;
  let mode = 'walk',
    idx = book.first,
    oldIdx = book.first,
    flip = 0,
    turn = 0,
    flight = null,
    grab = 0,
    goal = 0;
  let px = 0.049,
    py = 1.18,
    pz = 1.547,
    yaw = 0.014,
    pitch = 0.018,
    step = 0,
    motion = 0;
  let camera = null;

  let bin = 21,
    side = 1,
    cabinetY = binY(bin),
    coverPoint = [-1.635, cabinetY, 1.09];
  function bindBin(b) {
    bin = b;
    side = binSide(bin);
    cabinetY = binY(bin);
    coverPoint = [-1.635 * side, cabinetY, 1.09];
  }
  const initial = () => [0.049, 1.18, 1.547, 0.014, 0.018, 0.678];
  const aspect = () => drawW / drawH;
  function mapLens(h) {
    const t = aspect();
    const scale = mix(atPlatter() ? 0.914 : 0.738, 1, fade(t, 0.418, 1.222));
    return t > 1.222 ? [h * max(1, t / 2.09), h / min(t, 2.09)] : [h * scale, (h * scale) / t];
  }
  function cameraPose(p) {
    const [x, y, z, h, v, field] = p;
    const right = [cos(h), sin(h), 0];
    const axis = [-sin(h) * cos(v), cos(h) * cos(v), sin(v)];
    const up = cross(right, axis);
    const lens = mapLens(field);
    const frustum = [axis];
    [right, up].forEach((vec, j) => {
      for (const sign of [-1, 1]) frustum.push(vec.map((v, i) => axis[i] * lens[j] + sign * v));
    });
    return { eye: [x, y, z], axis, right, up, field: lens, frustum };
  }
  function project(p, cam = camera) {
    const diff = sub(p, cam.eye),
      z = dot(cam.axis, diff);
    return [
      0.5 + (0.5 * dot(cam.right, diff)) / z / cam.field[0],
      0.5 + (0.5 * dot(cam.up, diff)) / z / cam.field[1],
      z,
    ];
  }
  function visible(batch, cam, reflection) {
    const [tag, offset, n, x, y, z, x2, y2, z2] = batch;
    if (tag === 700 + bin) return false;
    if (tag >= 2000 && (fast || reflection)) return false;
    if (tag % 2000 === 600 && reflection) return false;
    if (tag % 2000 === 501 && (reflection || cam.eye[1] < 7.91)) return false;
    if (reflection && tag === 500 && cam.eye[1] < 4.9) return false;
    if (!tag || tag === 600) return true;
    const delta = sub([0.5 * (x + x2), 0.5 * (y + y2), 0.5 * (z + z2) * (reflection ? -1 : 1)], cam.eye);
    const dx = 0.5 * (x2 - x),
      dy = 0.5 * (y2 - y),
      dz = 0.5 * (z2 - z);
    for (const n of cam.frustum)
      if (dot(delta, n) + Math.abs(n[0]) * dx + Math.abs(n[1]) * dy + Math.abs(n[2]) * dz < -0.016) return false;
    return true;
  }
  function optics(pass, ref, w, h) {
    const u = pass.u;
    gl.uniform3fv(u.eye, camera.eye);
    gl.uniform3fv(u.rightV, camera.right);
    gl.uniform3fv(u.axisV, camera.axis);
    gl.uniform3fv(u.upV, camera.up);
    gl.uniform2fv(u.lens, camera.field);
    gl.uniform2f(u.size, w, h);
    gl.uniform1f(u.mirror, ref ? -1 : 1);
  }
  function appendPose(ax, ay, az, c) {
    return [...ax, 0, ...ay, 0, ...az, 0, ...c, 1];
  }
  const atPlatter = () => mode === 'deck' || (mode === 'transfer' && transfer >= 0.5);
  function jacket(seq, offset, fold = 0, lift = 0) {
    const u = stage.u;
    const j = indexOf(seq);
    const q = cache.get(j);
    const high = q && q.tex;
    gl.uniform1i(u.trackNumber, j % 770);
    gl.uniform1f(u.artReady, high ? 1 : 0);
    gl.uniform1f(u.raised, lift);
    bindTexture(7, high ? q.tex : tex.press);
    bindTexture(11, disc || tex.label);
    bindTexture(10, q?.tag || tex.plates);
    gl.uniform1f(u.tagReady, q?.tag ? 1 : 0);
    const shifted = offset;
    const angle =
      -0.406 -
      0.004 * sin(seq * 1.918) +
      (1.125 - 0.023 * min(-1, offset)) * fold +
      0.114 * ease(lift, 0.34, 1) +
      sin(clock * 1.1) * 0.017 * lift;
    const spin = -0.048 * lift + 0.03 * sin(clock * 0.846) * lift;
    const xaxis = [sin(spin), cos(spin), 0],
      yaxis = [-cos(spin) * cos(angle), sin(spin) * cos(angle), sin(angle)];
    const zaxis = cross(xaxis, yaxis);
    const base = -1.576 - shifted * 0.01166;
    const cr = [
      base + zaxis[0] * 0.158 + 0.293 * ease(lift, 0.319, 1) - 0.069 * sin(pi * lift),
      cabinetY + 0.00131 * sin(seq * 23.1) + zaxis[1] * 0.158 - 0.069 * ease(lift, 0.718, 1),
      0.9384 + 0.158 * zaxis[2] + 0.369 * ease(lift, 0, 0.866) + 0.003 * lift * sin(clock * 1.32),
    ];
    if (side < 0) {
      cr[0] *= -1;
      cr[1] = 2 * cabinetY - cr[1];
      for (const a of [xaxis, yaxis, zaxis]) {
        a[0] *= -1;
        a[1] *= -1;
      }
    }
    // The same pressing passes from the sleeve to the spindle. At the
    // midpoint it faces the lens at exactly the same scale in both views.
    const carry = mode === 'transfer' && lift;
    let x = xaxis, y = yaxis, z = zaxis, center = cr, target;
    let { right, axis, up, eye, field } = camera;
    if (carry) {
      const d = 0.153 / (0.72 * min(...field));
      // Keep the disc in front of the platter even through a wide lens.
      // Scaling depth and basis together leaves its projected size unchanged.
      const scale = min(1, (atPlatter() ? 0.245 : 0.53) / d);
      right = right.map(v => v * scale);
      axis = axis.map(v => v * scale);
      up = up.map(v => v * scale);
      target = eye.map((v,i) => v + d * axis[i]);
      if (sourcePose) {
        x = right; y = axis; z = up;
        center = target.map((v,i) => v - up[i] * 0.46 * (1 - fade(transfer, 0, 0.215)) - 0.066 * right[i]);
      }
      const pull = ease(transfer, 0.19, 0.455);
      center = center.map((v,i) => v - pull * (0.39 * x[i] + 0.25 * z[i]));
    }
    if (!atPlatter()) {
      gl.uniformMatrix4fv(u.pose, false, appendPose(x, y, z, center));
      gl.drawArrays(gl.TRIANGLES, 0, 36);
    }
    if (lift > 0.659) {
      const draw = 0.178 * ease(lift, 0.66, 1);
      let pos = center.map((v, i) => v + x[i] * draw + y[i] * 0.0082);
      if (carry) {
        const reach = ease(transfer, 0.196, 0.441);
        const seat = ease(transfer, 0.59, 0.883);
        pos = mix3(mix3(pos, target, reach), [-0.053, 11.571, 1.0553], seat);
        x = mix3(mix3(x, right, reach), [1, 0, 0], seat);
        y = mix3(mix3(y, axis, reach), [0, 0, -1], seat);
        z = mix3(mix3(z, up, reach), [0, 1, 0], seat);
      }
      gl.uniformMatrix4fv(u.pose, false, appendPose(x, y, z, pos));
      gl.drawArrays(gl.TRIANGLES, 36, 6);
    }
  }
  function liveRecords() {
    if (mode === 'deck' || (mode === 'transfer' && transfer >= 0.887)) return;
    const u = stage.u;
    gl.bindVertexArray(vinylVAO);
    gl.uniform1i(u.dynamicPart, 1);
    // The hero lane is a gap in the real set, filled with a rolling stack of pressings.
    // Ease every jacket one spine depth while the top pressing hinges over.
    if (atPlatter()) {
      jacket(idx, 0, 0, 1);
      gl.uniform1i(u.dynamicPart, 0);
      return;
    }
    const base = turn < 0 ? oldIdx : idx;
    const p = turn === 0 ? 0 : turn < 0 ? ease(flip, 0.024, 0.956) : 1 - ease(flip, 0.024, 0.956);
    for (let d = 24; d >= 1; d--) jacket(neighbor(base, -d), d - p);
    for (let d = 1; d < 5; d++) jacket(neighbor(base, d), -d - p, 1);
    if (mode === 'transfer' && sourcePose) gl.clear(gl.DEPTH_BUFFER_BIT);
    jacket(base, -p, turn ? p + 0.042 * sin(pi * p) : 0, mode === 'walk' || flight ? 0 : grab);
    gl.uniform1i(u.dynamicPart, 0);
  }
  // A second spatial index on the back wall. Each cover represents a different
  // album from the current ordering. The same tiles are used for picking and drawing.
  const wallY = -5.17,
    wallPitch = 0.649,
    wallZ = 2.256;
  let wallItems = [],
    wallPage = 0,
    wallSize = -1,
    wallPool = [],
    hotWall = -1,
    wallWave = 1,
    wallDir = 1;
  function curate() {
    if (wallSize === book.rows?.size) return;
    wallSize = book.rows?.size;
    const seen = new Set();
    wallPool = [];
    for (const [index, t] of [...(book.rows || [])].sort(([a], [b]) => a - b)) {
      if (!t.artwork || seen.has(t.release)) continue;
      seen.add(t.release);
      wallPool.push(index);
    }
    hang();
  }
  function hang() {
    const pages = Math.max(1, Math.ceil(wallPool.length / 27));
    wallPage = (wallPage + pages) % pages;
    wallItems = wallPool.slice(wallPage * 27, wallPage * 27 + 27).map((index, i) => ({
      index,
      bin: binFor(index),
      track: book.get(index),
      wall: i,
      x: (4 - (i % 9)) * wallPitch,
      z: wallZ + (1 - Math.floor(i / 9)) * wallPitch,
      lift: 0,
    }));
    invalidate();
  }
  function gallery(dir) {
    if (dir) {
      if (wallPool.length <= 27) return;
      wallPage += dir;
      wallDir = dir;
      wallWave = reduced ? 1 : 0;
      hang();
      return;
    }
    if (mode !== 'walk') walkAway();
    const view = wallY + 4.81 / Math.min(1, mapLens(1)[0]);
    clear();
    destination = null;
    light();
    blend(Math.min(1.45, 0.72 + Math.abs(py - view) * 0.067), 0.14);
    px = 0;
    py = view;
    pz = 1.56;
    driftX = yaw = pi;
    driftY = pitch = Math.atan2(wallZ - pz, view - wallY) - 0.008;
    flight = null;
    invalidate();
  }
  function wallHit(r) {
    if (r[1] > -0.012) return null;
    const t = (wallY - camera.eye[1]) / r[1];
    const x = camera.eye[0] + r[0] * t,
      z = camera.eye[2] + r[2] * t;
    return wallItems.find((p) => Math.abs(x - p.x) < 0.295 && Math.abs(z - p.z) < 0.295) || null;
  }
  function wallStep(dt) {
    let live = false;
    if (wallWave < 1) {
      wallWave = min(1, wallWave + dt / 0.35);
      redraw = true;
      live = wallWave < 1;
    }
    for (const p of wallItems) {
      const to = Number(p.wall === hotWall);
      if (p.lift === to) continue;
      p.lift = reduced ? to : clamp(p.lift + dt * (to ? 6.8 : -5.6));
      redraw = true;
      live = live || p.lift !== to;
    }
    return live;
  }
  function wall(ref) {
    if (mode === 'deck' || camera.axis[1] > 0.42 || !wallItems.length) return;
    const u = stage.u;
    gl.bindVertexArray(vinylVAO);
    function rect(id, x, y, z, width, depth, height) {
      gl.uniform1i(u.dynamicPart, id);
      gl.uniformMatrix4fv(
        u.pose,
        false,
        appendPose([-width / 0.316, 0, 0], [0, -depth / 0.00682, 0], [0, 0, height / 0.316], [x, y, z]),
      );
      gl.drawArrays(gl.TRIANGLES, 0, 36);
    }
    gl.uniform2f(u.rack, 0, 0);
    rect(87, 0, wallY - 0.114, wallZ - 0.015, 6.12, 0.094, 2.415);
    for (let k = 0; k <= 3; k++) {
      const z = wallZ - 0.974 + k * wallPitch;
      rect(89, 0, wallY + 0.015, z, 6, 0.226, 0.048);
      rect(88, 0, wallY + 0.123, z - 0.016, 5.92, 0.019, 0.009);
    }
    for (const p of wallItems) {
      const texID = coverTexture(p.index, py < 2.14 || hotWall === p.wall);
      rect(89, p.x, wallY - 0.024, p.z, 0.613, 0.046, 0.607);
      if (!texID) continue;
      bindTexture(7, texID);
      const col = p.wall % 9;
      const shift = fade(wallWave, 0.03 * (wallDir > 0 ? col : 8 - col), 0.992);
      const lift = fade(p.lift),
        depth = 0.127 * lift + 0.115 * sin(pi * shift);
      gl.uniform2f(u.rack, shift, ref ? 0 : lift);
      rect(
        90,
        p.x + 0.024 * (1 - shift) * wallDir,
        wallY + 0.007 + depth,
        p.z + 0.029 * lift,
        0.575,
        0.019,
        0.575,
      );
      gl.uniform2f(u.rack, 0, 0);
    }
    gl.uniform1i(u.dynamicPart, 0);
  }

  function scene(target, ref) {
    const w = target.w,
      h = target.h;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.051, 0.04, 0.04, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(quadVAO);
    gl.useProgram(post.p);
    optics(post, ref, w, h);
    gl.uniform1i(post.u.surfacePass, 0);
    bindTexture(5, tex.stone);
    bindTexture(6, tex.sky);
    bindTexture(8, tex.stone);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.useProgram(stage.p);
    optics(stage, ref, w, h);
    gl.bindVertexArray(roomVAO);
    const u = stage.u;
    gl.uniform1i(u.dynamicPart, 0);
    gl.uniform1i(u.playing, mode === 'transfer' && transfer < 0.887 ? 0 : 1);
    gl.uniform1f(u.slide, fade(transfer, 0.525, 0.868));
    gl.uniform1f(u.stampTime, clock);
    gl.uniform1i(u.lightweight, fast ? 1 : 0);
    gl.uniform3fv(u.jacketFocus, coverPoint);
    gl.uniform1f(u.signOn, hotStereo && !ref ? 1 : 0);
    gl.uniform1f(u.lit, mode === 'walk' && Math.hypot(px + 1.4 * side, py - cabinetY) < 1 ? 1 : 0);
    bindTexture(5, ref ? tex.stone : reflex.texture);
    bindTexture(7, tex.press);
    bindTexture(11, platter());
    bindTexture(10, tex.plates);
    gl.uniform2f(u.rack, 0, 0);
    for (const b of config.batches) {
      if (!visible(b, camera, ref)) continue;
      const k = b[0] - 700;
      if (k >= 0 && k < 64) {
        const image = frontTexture(k),
          glow = litBin === k && !ref ? 1 : 0;
        if (image) bindTexture(7, image);
        gl.uniform2f(u.rack, image ? 1 : 0, glow);
        gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, b[1] * 4);
        gl.uniform2f(u.rack, 0, glow);
        gl.drawElements(gl.TRIANGLES, b[2] - 6, gl.UNSIGNED_INT, (b[1] + 6) * 4);
        gl.uniform2f(u.rack, 0, 0);
      } else gl.drawElements(gl.TRIANGLES, b[2], gl.UNSIGNED_INT, b[1] * 4);
    }
    wall(ref);
    gl.uniform2f(u.rack, 0, litBin === bin && !ref ? 1 : 0);
    liveRecords();
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);
  }
  function render(p) {
    camera = cameraPose(p);
    // A second view, mirrored across the stone, yields the soft floor reflection.
    if (!fast && !atPlatter() && (mode === 'walk' || flight || grab > 0.01 || (mode === 'browse' && !turn))) {
      scene(reflex, true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      bindTexture(9, reflex.texture);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    const dst = fast ? swift : viewport;
    scene(dst, false);
    if (resolve && !fast) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, viewport.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolve.fbo);
      gl.blitFramebuffer(0, 0, drawW, drawH, 0, 0, drawW, drawH, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const b = fast ? dst : resolve || dst;
    bindTexture(8, b.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    present();
  }
  function present() {
    gl.viewport(0, 0, drawW, drawH);
    gl.useProgram(post.p);
    optics(post, false, drawW, drawH);
    gl.bindVertexArray(quadVAO);
    for (let j = 0; j < config.lamps.length; j++) {
      const q = config.lamps[j],
        a = project(q);
      let hit = a[2] > 0.061 && a[0] > -0.19 && a[0] < 1.19 && a[1] > -0.17 && a[1] < 1.21;
      trackLights[j * 3] = a[0];
      trackLights[j * 3 + 1] = a[1];
      trackLights[j * 3 + 2] = hit ? (0.53 * q[3]) / camera.field[1] / a[2] : -1;
    }
    gl.uniform3fv(post.u.lamps, trackLights);
    gl.uniform1i(post.u.lightweight, fast ? 1 : 0);
    gl.uniform1f(post.u.fxaa, !fast && software ? 1 : 0);
    gl.uniform1i(post.u.surfacePass, 1);
    gl.uniform1f(post.u.dissolve, mode === 'transfer' && atPlatter() ? 1 - fade(transfer, .50, .596) : 0);
    gl.uniform1i(
      post.u.deck,
      recordInView() && camera.axis[1] > -0.22 ? (mode === 'deck' && camera.eye[2] < 1.295 ? 2 : 1) : 0,
    );
    gl.uniform1f(post.u.theAngle, reduced ? 0 : rotation);
    bindTexture(11, platter());
    let amt = mode === 'browse' || mode === 'inspect' ? 0.794 + grab * 0.18 : 0;
    if (mode === 'transfer') amt = mix(0.79, 0.26, fade(transfer, .5, .85));
    if (mode === 'deck') amt = 0.26;
    if (flight) amt *= fade(flight.progress, 0.793, 1);
    gl.uniform1f(post.u.iris, amt);
    gl.uniform2f(post.u.subject, 0.501, 0.514);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }
  function invalidate() {
    redraw = true;
    schedule();
  }
  let pending = [],
    swipe = null,
    ticket = 0,
    spinning = false,
    rotation = 0,
    transfer = 0,
    sourcePose = null,
    ready = false,
    closing = false;
  const taps = new Map();
  const clear = () => {
    keys.clear();
    taps.clear();
    motion = 0;
    swipe = null;
    forward = across = turnRate = 0;
    marquee = false;
  };
  const focusPose = () => [-1.098 * side, cabinetY, 1.674, side * 0.5 * pi, -0.828, 0.467];
  const liftPose = () => [-0.405 * side, cabinetY + 0.028 * side, 1.71, side * 0.5 * pi, -0.282, 0.5];
  const landing = () => [-0.707 * side, cabinetY - 0.402 * side, 1.562, 0.98 * side, -0.484, 0.707];
  const state = () => ({ mode: flight ? 'approach' : mode, idx, bin, grab, spinning });
  function status() {
    if (!active) return;
    sleeveAssets();
    changed(state());
    invalidate();
  }
  function smoothAngle(a, b) {
    return a + Math.atan2(sin(b - a), cos(b - a));
  }
  function listenPose() {
    const h = mix(glideH, 0.021, fade(elevation)),
      v = mix(glideV, -1.526, fade(elevation));
    const f = fade(elevation),
      L = mix(zoom, 0.643, f);
    return [
      mix(0.001, -0.024, f) + sin(h) * cos(v) * L,
      mix(11.567, 11.555, f) - cos(h) * cos(v) * L,
      1.052 - sin(v) * L,
      h,
      v,
      mix(0.44, 0.622, f),
    ];
  }
  function angleChange() {
    desired = 1 - desired;
    if (reduced) elevation = desired;
    invalidate();
  }
  function reset() {
    ++ticket;
    clear();
    destination = null;
    light();
    pending = [];
    handX = handY = turn = flip = grab = goal = step = transfer = 0;
    blend(Math.min(1.28, 0.56 + Math.abs(py - 1.18) * 0.072), mode === 'walk' ? 0.08 : 0.26);
    flight = null;
    mode = 'walk';
    [px, py, pz, yaw, pitch] = initial();
    driftX = yaw;
    driftY = pitch;
    status();
  }
  function snap() {
    flight = null;
    mode = 'browse';
    clear();
    [px, py, pz, yaw, pitch] = landing();
    status();
  }
  function back() {
    ++ticket;
    pending = [];
    handX = handY = turn = flip = 0;
    clear();
    destination = null;
    light();
    if (mode === 'deck' || mode === 'transfer') return walkAway();
    if (mode === 'inspect') {
      mode = 'browse';
      goal = 0;
      if (reduced) grab = 0;
      status();
      return;
    }
    if (mode === 'browse' || flight) return walkAway();
  }
  function flypose(f) {
    const { progress: t, from: a, mid: b, aim: c, len } = f;
    const bend = fade(len, 0.57, 3.51);
    const pos = mix3(a, c, ease(t));
    const travel = mix3(a, b, fade(t, 0.02, 0.875));
    travel[3] = mix(a[3], b[3], fade(t, 0, 0.318));
    travel[4] = mix(a[4], b[4], fade(t, 0, 0.518));
    const out = mix3(pos, mix3(travel, c, fade(t, 0.525, 1)), bend);
    const sway = 0.88 * sin(pi * t);
    const gait = 10.14 * t * f.duration;
    out[2] += 0.012 * sin(gait) * sway;
    out[0] += 0.015 * cos(gait * 0.5) * sway;
    out[3] += 0.006 * sin(gait * 0.5) * sway;
    out[4] += 0.003 * sin(gait) * sway;
    return out;
  }
  function approach(skip = false) {
    clear();
    pending = [];
    turn = flip = grab = goal = 0;
    mode = 'walk';
    const len = Math.hypot(px + 0.5 * side, py - cabinetY);
    const face = smoothAngle(yaw, Math.atan2(px + 0.57 * side, cabinetY - py));
    const aim = focusPose();
    aim[3] = smoothAngle(face, aim[3]);
    const duration = clamp(0.55 + len * 0.315, 0.61, 3.7);
    const mid = [-0.4 * side, mix(py, cabinetY, 0.82), 1.55, face, -0.113, 0.738];
    flight = { time: 0, duration, progress: 0, from: [px, py, pz, yaw, pitch, 0.678], mid, aim, len };
    if (skip || reduced) {
      snap();
      return;
    }
    status();
  }
  function binFor(j) {
    const row = clamp(Math.ceil(((j + 1) * 64) / count) - 1, 0, 63);
    return (row + 21) % 64;
  }
  const first = (b) => Math.floor((((b + 43) % 64) * count) / 64);
  function nearby() {
    const bx = sin(yaw) > 0.12 ? 1 : sin(yaw) < -0.12 ? -1 : 0;
    let best = 100,
      found = null;
    for (let b = 0; b < 64; b++) {
      if (bx && binSide(b) !== bx) continue;
      const d = Math.hypot(px + binSide(b) * 1.4, py - binY(b));
      if (d < best) {
        best = d;
        found = b;
      }
    }
    return found;
  }
  // Ray against the bin walls and the upper faces of the sleeves.
  function hit(u = 0.5, v = 0.5) {
    if (!camera || mode !== 'walk' || flight) return null;
    const { axis, right, up, lens, eye, field } = camera;
    const r = axis.map((q, i) => q + (u - 0.5) * 2 * field[0] * right[i] + (0.5 - v) * 2 * field[1] * up[i]);
    let best = Infinity,
      found = null;
    for (let b = 0; b < 64; b++) {
      const bounds = [
        [-1.645 * binSide(b), 0.349],
        [binY(b), 0.1785],
        [0.866, 0.405],
      ];
      let t0 = 0,
        t1 = 18;
      for (let i = 0; i < 3; i++) {
        const [center, w] = bounds[i],
          a = (center - w - eye[i]) / (r[i] || 1e-8),
          c = (center + w - eye[i]) / (r[i] || 1e-8);
        t0 = max(t0, min(a, c));
        t1 = min(t1, max(a, c));
      }
      if (t0 < t1 && t0 < best) {
        best = t0;
        found = b;
      }
    }
    return found;
  }
  async function selectBin(b = 21, j = null, skip = false) {
    const j0 = j ?? face(b);
    const seq = ++ticket;
    if (!book.get(j0)) {
      notice('Opening bin ' + (b + 1) + '…');
      if (!(await book.ensure(j0))) {
        if (seq === ticket) notice('Spotify hasn’t loaded this bin yet.');
        return;
      }
    }
    if (seq !== ticket || !active) return;
    transfer = handX = handY = 0;
    light();
    destination = null;
    known.set(b, j0);
    const inRoom = mode === 'walk' && !flight;
    if (!inRoom || skip) {
      const near = side === binSide(b) && Math.abs(binY(bin) - binY(b)) < 1.8;
      if (mode === 'browse' && bin === b && idx !== j0 && neighbor(idx, j0 > idx ? 1 : -1) === j0) {
        flight = null;
        return flipBy(j0 > idx ? 1 : -1);
      }
      if (near) blend(0.415, 0.047);
      else blend(0.78, 0.48);
    } else transition = null;
    bindBin(b);
    idx = oldIdx = j0;
    turn = flip = goal = grab = 0;
    pending = [];
    if (!inRoom || skip) snap();
    else approach();
    book.prepare(j0);
  }
  function use() {
    if (flight) return snap();
    if (mode === 'walk')
      return selectBin(litBin >= 0 ? litBin : (hit() ?? (Math.abs(py - 1.18) < 0.5 ? 21 : nearby())));
    if (mode === 'deck') return angleChange();
    if (mode === 'inspect') return toDeck();
    if (mode === 'transfer') return;
    pending = [];
    turn = flip = 0;
    mode = 'inspect';
    goal = 1;
    if (reduced) grab = 1;
    status();
  }
  async function flipBy(dir) {
    if (flight) snap();
    if (mode === 'walk') return selectBin(21, indexOf(idx + dir), true);
    const j = neighbor(idx, dir);
    if (j === idx)
      return notice(book.albumTracks ? 'One track from this album in your list.' : 'One track in this list.');
    if (mode === 'deck' || mode === 'transfer') {
      blend(0.72, 0.27);
      mode = 'browse';
      transfer = grab = goal = 0;
    }
    if (mode === 'inspect') {
      blend(0.46, 0.036);
      grab = goal = 0;
      mode = 'browse';
    }
    if (turn) {
      if (pending.length < 5) pending.push(dir);
      return;
    }
    const seq = ++ticket;
    if (!book.get(j) && !(await book.ensure(j))) {
      if (seq === ticket) notice('This record isn’t loaded yet.');
      return;
    }
    if (!active || ticket !== seq) return;
    oldIdx = idx;
    idx = j;
    known.set(bin, idx);
    handX = handY = 0;
    turn = reduced ? 0 : dir;
    flip = grab = goal = 0;
    status();
    book.prepare(j);
  }
  const known = new Map(),
    look = { speed: 1, reverseX: false, reverseY: false };
  let litBin = -1,
    destination = null,
    handX = 0,
    handY = 0,
    hotStereo = false;
  const face = (b) => known.get(b) ?? (b === 21 ? book.first : first(b));
  function light(b = -1, k = -1, stereo = false) {
    if (litBin === b && hotWall === k && hotStereo === stereo) return;
    hotStereo = stereo;
    hotWall = k;
    litBin = b;
    invalidate();
  }
  function describeBin(b) {
    const j = face(b);
    return { bin: b, index: j, track: book.get(j) };
  }
  function walkAway() {
    if (!active) return;
    const stereo = atPlatter();
    if (mode === 'walk' && !flight) {
      destination = null;
      clear();
      invalidate();
      return;
    }
    ++ticket;
    clear();
    pending = [];
    turn = flip = goal = grab = transfer = handX = handY = 0;
    blend(stereo ? 0.94 : 0.55, stereo ? 0.128 : 0.104);
    if (!flight) {
      if (stereo) [px, py, pz, yaw, pitch] = [0.05, 10.16, 1.547, pi - 0.18, -0.092];
      else [px, py, pz, yaw, pitch] = [-0.48 * side, clamp(cabinetY - 0.47, -4, 10.26), 1.547, 0.39 * side, -0.1];
    }
    driftX = yaw;
    driftY = pitch;
    flight = null;
    mode = 'walk';
    destination = null;
    light();
    status();
  }
  function moveTo(x, y, h = yaw, v = pitch, pointed = -1) {
    clear();
    ++ticket;
    transition = null;
    const to = [clamp(x, -1.075, 1.075), clamp(y, -4.07, 10.53), smoothAngle(yaw, h), clamp(v, -1.35, 1.38)];
    const d = Math.hypot(to[0] - px, to[1] - py);
    destination = {
      start: [px, py, yaw, pitch],
      to,
      time: 0,
      duration: reduced ? 0.001 : clamp(0.22 + d * 0.31 + 0.178 * Math.abs(to[2] - yaw), 0.29, 2.95),
      pointed,
    };
    light(pointed);
    invalidate();
  }
  function walkBins(dir, b) {
    if (mode !== 'walk' || flight) return nextBin(dir);
    const base = destination?.pointed >= 0 ? destination.pointed : (b ?? (litBin >= 0 ? litBin : nearby()));
    const id = (((base % 32) + dir + 32) % 32) + (base >= 32 ? 32 : 0);
    const s = binSide(id);
    const y = binY(id);
    moveTo(-s * 0.498, y, s * pi * 0.5, -0.434, id);
    return describeBin(id);
  }
  function nextBin(dir) {
    const b = (bin + dir + 64) % 64;
    return selectBin(b, face(b), true);
  }
  function rayPoint(u, v) {
    const { eye, axis, right, up, field } = camera;
    const d = axis.map((c, i) => c + (u - 0.5) * 2 * field[0] * right[i] + (0.5 - v) * 2 * field[1] * up[i]);
    const along = clamp(d[2] < -0.02 ? -eye[2] / d[2] : 2.4, 0.45, 7);
    return [eye[0] + d[0] * along, eye[1] + d[1] * along];
  }
  function pointAt(u, v) {
    if (mode !== 'walk' || flight || !camera) return null;
    const b = hit(u, v);
    if (b !== null) return describeBin(b);
    const { axis, right, up, field } = camera;
    const ray = axis.map((c, i) => c + (u - 0.5) * 2 * field[0] * right[i] + (0.5 - v) * 2 * field[1] * up[i]);
    // The physical Stereo sign is a shortcut to the deck, even from the entrance.
    if (ray[1] > 0.015) {
      const [x, y, z] = camera.eye,
        d = (7.312 - y) / ray[1];
      if (d > 0 && Math.abs(x + d * ray[0] - 1.962) < 0.607 && Math.abs(z + d * ray[2] - 1.92) < 0.139)
        return { stereo: true };
    }
    const album = wallHit(ray);
    if (album) return album;
    const [x, y] = rayPoint(u, v);
    if (py > 7 && Math.abs(x) < 1.1 && y > 11) return { stereo: true };
    return null;
  }
  function changeBook(next, keep = null) {
    ++ticket;
    pending = [];
    turn = flip = goal = grab = transfer = 0;
    flight = destination = null;
    clear();
    clearFaces();
    known.clear();
    light();
    for (const slot of cache.values()) releaseSlot(slot);
    cache.clear();
    discSlot = -1;
    book = next;
    count = book.total;
    wallPage = 0;
    wallSize = -1;
    curate();
    idx = oldIdx = keep ?? book.first;
    bindBin(binFor(idx));
    known.set(bin, idx);
    if (mode === 'transfer') mode = keep != null ? 'deck' : 'browse';
    if (mode === 'inspect' && keep != null) goal = grab = 1;
    else if (mode !== 'walk' && (mode !== 'deck' || keep == null)) mode = 'browse';
    status();
    book.prepare(idx);
  }
  function key(k, down) {
    if (k === 'shift') {
      if (down) keys.add(k);
      else keys.delete(k);
      return;
    }
    if (!down) {
      keys.delete(k);
      return;
    }
    if (mode !== 'walk' || flight) {
      if (k.startsWith('arrow')) {
        if (k === 'arrowright' || k === 'arrowleft') flipBy(k === 'arrowright' ? 1 : -1);
        else nextBin(k === 'arrowdown' ? 1 : -1);
        return;
      }
      walkAway();
    }
    destination = null;
    if (!keys.has(k)) taps.set(k, 0.074);
    keys.add(k);
    invalidate();
  }
  function turnBy(x, y) {
    if (mode !== 'walk' || flight) return;
    destination = null;
    const unit = (1.85 * look.speed) / max(440, display.clientHeight);
    yaw += x * unit * (look.reverseX ? 1 : -1);
    pitch = clamp(pitch + y * unit * (look.reverseY ? 1 : -1), -1.35, 1.38);
    invalidate();
  }
  function startDrag(x, y) {
    swipe = { x, y, h: yaw, v: pitch, o: orbit, t: tilt, moved: 0, ax: handX, ay: handY };
  }
  function drag(x, y) {
    if (!swipe) return;
    const dx = (x - swipe.x) * Math.min(2.55, 1.65 * aspect()) * look.speed;
    const dy = (y - swipe.y) * 1.65 * look.speed;
    const a = look.reverseX ? dx : -dx,
      b = look.reverseY ? dy : -dy;
    swipe.moved = max(swipe.moved, Math.hypot(x - swipe.x, y - swipe.y));
    if (swipe.moved < 0.005) return;
    if (mode === 'walk' && !flight) {
      destination = null;
      yaw = swipe.h + a;
      pitch = clamp(swipe.v + b, -1.35, 1.38);
    } else if (mode === 'deck') {
      desired = 0;
      orbit = swipe.o + a;
      tilt = clamp(swipe.t + b, -1.544, -0.218);
    } else if (mode === 'inspect') {
      handX = clamp(swipe.ax + a, -0.337, 0.337);
      handY = clamp(swipe.ay + b, -0.282, 0.282);
    }
    invalidate();
  }
  function release(x, y, cancel = false) {
    if (!swipe) return;
    const s = swipe;
    swipe = null;
    invalidate();
    if (cancel) return;
    if (s.moved < 0.007) {
      if (mode === 'walk' && !flight) {
        const target = pointAt(x, y);
        if (target?.stereo) return goDeck();
        if (target) return selectBin(target.bin, target.index, target.wall !== undefined);
        if (camera) return moveTo(...rayPoint(x, y));
        return;
      }
      return use();
    }
    if (mode === 'browse' && s.moved > 0.065)
      flipBy(Math.abs(x - s.x) > Math.abs(y - s.y) ? (x < s.x ? 1 : -1) : y < s.y ? 1 : -1);
  }
  function aim(x, y) {
    return pointAt(x, y);
  }
  function centerStereo() {
    glideH = orbit = 0.072;
    glideV = tilt = -0.54;
    zoom = 0.455;
    desired = elevation = 0;
  }
  function toDeck(j = idx) {
    if (!book.get(j)) return;
    ++ticket;
    const same = idx === j;
    const carrying = mode === 'transfer';
    const near = mode === 'inspect' || mode === 'browse';
    clear();
    pending = [];
    flight = destination = null;
    light();
    turn = flip = 0;
    idx = oldIdx = j;
    if (!same) bindBin(binFor(j));
    known.set(bin, idx);
    if (reduced || mode === 'deck') {
      if (mode !== 'deck') centerStereo();
      arrive();
    } else {
      if (!carrying) {
        sourcePose = near ? null : previousView?.slice();
        if (sourcePose) grab = 1;
        else blend(0.27);
        transfer = 0;
        mode = 'transfer';
        goal = 1;
        rotation = 0;
        centerStereo();
      }
      status();
    }
    book.prepare(idx);
  }
  function goDeck(j = idx) {
    if (!book.get(j)) return;
    ++ticket;
    clear();
    pending = [];
    flight = destination = null;
    light();
    idx = oldIdx = j;
    bindBin(binFor(j));
    known.set(bin, j);
    if (mode === 'walk' && py > 7.4) blend(0.87, 0.064);
    else if (mode === 'walk') blend(1.28, 0.182);
    else transition = null;
    if (mode !== 'deck') centerStereo();
    arrive();
  }
  function arrive() {
    mode = 'deck';
    grab = goal = turn = flip = transfer = 0;
    sourcePose = null;
    status();
  }
  let previousView = null,
    transition = null,
    driftX = 0,
    driftY = 0,
    forward = 0,
    across = 0,
    turnRate = 0,
    marquee = false;
  function blend(duration, arc = 0) {
    if (!previousView || reduced) {
      transition = null;
      return;
    }
    transition = { start: [...previousView], duration, time: 0, arc };
  }
  function tween(p, dt) {
    if (transition) {
      const q = transition;
      q.time += dt;
      const t = clamp(q.time / q.duration),
        e = ease(t);
      const target = p.slice();
      target[3] = smoothAngle(q.start[3], p[3]);
      p = mix3(q.start, target, e);
      p[2] += q.arc * sin(pi * e);
      if (t === 1) transition = null;
      redraw = true;
    }
    previousView = p;
    return p;
  }
  function recordInView() {
    return mode === 'deck' || (mode === 'walk' && camera?.axis[1] > 0.07 && camera.eye[1] > 7.48);
  }
  function platter() {
    return (mode === 'walk' || external) && onPlayer ? onPlayer : disc || tex.label;
  }
  function updatePlayer(now) {
    const key = now?.title + '|' + now?.artist;
    liveSpin = !!now?.playing;
    if (playerKey !== key) {
      playerKey = key;
      if (onPlayer && onPlayer !== tex.label) gl.deleteTexture(onPlayer);
      onPlayer = now?.title ? vinylLabel(Math.max(0, now.source ?? idx), now) : null;
    }
    invalidate();
  }
  function glide(to, from, dt) {
    if (reduced || Math.abs(to - from) < 0.00038) return to;
    return mix(from, to, 1 - Math.exp(-dt * 34));
  }
  function guidedWalk(dt) {
    if (destination) {
      const d = destination;
      d.time += dt;
      const t = clamp(d.time / d.duration),
        q = fade(t);
      [px, py, yaw, pitch] = d.start.map((a, i) => mix(a, d.to[i], q));
      driftX = yaw;
      driftY = pitch;
      redraw = true;
      const bob = reduced ? 0 : 0.009 * Math.sin(d.time * 9.4) * Math.sin(pi * t);
      if (t === 1) destination = null;
      return [px, py, pz + bob, yaw, pitch, 0.678];
    }
    const down = (x) => (keys.has(x) || taps.has(x) ? 1 : 0);
    const y = down('w') + down('arrowup') - down('s') - down('arrowdown');
    const x = down('d') - down('a');
    const speed = down('shift') ? 3.18 : 1.95;
    const turnTo = down('arrowleft') - down('arrowright');
    const soften = (v, to, rate = 16) => {
      if (reduced || Math.abs(to - v) < 0.002) return to;
      return mix(v, to, 1 - Math.exp(-dt * rate));
    };
    const unit = speed / max(1, Math.hypot(x, y));
    forward = soften(forward, y * unit, y ? 17 : 21);
    across = soften(across, x * unit, x ? 17 : 21);
    turnRate = soften(turnRate, turnTo * 1.84, 22);
    const velocity = Math.hypot(forward, across);
    if (velocity || turnRate) {
      yaw += turnRate * dt;
      px = clamp(px + dt * (across * cos(yaw) - forward * sin(yaw)), -1.12, 1.12);
      py = clamp(py + dt * (forward * cos(yaw) + across * sin(yaw)), -4.08, 10.91);
      redraw = true;
    }
    for (const [name, d] of taps) {
      if (d <= dt) taps.delete(name);
      else taps.set(name, d - dt);
    }
    if (motion > 0 || velocity) {
      motion = soften(motion, min(1, velocity * 0.52), 12);
      step += dt * (velocity * 3.41 + 2.65);
      redraw = true;
    }
    driftX = soften(driftX, yaw, 30);
    driftY = soften(driftY, pitch, 30);
    const glide = driftX !== yaw || driftY !== pitch;
    if (glide || marquee) redraw = true;
    marquee = glide;
    const bob = reduced ? 0 : motion;
    return [
      px + 0.008 * bob * sin(0.5 * step),
      py,
      pz + 0.009 * bob * sin(step),
      driftX + 0.002 * bob * sin(step * 0.5),
      driftY + 0.0016 * bob * cos(step),
      0.678,
    ];
  }
  function schedule() {
    if (!active || !ready || raf || document.hidden || closing) return;
    raf = requestAnimationFrame(tick);
  }
  let lastDraw = 0;
  function tick(now) {
    raf = 0;
    if (!active || document.hidden || !ready) return;
    let dt = clamp(lastTick ? (now - lastTick) * 0.001 : 0.016, 0.001, 0.084);
    lastTick = now;
    clock = now * 0.001;
    if (queued) {
      const check = gl.clientWaitSync(queued, 0, 0);
      if (check === gl.TIMEOUT_EXPIRED) {
        lastTick -= dt * 1000;
        schedule();
        return;
      }
      gl.deleteSync(queued);
      queued = null;
    }
    let p;
    let detailMotion = wallStep(dt);
    if (mode === 'deck') {
      glideH = glide(orbit, glideH, dt);
      glideV = glide(tilt, glideV, dt);
      if (glideH !== orbit || glideV !== tilt) detailMotion = redraw = true;
    }
    if (mode === 'inspect') {
      handleX = glide(handX, handleX, dt);
      handleY = glide(handY, handleY, dt);
      if (handleX !== handX || handleY !== handY) detailMotion = redraw = true;
    } else handleX = handleY = 0;
    if (flight) {
      flight.time += dt;
      flight.progress = clamp(flight.time / flight.duration);
      p = flypose(flight);
      redraw = true;
      if (flight.progress >= 1) snap();
    } else if (mode === 'walk') p = guidedWalk(dt);
    else if (mode === 'deck') {
      if (Math.abs(elevation - desired) > 0.00001) {
        elevation = clamp(elevation + ((desired > 0.5 ? 1 : -1) * dt) / 0.75);
        redraw = true;
      }
      p = listenPose();
      if (swipe && swipe.moved > 0.005) redraw = true;
    } else {
      if (turn) {
        flip += dt / (pending.length ? 0.245 : 0.424);
        if (flip >= 1) {
          turn = flip = 0;
          if (pending.length) flipBy(pending.shift());
        }
        redraw = true;
      }
      if (goal !== grab) {
        grab = clamp(grab + ((goal > grab ? 1 : -1) * dt) / (goal > grab ? 1.13 : 0.62));
        redraw = true;
      }
      p = mix3(focusPose(), liftPose(), 0.39 * fade(grab, 0.05, 0.519) + 0.61 * ease(grab, 0.261, 0.913));
      if (mode === 'inspect') {
        p[3] += handleX;
        p[4] += handleY;
      }
      if (mode === 'transfer') {
        const before = transfer;
        transfer = clamp(transfer + dt / 1.49);
        grab = max(grab, fade(transfer, 0, 0.235));
        redraw = true;
        if (before < 0.5 && transfer >= 0.5) {
          // One half-resolution snapshot. Reuse the floor reflection target
          // while the camera looks down at the platter.
          const src = fast ? swift : resolve || viewport;
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fbo);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, reflex.fbo);
          gl.blitFramebuffer(0,0,src.w,src.h,0,0,reflex.w,reflex.h,gl.COLOR_BUFFER_BIT,gl.LINEAR);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }
        if (atPlatter()) {
          elevation = .58 * (1 - ease(transfer, .57, 1));
          p = listenPose();
        } else if (sourcePose) p = sourcePose.slice();
        if (transfer >= 1) arrive();
      }
    }
    p = tween(p, dt);
    const moving = !!(
      detailMotion ||
      transition ||
      flight ||
      destination ||
      turn ||
      grab !== goal ||
      motion > 0.002 ||
      turnRate ||
      marquee ||
      taps.size ||
      keys.size ||
      mode === 'transfer' ||
      (mode === 'deck' && Math.abs(elevation - desired) > 0.001)
    );
    if (software) {
      if (moving) {
        fast = true;
        after = now + 150;
      } else if (fast && now >= after) {
        fast = false;
        redraw = true;
      }
    }
    const spin = recordInView() && (mode === 'walk' ? liveSpin : spinning) && !reduced;
    if (spin) rotation = (rotation + (TAU * dt) / 1.8) % TAU;
    if (redraw || (spin && now - lastDraw > (software ? 72 : 13))) {
      lastDraw = now;
      if (redraw) {
        redraw = false;
        render(p);
        if (mode === 'walk') look.track?.(pointAt(0.5, 0.5));
      } else present();
      if (gl.fenceSync) {
        queued = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
      }
    }
    if (moving || spin || fast || motion > 0.002 || queued) schedule();
    else lastTick = 0;
  }

  function dispose() {
    if (!active) return;
    active = false;
    cancelAnimationFrame(raf);
    clear();
    sizing?.disconnect();
    if (queued) gl.deleteSync(queued);
    for (const b of [viewport, resolve, reflex, swift]) b?.dispose();
    for (const q of cache.values()) releaseSlot(q);
    for (const x of new Set([...Object.values(tex), disc, onPlayer])) if (x) gl.deleteTexture(x);
    for (const item of [stage, post]) if (item) gl.deleteProgram(item.p);
    cache.clear();
    clearFaces();
    files.clear();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  signal.addEventListener('abort', dispose, { once: true });
  display.addEventListener(
    'webglcontextlost',
    () => {
      if (active) notice('Graphics were interrupted. Return to List and reopen 3D.');
    },
    { signal },
  );
  document.addEventListener(
    'visibilitychange',
    () => {
      clear();
      lastTick = 0;
      if (!document.hidden) invalidate();
    },
    { signal },
  );
  try {
    stage = pipeline(roomShaders[0], roomShaders[1]);
    post = pipeline(flat, roomShaders[2]);
    roomVAO = await geoLoader();
    for (const name of ['press', 'plates', 'walnut', 'smoke', 'stone', 'sky', 'label']) {
      const img = await bitmap(name);
      tex[name] = imageTexture(img, ['walnut', 'smoke', 'stone'].includes(name), name === 'press' ? 8 : 4);
      img.close();
    }
    gl.useProgram(stage.p);
    const u = stage.u;
    gl.uniform4fv(u.colors, new Float32Array(config.palette.flat()));
    gl.uniform4fv(u.rects, new Float32Array(config.rects.flat()));
    ['press', 'plates', 'walnut', 'smoke', 'stone'].forEach((name, idx) => {
      gl.uniform1i(u[name], idx);
      bindTexture(idx, tex[name]);
    });
    gl.uniform1i(u.glaze, 5);
    gl.uniform1i(u.artwork, 7);
    gl.uniform1i(u.paperTag, 10);
    gl.uniform1i(u.discLabel, 11);
    gl.useProgram(post.p);
    gl.uniform1i(post.u.frame, 8);
    gl.uniform1i(post.u.sky, 6);
    gl.uniform1i(post.u.record, 11);
    gl.uniform1i(post.u.prior, 5);
    quadVAO = gl.createVertexArray();
    vinylVAO = sleeveMesh();
    fit();
    sizing = new ResizeObserver(fit);
    sizing.observe(display);
    sleeveAssets();
    curate();
    render(initial());
    if (gl.getError() !== gl.NO_ERROR) throw Error('This device could not draw the full record room.');
    ready = true;
    status();
    return {
      state,
      hit,
      aim,
      use,
      back,
      reset,
      flipBy,
      selectBin,
      angleChange,
      clear,
      key,
      startDrag,
      turnBy,
      drag,
      release,
      nextBin,
      walkBins,
      light,
      look,
      walkAway,
      changeBook,
      describeBin,
      nearby,
      gallery,
      atWall: () => mode === 'walk' && py < 2 && cos(yaw) < -0.76,
      wallInfo: () => [wallPage + 1, Math.max(1, Math.ceil(wallPool.length / 27))],
      setRecord(j) {
        if (book.get(j)) {
          idx = oldIdx = j;
          bindBin(binFor(j));
          known.set(bin, j);
          status();
        }
      },
      deck: goDeck,
      updatePlayer,
      zoom(dir) {
        if (mode === 'deck') {
          desired = 0;
          zoom = clamp(zoom + dir * 0.047, 0.29, 0.68);
          blend(0.246);
          invalidate();
        }
      },
      select(j) {
        return selectBin(binFor(j), j);
      },
      setPlaying(on, follow = false) {
        if (spinning !== on || external !== follow) {
          external = follow;
          spinning = on;
          invalidate();
        }
      },
      turntable: toDeck,
      step(forward) {
        if (mode !== 'walk') return flipBy(forward);
        const k = forward > 0 ? 'w' : 's';
        taps.set(k, 0.29);
        invalidate();
      },
      refresh() {
        if (ready && active) {
          curate();
          sleeveAssets();
          invalidate();
        }
      },
      resize: fit,
      dispose,
    };
  } catch (e) {
    dispose();
    throw e;
  }
}
