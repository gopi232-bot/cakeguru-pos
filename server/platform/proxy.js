// Express treats numeric strings as address expressions, not proxy hop counts.
export function proxyTrust(value) {
  if (!value) return 'loopback';
  return /^\d+$/.test(value) ? Number(value) : value;
}
