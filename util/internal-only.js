// Restrict a deployment to private networks.
//
// This guards preview/demo instances that share the public Cilium gateway
// with production. The gateway's Envoy proxy appends the real peer address to
// X-Forwarded-For, so the *last* hop is the one the client cannot forge; an
// earlier "192.168.x.x" supplied by the caller is left in front of it. Direct
// connections (kubectl port-forward, kubelet probes) have no header, so the
// socket address is used instead.
//
// Home-network clients that use the public hostnames do NOT arrive from a
// private address: the name resolves to the router's public IP, and the
// router loops the request back in (NAT loopback) with that public IP as the
// source. INTERNAL_ALLOW_HOSTS names hosts whose A/AAAA records are that
// public IP (e.g. "k3s.boolian.de"); requests from those addresses are let in
// too. Nobody outside can open a TCP connection from the router's own WAN
// address, so this admits looped-back home traffic and nothing else. The
// addresses are re-resolved so a changing dynamic IP keeps working.

const net = require('net');
const dns = require('dns');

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

const normalize = (ip) => String(ip || '').trim().replace(/^::ffff:/i, '').toLowerCase();

const parseList = (value) => String(value || '')
  .split(',')
  .map((entry) => entry.trim())
  .filter(Boolean);

const defaultResolve = async (host) => {
  const found = await dns.promises.lookup(host, { all: true });
  return found.map((entry) => entry.address);
};

const REFUSED = 'This deployment is only available on the local network.\n';

// `allowHosts`: hostnames (or literal IPs) whose addresses count as internal.
// They are resolved at startup and again when a request arrives from an
// address not on the list -- at most once per `minRefreshMs`, so outside
// traffic cannot turn this into a DNS flood, while a changed dynamic IP is
// picked up within that interval.
const createInternalOnly = ({
  allowHosts = [],
  resolve = defaultResolve,
  now = () => Date.now(),
  minRefreshMs = 30 * 1000,
  log = (message) => console.warn(message)
} = {}) => {
  const literals = new Set(allowHosts.filter((h) => net.isIP(normalize(h))).map(normalize));
  const hosts = allowHosts.filter((h) => !net.isIP(normalize(h)));
  let resolved = new Set();
  let refreshedAt = -Infinity;
  let pending = null;

  const refresh = () => {
    if (pending) return pending;
    refreshedAt = now();
    pending = Promise.all(hosts.map((host) => resolve(host).catch((err) => {
      log(`internal-only: could not resolve ${host}: ${err && err.message}`);
      return null;
    }))).then((lists) => {
      // Keep the previous answer for a host that failed to resolve, so a DNS
      // hiccup does not lock the home network out.
      if (lists.every((list) => list === null)) return;
      resolved = new Set(lists.flat().filter(Boolean).map(normalize));
    }).finally(() => { pending = null; });
    return pending;
  };

  const allowed = (ip) => isPrivateIp(ip) || literals.has(normalize(ip)) || resolved.has(normalize(ip));

  const middleware = async (req, res, next) => {
    const ip = clientIp(req);
    if (allowed(ip)) return next();
    if (hosts.length && (pending || now() - refreshedAt >= minRefreshMs)) {
      await refresh();
      if (allowed(ip)) return next();
    }
    return res.status(403).type('text/plain').send(REFUSED);
  };
  middleware.refresh = refresh;
  if (hosts.length) refresh().catch(() => {});
  return middleware;
};

// The app-wide guard, configured from the environment on first use.
let fromEnv = null;
const internalOnly = (req, res, next) => {
  if (!fromEnv) fromEnv = createInternalOnly({ allowHosts: parseList(process.env.INTERNAL_ALLOW_HOSTS) });
  return fromEnv(req, res, next);
};

module.exports = {
  clientIp,
  createInternalOnly,
  internalOnly,
  isPrivateIp
};
