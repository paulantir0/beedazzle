// The side bee's tab (bee.html, sidebee-electron.mjs). It runs no page script: this passes a click on to
// BeeDazzle and shows whether the box is open (an X) and for which app.
const { ipcRenderer } = require('electron');

let state = { open: false, name: '' };
function paint() {
  const root = document.documentElement, button = document.getElementById('bee');
  root.classList.toggle('open', state.open);
  root.classList.toggle('solid', location.search.includes('solid'));
  if (!button) return;
  const text = state.open ? 'Close the change box' : state.name ? `Change ${state.name} with BeeDazzle` : 'Change an app with BeeDazzle';
  button.title = text; button.setAttribute('aria-label', `BeeDazzle: ${text.toLowerCase()}`);
}
ipcRenderer.on('bee:state', (event, next) => { state = { open: !!next?.open, name: String(next?.name || '') }; paint(); });
window.addEventListener('DOMContentLoaded', () => {
  paint();
  document.getElementById('bee').addEventListener('click', () => ipcRenderer.send('bee:toggle'));
});
