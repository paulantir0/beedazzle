const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const string = { type: 'string' }, version = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
const tool = (name, description, props = {}, required = []) => ({ name, description, inputSchema: object({ app: string, ...props }, ['app', ...required]) });
export const MAPPING_TOOLS = [
  { ...tool('discover_app', 'Detect this enabled app’s runtime, version and available shared engines. Start here before generating mappings. No app-specific adapter is required for supported engines.'), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  tool('get_mapping', 'Read this app’s saved agent-generated control mapping, version and validation status. Preserve existing bindings when extending it.'),
  tool('save_mapping', 'Save a JSON mapping after read-only validation of every binding. mapping is a JSON string: {schema:1,bindings:[{key,engine:"accessibility"|"dom",scope?:"window"|"menu",operation:"read"|"press"|"set_value"|"click"|"type",locator:{identifier?,role?,title?,description?,ancestor?:{identifier?,role?,title?,description?}} OR {selector},action?:"AXPress"}]}. Use stable identifiers/semantic selectors found by inspection. Each must uniquely resolve. Never save temporary element IDs or guessed coordinates. Pass current version from get_mapping.', { version, mapping: string }, ['version', 'mapping']),
  tool('verify_mapping', 'Read-only revalidation of saved bindings against the current app version. Detect missing, ambiguous, protected or unsupported controls without performing actions.'),
  tool('read_mapping', 'Resolve a saved read binding against the current UI and return its value. Stops on app updates or ambiguous/missing controls.', { key: string }, ['key']),
  tool('run_mapping', 'Resolve and perform one saved control binding on the selected app. Real app/account actions require the user’s request. Stops on app updates, ambiguous matches or missing controls; never guesses a replacement.', { key: string, value: string }, ['key']),
  tool('undo_mapping', 'Restore the previous saved mapping. Restored mappings require verify_mapping before actions can run.'),
];
export const MAPPING_INSTRUCTIONS = 'For unfamiliar apps: discover_app, inspect the available DOM/accessibility engine, get_mapping, generate stable named bindings and save_mapping using the current version. Validation must pass before saying the mapping works. Prefer exact identifiers or semantic selectors; never use ephemeral AX IDs, coordinates or positional guesses. Reuse existing bindings; repair failed mappings only after fresh inspection and read-only verify_mapping. An app version change pauses mapped controls until verification succeeds. Persistent companion panels can call await BeeDazzle.read(key) and, from a real user click, await BeeDazzle.run(key,value). These resolve controls again each time and survive app restarts. Mapping verification never performs actions. Missing functionality remains a reported limit, not a successful reconstruction.';

function keys(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k))) throw new Error('Invalid mapping fields.');
}
function axLocator(locator, ancestor = false) {
  keys(locator, ancestor ? ['identifier', 'role', 'title', 'description'] : ['identifier', 'role', 'title', 'description', 'ancestor']);
  for (const [key, value] of Object.entries(locator)) {
    if (key === 'ancestor') axLocator(value, true);
    else if (typeof value !== 'string' || !value.trim() || value.length > 240) throw new Error('Use short, exact accessibility attributes.');
  }
  if (!['identifier', 'title', 'description'].some(k => locator[k])) throw new Error('An accessibility locator needs an identifier, title or description.');
}
export function parseMapping(json) {
  if (typeof json !== 'string' || json.length > 60000) throw new Error('Mapping JSON is too large.');
  const doc = JSON.parse(json); keys(doc, ['schema', 'bindings']);
  if (doc.schema !== 1 || !Array.isArray(doc.bindings) || !doc.bindings.length || doc.bindings.length > 40) throw new Error('Use schema 1 and 1–40 bindings.');
  const names = new Set();
  for (const binding of doc.bindings) {
    keys(binding, ['key', 'engine', 'operation', 'locator', 'action', 'scope']);
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(binding.key) || names.has(binding.key)) throw new Error('Each binding needs a unique lowercase key.');
    names.add(binding.key);
    if (binding.engine === 'accessibility') {
      if (binding.scope && !['window', 'menu'].includes(binding.scope)) throw new Error('Accessibility scope must be window or menu.');
      axLocator(binding.locator);
      if (!['read', 'press', 'set_value'].includes(binding.operation)) throw new Error('Unsupported accessibility operation.');
      if (binding.operation === 'press' && (typeof binding.action !== 'string' || !/^AX[A-Za-z]{1,60}$/.test(binding.action))) throw new Error('Use an action returned by inspect_app, such as AXPress.');
    } else if (binding.engine === 'dom') {
      if (binding.scope) throw new Error('DOM mappings use the selected renderer window.');
      keys(binding.locator, ['selector']);
      if (typeof binding.locator.selector !== 'string' || !binding.locator.selector.trim() || binding.locator.selector.length > 1500) throw new Error('Provide a DOM selector.');
      if (!['read', 'click', 'type'].includes(binding.operation)) throw new Error('Unsupported DOM operation.');
    } else throw new Error('Choose the accessibility or dom engine.');
    if (binding.operation !== 'press' && 'action' in binding) throw new Error('Only press bindings specify an accessibility action.');
  }
  return doc;
}
function attributesMatch(row, locator) { return Object.entries(locator).filter(([k]) => k !== 'ancestor').every(([k, v]) => row[k] === v); }
export function resolveAccessibility(snapshot, binding) {
  if (!Array.isArray(snapshot.elements)) throw new Error('The app did not return an accessibility tree.');
  // A partial tree cannot prove that a selector is globally unique.
  if (snapshot.truncated) throw new Error('Accessibility inspection was truncated. Narrow the app UI and inspect again before mapping.');
  const byID = new Map(snapshot.elements.map(e => [e.id, e]));
  const found = snapshot.elements.filter(row => {
    if (row.protected || !attributesMatch(row, binding.locator)) return false;
    if (!binding.locator.ancestor) return true;
    let parent = byID.get(row.parent), hops = 0;
    while (parent && hops++ < 12) { if (attributesMatch(parent, binding.locator.ancestor)) return true; parent = byID.get(parent.parent); }
    return false;
  });
  if (found.length !== 1) throw new Error(`${binding.key}: expected one accessible control, found ${found.length}. Inspect and repair this mapping.`);
  const row = found[0];
  if (row.enabled === false) throw new Error(`${binding.key}: this control is disabled.`);
  if (binding.operation === 'press' && !row.actions?.includes(binding.action)) throw new Error(`${binding.key}: the action is no longer supported.`);
  if (binding.operation === 'set_value' && !row.editable) throw new Error(`${binding.key}: this value is not editable.`);
  return row;
}

export class AppMappings {
  constructor({ state, persist, discover, probe, execute, assertApp }) {
    Object.assign(this, { state, persist, discover, probe, execute, assertApp }); state.mappings ||= {}; state.mappingHistory ||= {}; this.tail = Promise.resolve();
  }
  serial(fn) { const p = this.tail.then(fn); this.tail = p.catch(() => {}); return p; }
  get(app) { this.assertApp(app); return this.state.mappings[app] || { version: 0, mapping: null, fingerprint: null, validation: null }; }
  async check(app, mapping) {
    const before = await this.discover(app), results = [], cache = new Map();
    for (const binding of mapping.bindings) {
      try { await this.probe(app, binding, cache); results.push({ key: binding.key, ok: true }); }
      catch (e) { results.push({ key: binding.key, ok: false, error: e.message }); }
    }
    const after = await this.discover(app);
    if (before.fingerprint !== after.fingerprint || before.pid !== after.pid) throw new Error('The app changed during validation. Inspect and retry.');
    return { ok: results.every(x => x.ok), fingerprint: after.fingerprint, checkedAt: Date.now(), results };
  }
  async store(app, value, history = this.state.mappingHistory[app] || []) {
    const previous = this.state.mappings[app], previousHistory = this.state.mappingHistory[app];
    this.state.mappings[app] = value; this.state.mappingHistory[app] = history;
    try { await this.persist(); }
    catch (e) { if (previous) this.state.mappings[app] = previous; else delete this.state.mappings[app]; if (previousHistory) this.state.mappingHistory[app] = previousHistory; else delete this.state.mappingHistory[app]; throw e; }
  }
  invoke(name, input) { return this.serial(async () => {
    const { app } = input; this.assertApp(app);
    if (name === 'discover_app') return { content: JSON.stringify(await this.discover(app)) };
    const current = this.get(app);
    if (name === 'get_mapping') return { content: JSON.stringify(current) };
    if (name === 'save_mapping') {
      if (input.version !== current.version) throw new Error('Mapping changed. Read get_mapping and preserve the latest bindings.');
      const mapping = parseMapping(input.mapping), validation = await this.check(app, mapping);
      if (!validation.ok) return { isError: true, content: JSON.stringify(validation) };
      await this.store(app, { version: current.version + 1, mapping, fingerprint: validation.fingerprint, validation }, [...(this.state.mappingHistory[app] || []), current].slice(-20));
      return { content: JSON.stringify(this.get(app)) };
    }
    if (name === 'undo_mapping') {
      const history = this.state.mappingHistory[app] || [];
      if (!history.length) throw new Error('No mapping change to undo.');
      await this.store(app, { ...history.at(-1), version: current.version + 1, validation: null }, history.slice(0, -1));
      return { content: 'Restored mapping. Run verify_mapping before using its controls.' };
    }
    if (!current.mapping) throw new Error('Inspect this app and save a mapping first.');
    if (name === 'verify_mapping') {
      const validation = await this.check(app, current.mapping);
      await this.store(app, { ...current, fingerprint: validation.fingerprint, validation });
      return { isError: !validation.ok, content: JSON.stringify(validation) };
    }
    if (!['read_mapping', 'run_mapping'].includes(name)) throw new Error('Unknown mapping operation.');
    if (!current.validation?.ok) throw new Error('Run verify_mapping before using this mapping.');
    const binding = current.mapping.bindings.find(b => b.key === input.key);
    if (!binding) throw new Error('Unknown mapping key.');
    if (name === 'read_mapping' && binding.operation !== 'read') throw new Error('read_mapping cannot perform an action.');
    const before = await this.discover(app);
    if (before.fingerprint !== current.fingerprint) throw new Error('This app updated or its engine changed. Run verify_mapping before using its controls.');
    const resolved = await this.probe(app, binding);
    const after = await this.discover(app);
    if (after.fingerprint !== before.fingerprint || after.pid !== before.pid) throw new Error('The app restarted during control resolution. Retry after inspection.');
    if (['set_value', 'type'].includes(binding.operation) && (typeof input.value !== 'string' || input.value.length > 10000)) throw new Error('Provide text up to 10,000 characters.');
    if (binding.operation === 'read') return { content: JSON.stringify(resolved) };
    return this.execute(app, binding, resolved, input.value);
  }); }
}
