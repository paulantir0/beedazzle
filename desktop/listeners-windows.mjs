import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { LOOPBACK } from './listeners.mjs';

// Windows: does process `pid` own the socket listening on `port`, bound to loopback only?
// Same rule as procOwnsListener (listeners.mjs). netstat.exe ships with every Windows and
// answers in well under a second; Get-NetTCPConnection would mean starting PowerShell.

const execFileAsync = promisify(execFile);
const defaultRun = (file, args, opts) => execFileAsync(file, args, opts);

// netstat prints `[::1]:9222`, `127.0.0.1:9222`, `[fe80::1%7]:9222`.
export function splitEndpoint(text) {
  const m = /^\[([^\]]+)\]:(\d+)$/.exec(text) || /^([^:\[\]]+):(\d+)$/.exec(text);
  return m ? { address: m[1].toLowerCase(), port: Number(m[2]) } : null;
}

// Every listening socket on `port` in the text of `netstat -ano -p TCP` / `-p TCPv6`.
// The header and the State column are translated on non-English Windows (LISTENING,
// ABHÖREN, EN ESCUCHA, À L'ÉCOUTE…, sometimes several words), so a listener is recognised by
// structure instead: protocol TCP, a foreign address with port 0 (0.0.0.0:0 or [::]:0, which
// only an unconnected socket has; without -q netstat lists no bound-but-idle sockets), and the
// owning pid as the last column.
export function parseNetstat(outputs, port) {
  const found = [];
  for (const output of outputs) {
    for (const line of String(output).split(/\r?\n/)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 4 || f[0].toUpperCase() !== 'TCP' || !/^\d+$/.test(f.at(-1))) continue;
      const local = splitEndpoint(f[1]), foreign = splitEndpoint(f[2]);
      if (!local || !foreign || foreign.port !== 0 || !['0.0.0.0', '::'].includes(foreign.address)) continue;
      if (local.port === port) found.push({ address: local.address, pid: Number(f.at(-1)) });
    }
  }
  return found;
}

export function verifyNetstatListeners(listeners, pid) {
  return listeners.length > 0 && listeners.every(l => l.pid === pid && LOOPBACK.has(l.address));
}

export async function windowsOwnsListener(pid, port, { run = defaultRun, env = process.env } = {}) {
  if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port) || port < 1024 || port > 65535) return false;
  // Full path, so a netstat.exe in the working directory or on PATH is never the one asked.
  const netstat = `${env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows'}\\System32\\netstat.exe`;
  try {
    const outputs = await Promise.all(['TCP', 'TCPv6'].map(async proto =>
      (await run(netstat, ['-ano', '-p', proto], { timeout: 2500, maxBuffer: 4_000_000, windowsHide: true })).stdout));
    return verifyNetstatListeners(parseNetstat(outputs, port), pid);
  } catch { return false; }
}
