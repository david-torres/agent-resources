// routes/character-wizard-draft.test.js
//
// Route-level coverage for Random Draft (issue #145): a wizard submit that
// names a draft may use only the cards that draft dealt. The draft is never
// stored -- the route re-derives it from the seed and the user's roster -- so
// these tests deal the same draft from the same roster with util/random-draft
// and build payloads from it.
//
// Mocking recipe mirrors routes/character-wizard-aspiring.test.js: real
// isAuthenticated middleware + real route handler against a mocked data layer.
const { test, expect, mock, beforeAll, afterAll, beforeEach } = require('bun:test');

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://localhost:54321';
process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'test-publishable-key';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-secret-key';

const realBase = require('../models/_base');
const realBookAccess = require('../services/access/service');
let aspirantBookState = 'owned';
mock.module('../services/access/service', () => ({ ...realBookAccess, getEditionAccess: async () => ({ aspirant: { state: aspirantBookState } }) }));
const realAuth = require('../models/auth');
const realProfile = require('../models/profile');
const realSystemMessage = require('../util/system-message');
const realLfg = require('../models/lfg');
const realNavLoader = require('../util/nav-loader');
const realOffscreen = require('../models/offscreen-mission');
const realCharacter = require('../models/character');
const realClass = require('../models/class');

const { drawPacks, poolOf, encodePicks } = require('../util/random-draft');
const { commonItemList } = require('../util/enclave-consts');

const CHAR_ID = '11111111-1111-4111-8111-111111111111';

const makeClient = () => ({
  from() {
    const chain = {
      select() { return chain; },
      eq() { return chain; },
      order() { return chain; },
      limit() { return chain; },
      update() { return chain; },
      insert() { return chain; },
      single() { return Promise.resolve({ data: null, error: null }); },
      maybeSingle() { return Promise.resolve({ data: null, error: null }); },
      then(onF, onR) { return Promise.resolve({ data: [], error: null }).then(onF, onR); },
    };
    return chain;
  },
});

mock.module('../models/_base', () => ({
  supabase: makeClient(),
  supabaseAdmin: makeClient(),
  createUserClient: () => makeClient(),
  anonKey: 'test-anon-key',
}));
mock.module('../models/auth', () => ({
  getUserFromToken: async (token) => (token === 'valid-jwt' ? { id: 'u1' } : false),
}));
mock.module('../models/profile', () => ({
  getProfile: async () => ({ id: 'p1', user_id: 'u1' }),
}));

let captured = null;
mock.module('../models/character', () => ({
  createCharacter: async (payload) => {
    captured = payload;
    return { data: { id: CHAR_ID, name: payload.name }, error: null };
  },
}));

// The roster the draft deals from. Advent classes print no Advanced
// abilities; the two aspirant-format ones print three.
const uuid = (n) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const names = (prefix, n) => Array.from({ length: n }, (_, i) => ({ name: `${prefix} ${i + 1}`, description: '' }));
const klass = (n, edition) => ({
  id: uuid(n),
  name: `Class ${n}`,
  rules_edition: edition,
  content_format: edition,
  rules_version: 'v1',
  is_public: true,
  is_player_created: false,
  created_at: `2026-01-0${n}T00:00:00Z`,
  gear: names(`C${n} gear`, 6),
  abilities: names(`C${n} core`, 3),
  advanced_abilities: edition === 'aspirant' ? names(`C${n} adv`, 3) : []
});
const FULL_ROSTER = [klass(1, 'advent'), klass(2, 'advent'), klass(3, 'advent'), klass(4, 'aspirant'), klass(5, 'aspirant')];
let roster = FULL_ROSTER;

mock.module('../models/class', () => ({
  ...realClass,
  getClasses: async ({ rules_edition, is_player_created }) => ({
    data: is_player_created ? [] : roster.filter((c) => c.rules_edition === rules_edition),
    error: null
  }),
  getUnlockedClassIdsForUser: async () => ({
    data: new Set(roster.map((c) => c.id)),
    rosterIdsByEdition: {}
  }),
}));

mock.module('../models/offscreen-mission', () => ({
  listOffscreenMissions: async () => ({ data: [], error: null }),
  getAvailableHostedMissionsForPicker: async () => ({ data: [], error: null }),
  createOffscreenMission: async () => ({ data: {}, error: null }),
  getOffscreenMissionById: async () => ({ data: null, error: null }),
  updateOffscreenMission: async () => ({ data: {}, error: null }),
  removeOffscreenMission: async () => ({ error: null }),
}));
mock.module('../util/system-message', () => ({ getSystemMessage: () => null }));
mock.module('../models/lfg', () => ({ getPendingJoinRequestCount: async () => ({ count: 0 }) }));
mock.module('../util/nav-loader', () => ({
  populateNavItems: async () => {},
  loadNavItems: (req, res, next) => next(),
}));

const express = require('express');
const { startHttpServer, stopHttpServer } = require('../test/helpers/http-server');
let server;
let baseUrl;

beforeAll(async () => {
  delete require.cache[require.resolve('./characters')];
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  // These tests assert on the data the route serves, not on Handlebars
  // markup. Render straight to JSON so GET /wizard can be exercised without
  // wiring up a view engine; error responses from sendError go through the
  // same override.
  app.use((req, res, next) => {
    res.render = (view, ctx) => res.json({ view, ctx: ctx || {} });
    next();
  });
  app.use('/characters', require('./characters'));
  ({ server, baseUrl } = await startHttpServer(app));
});

afterAll(async () => {
  await stopHttpServer(server);
  mock.module('../services/access/service', () => realBookAccess);
  mock.module('../models/_base', () => realBase);
  mock.module('../models/auth', () => realAuth);
  mock.module('../models/profile', () => realProfile);
  mock.module('../util/system-message', () => realSystemMessage);
  mock.module('../models/lfg', () => realLfg);
  mock.module('../util/nav-loader', () => realNavLoader);
  mock.module('../models/offscreen-mission', () => realOffscreen);
  mock.module('../models/character', () => realCharacter);
  mock.module('../models/class', () => realClass);
  delete require.cache[require.resolve('./characters')];
});

beforeEach(() => {
  captured = null;
  roster = FULL_ROSTER;
  aspirantBookState = 'owned';
});

const SEED = '20261129';
const deal = (mode) => drawPacks({ roster: FULL_ROSTER, mode, seed: SEED, commonItems: commonItemList }).packs;

const postWizard = (payload) => fetch(`${baseUrl}/characters/wizard`, {
  method: 'POST',
  headers: {
    'Authorization': 'Bearer valid-jwt',
    'Content-Type': 'application/x-www-form-urlencoded',
    'Accept': 'application/json'
  },
  body: new URLSearchParams({ payload: JSON.stringify(payload) })
});

const aspiringPayload = (overrides = {}) => {
  const pool = poolOf(deal('aspiring'));
  const pick = (c, type) => ({ class_id: c.classId, name: c.name, ...(type ? { type } : {}) });
  return {
    name: 'Vesper',
    creator_mode: 'aspiring',
    class_id: null,
    draft_seed: SEED,
    pseudo_class: { name: 'Ashwalker', tagline: '', description: '' },
    // The draft deals three spreads; a submitted build picks one spread's worth.
    aspiring_signatures: pool.signatures.slice(0, 3).map((c) => pick(c)),
    aspiring_abilities: [
      ...pool.core.slice(0, 2).map((c) => pick(c, 'core')),
      pick(pool.advanced[0], 'advanced')
    ],
    gear: pool.signatures.slice(0, 2).map((c) => pick(c)),
    abilities: pool.core.slice(0, 1).map((c) => pick(c, 'core')),
    common_items: ['Chalk'],
    ...overrides
  };
};

const aspirantPayload = (overrides = {}) => {
  const [own, other] = deal('aspirant');
  return {
    name: 'Quill',
    creator_mode: 'aspirant',
    class_id: own.classId,
    draft_seed: SEED,
    gear: [...own.signatures, other.signatures[0]].map((c) => ({ name: c.name, class_id: c.classId })),
    abilities: FULL_ROSTER.find((c) => c.id === own.classId).abilities
      .map((a) => ({ name: a.name, class_id: own.classId, type: 'core' })),
    ...overrides
  };
};

test('an aspiring build of the dealt picks is saved, without the seed reaching the insert', async () => {
  const res = await postWizard(aspiringPayload());
  expect(res.status).toBe(200);
  expect(res.headers.get('HX-Location')).toBeTruthy();
  expect(captured).not.toBeNull();
  expect('draft_seed' in captured).toBe(false);
});

test('the draft client\'s payload owns every drafted card and is saved', async () => {
  const pool = poolOf(deal('aspiring'));
  const spread = deal('aspiring')[0];
  const sigs = spread.signatures.map((c) => ({ class_id: c.classId, name: c.name }));
  const abilities = [
    ...spread.core.map((c) => ({ class_id: c.classId, name: c.name, type: 'core' })),
    ...spread.advanced.map((c) => ({ class_id: c.classId, name: c.name, type: 'advanced' }))
  ];
  const res = await postWizard(aspiringPayload({
    aspiring_signatures: sigs,
    gear: sigs,
    aspiring_abilities: abilities,
    abilities
  }));
  expect(res.status).toBe(200);
  expect(captured).not.toBeNull();
  // The draft page already checked the spread against the same pool.
  expect(sigs.every((s) => pool.signatureKeys.has(`${s.class_id}\u0000${s.name}`))).toBe(true);
});

test('an aspiring build that swaps in an undealt Signature is refused', async () => {
  const payload = aspiringPayload();
  const dealtClasses = new Set(payload.aspiring_signatures.map((s) => s.class_id));
  const spare = FULL_ROSTER.find((c) => !dealtClasses.has(c.id)) || FULL_ROSTER[0];
  payload.aspiring_signatures[0] = { class_id: spare.id, name: 'Not Dealt' };
  const res = await postWizard(payload);
  expect(res.status).toBe(400);
  expect(captured).toBeNull();
});

test('an aspirant build from the dealt packs is saved', async () => {
  const res = await postWizard(aspirantPayload());
  expect(res.status).toBe(200);
  expect(captured.class_id).toBe(deal('aspirant')[0].classId);
});

test('an aspirant build with an undealt class or ability is refused', async () => {
  const packs = deal('aspirant');
  const undealt = FULL_ROSTER.find((c) => !packs.some((p) => p.classId === c.id));
  expect((await postWizard(aspirantPayload({ class_id: undealt.id }))).status).toBe(400);
  const abilities = aspirantPayload().abilities.filter((a) => a.type === 'core');
  expect((await postWizard(aspirantPayload({
    abilities: [...abilities, { name: 'Never Dealt', class_id: undealt.id, type: 'advanced' }]
  }))).status).toBe(400);
  expect(captured).toBeNull();
});

test('a malformed seed is refused', async () => {
  const res = await postWizard(aspirantPayload({ draft_seed: 'not-a-seed' }));
  expect(res.status).toBe(400);
  expect(captured).toBeNull();
});

test('a draft the roster can no longer deal has expired', async () => {
  roster = FULL_ROSTER.slice(0, 2);
  const res = await postWizard(aspirantPayload());
  expect(res.status).toBe(409);
  expect(captured).toBeNull();
});

test('an ordinary build with no seed is unaffected', async () => {
  const payload = aspirantPayload({ draft_seed: undefined, class_id: FULL_ROSTER[4].id });
  const res = await postWizard(payload);
  expect(res.status).toBe(200);
  expect(captured).not.toBeNull();
});

const getDraft = (query) => fetch(`${baseUrl}/characters/draft?${query}`, {
  headers: { 'Authorization': 'Bearer valid-jwt', 'Accept': 'application/json' }
});

test('the draft page refuses a mode without a draft', async () => {
  expect((await getDraft('mode=advent')).status).toBe(400);
});

test('the draft page needs the Aspirant book', async () => {
  aspirantBookState = 'none';
  expect((await getDraft('mode=aspirant')).status).toBe(403);
});

const getWizard = (query) => fetch(`${baseUrl}/characters/wizard?${query}`, {
  headers: { 'Authorization': 'Bearer valid-jwt', 'Accept': 'text/html' }
});

const wizardData = async (res) => (await res.json()).ctx.wizardData;

const handoffPicks = () => {
  const pool = poolOf(deal('aspiring'));
  // The draft page takes one legal spread: three Signatures from three
  // classes, two Cores from two classes, and one Advanced ability.
  const spread = deal('aspiring')[0];
  return [
    ...spread.signatures.map((c) => ({ kind: 'signature', classId: c.classId, name: c.name })),
    ...spread.core.map((c) => ({ kind: 'core', classId: c.classId, name: c.name })),
    ...spread.advanced.map((c) => ({ kind: 'advanced', classId: c.classId, name: c.name }))
  ];
};

test('the wizard receives the picks made on the draft page and the class name', async () => {
  const query = new URLSearchParams({
    mode: 'aspiring', draft: SEED, fresh: '1',
    picks: encodePicks(handoffPicks()), name: 'Tide-Turner'
  });
  const res = await getWizard(query.toString());
  expect(res.status).toBe(200);
  const draft = (await wizardData(res)).draft;
  expect(draft.seed).toBe(SEED);
  expect(draft.name).toBe('Tide-Turner');
  expect(draft.picks.signature).toHaveLength(3);
  expect(draft.picks.core).toHaveLength(2);
  expect(draft.picks.advanced).toHaveLength(1);
});

test('the wizard receives whether the drafted picks are assigned', async () => {
  const query = new URLSearchParams({
    mode: 'aspiring', draft: SEED, fresh: '1',
    picks: encodePicks(handoffPicks()), name: 'Tide-Turner', assign: '0'
  });
  const draft = (await wizardData(await getWizard(query.toString()))).draft;
  expect(draft.assign).toBe(false);

  const checked = (await wizardData(await getWizard(new URLSearchParams({
    mode: 'aspiring', draft: SEED, fresh: '1',
    picks: encodePicks(handoffPicks()), assign: '1'
  }).toString()))).draft;
  expect(checked.assign).toBe(true);
});

test('a hand-edited link cannot hand the wizard a card the draft never dealt', async () => {
  const picks = handoffPicks();
  picks[0] = { kind: 'signature', classId: 'fake-class', name: 'Never Dealt' };
  const query = new URLSearchParams({ mode: 'aspiring', draft: SEED, fresh: '1', picks: encodePicks(picks) });
  expect((await getWizard(query.toString())).status).toBe(400);
});

test('an incomplete spread in the link is refused', async () => {
  const picks = handoffPicks().slice(0, 2);
  const query = new URLSearchParams({ mode: 'aspiring', draft: SEED, fresh: '1', picks: encodePicks(picks) });
  expect((await getWizard(query.toString())).status).toBe(400);
});

test('a draft without picks leaves the wizard build empty', async () => {
  const res = await getWizard(new URLSearchParams({ mode: 'aspiring', draft: SEED, fresh: '1' }).toString());
  expect(res.status).toBe(200);
  const draft = (await wizardData(res)).draft;
  expect(draft.seed).toBe(SEED);
  expect(draft.picks).toBeNull();
});
