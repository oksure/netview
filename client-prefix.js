// Coarse client key input: the IPv4 address or the IPv6 /64, never stored as is.
export function clientPrefix(ip) {
  if (typeof ip !== 'string' || !ip.trim()) return null;
  ip = ip.trim().toLowerCase();
  const v4 = ip.match(/(\d{1,3}(?:\.\d{1,3}){3})$/u);
  if (v4) return v4[1];
  if (!ip.includes(':')) return null;
  const [head, tail] = ip.split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return `${groups.slice(0, 4).map(g => g.padStart(4, '0')).join(':')}::/64`;
}
