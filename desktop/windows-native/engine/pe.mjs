// What the native engine reads from a Windows program file without running it: the architecture it
// is built for, the DLLs it imports (also delay-loaded ones), whether it is a .NET assembly and which
// UI assemblies it references, whether its manifest asks for administrator rights, and the names of
// its RCDATA resources (Delphi programs carry DVCLAL and PACKAGEINFO). Pure: `read(offset, length)`
// returns the file's bytes there (fewer at the end of the file), so the tests need no real files.

export const MACHINES = { 0x8664: 'x64', 0x14c: 'x86', 0xaa64: 'arm64', 0x1c4: 'arm' };
// .NET UI assemblies worth knowing about, as they appear in an assembly's metadata.
const REFERENCES = ['PresentationFramework', 'PresentationCore', 'System.Windows.Forms', 'Microsoft.UI.Xaml', 'Microsoft.WinUI', 'Microsoft.WindowsAppSDK', 'WinRT.Runtime', 'Avalonia', 'Microsoft.Maui'];
const MAX_REGION = 8 << 20; // the most read for one table, metadata blob or manifest

export async function readPe(read) {
  const dos = await read(0, 64);
  if (dos.length < 64 || dos.readUInt16LE(0) !== 0x5a4d) throw new Error('Not a Windows program.');
  const at = dos.readUInt32LE(0x3c);
  const head = await read(at, 24);
  if (head.length < 24 || head.readUInt32LE(0) !== 0x4550) throw new Error('Not a Windows program.');
  const machine = head.readUInt16LE(4), count = head.readUInt16LE(6), optionalSize = head.readUInt16LE(20), characteristics = head.readUInt16LE(22);
  const optional = await read(at + 24, optionalSize);
  if (optional.length < optionalSize || optionalSize < 96) throw new Error('This program’s header is damaged.');
  const plus = optional.readUInt16LE(0) === 0x20b;
  const imageBase = plus ? Number(optional.readBigUInt64LE(24)) : optional.readUInt32LE(28);
  const directories = plus ? 112 : 96, entries = Math.min(optional.readUInt32LE(directories - 4), Math.floor((optionalSize - directories) / 8));
  const directory = i => i < entries ? { rva: optional.readUInt32LE(directories + i * 8), size: optional.readUInt32LE(directories + i * 8 + 4) } : { rva: 0, size: 0 };
  const table = await read(at + 24 + optionalSize, count * 40);
  const sections = [];
  for (let i = 0; i < count && (i + 1) * 40 <= table.length; i++) {
    const s = i * 40;
    sections.push({ va: table.readUInt32LE(s + 12), size: Math.max(table.readUInt32LE(s + 8), table.readUInt32LE(s + 16)), raw: table.readUInt32LE(s + 20), rawSize: table.readUInt32LE(s + 16) });
  }
  const offset = rva => { const s = sections.find(x => rva >= x.va && rva < x.va + x.size); return s && rva - s.va < s.rawSize ? s.raw + rva - s.va : null; };
  const bytes = async (rva, length) => { const o = offset(rva); return o == null ? Buffer.alloc(0) : read(o, Math.min(length, MAX_REGION)); };
  const string = async rva => { const b = await bytes(rva, 260); const end = b.indexOf(0); return (end < 0 ? b : b.subarray(0, end)).toString('latin1'); };

  // Import and delay-import descriptors: the DLL name is at +12 (20-byte entries) and +4 (32-byte
  // entries; an old-style one holds a virtual address instead of an RVA).
  async function names(dir, size, nameAt, delay) {
    if (!dir.rva) return [];
    const block = await bytes(dir.rva, Math.min(dir.size || size * 256, size * 1024));
    const out = [];
    for (let p = 0; p + size <= block.length && out.length < 512; p += size) {
      if (block.subarray(p, p + size).every(b => b === 0)) break;
      let rva = block.readUInt32LE(p + nameAt);
      if (delay && !(block.readUInt32LE(p) & 1) && rva >= imageBase) rva -= imageBase;
      const name = rva ? await string(rva) : '';
      if (/^[\w.+-]{1,120}$/.test(name)) out.push(name);
    }
    return out;
  }
  const imports = await names(directory(1), 20, 12, false);
  const delayImports = await names(directory(13), 32, 4, true);

  // .NET: the CLR header's metadata blob holds the referenced assembly names as plain strings. An
  // IL-only program that neither requires nor prefers 32 bits (AnyCPU) carries an x86 header but
  // runs as the system's own architecture.
  const clr = directory(14);
  const references = [];
  let anyCpu = false;
  if (clr.rva) {
    const header = await bytes(clr.rva, 72);
    if (header.length >= 20) { const flags = header.readUInt32LE(16); anyCpu = machine === 0x14c && !!(flags & 1) && !(flags & 0x20002); }
    if (header.length >= 16) {
      const metadata = await bytes(header.readUInt32LE(8), header.readUInt32LE(12));
      for (const name of REFERENCES) if (metadata.includes(Buffer.from(name + '\0', 'latin1'))) references.push(name);
    }
  }

  // Resources: the manifest's requestedExecutionLevel and the RCDATA names.
  let level = null;
  const rcdata = [];
  const resources = directory(2);
  if (resources.rva) {
    const tree = await bytes(resources.rva, Math.min(resources.size || MAX_REGION, MAX_REGION));
    const list = o => {
      if (o + 16 > tree.length) return [];
      const n = Math.min(tree.readUInt16LE(o + 12) + tree.readUInt16LE(o + 14), 4096), out = [];
      for (let i = 0; i < n && o + 16 + i * 8 + 8 <= tree.length; i++) {
        const e = o + 16 + i * 8, id = tree.readUInt32LE(e), to = tree.readUInt32LE(e + 4);
        let name = null;
        if (id & 0x80000000) { const s = id & 0x7fffffff; if (s + 2 <= tree.length) name = tree.subarray(s + 2, Math.min(tree.length, s + 2 + tree.readUInt16LE(s) * 2)).toString('utf16le'); }
        out.push({ id: id & 0x80000000 ? null : id, name, dir: !!(to & 0x80000000), to: to & 0x7fffffff });
      }
      return out;
    };
    const leaf = e => { while (e?.dir) e = list(e.to)[0]; return e && e.to + 8 <= tree.length ? { rva: tree.readUInt32LE(e.to), size: tree.readUInt32LE(e.to + 4) } : null; };
    for (const type of list(0)) {
      if (type.id === 10 && type.dir) for (const item of list(type.to)) if (item.name) rcdata.push(item.name);
      if (type.id === 24 && type.dir && level == null) {
        const data = leaf(list(type.to)[0]);
        if (data && data.size <= 65536) {
          const m = /requestedExecutionLevel[^>]*?\blevel\s*=\s*["']([A-Za-z]+)["']/.exec((await bytes(data.rva, data.size)).toString('utf8'));
          if (m) level = m[1];
        }
      }
    }
  }

  return { machine, arch: MACHINES[machine] || null, dll: !!(characteristics & 0x2000), imports, delayImports, clr: !!clr.rva, anyCpu, references, level, rcdata };
}

// readPe over a file handle (node:fs/promises' FileHandle shape).
export const fileReader = handle => async (offset, length) => {
  const buffer = Buffer.alloc(Math.max(0, length));
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
  return buffer.subarray(0, bytesRead);
};
