/* The selected bee-cat artwork floats on native image elements; no WebGL is required.
   The float is CSS animations (styles/beedazzle.css: bee-x, bee-y, bee-r), so the compositor runs it
   and nothing here runs per frame: script only places a bee on load, resize, scroll, drag and keys.
   The bees keep off the text: on a wide window they live in the empty margins beside the content
   (sized to fit); where there are no margins they wait at the top of the page and fade out once it
   scrolls. A bee someone dragged stays where they put it. */
export function mountBees(layer, imageUrl, initiallyPaused = false) {
  const events = new AbortController();
  const listen = (target, event, handler, options = {}) => target.addEventListener(event, handler, { ...options, signal: events.signal });
  let paused = initiallyPaused, raf = 0, topOnly = false;
  let width = innerWidth, height = innerHeight, activeDrag = null, disposed = false;
  const bees = [{ id: 0, tilt: -6 }, { id: 1, tilt: 7 }, { id: 2, tilt: -3 }];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function bounds(bee, x, y) {
    const edge = bee.size * .6;
    const ex = Math.min(edge, width / 2), ey = Math.min(edge, height / 2);
    return [clamp(x, ex, width - ex), clamp(y, ey, height - ey)];
  }
  function draw(bee) {
    const { button, size } = bee;
    button.classList.toggle('is-placed', !!bee.placed);
    button.style.width = `${size}px`;
    button.style.height = `${size}px`;
    button.style.transform = `translate3d(${bee.x - size / 2}px,${bee.y - size / 2}px,0)`;
    // Where it was dropped it only bobs a little; at home it drifts wider.
    const [fx, fy] = bee.placed ? [3, 4] : bee.drift;
    button.style.setProperty('--fx', `${fx}px`);
    button.style.setProperty('--fy', `${fy}px`);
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
    bee.button.style.zIndex = '';
    if (bee.button.hasPointerCapture(id)) bee.button.releasePointerCapture(id);
  }
  function resetBee(bee) {
    if (activeDrag?.bee === bee) endDrag();
    bee.placed = false;
    positionBees();
  }

  bees.forEach(bee => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bee-grab';
    button.setAttribute('aria-label', `Bee-cat ${bee.id + 1}. Drag to move, or use arrow keys. Press Home to reset.`);
    button.title = 'Grab me and move me';
    // Each bee drifts at its own pace and starts at its own point in the cycle.
    button.style.setProperty('--tilt', `${bee.tilt}deg`);
    button.style.setProperty('--tx', `${7 + bee.id * 1.3}s`);
    button.style.setProperty('--ty', `${5 + bee.id * .8}s`);
    button.style.setProperty('--d', `${-bee.id * 2.1}s`);
    const float = document.createElement('span');
    float.className = 'bee-float';
    const image = document.createElement('img');
    image.className = 'bee-cat';
    image.alt = '';
    image.draggable = false;
    image.decoding = 'async';
    image.fetchPriority = 'low';
    image.width = 1254;
    image.height = 1254;
    listen(image, 'error', () => {
      bee.failed = true;
      bee.visible = false;
      button.hidden = true;
      if (activeDrag?.bee === bee) endDrag();
    });
    image.src = imageUrl;
    const hint = document.createElement('span');
    hint.className = 'bee-grab-hint';
    hint.setAttribute('aria-hidden', 'true');
    hint.textContent = 'Drag me';
    float.appendChild(image);
    button.appendChild(float);
    button.appendChild(hint);
    bee.button = button;
    bee.image = image;
    layer.appendChild(button);

    listen(button, 'pointerdown', event => {
      if (event.button !== 0 || activeDrag) return;
      event.preventDefault();
      event.stopPropagation();
      activeDrag = { bee, id: event.pointerId, offsetX: bee.x - event.clientX, offsetY: bee.y - event.clientY, startX: bee.x, startY: bee.y };
      place(bee, bee.x, bee.y);
      button.setPointerCapture(event.pointerId);
      button.classList.add('is-dragging');
      button.style.zIndex = '2';
    });
    listen(button, 'pointermove', event => {
      if (activeDrag?.bee !== bee || event.pointerId !== activeDrag.id) return;
      event.preventDefault();
      place(bee, event.clientX + activeDrag.offsetX, event.clientY + activeDrag.offsetY);
    });
    const release = event => {
      if (activeDrag?.bee !== bee || event.pointerId !== activeDrag.id) return;
      place(bee, bee.x, bee.y);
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
      if (!bee.visible) { if (activeDrag?.bee === bee) endDrag(); continue; }
      const [hx, hy, size, fx, fy] = homes[bee.id];
      bee.size = size;
      bee.drift = [fx, fy];
      if (activeDrag?.bee === bee) [bee.x, bee.y] = bounds(bee, bee.x, bee.y);
      else if (bee.placed) [bee.x, bee.y] = bounds(bee, bee.u * width, bee.v * height);
      else [bee.x, bee.y] = bounds(bee, hx, hy);
      draw(bee);
    }
  }
  function scrolled() {
    layer.classList.toggle('bees-away', topOnly && (window.scrollY || 0) > 60);
  }
  function setPaused(value) {
    paused = !!value;
    layer.classList.toggle('bees-paused', paused);
  }
  listen(window, 'resize', () => { if (!disposed && !raf) raf = requestAnimationFrame(() => { positionBees(); scrolled(); }); });
  listen(window, 'scroll', scrolled, { passive: true });
  setPaused(paused);
  positionBees();
  scrolled();
  return {
    get paused() { return paused; },
    set paused(value) { setPaused(value); },
    reset() { endDrag(); for (const bee of bees) bee.placed = false; positionBees(); },
    get positions() { return bees.map(bee => ({ x: bee.x, y: bee.y, placed: !!bee.placed, visible: bee.visible })); },
    dispose() {
      disposed = true;
      events.abort();
      cancelAnimationFrame(raf);
      raf = 0;
      endDrag();
      layer.classList.remove('bees-paused', 'bees-away');
      for (const bee of bees) bee.button.remove();
    },
  };
}
