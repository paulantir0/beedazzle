/* The selected bee-cat artwork floats on native image elements; no WebGL is required. */
export function mountBees(layer, imageUrl, initiallyPaused = false) {
  const events = new AbortController();
  const listen = (target, event, handler) => target.addEventListener(event, handler, { signal: events.signal });
  let paused = initiallyPaused, clock = 0, last = performance.now(), raf = 0;
  let width = innerWidth, height = innerHeight, activeDrag = null, disposed = false;
  const bees = [{ id: 0, tilt: -6 }, { id: 1, tilt: 7 }, { id: 2, tilt: -3 }];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function schedule() {
    if (!disposed && !document.hidden && !raf) raf = requestAnimationFrame(render);
  }
  function bounds(bee, x, y) {
    const edge = bee.size * .6;
    const ex = Math.min(edge, width / 2), ey = Math.min(edge, height / 2);
    return [clamp(x, ex, width - ex), clamp(y, ey, height - ey)];
  }
  function place(bee, x, y) {
    [bee.x, bee.y] = bounds(bee, x, y);
    bee.u = bee.x / width;
    bee.v = bee.y / height;
    bee.placed = true;
    bee.placedAt = clock;
    schedule();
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
    schedule();
  }

  bees.forEach(bee => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bee-grab';
    button.setAttribute('aria-label', `Bee-cat ${bee.id + 1}. Drag to move, or use arrow keys. Press Home to reset.`);
    button.title = 'Grab me and move me';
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
    button.appendChild(image);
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

  function positionBees() {
    const narrow = width < 640;
    const defaults = narrow ? [
      [width * .11 + Math.sin(clock * .42) * 15, 110 + Math.cos(clock * .53) * 13, 80],
      [width * .87 + Math.sin(clock * .32 + 2) * 13, 290 + Math.cos(clock * .47) * 18, 74],
    ] : [
      [width * .10 + Math.sin(clock * .40) * Math.min(35, width * .025), 225 + Math.cos(clock * .57) * 32, 135],
      [width * .88 + Math.sin(clock * .31 + 2) * 40, 185 + Math.cos(clock * .44 + 1) * 25, 118],
      [width * .91 + Math.sin(clock * .37 + 4) * 25, height * .80 + Math.cos(clock * .52 + 2) * 28, 92],
    ];
    for (const bee of bees) {
      bee.visible = !!defaults[bee.id] && !bee.failed;
      bee.button.hidden = !bee.visible;
      if (!bee.visible) { if (activeDrag?.bee === bee) endDrag(); continue; }
      const [dx, dy, size] = defaults[bee.id];
      bee.size = size;
      if (activeDrag?.bee === bee) [bee.x, bee.y] = bounds(bee, bee.x, bee.y);
      else if (bee.placed) {
        const t = clock - bee.placedAt;
        [bee.x, bee.y] = bounds(bee, bee.u * width + Math.sin(t * 1.1) * 3, bee.v * height + Math.sin(t * 1.6) * 4);
      } else [bee.x, bee.y] = bounds(bee, dx, dy);
      bee.button.style.width = `${size}px`;
      bee.button.style.height = `${size}px`;
      bee.button.style.transform = `translate3d(${bee.x - size / 2}px,${bee.y - size / 2}px,0)`;
      bee.image.style.transform = `rotate(${bee.tilt + Math.sin(clock * .85 + bee.id * 2) * 4}deg)`;
    }
  }
  function render(now) {
    raf = 0;
    const dt = Math.min((now - last) / 1000, .05);
    last = now;
    if (!paused) clock += dt;
    width = innerWidth;
    height = innerHeight;
    positionBees();
    if (!paused) schedule();
  }
  listen(window, 'resize', schedule);
  listen(document, 'visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; endDrag(); }
    else { last = performance.now(); schedule(); }
  });
  positionBees();
  schedule();
  return {
    get paused() { return paused; },
    set paused(value) { paused = !!value; last = performance.now(); schedule(); },
    reset() { endDrag(); for (const bee of bees) resetBee(bee); },
    get positions() { return bees.map(bee => ({ x: bee.x, y: bee.y, placed: !!bee.placed, visible: bee.visible })); },
    dispose() {
      disposed = true;
      events.abort();
      cancelAnimationFrame(raf);
      endDrag();
      for (const bee of bees) bee.button.remove();
    },
  };
}
