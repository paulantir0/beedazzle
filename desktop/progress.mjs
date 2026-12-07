const labels = {
  list_attachments: 'Checking attached files', read_attachment: 'Reading your attachment',
  save_image_background: 'Applying your image', save_mod: 'Saving your change',
  get_page: 'Inspecting the app', query_page: 'Checking the page', run_js: 'Inspecting or updating the app',
  screenshot_app: 'Checking the appearance', screenshot: 'Checking the appearance', list_mods: 'Reading saved changes',
  find: 'Looking for something on the page', act: 'Trying the page', reload_tab: 'Reloading the page',
  navigate: 'Opening another page', console_log: 'Checking the page for errors', network_log: 'Checking the page’s requests',
  discover_app: 'Checking the app connection', save_mapping: 'Connecting app controls',
  save_surface: 'Saving the reconstructed interface', inspect_surface: 'Checking the reconstructed interface',
};
// Each tool call in plain words for the trace people can open in the app window: what the agent did,
// and what it passed (code, a selector or a name) to look at if they want. Nothing here is sent anywhere.
const DETAIL = 2000, STEPS = 60;
const clip = (v, n) => { const t = typeof v === 'string' ? v.trim() : ''; return t.length > n ? t.slice(0, n) + '\n…' : t; };
const code = (...parts) => parts.filter(p => typeof p === 'string' && p.trim()).map(p => clip(p, DETAIL)).join('\n\n');
const steps = {
  get_page: a => ({ what: a.selector ? 'Read part of the app’s layout' : 'Read the app’s layout', detail: code(a.selector) }),
  query_page: a => ({ what: 'Looked for parts of the screen', detail: code(a.selector) }),
  run_js: a => ({ what: 'Ran code in the app to check or try something', detail: code(a.code) }),
  screenshot_app: () => ({ what: 'Took a screenshot to check how it looks' }),
  screenshot: () => ({ what: 'Took a screenshot to check how it looks' }),
  find: a => ({ what: `Looked for “${clip(a.text, 80)}” on the page` }),
  act: a => ({ what: 'Clicked or typed on the page to try something', detail: Array.isArray(a.steps) ? clip(a.steps.map(s => [s?.action, s?.selector, s?.key].filter(Boolean).join(' ')).join('\n'), DETAIL) : '' }),
  reload_tab: () => ({ what: 'Reloaded the page' }),
  navigate: a => ({ what: 'Opened another page of the site', detail: code(a.url) }),
  console_log: () => ({ what: 'Checked the page’s console for errors' }),
  network_log: () => ({ what: 'Checked the page’s network requests' }),
  list_mods: () => ({ what: 'Checked your saved changes' }),
  save_mod: a => ({ what: `Saved the change “${clip(a.name, 80) || 'Untitled'}”`, detail: code(a.css, a.js) }),
  toggle_mod: a => ({ what: a.enabled ? 'Turned a saved change on' : 'Turned a saved change off' }),
  delete_mod: () => ({ what: 'Removed a saved change' }),
  save_image_background: a => ({ what: `Set your image as the background (“${clip(a.name, 80) || 'Background'}”)`, detail: code(a.css) }),
  discover_app: () => ({ what: 'Checked BeeDazzle’s connection to the app' }),
  list_apps: () => ({ what: 'Checked which apps it can change' }),
  list_attachments: () => ({ what: 'Looked at the files you attached' }),
  read_attachment: () => ({ what: 'Opened a file you attached' }),
  save_mapping: () => ({ what: 'Saved how the app’s controls work' }),
  save_surface: () => ({ what: 'Rebuilt part of the app’s screen' }),
  inspect_surface: () => ({ what: 'Checked the rebuilt part of the screen' }),
};
const problem = value => {
  const c = value?.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x?.text).filter(Boolean).join(' ') : '';
  return clip(text, 400) || 'It reported a problem.';
};
export class RunProgress {
  constructor({ target, now = Date.now, notify = () => {} }) {
    Object.assign(this, { target, now, notify }); this.started = now(); this.lastActivity = this.started;
    this.phase = 'Preparing your request'; this.lastStep = ''; this.active = new Map(); this.calls = 0; this.trace = [];
  }
  stage(phase) { this.phase = phase; this.lastActivity = this.now(); this.notify(); }
  async tool(name, work, args = {}) {
    const id = ++this.calls, label = labels[name] || 'Using an app tool', started = this.now();
    let step;
    try { step = (steps[name] || (() => ({ what: `Used “${String(name).replace(/_/g, ' ')}”` })))(args && typeof args === 'object' ? args : {}); }
    catch { step = { what: label }; }
    step = { id, what: step.what, ...(step.detail ? { detail: step.detail } : {}), ok: null, ms: 0 };
    this.trace.push(step); if (this.trace.length > STEPS) this.trace.shift();
    this.active.set(id, label); this.lastActivity = started; this.notify();
    let failed = false;
    try { const value = await work(); failed = !!value?.isError; if (failed) step.error = problem(value); return value; }
    catch (e) { failed = true; step.error = clip(e?.message, 400) || 'It stopped with an error.'; throw e; }
    finally {
      step.ok = !failed; step.ms = Math.max(0, this.now() - started);
      this.active.delete(id); this.lastActivity = this.now();
      this.lastStep = `${label}: ${failed ? 'reported a problem' : 'finished'}`;
      this.phase = failed ? 'Agent is handling a tool error' : ['save_mod', 'save_image_background', 'save_surface'].includes(name) ? 'Change saved; agent is checking the result' : 'Waiting for the agent’s next step';
      this.notify();
    }
  }
  steps() { return this.trace.map(s => ({ ...s })); }
  snapshot() {
    const seconds = Math.max(0, Math.floor((this.now() - this.started) / 1000));
    const elapsed = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
    const idle = Math.max(0, Math.floor((this.now() - this.lastActivity) / 1000));
    const phase = this.active.values().next().value || this.phase;
    return { target: this.target, text: `${phase} · ${elapsed}`, detail: !this.active.size && idle >= 30 ? `No new app activity for ${idle}s. You can keep waiting or press Stop.` : this.lastStep, calls: this.calls, elapsed_seconds: seconds, steps: this.steps() };
  }
}
