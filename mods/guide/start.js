// Local setup only. The guide never edits an installation or a launcher profile.
const find = (id) => document.getElementById(id);
const pages = ['browser', 'game', 'market'];
const nav = document.querySelector('nav');
function show() {
  const id = pages.includes(location.hash.slice(1)) ? location.hash.slice(1) : pages[0];
  for (const tab of pages) {
    find(tab).hidden = tab !== id;
    const link = nav.querySelector('a[href="#' + tab + '"]');
    if (tab === id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
nav.addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  history.pushState(null, '', a.hash);
  show();
});
addEventListener('popstate', show);
addEventListener('hashchange', show);
show();
// Run the exact packaged theme and its cleanup on this local page.
// The guide contains no account links or follow targets.
const preview = find('garden-preview');
preview.addEventListener('click', () => {
  if (preview.disabled) return;
  preview.disabled = true;
  const enable = preview.getAttribute('aria-pressed') !== 'true';
  const script = document.createElement('script');
  script.src = enable ? './Browser/changes/orbit.js' : './Browser/changes/orbit-off.js';
  const done = () => {
    const applied = document.documentElement.hasAttribute('data-bd-orbit');
    preview.setAttribute('aria-pressed', String(applied));
    preview.textContent = applied ? 'Garden on' : 'Try Garden';
    preview.disabled = false;
    script.remove();
  };
  script.onload = done;
  script.onerror = () => {
    done();
    preview.textContent = 'Extract the kit first';
  };
  document.head.append(script);
});
const button = find('like');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
button.addEventListener('click', () => {
  if (motion.matches) {
    find('demo-note').textContent = 'Effects paused for reduced motion';
    return;
  }
  const hint = find('demo-note');
  hint.textContent = 'Try the Like effect here';
  hint.getAnimations().forEach((a) => a.cancel());
  hint.animate([{ opacity: 1 }, { opacity: 0, offset: 0.09 }, { opacity: 0, offset: 0.82 }, { opacity: 1 }], {
    duration: 1040,
  });
  button
    .querySelector('svg')
    .animate([{ transform: 'scale(.72)' }, { transform: 'scale(1.25)', offset: 0.4 }, { transform: 'scale(1)' }], {
      duration: 310,
      easing: 'ease-out',
    });
});
const arg = find('flag'),
  copy = find('copy'),
  note = find('notice');
const jar = new URL('./Minecraft/BeeDazzle-26.1.2.jar', location.href);
function option(url) {
  if (url.protocol !== 'file:' || url.hostname) return '';
  let path = decodeURIComponent(url.pathname);
  if (/^\/[a-z]:\//i.test(path)) path = path.slice(1).replaceAll('/', '\\');
  if (/["\r\n=\0]/.test(path)) return '';
  const value = '-javaagent:' + path;
  return /\s/.test(value) ? '"' + value + '"' : value;
}
arg.value = option(jar);
if (!arg.value) {
  copy.disabled = true;
  note.textContent = 'Extract the kit to a local folder with a simple name and open Start here.html from that folder.';
}
arg.addEventListener('click', () => arg.select());
copy.addEventListener('click', async () => {
  arg.select();
  try {
    await navigator.clipboard.writeText(arg.value);
    note.textContent = 'Copied. Append this at the end of JVM arguments after one space.';
  } catch {
    note.textContent = 'The option is selected. Use your usual Copy shortcut.';
  }
});

// The builder adds a call only when the optional local review folder was supplied.
function showListings(items, hasChecks) {
  for (const { key, name, label } of items) {
    const a = document.createElement('a'),
      picture = document.createElement('img'),
      sub = document.createElement('small');
    a.href = './Listing images/' + key + '.jpg';
    picture.src = a.href;
    picture.width = 1280;
    picture.height = 800;
    picture.alt = '';
    picture.loading = 'lazy';
    sub.textContent = label;
    a.append(picture, name, sub);
    document.querySelector('.gallery').append(a);
  }
  find('samples').hidden = false;
  find('evidence').hidden = !hasChecks;
}
