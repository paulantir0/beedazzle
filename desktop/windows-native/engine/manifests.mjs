// What an app's own description files say, without running it: a packaged app's AppxManifest.xml
// (its package name, architecture, framework packages and whether the app is a UWP app or a desktop
// program in a package) and a .NET app's <name>.runtimeconfig.json or <name>.exe.config (which .NET
// runs it). Pure: the caller reads the files (inspect.mjs).

const decode = s => s.replace(/&quot;/g, '"').replace(/&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// Every start tag called `tag` (any namespace prefix): its attributes by local name.
function tags(xml, tag) {
  const out = [];
  for (const m of xml.matchAll(new RegExp(`<(?:[\\w.-]+:)?${tag}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'g'))) {
    const attributes = {};
    for (const a of m[1].matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attributes[a[1].replace(/^[\w.-]+:/, '')] = decode(a[2] ?? a[3]);
    out.push(attributes);
  }
  return out;
}

// { name, arch, dependencies, uwp } for the application whose Executable is `executable` (relative
// to the package folder; the first application with a program otherwise), or null.
export function packageOf(xml, executable = '') {
  const text = String(xml || '').replace(/^\uFEFF/, '').replace(/<!--[\s\S]*?-->/g, '');
  const identity = tags(text, 'Identity')[0];
  if (!identity?.Name) return null;
  const want = String(executable).replace(/\//g, '\\').replace(/^\.\\/, '').toLowerCase();
  const apps = tags(text, 'Application').filter(a => a.Executable);
  const app = apps.find(a => a.Executable.replace(/\//g, '\\').toLowerCase() === want) || apps[0] || {};
  // A UWP app names a class as its entry point; a desktop program in a package says
  // Windows.FullTrustApplication, or packagedClassicApp / win32App as its runtime behaviour.
  const behaviour = app.RuntimeBehavior || '';
  const uwp = behaviour ? behaviour === 'windowsApp' : !!app.EntryPoint && app.EntryPoint !== 'Windows.FullTrustApplication';
  const arch = /^(x64|x86|arm64)$/i.test(identity.ProcessorArchitecture || '') ? identity.ProcessorArchitecture.toLowerCase() : null;
  return { name: identity.Name, arch, dependencies: tags(text, 'PackageDependency').map(d => d.Name).filter(Boolean), uwp };
}

// Which .NET runs a program: 'core' (.NET Core / .NET 5+), 'framework' (.NET Framework 4),
// 'framework2' (.NET Framework 2.0–3.5) or null (not .NET, or nothing says). `runtimeconfig` and
// `config` are the texts of <name>.runtimeconfig.json and <name>.exe.config (null: no such file);
// `clr` and `imports` are pe.mjs's for the program itself.
export function dotnetOf({ runtimeconfig = null, config = null, clr = false, imports = [] } = {}) {
  if (runtimeconfig != null) {
    let options = null;
    try { options = JSON.parse(String(runtimeconfig).replace(/^\uFEFF/, '')).runtimeOptions; } catch {}
    const frameworks = options && typeof options === 'object' ? [options.framework, ...[options.frameworks, options.includedFrameworks].flatMap(f => Array.isArray(f) ? f : [])] : [];
    if (frameworks.some(f => /^Microsoft\.(NETCore|WindowsDesktop|AspNetCore)\.App$/i.test(f?.name || ''))) return 'core';
  }
  if (config != null) {
    const versions = [...String(config).replace(/<!--[\s\S]*?-->/g, '').matchAll(/<supportedRuntime\b[^>]*\bversion\s*=\s*["']v(\d+)/gi)].map(m => Number(m[1]));
    if (versions.includes(4)) return 'framework';
    if (versions.includes(2)) return 'framework2';
  }
  // A managed .exe starts through mscoree.dll, which only .NET Framework does (.NET Core and later
  // start from a native launcher beside <name>.dll).
  if (clr && imports.some(n => /^mscoree\.dll$/i.test(n))) return 'framework';
  return null;
}
