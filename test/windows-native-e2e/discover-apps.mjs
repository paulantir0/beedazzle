// Read-only discovery of the apps on a real PC (real-apps.test.mjs runs it at a person's level, on the
// bundled BeeDazzle.exe as Node): BeeDazzle's own app list (the Windows adapter's listApps, which
// says engine, or framework and architecture, or why it refuses) and, for apps that are not running,
// what discover_app reports (adapter.metadata: kits, elevation). Nothing is enabled, attached to or
// started, and running apps are classified from their program files only. Writes names and those
// facts; no paths, window titles or contents.
//   BEEDAZZLE_DATA_DIR=<temp> BeeDazzle.exe discover-apps.mjs <BeeDazzle folder> <out.json>
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [app, out] = process.argv.slice(2);
if (!app || !out || !process.env.BEEDAZZLE_DATA_DIR) {
  console.error('Usage: BEEDAZZLE_DATA_DIR=<temp folder> discover-apps.mjs <BeeDazzle folder> <out.json>');
  process.exit(2);
}
const { createAdapter } = await import(pathToFileURL(path.join(app, 'desktop', 'host', 'windows.mjs')).href);
const adapter = createAdapter({ env: process.env });
const exists = (file) => fs.access(file).then(() => true, () => false);

const rows = [];
for (const a of await adapter.listApps({ refresh: true })) {
  const row = { name: a.name, id: a.id, running: !!a.running, engine: a.engine || null };
  if (!a.engine) {
    if (a.native?.refused) row.refused = a.native.refused;
    else if (a.native) Object.assign(row, { framework: a.native.framework, arch: a.native.arch });
    else row.native = 'not described';
    if (!a.running && a.native && !a.native.refused) {
      try {
        const m = await adapter.metadata(a.id);
        Object.assign(row, { kits: m.kits || [], elevated: !!m.elevated, ...(m.native?.refusal ? { refused: m.native.refusal.message } : {}) });
        // .NET Framework apps have no <name>.runtimeconfig.json beside the program; .NET 5 and later do.
        if (['winforms', 'wpf'].includes(m.framework) && m.executable) row.dotnet = await exists(m.executable.replace(/\.exe$/i, '.runtimeconfig.json')) ? '.NET 5+' : '.NET Framework';
      } catch (e) { row.error = String(e.message).slice(0, 200); }
    }
  }
  rows.push(row);
}
await fs.writeFile(out, JSON.stringify(rows, null, 2));
console.log(`${rows.length} apps`);
