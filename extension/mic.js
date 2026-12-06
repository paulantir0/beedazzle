// Chrome can't ask for the microphone from the side panel, so the panel opens this tab once. When the
// extension has the permission, the panel sees it change and starts dictating; this tab closes itself.
const say = (text) => { document.getElementById('say').textContent = text; };
const allow = document.getElementById('allow');
async function ask() {
  allow.hidden = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    say('Done. Back to the panel.');
    const tab = await chrome.tabs.getCurrent();
    setTimeout(() => (tab ? chrome.tabs.remove(tab.id) : window.close()), 700);
  } catch (e) {
    const state = (await navigator.permissions.query({ name: 'microphone' }).catch(() => null))?.state;
    if (state === 'denied') {
      say('The microphone is blocked for BeeDazzle. Allow it in Chrome’s settings, then try again.');
      allow.textContent = 'Open settings';
      allow.onclick = () => chrome.tabs.create({ url: `chrome://settings/content/siteDetails?site=${encodeURIComponent(location.origin)}` });
    } else {
      say(e?.name === 'NotFoundError' ? 'No microphone found.' : 'Chrome didn’t get the microphone.');
      allow.textContent = 'Try again';
      allow.onclick = ask;
    }
    allow.hidden = false;
  }
}
ask();
