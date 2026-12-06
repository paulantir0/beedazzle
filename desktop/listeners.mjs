import fs from 'node:fs/promises';

// Before BeeDazzle talks to an app's renderer port it checks that the port really belongs to
// the app it launched and listens on loopback only. macOS asks lsof (cdp.mjs); Linux reads the
// kernel's socket tables, which every distribution has (lsof often isn't installed); Windows
// lives in listeners-windows.mjs.

const LISTEN = '0A';

// /proc/net/tcp writes each 32-bit word of an address in host (little-endian) byte order.
function word(hex) { return [hex.slice(6, 8), hex.slice(4, 6), hex.slice(2, 4), hex.slice(0, 2)].map(b => parseInt(b, 16)); }
export function decodeAddress(hex) {
  if (/^[0-9A-F]{8}$/i.test(hex)) return word(hex).join('.');
  if (!/^[0-9A-F]{32}$/i.test(hex)) return null;
  const bytes = [0, 8, 16, 24].flatMap(i => word(hex.slice(i, i + 8)));
  if (bytes.slice(0, 10).every(b => b === 0) && bytes[10] === 255 && bytes[11] === 255) return '::ffff:' + bytes.slice(12).join('.');
  const groups = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16));
  const full = groups.join(':');
  // Only the two loopback spellings matter here; anything else is compared as a whole.
  return full === '0:0:0:0:0:0:0:1' ? '::1' : full === '0:0:0:0:0:0:0:0' ? '::' : full;
}

// Every listening socket on `port`, from the text of /proc/net/tcp and /proc/net/tcp6.
export function parseListeners(tables, port) {
  const found = [];
  for (const table of tables) {
    for (const line of String(table).split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 10 || f[3] !== LISTEN) continue;
      const [addr, portHex] = f[1].split(':');
      if (parseInt(portHex, 16) !== port) continue;
      found.push({ address: decodeAddress(addr), inode: f[9] });
    }
  }
  return found;
}

export const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// True when the process owns at least one socket listening on `port`, and every listener on
// that port (anyone's) is that process's and bound to loopback. A second listener, an
// all-interfaces bind or a port that belongs to someone else all fail.
export function verifyProcListeners(listeners, socketInodes) {
  if (!listeners.length) return false;
  return listeners.every(l => LOOPBACK.has(l.address) && socketInodes.has(l.inode));
}

export async function procOwnsListener(pid, port, { readFile = fs.readFile, readdir = fs.readdir, readlink = fs.readlink, proc = '/proc' } = {}) {
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || port < 1024 || port > 65535) return false;
  try {
    const tables = await Promise.all(['tcp', 'tcp6'].map(t => readFile(`${proc}/net/${t}`, 'utf8').catch(() => '')));
    const listeners = parseListeners(tables, port);
    if (!listeners.length) return false;
    const inodes = new Set();
    for (const fd of await readdir(`${proc}/${pid}/fd`)) {
      const target = await readlink(`${proc}/${pid}/fd/${fd}`).catch(() => '');
      const m = /^socket:\[(\d+)\]$/.exec(target);
      if (m) inodes.add(m[1]);
    }
    return verifyProcListeners(listeners, inodes);
  } catch { return false; }
}

// Which user opened a loopback connection to this process. The client's end of the socket is
// the row whose local address and port are the client's and whose remote address and port are
// ours (the whole pair: another account may bind 127.0.0.2 with the same port number); the kernel
// records the uid that created it. The window server on Linux uses it so that another account on
// this computer, which can read the window's one-time code from the browser's command line, still
// cannot use it.
const ESTABLISHED = '01';
const plain = address => String(address || '').replace(/^::ffff:/i, '').toLowerCase();
export function parsePeerUid(tables, client, server) {
  if (!client || !server || !Number.isInteger(client.port) || !Number.isInteger(server.port)) return null;
  const found = [];
  for (const table of tables) {
    for (const line of String(table).split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 10 || f[3] !== ESTABLISHED) continue;
      const [localAddr, localPort] = f[1].split(':'), [remoteAddr, remotePort] = f[2].split(':');
      if (parseInt(localPort, 16) !== client.port || parseInt(remotePort, 16) !== server.port) continue;
      if (plain(decodeAddress(localAddr)) !== plain(client.address) || plain(decodeAddress(remoteAddr)) !== plain(server.address)) continue;
      found.push(Number(f[7]));
    }
  }
  // A connection is one row; anything else is not an answer.
  return found.length === 1 && Number.isInteger(found[0]) && found[0] >= 0 ? found[0] : null;
}
export async function procPeerUid(client, server, { readFile = fs.readFile, proc = '/proc' } = {}) {
  const tables = await Promise.all(['tcp', 'tcp6'].map(t => readFile(`${proc}/net/${t}`, 'utf8').catch(() => '')));
  return parsePeerUid(tables, client, server);
}
