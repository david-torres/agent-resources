// Local-only fake data service. Deliberately independent of Supabase: it
// returns deterministic JSON fixtures so UI and route debugging can happen
// without Docker, credentials, or a database.
//
//   bun run mock:data                 # http://127.0.0.1:4010
//   MOCK_DATA_PORT=5000 bun run mock:data
//
// Useful while debugging:
//   ?delay=750      hold the response (or X-Mock-Delay: 750)
//   ?fail=503       return that status (or X-Mock-Fail: 503)
//   POST /api/reset restore the original fixtures after mutating them

const express = require('express');
const { makeFixtures } = require('./fixtures');
const { drawPacks, DRAFT_MODES, newSeed } = require('../util/random-draft');

const RESERVED_QUERY = new Set(['limit', 'offset', 'sort', 'order', 'q', 'delay', 'fail']);

const coerce = (value) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  return value;
};

const valueAt = (row, key) => key.split('.').reduce((value, part) => (
  value == null ? undefined : value[part]
), row);

const filterRows = (rows, query) => {
  const search = typeof query.q === 'string' ? query.q.toLowerCase() : null;
  const filters = Object.entries(query)
    .filter(([key, value]) => !RESERVED_QUERY.has(key) && typeof value === 'string')
    .map(([key, value]) => [key, coerce(value)]);

  let matched = rows.filter((row) => {
    if (search && !JSON.stringify(row).toLowerCase().includes(search)) return false;
    return filters.every(([key, expected]) => valueAt(row, key) === expected);
  });

  if (query.sort) {
    const direction = String(query.order || 'asc').toLowerCase() === 'desc' ? -1 : 1;
    matched = matched.slice().sort((a, b) => {
      const left = valueAt(a, query.sort);
      const right = valueAt(b, query.sort);
      if (left === right) return 0;
      if (left == null) return -direction;
      if (right == null) return direction;
      return (left > right ? 1 : -1) * direction;
    });
  }
  return matched;
};

const paginate = (rows, query) => {
  const offset = Math.max(0, Number.parseInt(query.offset, 10) || 0);
  const limitRaw = Number.parseInt(query.limit, 10);
  const limit = Number.isFinite(limitRaw) && limitRaw >= 0 ? limitRaw : rows.length;
  return rows.slice(offset, offset + limit);
};

const createMockApp = ({ fixtures } = {}) => {
  const app = express();
  app.locals.store = fixtures || makeFixtures();

  app.use(express.json());
  app.use((req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Headers', 'Content-Type, X-Mock-Delay, X-Mock-Fail');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);

    const fail = Number.parseInt(req.query.fail ?? req.headers['x-mock-fail'], 10);
    if (Number.isFinite(fail) && fail >= 400) {
      return res.status(Math.min(fail, 599)).json({
        error: 'Mock failure requested by ?fail',
        status: Math.min(fail, 599)
      });
    }
    const delay = Number.parseInt(req.query.delay ?? req.headers['x-mock-delay'], 10);
    if (Number.isFinite(delay) && delay > 0) return setTimeout(next, Math.min(delay, 10000));
    return next();
  });

  app.get('/health', (req, res) => res.json({
    ok: true,
    service: 'mock-data',
    collections: Object.keys(app.locals.store),
    time: new Date().toISOString()
  }));

  app.post('/api/reset', (req, res) => {
    app.locals.store = makeFixtures();
    res.json({ ok: true, collections: Object.keys(app.locals.store) });
  });

  // Uses the real draft engine, but against fake classes/items, so the draft
  // UI can be debugged without a roster in the database.
  app.get('/api/draft', (req, res) => {
    const mode = req.query.mode || 'aspirant';
    if (!DRAFT_MODES.includes(mode)) {
      return res.status(400).json({ error: `Unknown draft mode: ${mode}` });
    }
    const seed = String(req.query.seed || newSeed());
    const { packs, error } = drawPacks({
      roster: app.locals.store.classes,
      mode,
      seed,
      commonItems: app.locals.store.common_items
    });
    if (error) return res.status(409).json({ error });
    return res.json({ mode, seed, packs });
  });

  const storeFor = (resource) => {
    const rows = app.locals.store[resource];
    return Array.isArray(rows) ? rows : null;
  };

  app.get('/api/:resource', (req, res) => {
    const rows = storeFor(req.params.resource);
    if (!rows) return res.status(404).json({ error: `Unknown collection: ${req.params.resource}` });
    const filtered = filterRows(rows, req.query);
    res.set('X-Total-Count', String(filtered.length));
    return res.json(paginate(filtered, req.query));
  });

  app.get('/api/:resource/:id', (req, res) => {
    const rows = storeFor(req.params.resource);
    if (!rows) return res.status(404).json({ error: `Unknown collection: ${req.params.resource}` });
    const row = rows.find((item) => String(item.id) === req.params.id);
    return row ? res.json(row) : res.status(404).json({ error: 'Not found' });
  });

  app.post('/api/:resource', (req, res) => {
    const rows = storeFor(req.params.resource);
    if (!rows) return res.status(404).json({ error: `Unknown collection: ${req.params.resource}` });
    const body = req.body || {};
    const id = body.id || `${req.params.resource.replace(/s$/, '')}-${rows.length + 1}`;
    if (rows.some((row) => String(row.id) === String(id))) {
      return res.status(409).json({ error: `Duplicate id: ${id}` });
    }
    const row = { id, ...body, created_at: body.created_at || new Date().toISOString() };
    rows.push(row);
    return res.status(201).json(row);
  });

  const updateRow = (req, res) => {
    const rows = storeFor(req.params.resource);
    if (!rows) return res.status(404).json({ error: `Unknown collection: ${req.params.resource}` });
    const row = rows.find((item) => String(item.id) === req.params.id);
    if (!row) return res.status(404).json({ error: 'Not found' });
    Object.assign(row, req.body || {}, { id: row.id, updated_at: new Date().toISOString() });
    return res.json(row);
  };
  app.put('/api/:resource/:id', updateRow);
  app.patch('/api/:resource/:id', updateRow);

  app.delete('/api/:resource/:id', (req, res) => {
    const rows = storeFor(req.params.resource);
    if (!rows) return res.status(404).json({ error: `Unknown collection: ${req.params.resource}` });
    const index = rows.findIndex((item) => String(item.id) === req.params.id);
    if (index === -1) return res.status(404).json({ error: 'Not found' });
    rows.splice(index, 1);
    return res.sendStatus(204);
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    return res.status(400).json({ error: err.message || 'Bad request' });
  });

  return app;
};

if (require.main === module) {
  const port = Number.parseInt(process.env.MOCK_DATA_PORT, 10) || 4010;
  createMockApp().listen(port, () => {
    console.log(`Mock data service running on http://127.0.0.1:${port}`);
    console.log('Try /health, /api/classes, /api/characters, /api/draft?mode=aspirant&seed=42');
  });
}

module.exports = { createMockApp };
