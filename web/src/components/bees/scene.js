/* The selected bee-cat artwork floats on native image elements; no WebGL is required.
   The float is three Web Animations per bee (side to side, up and down, a little rock), so the
   compositor runs it and nothing here runs per frame while the bees are at rest: script places a bee
   on load, resize, drag and keys, and animates only a bee that was thrown, until it settles. (Not CSS
   animations: while anything listens for animationiteration, as React does at its root, Chrome wakes
   the main thread about ten times a second for each CSS animation.)
   The bees keep off the text: on a wide window they live in the empty margins beside the content
   (sized to fit); where there are no margins they wait at the top of the page and fade out once it
   scrolls. A bee someone dragged or threw stays where it lands.
   They rest (the float stops, so nothing at all runs for them) while the hero is off screen, while
   they are faded out and while the tab is in the background. Where the page is comes from
   IntersectionObservers, not a scroll listener. */

// Throwing: speeds in px/s. A bee slows by DRAG per second plus a steady BRAKE, keeps BOUNCE of its
// speed off a wall, squashes against it and wobbles back upright.
const DRAG = 1, BRAKE = 90, BOUNCE = .8, MIN_THROW = 150, MAX_THROW = 4000, REST = 20;
const SPIN = .35, KICK = .06, MAX_SPIN = 1200, UPRIGHT = 70, WOBBLE = 6, SQUASH = .24;
// The artwork's visible half-width, as a share of the bee's box (bee-cat.png has a little clear margin).
const ART = .46;

export function mountBees(layer, imageUrl, initiallyPaused = false, hero = null) {
  const events = new AbortController();
  const listen = (target, event, handler, options = {}) => target.addEventListener(event, handler, { ...options, signal: events.signal });
  let paused = initiallyPaused, raf = 0, flyRaf = 0, lastFrame = 0, topOnly = false;
  // scrolled: the page is more than 60px down. heroOff: the hero (if given) is out of view.
  let scrolled = false, heroOff = false, resting = false, watch = null, mark = null;
  // Reduced motion: the float holds still, as it did under the page's reduced-motion CSS.
  const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = innerWidth, height = innerHeight, activeDrag = null, disposed = false;
  const bees = [{ id: 0, tilt: -6 }, { id: 1, tilt: 7 }, { id: 2, tilt: -3 }];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  // How close a bee's centre may come to each window edge: its artwork touches the edge there.
  function edges(bee) {
    const edge = bee.size * ART;
    return [Math.min(edge, width / 2), Math.min(edge, height / 2)];
  }
  function bounds(bee, x, y) {
    const [ex, ey] = edges(bee);
    return [clamp(x, ex, width - ex), clamp(y, ey, height - ey)];
  }
  function draw(bee) {
    const { button, size, flight } = bee;
    button.classList.toggle('is-placed', !!bee.placed);
    button.style.width = `${size}px`;
    button.style.height = `${size}px`;
    let x = bee.x - size / 2, y = bee.y - size / 2, shape = '';
    if (flight) {
      // Flattened against the wall it hit, with that side still touching it.
      const s = flight.squash * SQUASH, [ex, ey] = edges(bee);
      const [sx, sy] = flight.axis === 'x' ? [1 - s, 1 + s * .6] : flight.axis === 'y' ? [1 + s * .6, 1 - s] : [1, 1];
      if (flight.axis === 'x') x += flight.side * ex * s;
      if (flight.axis === 'y') y += flight.side * ey * s;
      shape = ` scale(${sx.toFixed(3)},${sy.toFixed(3)}) rotate(${flight.angle.toFixed(2)}deg)`;
    }
    button.style.transform = `translate3d(${x}px,${y}px,0)${shape}`;
    floatWidth(bee);
  }
  // Where it was dropped it only bobs a little; at home it drifts wider.
  function floatWidth(bee) {
    const [fx, fy] = bee.placed ? [3, 4] : bee.drift || [0, 0];
    if (bee.fx === fx && bee.fy === fy) return;
    bee.fx = fx;
    bee.fy = fy;
    if (!bee.floats) return;
    bee.floats[0].effect.setKeyframes(sway('translate', `${-fx}px 0`, `${fx}px 0`));
    bee.floats[1].effect.setKeyframes(sway('translate', `0 ${-fy}px`, `0 ${fy}px`));
  }
  const sway = (property, from, to) => [{ [property]: from, easing: 'ease-in-out' }, { [property]: to }];
  // Floating only while it can be seen and nobody asked for stillness. Each bee keeps its own pace and
  // its own point in the cycle. A still bee holds the pose it had when it stopped, or, from the start,
  // its first one (a little off centre and tilted, as the paused CSS float used to leave it).
  function updateFloat() {
    const still = paused || resting || calm();
    for (const bee of bees) {
      if (!bee.floats && typeof bee.image.animate === 'function') {
        const timing = seconds => ({ duration: seconds * 1000, delay: -bee.id * 2100, iterations: Infinity, direction: 'alternate' });
        const [fx, fy] = [bee.fx ?? 0, bee.fy ?? 0];
        bee.floats = [
          bee.float.animate(sway('translate', `${-fx}px 0`, `${fx}px 0`), timing(7 + bee.id * 1.3)),
          bee.image.animate(sway('translate', `0 ${-fy}px`, `0 ${fy}px`), timing(5 + bee.id * .8)),
          bee.image.animate(sway('rotate', `${bee.tilt - 4}deg`, `${bee.tilt + 4}deg`), timing(3.7)),
        ];
      }
      for (const animation of bee.floats || []) {
        if (!still && bee.visible) animation.play();
        else animation.pause();
      }
    }
  }

  function place(bee, x, y) {
    [bee.x, bee.y] = bounds(bee, x, y);
    bee.u = bee.x / width;
    bee.v = bee.y / height;
    bee.placed = true;
    draw(bee);
  }
  function endDrag() {
    if (!activeDrag) return;
    const { bee, id } = activeDrag;
    activeDrag = null;
    bee.button.classList.remove('is-dragging');
    if (!bee.flight) bee.button.style.zIndex = '';
    if (bee.button.hasPointerCapture(id)) bee.button.releasePointerCapture(id);
  }
  function resetBee(bee) {
    if (activeDrag?.bee === bee) endDrag();
    ground(bee);
    bee.placed = false;
    positionBees();
  }

  // The pointer's speed over the last tenth of a second before release, or null if it had stopped.
  function throwVelocity(samples, at) {
    const last = samples[samples.length - 1];
    if (!last || at - last.t > 80) return null;
    let first = last;
    for (let i = samples.length - 2; i >= 0 && last.t - samples[i].t <= 100; i--) first = samples[i];
    const dt = (last.t - first.t) / 1000;
    if (dt < .008) return null;
    let vx = (last.x - first.x) / dt, vy = (last.y - first.y) / dt;
    const speed = Math.hypot(vx, vy);
    if (speed < MIN_THROW) return null;
    if (speed > MAX_THROW) { vx *= MAX_THROW / speed; vy *= MAX_THROW / speed; }
    return [vx, vy];
  }
  function launch(bee, vx, vy) {
    bee.flight = { vx, vy, angle: 0, spin: clamp(vx * .05, -MAX_SPIN, MAX_SPIN), squash: 0, axis: null, side: 0 };
    bee.button.classList.add('is-flying');
    bee.button.style.zIndex = '2';
    if (!flyRaf) {
      lastFrame = performance.now();
      flyRaf = requestAnimationFrame(fly);
    }
  }
  // Stops a thrown bee where it is. land() also keeps it there.
  function ground(bee) {
    if (!bee.flight) return;
    bee.flight = null;
    bee.button.classList.remove('is-flying');
    if (activeDrag?.bee !== bee) bee.button.style.zIndex = '';
  }
  function land(bee) {
    ground(bee);
    place(bee, bee.x, bee.y);
  }
  function hit(flight, axis, side, along) {
    const impact = Math.abs(axis === 'x' ? flight.vx : flight.vy);
    flight.squash = Math.max(flight.squash, Math.min(1, impact / 1400));
    flight.axis = axis;
    flight.side = side;
    // Scraping along the wall turns it, the way a ball rolls off a cushion; a hard knock rattles it too.
    const knock = (flight.spin < 0 ? -1 : 1) * impact * KICK;
    flight.spin = clamp(flight.spin + (axis === 'x' ? -side : side) * along * SPIN + knock, -MAX_SPIN, MAX_SPIN);
  }
  function step(bee, dt) {
    const flight = bee.flight;
    const speed = Math.hypot(flight.vx, flight.vy);
    const slowed = Math.max(0, speed * Math.exp(-DRAG * dt) - BRAKE * dt);
    const keep = speed ? slowed / speed : 0;
    flight.vx *= keep;
    flight.vy *= keep;
    let x = bee.x + flight.vx * dt, y = bee.y + flight.vy * dt;
    const [ex, ey] = edges(bee);
    if (x < ex || x > width - ex) {
      const side = x < ex ? -1 : 1, wall = side < 0 ? ex : width - ex;
      x = clamp(2 * wall - x, ex, width - ex);
      hit(flight, 'x', side, flight.vy);
      flight.vx = -flight.vx * BOUNCE;
    }
    if (y < ey || y > height - ey) {
      const side = y < ey ? -1 : 1, wall = side < 0 ? ey : height - ey;
      y = clamp(2 * wall - y, ey, height - ey);
      hit(flight, 'y', side, flight.vx);
      flight.vy = -flight.vy * BOUNCE;
    }
    bee.x = x;
    bee.y = y;
    flight.spin += (-UPRIGHT * flight.angle - WOBBLE * flight.spin) * dt;
    flight.angle += flight.spin * dt;
    flight.squash *= Math.exp(-9 * dt);
    if (slowed < REST && Math.abs(flight.angle) < .6 && Math.abs(flight.spin) < 8 && flight.squash < .02) land(bee);
    else draw(bee);
  }
  function fly(now) {
    flyRaf = 0;
    const dt = clamp((now - lastFrame) / 1000, 0, .034);
    lastFrame = now;
    for (const bee of bees) if (bee.flight) step(bee, dt);
    if (bees.some(bee => bee.flight)) flyRaf = requestAnimationFrame(fly);
  }

  bees.forEach(bee => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bee-grab';
    button.setAttribute('aria-label', `Bee-cat ${bee.id + 1}. Drag or throw to move, or use arrow keys. Press Home to reset.`);
    button.title = 'Grab me and throw me';
    button.style.setProperty('--tilt', `${bee.tilt}deg`);
    const float = document.createElement('span');
    float.className = 'bee-float';
    const image = document.createElement('img');
    image.className = 'bee-cat';
    image.alt = '';
    image.draggable = false;
    image.decoding = 'async';
    image.fetchPriority = 'low';
    image.width = 320;
    image.height = 320;
    listen(image, 'error', () => {
      bee.failed = true;
      bee.visible = false;
      button.hidden = true;
      if (activeDrag?.bee === bee) endDrag();
      ground(bee);
      updateFloat();
    });
    image.src = imageUrl;
    const hint = document.createElement('span');
    hint.className = 'bee-grab-hint';
    hint.setAttribute('aria-hidden', 'true');
    hint.textContent = 'Throw me';
    float.appendChild(image);
    button.appendChild(float);
    button.appendChild(hint);
    bee.button = button;
    bee.float = float;
    bee.image = image;
    layer.appendChild(button);

    const sample = event => ({ t: event.timeStamp ?? performance.now(), x: event.clientX + activeDrag.offsetX, y: event.clientY + activeDrag.offsetY });
    listen(button, 'pointerdown', event => {
      if (event.button !== 0 || activeDrag) return;
      event.preventDefault();
      event.stopPropagation();
      ground(bee); // Caught mid-air.
      activeDrag = { bee, id: event.pointerId, offsetX: bee.x - event.clientX, offsetY: bee.y - event.clientY, startX: bee.x, startY: bee.y, samples: [] };
      activeDrag.samples.push(sample(event));
      place(bee, bee.x, bee.y);
      button.setPointerCapture(event.pointerId);
      button.classList.add('is-dragging');
      button.style.zIndex = '2';
    });
    listen(button, 'pointermove', event => {
      if (activeDrag?.bee !== bee || event.pointerId !== activeDrag.id) return;
      event.preventDefault();
      const point = sample(event);
      activeDrag.samples.push(point);
      if (activeDrag.samples.length > 8) activeDrag.samples.shift();
      place(bee, point.x, point.y);
    });
    // Letting go while the pointer is still moving throws the bee; a cancelled gesture only drops it.
    const release = event => {
      if (activeDrag?.bee !== bee || event.pointerId !== activeDrag.id) return;
      const velocity = event.type === 'pointerup' && !paused ? throwVelocity(activeDrag.samples, event.timeStamp ?? performance.now()) : null;
      place(bee, bee.x, bee.y);
      if (velocity) launch(bee, ...velocity);
      endDrag();
    };
    listen(button, 'pointerup', release);
    listen(button, 'pointercancel', release);
    listen(button, 'lostpointercapture', release);
    listen(button, 'keydown', event => {
      const step = event.shiftKey ? 30 : 10;
      const vectors = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (vectors[event.key]) {
        event.preventDefault();
        ground(bee);
        const [dx, dy] = vectors[event.key];
        place(bee, bee.x + dx, bee.y + dy);
      }
      if (event.key === 'Home') { event.preventDefault(); resetBee(bee); }
      if (event.key === 'Escape' && activeDrag?.bee === bee) {
        event.preventDefault();
        place(bee, activeDrag.startX, activeDrag.startY);
        endDrag();
      }
    });
  });

  // The page's content column (.section-wrap in beedazzle.css), and the margins either side of it.
  function gutter() {
    const column = width >= 1000 ? Math.min(1140, width - 96) : width - (width >= 760 ? 56 : 40);
    return (width - column) / 2;
  }
  // Home spots and drift sizes, [x, y, size, driftX, driftY]: in the margins when they are wide
  // enough for a bee, otherwise two small bees beside the top of the hero.
  function positionBees() {
    raf = 0;
    width = innerWidth;
    height = innerHeight;
    const g = gutter();
    topOnly = g < 90;
    let homes;
    if (topOnly) {
      const size = width < 640 ? 64 : 84;
      homes = [
        [size * .5 + 12, 118, size, 8, 10],
        [width - size * .5 - 12, 118, size, 8, 10],
      ];
    } else {
      const size = Math.min(130, g * .72);
      const room = Math.max(4, (g - size) / 2 - 8);
      homes = [
        [g / 2, height * .30, size, Math.min(room, 30), 30],
        [width - g / 2, height * .22, size * .88, Math.min(room, 30), 25],
        [width - g / 2, height * .78, size * .7, Math.min(room, 25), 28],
      ];
    }
    for (const bee of bees) {
      bee.visible = !!homes[bee.id] && !bee.failed;
      bee.button.hidden = !bee.visible;
      if (!bee.visible) { if (activeDrag?.bee === bee) endDrag(); ground(bee); continue; }
      const [hx, hy, size, fx, fy] = homes[bee.id];
      bee.size = size;
      bee.drift = [fx, fy];
      if (activeDrag?.bee === bee || bee.flight) [bee.x, bee.y] = bounds(bee, bee.x, bee.y);
      else if (bee.placed) [bee.x, bee.y] = bounds(bee, bee.u * width, bee.v * height);
      else [bee.x, bee.y] = bounds(bee, hx, hy);
      draw(bee);
    }
  }
  function settle() {
    const away = topOnly && scrolled;
    layer.classList.toggle('bees-away', away);
    resting = away || heroOff || document.visibilityState === 'hidden';
    updateFloat();
  }
  function setPaused(value) {
    paused = !!value;
    layer.classList.toggle('bees-paused', paused);
    // Reduced motion: a bee in the air stops where it is.
    if (paused) for (const bee of bees) if (bee.flight) land(bee);
    updateFloat();
  }
  listen(window, 'resize', () => { if (!disposed && !raf) raf = requestAnimationFrame(() => { positionBees(); settle(); }); });
  listen(document, 'visibilitychange', settle);
  if (typeof IntersectionObserver === 'function' && layer.parentElement) {
    // A mark over the top 60px of the page: out of view once the page has scrolled past it.
    mark = document.createElement('div');
    mark.setAttribute('aria-hidden', 'true');
    mark.style.cssText = 'position:absolute;top:0;left:0;width:1px;height:61px;pointer-events:none;visibility:hidden';
    layer.parentElement.insertBefore(mark, layer);
    watch = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.target === mark) scrolled = !entry.isIntersecting;
        else heroOff = !entry.isIntersecting;
      }
      settle();
    });
    watch.observe(mark);
    if (hero) watch.observe(hero);
  } else {
    listen(window, 'scroll', () => { scrolled = (window.scrollY || 0) > 60; settle(); }, { passive: true });
  }
  positionBees();
  setPaused(paused);
  settle();
  return {
    get paused() { return paused; },
    set paused(value) { setPaused(value); },
    reset() { endDrag(); for (const bee of bees) { ground(bee); bee.placed = false; } positionBees(); },
    get positions() { return bees.map(bee => ({ x: bee.x, y: bee.y, placed: !!bee.placed, visible: bee.visible, flying: !!bee.flight })); },
    dispose() {
      disposed = true;
      events.abort();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(flyRaf);
      raf = flyRaf = 0;
      endDrag();
      for (const bee of bees) ground(bee);
      watch?.disconnect();
      mark?.remove();
      for (const bee of bees) for (const animation of bee.floats || []) animation.cancel();
      layer.classList.remove('bees-paused', 'bees-away');
      for (const bee of bees) bee.button.remove();
    },
  };
}
