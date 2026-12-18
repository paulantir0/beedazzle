// The floating bee (bee.html, sidebee-electron.mjs). It runs no page script: this passes a press, a drag
// and its release, the hide button and the right-click menu on to BeeDazzle, and shows whether the box is
// open (an X) and for which app. BeeDazzle moves the window itself as the bee is dragged.
const { ipcRenderer } = require('electron');

let state = { open: false, name: '' }, pressed = null;
function paint() {
  const root = document.documentElement, button = document.getElementById('bee');
  root.classList.toggle('open', state.open);
  root.classList.toggle('solid', location.search.includes('solid'));
  if (!button) return;
  const text = state.open ? 'Close the box' : state.name ? `Change ${state.name} with BeeDazzle` : 'Change the app you were using with BeeDazzle';
  button.title = `${text}. Drag to move the bee.`; button.setAttribute('aria-label', `BeeDazzle: ${text.toLowerCase()}`);
}
ipcRenderer.on('bee:state', (event, next) => { state = { open: !!next?.open, name: String(next?.name || '') }; paint(); });
window.addEventListener('DOMContentLoaded', () => {
  paint();
  const bee = document.getElementById('bee'), root = document.documentElement;
  // Where the pointer is on the screen, and where in the bee it is (BeeDazzle keeps that spot under it as it drags).
  const at = e => ({ x: e.screenX, y: e.screenY, ox: e.clientX, oy: e.clientY });
  bee.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    try { bee.setPointerCapture(e.pointerId); } catch {}
    pressed = { id: e.pointerId, x: e.screenX, y: e.screenY };
    ipcRenderer.send('bee:press', at(e));
  });
  bee.addEventListener('pointermove', e => {
    if (!pressed || e.pointerId !== pressed.id) return;
    if (Math.hypot(e.screenX - pressed.x, e.screenY - pressed.y) >= 4) root.classList.add('dragging');
    ipcRenderer.send('bee:drag', at(e));
  });
  const release = e => {
    if (!pressed || e.pointerId !== pressed.id) return;
    pressed = null; root.classList.remove('dragging');
    ipcRenderer.send('bee:release', at(e));
  };
  bee.addEventListener('pointerup', release);
  bee.addEventListener('pointercancel', release);
  document.getElementById('hide').addEventListener('click', () => ipcRenderer.send('bee:hide'));
  window.addEventListener('contextmenu', e => { e.preventDefault(); pressed = null; root.classList.remove('dragging'); ipcRenderer.send('bee:menu'); });
});
