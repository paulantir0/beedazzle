// Where an agent server may connect out to. The local edge's egress proxy (servers-edge.mjs) checks
// every address here after resolving it, so a server can't reach the host, the cloud's metadata
// service, our own machines or another server, by name or by number. On AWS the gateway's nftables
// rules (ops/servers/gateway/nftables.conf) drop the same ranges.
import net from 'node:net';

// IPv4 ranges that aren't the public internet (RFC 6890 and friends).
const V4_BLOCKED = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([a, bits]) => [v4(a), bits]);

function v4(ip) {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}
const inV4 = (n, [base, bits]) => bits === 0 || Math.floor(n / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits));

// IPv6 as 8 numbers, expanding "::" and an embedded IPv4 tail.
function v6(ip) {
  let s = ip.toLowerCase().split('%')[0];
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const n = v4(tail[1]);
    s = s.slice(0, -tail[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, rest] = s.split('::');
  const a = head ? head.split(':') : [];
  const b = rest !== undefined && rest ? rest.split(':') : [];
  const fill = rest !== undefined ? Array(8 - a.length - b.length).fill('0') : [];
  return [...a, ...fill, ...b].map((x) => parseInt(x || '0', 16));
}

/** True only for addresses on the public internet. */
export function isPublicIp(ip) {
  if (net.isIPv4(ip)) {
    const n = v4(ip);
    return !V4_BLOCKED.some((r) => inV4(n, r));
  }
  if (!net.isIPv6(ip)) return false;
  const p = v6(ip);
  if (p.every((x) => x === 0) || (p.slice(0, 7).every((x) => x === 0) && p[7] === 1)) return false; // :: and ::1
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible and NAT64 (64:ff9b::/96): judge the IPv4 inside.
  const inner = () => `${p[6] >> 8}.${p[6] & 255}.${p[7] >> 8}.${p[7] & 255}`;
  if (p.slice(0, 5).every((x) => x === 0) && (p[5] === 0xffff || p[5] === 0)) return isPublicIp(inner());
  if (p[0] === 0x64 && p[1] === 0xff9b && p.slice(2, 6).every((x) => x === 0)) return isPublicIp(inner());
  if ((p[0] & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((p[0] & 0xffc0) === 0xfe80) return false; // fe80::/10 link local
  if ((p[0] & 0xff00) === 0xff00) return false; // multicast
  if (p[0] === 0x2001 && p[1] === 0x0db8) return false; // documentation
  if (p[0] === 0x2001 && p[1] < 0x200) return false; // 2001::/23 IETF special purpose (Teredo, ORCHID…)
  if (p[0] === 0x2002) return false; // 6to4 hides an IPv4 address
  if (p[0] === 0x0100 && p.slice(1, 4).every((x) => x === 0)) return false; // discard-only
  return (p[0] & 0xe000) === 0x2000; // global unicast is 2000::/3
}

// Ports a server may connect out to through the local proxy: the web. Mail ports never (spam).
export const EGRESS_PORTS = new Set([80, 443]);
export const SMTP_PORTS = new Set([25, 465, 587, 2525]);
export const allowedEgressPort = (port) => EGRESS_PORTS.has(Number(port)) && !SMTP_PORTS.has(Number(port));
