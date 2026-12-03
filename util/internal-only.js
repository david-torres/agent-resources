// Restrict a deployment to private networks.
//
// This guards preview/demo instances that share the public Cilium gateway
// with production. The gateway's Envoy proxy appends the real peer address to
// X-Forwarded-For, so the *last* hop is the one the client cannot forge; an
// earlier "192.168.x.x" supplied by the caller is left in front of it. Direct
// connections (kubectl port-forward, kubelet probes) have no header, so the
// socket address is used instead.

const net = require('net');

const PRIVATE_V4 = [
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['127.0.0.0', 8]
];

const ipv4ToInt = (ip) => {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value * 256) + octet;
  }
  return value >>> 0;
};

const inV4Range = (value, base, bits) => {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  const baseValue = ipv4ToInt(base);
  return baseValue !== null && (value & mask) === (baseValue & mask);
};

const isPrivateIp = (value) => {
  if (typeof value !== 'string') return false;
  const ip = value.trim().replace(/^::ffff:/i, '');
  if (net.isIPv4(ip)) {
    const numeric = ipv4ToInt(ip);
    return numeric !== null && PRIVATE_V4.some(([base, bits]) => inV4Range(numeric, base, bits));
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    // ::1, fc00::/7 (unique local) and fe80::/10 (link local).
    return lower === '::1'
      || lower.startsWith('fc')
      || lower.startsWith('fd')
      || /^fe[89ab]/.test(lower);
  }
  return false;
};

const clientIp = (req) => {
  const header = req && req.headers && req.headers['x-forwarded-for'];
  if (typeof header === 'string' && header.trim()) {
    const hops = header.split(',').map((hop) => hop.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  return (req && req.socket && req.socket.remoteAddress)
    || (req && req.connection && req.connection.remoteAddress)
    || '';
};

const internalOnly = (req, res, next) => {
  if (isPrivateIp(clientIp(req))) return next();
  return res.status(403).type('text/plain').send('This deployment is only available on the local network.\n');
};

module.exports = {
  clientIp,
  internalOnly,
  isPrivateIp
};
