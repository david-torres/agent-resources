const { beforeAll, afterAll, describe, expect, test } = require('bun:test');
const { createMockApp } = require('../mock/server');

let server;
let base;

beforeAll(async () => {
  const app = createMockApp();
  await new Promise((resolve) => server = app.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const get = async (path, options) => {
  const response = await fetch(`${base}${path}`, options);
  const body = await response.json().catch(() => null);
  return { response, body };
};

describe('mock data service', () => {
  test('health reports its collections', async () => {
    const { response, body } = await get('/health');
    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.collections).toContain('classes');
  });

  test('serves deterministic fake fixtures', async () => {
    const { body } = await get('/api/classes');
    expect(body).toHaveLength(18);
    expect(body[0].class_gear.length).toBeGreaterThanOrEqual(3);
    expect((await get(`/api/classes/${body[0].id}`)).body.name).toBe(body[0].name);
    expect((await get('/api/classes/nope')).response.status).toBe(404);
  });

  test('filters, searches and paginates collections', async () => {
    const filtered = await get('/api/classes?format=aspirant');
    expect(filtered.body).toHaveLength(12);
    const searched = await get('/api/classes?q=gunslinger');
    expect(searched.body.length).toBeGreaterThan(0);
    expect(searched.body.every((c) => c.name === 'Gunslinger')).toBe(true);
    const paged = await get('/api/classes?offset=2&limit=2');
    expect(paged.body).toHaveLength(2);
    expect(paged.response.headers.get('X-Total-Count')).toBe('18');
    const sorted = await get('/api/classes?sort=name&order=desc&limit=1');
    expect(sorted.body[0].name).toBe('Witchfinder');
  });

  test('deals from the fake roster with the real draft engine', async () => {
    const first = await get('/api/draft?mode=aspirant&seed=42');
    expect(first.response.status).toBe(200);
    expect(first.body.seed).toBe('42');
    expect(first.body.packs).toHaveLength(3);
    expect(first.body.packs[0].signatures).toHaveLength(4);
    expect(first.body.packs[0].advanced).toEqual([]);
    expect(first.body.packs[0].common).toHaveLength(1);
    const again = await get('/api/draft?mode=aspirant&seed=42');
    expect(again.body.packs).toEqual(first.body.packs);
    expect((await get('/api/draft?mode=advent&seed=42')).response.status).toBe(400);
  });

  test('supports forced failures and delays for debugging loading states', async () => {
    expect((await get('/api/classes?fail=503')).response.status).toBe(503);
    const started = Date.now();
    await get('/health?delay=60');
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
  });

  test('allows in-memory edits and reset without touching the fixtures', async () => {
    const created = await fetch(`${base}/api/badges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Temp Badge', description: 'Only in this session' })
    });
    expect(created.status).toBe(201);
    const row = await created.json();
    expect(row.id).toBe('badge-3');

    const patched = await fetch(`${base}/api/badges/${row.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Renamed Badge' })
    });
    expect((await patched.json()).name).toBe('Renamed Badge');
    expect((await get('/api/badges')).body).toHaveLength(3);

    await fetch(`${base}/api/reset`, { method: 'POST' });
    expect((await get('/api/badges')).body).toHaveLength(2);
  });

  test('rejects unknown collections', async () => {
    expect((await get('/api/wombats')).response.status).toBe(404);
  });
});
