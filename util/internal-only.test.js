const { describe, expect, test } = require('bun:test');
const { clientIp, createInternalOnly, internalOnly, isPrivateIp } = require('./internal-only');

const makeReq = ({ remoteAddress, forwardedFor } = {}) => ({
  headers: forwardedFor === undefined ? {} : { 'x-forwarded-for': forwardedFor },
  socket: { remoteAddress }
});

const makeRes = () => {
  const res = {
    statusCode: null,
    body: null,
    contentType: null,
    status(code) { res.statusCode = code; return res; },
    type(value) { res.contentType = value; return res; },
    send(body) { res.body = body; return res; }
  };
  return res;
};

describe('isPrivateIp', () => {
  test('accepts RFC1918, loopback and IPv6 local ranges', () => {
    for (const ip of [
      '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.32.70',
      '127.0.0.1', '::1', 'fd00::1', 'fc00::1', 'fe80::1', '::ffff:192.168.1.2'
    ]) {
      expect(isPrivateIp(ip)).toBe(true);
    }
  });

  test('rejects public and malformed addresses', () => {
    for (const ip of [
      '8.8.8.8', '172.32.0.1', '192.169.0.1', '31.18.147.2',
      '2001:4860:4860::8888', 'not-an-ip', '', null
    ]) {
      expect(isPrivateIp(ip)).toBe(false);
    }
  });
});

describe('clientIp', () => {
  test('uses the last X-Forwarded-For hop added by the gateway', () => {
    expect(clientIp(makeReq({
      remoteAddress: '10.42.0.203',
      forwardedFor: '203.0.113.9, 192.168.32.70'
    }))).toBe('192.168.32.70');
  });

  test('falls back to the socket address without a header', () => {
    expect(clientIp(makeReq({ remoteAddress: '192.168.32.73' }))).toBe('192.168.32.73');
  });
});

describe('internalOnly', () => {
  test('passes private clients through', () => {
    let called = false;
    internalOnly(makeReq({ forwardedFor: '192.168.32.70' }), makeRes(), () => { called = true; });
    expect(called).toBe(true);
  });

  test('blocks public clients', () => {
    const res = makeRes();
    let called = false;
    internalOnly(makeReq({ forwardedFor: '203.0.113.9, 31.18.147.2' }), res, () => { called = true; });
    expect(called).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('local network');
  });

  test('a spoofed private prefix does not hide a public gateway hop', () => {
    const res = makeRes();
    let called = false;
    internalOnly(makeReq({ forwardedFor: '192.168.32.70, 8.8.8.8' }), res, () => { called = true; });
    expect(called).toBe(false);
    expect(res.statusCode).toBe(403);
  });
});

describe('own public IP (NAT loopback from the home network)', () => {
  const PUBLIC = '31.18.147.2';
  const run = async (guard, ip) => {
    const res = makeRes();
    let passed = false;
    await guard(makeReq({ remoteAddress: '10.42.0.5', forwardedFor: ip }), res, () => { passed = true; });
    return passed ? 'next' : res.statusCode;
  };
  const setup = (answers) => {
    let clock = 0;
    let calls = 0;
    const queue = [...answers];
    const guard = createInternalOnly({
      allowHosts: ['k3s.boolian.de'],
      now: () => clock,
      log: () => {},
      resolve: async () => {
        calls += 1;
        const next = queue.length > 1 ? queue.shift() : queue[0];
        if (next instanceof Error) throw next;
        return next;
      }
    });
    return { guard, tick: (ms) => { clock += ms; }, calls: () => calls };
  };

  test('lets in requests from the address the allow host resolves to', async () => {
    const { guard } = setup([[PUBLIC]]);
    await guard.refresh();
    expect(await run(guard, PUBLIC)).toBe('next');
    expect(await run(guard, '8.8.8.8')).toBe(403);
    expect(await run(guard, '192.168.32.70')).toBe('next');
  });

  test('a forged LAN or own-IP hop in front of a stranger stays blocked', async () => {
    const { guard } = setup([[PUBLIC]]);
    await guard.refresh();
    expect(await run(guard, `${PUBLIC}, 203.0.113.9`)).toBe(403);
  });

  test('picks up a changed public IP, but re-resolves at most every 30s', async () => {
    const { guard, tick, calls } = setup([['198.51.100.1'], [PUBLIC]]);
    await guard.refresh();
    expect(calls()).toBe(1); // startup lookup; refresh() joins it
    expect(await run(guard, PUBLIC)).toBe(403); // within 30s: no lookup
    expect(calls()).toBe(1);
    tick(30 * 1000);
    expect(await run(guard, PUBLIC)).toBe('next'); // re-resolved, new IP
    expect(calls()).toBe(2);
    for (let i = 0; i < 20; i++) await run(guard, '8.8.8.8');
    expect(calls()).toBe(2);
  });

  test('a failed lookup keeps the last known address', async () => {
    const { guard, tick } = setup([[PUBLIC], new Error('SERVFAIL')]);
    await guard.refresh();
    tick(60 * 1000);
    expect(await run(guard, '8.8.8.8')).toBe(403); // triggers the failing refresh
    expect(await run(guard, PUBLIC)).toBe('next');
  });

  test('literal IPs in the allow list need no lookup', async () => {
    let calls = 0;
    const guard = createInternalOnly({ allowHosts: [PUBLIC], resolve: async () => { calls += 1; return []; } });
    expect(await run(guard, PUBLIC)).toBe('next');
    expect(calls).toBe(0);
  });
});
