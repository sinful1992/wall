import { isIP } from 'node:net';

function v4ToBig(ip) {
  return ip.split('.').reduce((acc, p) => (acc << 8n) + BigInt(Number(p)), 0n);
}

function v6ToBig(ip) {
  let [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  if (tail === undefined && h.length !== 8) return null;
  const parts = [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  return parts.reduce((acc, p) => (acc << 16n) + BigInt(parseInt(p || '0', 16)), 0n);
}

/** Normalise a socket address: strip the IPv4-mapped IPv6 prefix and any zone id. */
export function cleanIp(addr) {
  const a = String(addr ?? '').replace(/%.*$/, '');
  const m = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return m ? m[1] : a;
}

export function parseCidr(cidr) {
  const [ip, bitsText] = String(cidr).split('/');
  const fam = isIP(ip);
  if (!fam) throw new Error(`bad network "${cidr}"`);
  const width = fam === 4 ? 32 : 128;
  if (bitsText !== undefined && !/^\d{1,3}$/.test(bitsText)) throw new Error(`bad network "${cidr}"`);
  const bits = bitsText === undefined ? width : Number(bitsText);
  if (bits > width) throw new Error(`bad network "${cidr}"`);
  const value = fam === 4 ? v4ToBig(ip) : v6ToBig(ip);
  const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(width - bits);
  return { fam, mask, net: value & mask };
}

export function createAllow(cidrs) {
  const nets = cidrs.map(parseCidr);
  return function allowed(addr) {
    const ip = cleanIp(addr);
    const fam = isIP(ip);
    if (!fam) return false;
    const value = fam === 4 ? v4ToBig(ip) : v6ToBig(ip);
    return nets.some((n) => n.fam === fam && (value & n.mask) === n.net);
  };
}

/**
 * Host header guard against DNS rebinding: a foreign page whose name resolves to the server
 * would otherwise read the family calendar. IP literals and localhost always pass.
 */
export function createHostCheck(names = []) {
  const allowed = new Set(['localhost', ...names.map((x) => String(x).toLowerCase())]);
  return function hostOk(header) {
    if (!header) return false;
    const h = String(header).toLowerCase();
    const name = h.startsWith('[') ? h.slice(1, h.indexOf(']')) : h.replace(/:\d+$/, '');
    return isIP(name) !== 0 || allowed.has(name);
  };
}
