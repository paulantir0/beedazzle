const labels = {
  list_attachments: 'Checking attached files', read_attachment: 'Reading your attachment',
  save_image_background: 'Applying your image', save_mod: 'Saving your change',
  get_page: 'Inspecting the app', query_page: 'Checking the page', run_js: 'Inspecting or updating the app',
  screenshot_app: 'Checking the appearance', list_mods: 'Reading saved changes',
  discover_app: 'Checking the app connection', save_mapping: 'Connecting app controls',
  save_surface: 'Saving the reconstructed interface', inspect_surface: 'Checking the reconstructed interface',
};
export class RunProgress {
  constructor({ target, now = Date.now, notify = () => {} }) {
    Object.assign(this, { target, now, notify }); this.started = now(); this.lastActivity = this.started;
    this.phase = 'Preparing your request'; this.lastStep = ''; this.active = new Map(); this.calls = 0;
  }
  stage(phase) { this.phase = phase; this.lastActivity = this.now(); this.notify(); }
  async tool(name, work) {
    const id = ++this.calls, label = labels[name] || 'Using an app tool';
    this.active.set(id, label); this.lastActivity = this.now(); this.notify();
    let failed = false;
    try { const value = await work(); failed = !!value?.isError; return value; }
    catch (e) { failed = true; throw e; }
    finally {
      this.active.delete(id); this.lastActivity = this.now();
      this.lastStep = `${label}: ${failed ? 'reported a problem' : 'finished'}`;
      this.phase = failed ? 'Agent is handling a tool error' : ['save_mod', 'save_image_background', 'save_surface'].includes(name) ? 'Change saved; agent is checking the result' : 'Waiting for the agent’s next step';
      this.notify();
    }
  }
  snapshot() {
    const seconds = Math.max(0, Math.floor((this.now() - this.started) / 1000));
    const elapsed = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
    const idle = Math.max(0, Math.floor((this.now() - this.lastActivity) / 1000));
    const phase = this.active.values().next().value || this.phase;
    return { target: this.target, text: `${phase} · ${elapsed}`, detail: !this.active.size && idle >= 30 ? `No new app activity for ${idle}s. You can keep waiting or press Stop.` : this.lastStep, calls: this.calls, elapsed_seconds: seconds };
  }
}
