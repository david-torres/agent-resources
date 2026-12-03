const { describe, expect, test } = require('bun:test');
const { clientIp, internalOnly, isPrivateIp } = require('./internal-only');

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
