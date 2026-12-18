// What the agent is doing right now, for the status line (the Mac app and the Chrome panel show it).
const labels = {
  list_attachments: 'Checking attached files', read_attachment: 'Reading your attachment',
  save_image_background: 'Applying your image', save_mod: 'Saving your change',
  get_page: 'Inspecting the app', query_page: 'Checking the page', run_js: 'Inspecting or updating the app',
  screenshot_app: 'Checking the appearance', screenshot: 'Checking the appearance', list_mods: 'Reading saved changes',
  find: 'Looking for something on the page', act: 'Trying the page', reload_tab: 'Reloading the page',
  navigate: 'Opening another page', console_log: 'Checking the page for errors', network_log: 'Checking the page’s requests',
  discover_app: 'Checking the app connection', save_mapping: 'Connecting app controls',
  save_surface: 'Saving the rebuilt part of the app', inspect_surface: 'Checking the rebuilt part of the app',
  list_windows: 'Finding the app’s windows', focus_app: 'Bringing the app forward', inspect_app: 'Reading the app’s screen',
  perform_action: 'Using the app', set_value: 'Typing in the app', run_runtime_code: 'Running code inside the app',
  run_native_code: 'Running code inside the app', attach_runtime: 'Connecting inside the app', save_runtime_mod: 'Saving your change',
  save_panel: 'Saving the panel', undo: 'Undoing a change', restore_original: 'Restoring the original look',
};
// Each tool call in plain words for the trace people can open in the app window: what the agent did,
// in the app it did it to, and what it passed (code, a selector or a name) to look at if they want.
// A tool that runs code or input can carry the agent's own few words on what the call is for (its
// summary); without one the words come from what it was given. Nothing here is sent anywhere.
const DETAIL = 2000, STEPS = 60;
const clip = (v, n) => { const t = typeof v === 'string' ? v.trim() : ''; return t.length > n ? t.slice(0, n) + '\n…' : t; };
const code = (...parts) => parts.filter(p => typeof p === 'string' && p.trim()).map(p => clip(p, DETAIL)).join('\n\n');
const cap = t => t ? t[0].toUpperCase() + t.slice(1) : t;
const quote = (v, fallback) => `“${clip(v, 80).replace(/\s+/g, ' ') || fallback}”`;
// The place a step happened: the app by its name when BeeDazzle knows it, or the page in Chrome.
function placeOf(app, page) {
  if (page) return { in: 'on the page', it: 'the page', of: 'the page’s', screen: 'the page', inside: 'the page' };
  const name = typeof app === 'string' && app.trim() ? app.trim().slice(0, 60) : '';
  return name ? { in: `in ${name}`, it: name, of: `${name}’s`, screen: `${name}’s screen`, inside: name } : { in: 'in the app', it: 'the app', of: 'the app’s', screen: 'the app’s screen', inside: 'the app' };
}
// Input as a short sentence: “Clicked and typed in Discord”.
const VERBS = { click: 'clicked', type: 'typed', fill: 'filled in a field', press: 'pressed a key', select: 'picked an option', check: 'ticked a box', uncheck: 'unticked a box', scroll: 'scrolled', hover: 'pointed at something', wait_for: 'waited', wait: 'waited', focus: 'clicked into a field' };
const VERBS_NOW = { click: 'clicking', type: 'typing', fill: 'filling in a field', press: 'pressing a key', select: 'picking an option', check: 'ticking a box', uncheck: 'unticking a box', scroll: 'scrolling', hover: 'pointing at something', wait_for: 'waiting', wait: 'waiting', focus: 'clicking into a field' };
function inputSentence(actions, p, now = false) {
  const words = [...new Set(actions.map(a => (now ? VERBS_NOW : VERBS)[a] || (now ? 'using the controls' : 'used the controls')))];
  if (!words.length) return `${now ? 'Trying' : 'Tried'} something ${p.in}`;
  return cap(`${words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`} ${p.in}`);
}
// The same step while it runs: “Looked inside Discord” is “Looking inside Discord”. Only the first
// word changes; a step built from several verbs says its running form itself (now).
const NOW = { Looked: 'Looking', Read: 'Reading', Tried: 'Trying', Took: 'Taking', Found: 'Finding', Brought: 'Bringing', Checked: 'Checking', Saved: 'Saving', Ran: 'Running', Used: 'Using', Opened: 'Opening', Reloaded: 'Reloading', Pressed: 'Pressing', Set: 'Setting', Removed: 'Removing', Deleted: 'Deleting', Undid: 'Undoing', Restored: 'Restoring', Turned: 'Turning', Went: 'Going', Connected: 'Connecting', Disconnected: 'Disconnecting', Listed: 'Listing', Rebuilt: 'Rebuilding', Picked: 'Picking', Finished: 'Finishing', Measured: 'Measuring', Typed: 'Typing' };
const doing = what => { const i = what.indexOf(' '), first = i < 0 ? what : what.slice(0, i); return NOW[first] ? NOW[first] + (i < 0 ? '' : what.slice(i)) : what; };
// What a tool gave back, cut short, to look at under a finished step.
const resultOf = value => {
  const c = value && typeof value === 'object' ? value.content : '';
  return clip(typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => typeof x?.text === 'string' ? x.text : '').filter(Boolean).join('\n') : '', 600);
};
// Code without a summary: did it change something, try an interaction, or only look?
const WRITES = /\.style\.[\w$]+\s*=(?!=)|style\.(setProperty|cssText)|classList\.(add|remove|toggle|replace)\(|\.(setAttribute|removeAttribute|append|appendChild|prepend|insertBefore|insertAdjacent\w*|replaceWith|replaceChildren|remove)\(|\.(innerHTML|outerHTML|textContent|innerText|className|value|hidden|src)\s*=(?!=)|insertRule|adoptedStyleSheets|createElement\(\s*['"`]style/;
const TRIES = /\.(click|focus|submit|scrollIntoView|scrollTo|scrollBy)\(|dispatchEvent\(/;
const ranCode = (source, p) => {
  const c = typeof source === 'string' ? source : '';
  return WRITES.test(c) ? `Tried a change ${p.in}` : TRIES.test(c) ? `Tried something out ${p.in}` : p.inside === 'the page' ? 'Looked through the page' : `Looked inside ${p.inside}`;
};
const steps = {
  get_page: (a, p) => ({ what: a.selector ? `Read part of ${p.of} layout` : `Read ${p.of} layout`, detail: code(a.selector) }),
  query_page: (a, p) => ({ what: `Looked for things on ${p.screen}`, detail: code(a.selector) }),
  run_js: (a, p) => ({ what: ranCode(a.code, p), detail: code(a.code) }),
  screenshot_app: (a, p) => ({ what: `Took a screenshot of ${p.it}` }),
  screenshot: (a, p) => ({ what: `Took a screenshot of ${p.it}` }),
  find: (a, p) => ({ what: `Looked for ${quote(a.text, 'some text')} ${p.in}` }),
  act: (a, p) => Array.isArray(a.steps)
    ? { what: inputSentence(a.steps.map(s => s?.action), p), now: inputSentence(a.steps.map(s => s?.action), p, true), detail: clip(a.steps.map(s => [s?.action, s?.selector, s?.key].filter(Boolean).join(' ')).join('\n'), DETAIL) }
    : a.operation === 'press' && typeof a.key === 'string' && a.key.trim() ? { what: `Pressed ${clip(a.key, 30)} ${p.in}`, detail: code(a.selector) }
      : { what: inputSentence([a.operation], p), now: inputSentence([a.operation], p, true), detail: code(a.selector) },
  reload_tab: () => ({ what: 'Reloaded the page' }),
  navigate: a => ({ what: 'Opened another page of the site', detail: code(a.url) }),
  console_log: () => ({ what: 'Checked the page’s console for errors' }),
  network_log: () => ({ what: 'Checked the page’s network requests' }),
  list_windows: (a, p) => ({ what: `Found ${p.of} windows` }),
  focus_app: (a, p) => ({ what: `Brought ${p.it} to the front` }),
  list_mods: () => ({ what: 'Checked your saved changes' }),
  save_mod: a => ({ what: `Saved the change ${quote(a.name, 'Untitled')}`, detail: code(a.css, a.js) }),
  toggle_mod: a => ({ what: a.enabled ? 'Turned a saved change on' : 'Turned a saved change off' }),
  delete_mod: () => ({ what: 'Deleted a change' }),
  undo: () => ({ what: 'Undid the last saved change' }),
  restore_original: (a, p) => ({ what: `Restored ${p.of} original look` }),
  save_image_background: a => ({ what: `Set your image as the background (${quote(a.name, 'Background')})`, detail: code(a.css) }),
  discover_app: (a, p) => ({ what: `Checked BeeDazzle’s connection to ${p.it}` }),
  list_apps: () => ({ what: 'Checked which apps it can change' }),
  list_attachments: () => ({ what: 'Looked at the files you attached' }),
  read_attachment: () => ({ what: 'Opened a file you attached' }),
  // Controls BeeDazzle has mapped in an app (its buttons and fields, found again after updates).
  get_mapping: (a, p) => ({ what: `Read the saved map of ${p.of} controls` }),
  save_mapping: (a, p) => ({ what: `Saved a map of ${p.of} controls` }),
  verify_mapping: (a, p) => ({ what: `Checked that ${p.of} mapped controls still match` }),
  read_mapping: (a, p) => ({ what: `Read a value from ${p.it}`, detail: code(a.key) }),
  run_mapping: (a, p) => ({ what: `Used one of ${p.of} controls`, detail: code(a.key) }),
  undo_mapping: (a, p) => ({ what: `Went back to the previous map of ${p.of} controls` }),
  // Mac apps through Accessibility, and the panels and rebuilt regions BeeDazzle adds to them.
  inspect_app: (a, p) => ({ what: `Read what’s on ${p.screen}` }),
  perform_action: (a, p) => ({ what: `Used a control ${p.in}` }),
  set_value: (a, p) => ({ what: `Typed into a field ${p.in}` }),
  get_panel: (a, p) => ({ what: `Read ${p.of} custom panel` }),
  save_panel: (a, p) => ({ what: `Saved a custom panel for ${p.it}`, detail: code(a.html, a.css, a.js) }),
  inspect_panel: (a, p) => ({ what: `Checked ${p.of} custom panel` }),
  remove_panel: (a, p) => ({ what: `Removed ${p.of} custom panel` }),
  undo_panel: () => ({ what: 'Brought back the previous panel' }),
  save_surface: (a, p) => ({ what: `Rebuilt part of ${p.screen}` }),
  inspect_surface: (a, p) => ({ what: `Checked the rebuilt part of ${p.screen}` }),
  next_request: () => ({ what: 'Picked up your request' }),
  complete_request: () => ({ what: 'Finished your request' }),
  // Inside an app's own process: its Java runtime, or a native app through Frida.
  runtime_status: (a, p) => ({ what: `Checked whether BeeDazzle can work inside ${p.inside}` }),
  attach_runtime: (a, p) => ({ what: `Connected inside ${p.inside}` }),
  detach_runtime: (a, p) => ({ what: `Disconnected from inside ${p.inside}` }),
  list_runtime_classes: (a, p) => ({ what: `Looked through ${p.of} code`, detail: code(a.filter) }),
  inspect_runtime_class: (a, p) => ({ what: `Read one part of ${p.of} code`, detail: code(a.class_name) }),
  list_runtime_modules: (a, p) => ({ what: `Listed ${p.of} code libraries`, detail: code(a.filter) }),
  inspect_runtime_module: (a, p) => ({ what: `Read one of ${p.of} code libraries`, detail: code(a.module) }),
  run_runtime_code: (a, p) => ({ what: `Ran code inside ${p.inside}`, detail: code(a.code) }),
  run_native_code: (a, p) => ({ what: `Ran code inside ${p.inside}`, detail: code(a.code) }),
  save_runtime_mod: a => ({ what: `Saved the change ${quote(a.name, 'Untitled')}`, detail: code(a.code) }),
  remove_runtime_mod: a => ({ what: `Deleted the change ${quote(a.name, 'Untitled')}` }),
  undo_runtime_mod: () => ({ what: 'Undid the last saved change' }),
};
// The agent's own words for a step, kept to one short line.
const summaryOf = v => typeof v === 'string' ? cap(v.replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, 100)) : '';
const times = n => n === 2 ? 'twice' : `${n} times`;
const problem = value => {
  const c = value?.content;
  const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map(x => x?.text).filter(Boolean).join(' ') : '';
  return clip(text, 400) || 'It reported a problem.';
};
const kinds = new WeakMap(); // step -> { name, what, times }: what folding compares, kept out of the steps sent on
// A tool's arguments as the viewer shows them: everything but the code it already shows, and the summary.
const CODE_KEYS = new Set(['code', 'css', 'js', 'script', 'summary']);
const inputOf = a => {
  const rest = Object.fromEntries(Object.entries(a).filter(([k, v]) => !CODE_KEYS.has(k) && v !== undefined && v !== ''));
  if (!Object.keys(rest).length) return '';
  const text = JSON.stringify(rest, null, 2);
  return text.length > 1500 ? text.slice(0, 1500) + '\n…' : text;
};
// The picture a tool gave back (a screenshot), if any.
const imageOf = value => (Array.isArray(value?.content) ? value.content : []).find(c => c?.type === 'image' && typeof c.data === 'string' && /^image\/(png|jpeg|webp|gif)$/.test(c.mimeType || ''));
const SAVES = new Set(['save_mod', 'save_image_background', 'save_surface', 'save_runtime_mod']);
export class RunProgress {
  // app: the app's name when known ("Discord"); page: the run is about a page in Chrome. saveImage keeps a
  // screenshot the agent took (base64, mime) and answers its file name, which the step then carries.
  constructor({ target, app = '', page = false, now = Date.now, notify = () => {}, saveImage = null }) {
    Object.assign(this, { target, now, notify, saveImage }); this.place = placeOf(app, page); this.started = now(); this.lastActivity = this.started; this.spend = null;
    this.phase = 'Preparing your request'; this.lastStep = ''; this.active = new Map(); this.calls = 0; this.notes = 0; this.trace = [];
  }
  stage(phase) { this.phase = phase; this.lastActivity = this.now(); this.notify(); }
  // Tokens so far and, when known, what they would have cost at API prices: { tokens, usd? }.
  usage(u) {
    if (!u || !Number.isFinite(u.tokens)) return;
    this.spend = { tokens: Math.max(0, Math.round(u.tokens)), ...(Number.isFinite(u.usd) && u.usd >= 0 ? { usd: u.usd } : {}) };
    this.notify();
  }
  async tool(name, work, args = {}) {
    const id = ++this.calls, label = labels[name] || 'Working in the app', started = this.now();
    const a = args && typeof args === 'object' ? args : {};
    let step;
    try { step = (steps[name] || (() => ({ what: `Used one of BeeDazzle’s tools ${this.place.in}` })))(a, this.place); }
    catch { step = { what: label }; }
    const said = summaryOf(a.summary), done = said || step.what;
    const input = inputOf(a);
    step = { id, tool: name, what: said || step.now || doing(step.what), ...(step.detail ? { detail: step.detail } : {}), ...(input ? { input } : {}), ok: null, ms: 0, at: started };
    kinds.set(step, { name, what: done, times: 1 });
    this.trace.push(step); if (this.trace.length > STEPS) this.trace.shift();
    this.active.set(id, label); this.lastActivity = started; this.notify();
    let failed = false;
    try {
      const value = await work(); failed = !!value?.isError;
      if (failed) step.error = problem(value); else { const r = resultOf(value); if (r) step.result = r; }
      const shot = !failed && this.saveImage && imageOf(value);
      if (shot) {
        try {
          const file = await this.saveImage(shot.data, shot.mimeType);
          step.shots = [file];
          // The first look after a save is what the agent saw of it: the save step shows it too.
          const i = this.trace.indexOf(step), save = this.trace.slice(0, i).findLast(x => SAVES.has(kinds.get(x)?.name) || x.shots);
          if (save && SAVES.has(kinds.get(save)?.name) && !save.shots) save.shots = [file];
        } catch {}
      }
      return value;
    }
    catch (e) { failed = true; step.error = clip(e?.message, 400) || 'It stopped with an error.'; throw e; }
    finally {
      step.ok = !failed; step.ms = Math.max(0, this.now() - started); step.what = kinds.get(step).what;
      if (!failed) this.fold(step);
      this.active.delete(id); this.lastActivity = this.now();
      this.lastStep = `${label}: ${failed ? 'reported a problem' : 'finished'}`;
      this.phase = failed ? 'Agent is handling a tool error' : ['save_mod', 'save_image_background', 'save_surface'].includes(name) ? 'Change saved; agent is checking the result' : 'Waiting for the agent’s next step';
      this.notify();
    }
  }
  // The same step again right after it worked (code run three times to look around) folds into it:
  // “Looked inside Discord 3 times”, with each call's code in its details.
  fold(step) {
    const i = this.trace.indexOf(step), prev = this.trace[i - 1], a = kinds.get(prev), b = kinds.get(step);
    if (i < 1 || prev.ok !== true || prev.error || !a || !b || a.name !== b.name || a.what !== b.what) return;
    a.times++; prev.what = `${a.what} ${times(a.times)}`; prev.ms += step.ms;
    const detail = [prev.detail, step.detail].filter(Boolean).join('\n\n');
    if (detail) prev.detail = clip(detail, DETAIL * 2);
    if (step.result) prev.result = step.result; // the latest call's answer
    if (step.shots) prev.shots = [...(prev.shots || []), ...step.shots].slice(-12);
    this.trace.splice(i, 1);
  }
  // Something the agent said between steps, or a line of its thinking, as its CLI streams them.
  note(kind, text) {
    if (kind !== 'say' && kind !== 'think') return;
    const t = clip(String(text ?? '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\n{3,}/g, '\n\n'), 600);
    const last = this.trace.at(-1);
    if (!t || last?.note === kind && last.what === t) return;
    this.trace.push({ id: `n${++this.notes}`, what: t, note: kind, ok: true, ms: 0, at: this.now() });
    if (this.trace.length > STEPS) this.trace.shift();
    this.lastActivity = this.now(); this.notify();
  }
  // The agent's last words are its reply, shown in the chat: not again as a note above it.
  finish(reply) {
    const last = this.trace.at(-1), said = String(reply ?? '').replace(/\s+/g, ' ').trim();
    const head = last?.note === 'say' ? last.what.replace(/\n…$/, '').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (head && said.startsWith(head)) this.trace.pop();
  }
  steps() { return this.trace.map(s => ({ ...s })); }
  snapshot() {
    const seconds = Math.max(0, Math.floor((this.now() - this.started) / 1000));
    const elapsed = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
    const idle = Math.max(0, Math.floor((this.now() - this.lastActivity) / 1000));
    const phase = this.active.values().next().value || this.phase;
    return { target: this.target, text: `${phase} · ${elapsed}`, detail: !this.active.size && idle >= 30 ? `No new app activity for ${idle}s. You can keep waiting or press Stop.` : this.lastStep, calls: this.calls, elapsed_seconds: seconds, steps: this.steps(), ...(this.spend ? { usage: this.spend } : {}) };
  }
}
