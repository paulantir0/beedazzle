// Demonstrates reconstruction: replace sidebar navigation with a generated top rail,
// preserving the original app's buttons, event handlers, editor and messages.
export function reconstructionPreset(target) {
  if (!target.endsWith(':demo')) throw new Error('For a live account, ask your agent to inspect and reconstruct its current navigation.');
  const notion = target.startsWith('notion:');
  return {
    name: 'Reconstructed navigation', description: 'A top navigation rail built from the existing app, with the original content intact.',
    css: `#bd-reconstructed-nav { position:fixed;top:0;left:0;right:0;height:58px;display:flex;align-items:center;gap:8px;padding:0 24px;z-index:99999;background:${notion ? '#f8f5eb' : '#1c2226'};border-bottom:1px solid ${notion ? '#e1dccd' : '#394348'};font:13px -apple-system,sans-serif;overflow:auto } #bd-reconstructed-nav strong {margin-right:20px;white-space:nowrap;color:${notion ? '#5b573f' : '#c7d6cc'}} #bd-reconstructed-nav button {border:0;border-radius:20px;padding:8px 14px;background:${notion ? '#ece5cf' : '#35463f'};color:${notion ? '#3d402b' : '#dfede2'};cursor:pointer;white-space:nowrap} ${notion ? '.notion{grid-template-columns:1fr!important;padding-top:58px}.notion [data-bd-sidebar]{display:none!important}.document{max-width:820px!important}' : '.discord{grid-template-columns:1fr!important;padding-top:58px}.discord .servers,.discord [data-bd-sidebar]{display:none!important}.discord .chat{height:calc(100vh - 58px)!important}'}`,
    js: `const selector = ${JSON.stringify(notion ? '[data-page]' : '[data-channel]')};
const attr = ${JSON.stringify(notion ? 'data-page' : 'data-channel')};
const bar = document.createElement('nav'); bar.id = 'bd-reconstructed-nav'; bar.setAttribute('aria-label','Reconstructed navigation');
let signature = '';
const sync = () => {
  if (!bar.isConnected) document.body.append(bar);
  const original = [...document.querySelectorAll(selector)];
  const next = original.map(b => b.getAttribute(attr) + ':' + b.textContent).join('|');
  if (next === signature) return;
  signature = next;
  const title = document.createElement('strong'); title.textContent = ${JSON.stringify(notion ? 'Your workspace' : 'Your conversations')};
  const buttons = original.map(source => {
    const button = document.createElement('button'); button.textContent = source.textContent.trim();
    const id = source.getAttribute(attr);
    button.addEventListener('click', () => [...document.querySelectorAll(selector)].find(b => b.getAttribute(attr) === id)?.click());
    return button;
  });
  bar.replaceChildren(title, ...buttons);
};
const observer = new MutationObserver(sync);
onCleanup(() => { observer.disconnect(); bar.remove(); });
sync(); observer.observe(document.body, {childList:true,subtree:true});`,
  };
}
