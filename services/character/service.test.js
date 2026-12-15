const { test, expect, spyOn, describe } = require('bun:test');
const { CharacterService, resolveSubmittedGear } = require('./service');
const { AuthorizationError } = require('../../util/errors');
const { findUpgradeTargetsFor } = require('../../models/character');
const { classesStub } = require('../../test/helpers/classes-family-stub');
const { BASE_STAT_CAP, capBreachMessage } = require('../../util/stat-caps');
const { statList, MERX_PER_MISSION_SUCCESS } = require('../../util/enclave-consts');
const { CREATION_GRANT, priceOfSignature } = require('../../util/merx-economy');

// Gunslinger as the catalogue holds it: Advent v1, its same-family v2, and the
// Aspirant V1 fork, which differs on both family axes.
const GUNSLINGER_FAMILY_AND_FORK = [
  { id: 'gunslinger-v1', name: 'Gunslinger', rules_edition: 'advent', rules_version: 'v1', content_format: 'advent', base_class_id: null },
  { id: 'gunslinger-v2', name: 'Gunslinger', rules_edition: 'advent', rules_version: 'v2', content_format: 'advent', base_class_id: 'gunslinger-v1' },
  { id: 'gunslinger-aspirant-v1', name: 'Gunslinger', rules_edition: 'aspirant', rules_version: 'v1', content_format: 'aspirant', base_class_id: 'gunslinger-v1' }
];

const ok = data => ({ data, error: null });

const CREATOR = { profileId: 'profile-1', role: null };
const STRANGER = { profileId: 'someone-else', role: null };
const ADMIN = { profileId: 'admin-profile', role: 'admin' };

// Minimal adapter satisfying every REQUIRED_ADAPTER_METHODS entry, so
// `new CharacterService(...)` passes constructor validation. Individual
// tests override the methods they actually exercise.
const minimalRequiredAdapter = () => makeAdapter([]);

const OWNED_CHARACTER = {
  id: 'character-1',
  creator_id: 'profile-1',
  class_id: 'class-1',
  name: 'Owned Hero',
  level: 1,
  completed_missions: 0,
  commissary_reward: 0,
  is_deceased: false,
  gear: [],
  common_items: [],
  abilities: []
};

const makeAdapter = (calls, overrides = {}) => ({
  getEditionAccess: async () => ({ aspirant: { state: 'owned' } }),
  getRulesVersion: async () => 'v1',
  resolveClassReference: async input => ({ ...input }),
  getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', abilities: [] }),
  createCharacterRow: async input => {
    calls.push(['createCharacterRow', input]);
    return ok([{ id: 'new-character' }]);
  },
  updateCharacterRow: async (id, input, actor) => {
    calls.push(['updateCharacterRow', id, input, actor]);
    return ok([{ id }]);
  },
  getChildRows: async (table, id) => {
    calls.push(['getChildRows', table, id]);
    return ok([]);
  },
  insertChildRows: async (table, id, rows) => {
    calls.push(['insertChildRows', table, id, rows]);
    return ok(true);
  },
  updateChildRow: async (table, id, changes) => {
    calls.push(['updateChildRow', table, id, changes]);
    return ok(true);
  },
  deleteChildRows: async (table, id, rowIds) => {
    calls.push(['deleteChildRows', table, id, rowIds]);
    return ok(true);
  },
  getClassContentLookupMaps: async () => ({
    gearNameToClassId: new Map([['Rifle', 'class-1']]),
    gearNameToDescription: new Map(),
    abilityNameToClassId: new Map(),
    abilityNameToDescription: new Map(),
    itemsByClassId: new Map(),
    classesByName: new Map(),
    classRows: []
  }),
  getRealMissions: async () => ok([]),
  listOffscreenMissions: async () => ok([]),
  // Mutation-capability defaults.
  fetchCharacterOwnership: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: 'class-1' }),
  deleteCharacter: async ({ id, creatorId }) => {
    calls.push(['deleteCharacter', id, creatorId]);
    return ok(null);
  },
  setDeceased: async ({ id, creatorId }) => {
    calls.push(['setDeceased', id, creatorId]);
    return ok([{ id, creator_id: creatorId, is_deceased: true }]);
  },
  updateClass: async ({ id, creatorId, classId, className }) => {
    calls.push(['updateClass', id, creatorId, classId, className]);
    return ok([{ id, class_id: classId, class: className }]);
  },
  updateOwnedFields: async ({ id, creatorId, fields }) => {
    calls.push(['updateOwnedFields', id, creatorId, fields]);
    return ok({ id, name: 'Owned Hero', ...fields });
  },
  getClassRulesVersion: async () => ok('v1'),
  getClassFamilyRows: async () => ok([]),
  getConversionClasses: async () => ok([]),
  getAccessibleClassIds: async () => ok(new Set()),
  fetchAllowedAbilityIds: async () => ok([]),
  fetchExistingPerks: async () => ok([]),
  levelUpAtomic: async ({ fields }) => ok({ id: 'character-1', name: 'Owned Hero', ...fields }),
  createBackfillMission: async () => ({ error: null }),
  getAvailableHostedMissions: async () => ok([]),
  createOffscreenMissionRow: async () => ok({}),
  findUpgradeTargets: async () => ([{ id: 'target-class', name: 'Upgraded Class' }]),
  // Offscreen-mission capability defaults (create/update/deleteOffscreenMission).
  getOffscreenMissionRow: async () => ok(null),
  getSourceMissionForCredit: async () => ok(null),
  getConduitCredits: async () => ok(null),
  insertOffscreenMission: async () => ({ error: null }),
  updateOffscreenMissionRow: async () => ({ error: null }),
  deleteOffscreenMissionRow: async () => ({ error: null }),
  ...overrides
});

test('CharacterService creates through a recording adapter without mutating its request', async () => {
  const calls = [];
  const input = { name: 'New', trait0: 'Brave', is_public: 'on', gear: ['Class::Rifle'] };
  const service = new CharacterService(makeAdapter(calls));

  expect(await service.createCharacter(input, { id: 'profile-1' })).toEqual({
    data: { id: 'new-character' }, error: null
  });
  expect(input).toEqual({ name: 'New', trait0: 'Brave', is_public: 'on', gear: ['Class::Rifle'] });
  expect(calls).toEqual([
    ['createCharacterRow', { name: 'New', is_public: true, hide_from_search: false, creator_id: 'profile-1', creator_mode: null, common_items: [] }],
    ['getChildRows', 'traits', 'new-character'],
    ['insertChildRows', 'traits', 'new-character', [{ name: 'Brave', stat: 'might' }]],
    ['getChildRows', 'class_gear', 'new-character'],
    ['insertChildRows', 'class_gear', 'new-character', [{ name: 'Rifle', class_id: 'class-1', description: null }]]
  ]);
});

test('CharacterService stops a create when a child write fails', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getChildRows: async () => ({ data: null, error: 'trait failure' })
  }));

  expect(await service.createCharacter({ name: 'New' }, { id: 'profile-1' })).toEqual({
    data: null, error: 'trait failure'
  });
  expect(calls).toEqual([['createCharacterRow', {
    name: 'New', is_public: false, hide_from_search: false, creator_id: 'profile-1', creator_mode: null, common_items: []
  }]]);
});

test('CharacterService throws AuthorizationError before update persistence when the actor is not the owner', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'another-profile', abilities: [] })
  }));

  await expect(
    service.updateCharacter('character-1', { name: 'Changed' }, { id: 'profile-1' })
  ).rejects.toThrow(AuthorizationError);
  expect(calls).toEqual([]);
});

test('CharacterService rejects an incomplete persistence adapter', () => {
  expect(() => new CharacterService({ createCharacter() {} })).toThrow(/requires/);
});

// --- Policy-gated mutation capabilities ------------------------------

test('CharacterService.deleteCharacter throws for a non-creator actor', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ ...OWNED_CHARACTER })
  }));
  await expect(service.deleteCharacter(STRANGER, 'character-1')).rejects.toThrow(AuthorizationError);
  expect(calls).toEqual([]);
});

test('CharacterService.deleteCharacter succeeds for the creator', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ ...OWNED_CHARACTER })
  }));
  const result = await service.deleteCharacter(CREATOR, 'character-1');
  expect(result.error).toBeNull();
  expect(calls).toEqual([['deleteCharacter', 'character-1', 'profile-1']]);
});

test('CharacterService.deleteCharacter succeeds for an admin acting on another profile\'s character', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ ...OWNED_CHARACTER })
  }));
  const result = await service.deleteCharacter(ADMIN, 'character-1');
  expect(result.error).toBeNull();
  // The SQL safety filter uses the *loaded row's* creator_id, not the actor's
  // profileId, so an admin/system mutation of someone else's row still matches.
  expect(calls).toEqual([['deleteCharacter', 'character-1', 'profile-1']]);
});

test('CharacterService.markDeceased throws for a non-creator actor', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ ...OWNED_CHARACTER })
  }));
  await expect(service.markDeceased(STRANGER, 'character-1', 'Owned Hero')).rejects.toThrow(AuthorizationError);
  expect(calls).toEqual([]);
});

test('CharacterService.markDeceased succeeds for the creator with a matching confirm name', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ ...OWNED_CHARACTER })
  }));
  const result = await service.markDeceased(CREATOR, 'character-1', 'Owned Hero');
  expect(result.error).toBeNull();
  expect(result.data.is_deceased).toBe(true);
  expect(calls).toEqual([['setDeceased', 'character-1', 'profile-1']]);
});

test('CharacterService.markDeceased returns a validation error (not a throw) for a mismatched confirm name', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ ...OWNED_CHARACTER })
  }));
  const result = await service.markDeceased(CREATOR, 'character-1', 'Wrong Name');
  expect(result.data).toBeNull();
  expect(result.error.status).toBe(400);
  expect(calls).toEqual([]);
});

test('CharacterService.upgradeClass throws for a non-creator actor', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls));
  await expect(service.upgradeClass(STRANGER, 'character-1', 'target-class', {})).rejects.toThrow(AuthorizationError);
  expect(calls).toEqual([]);
});

test('CharacterService.upgradeClass succeeds for the creator with a valid target', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls));
  const result = await service.upgradeClass(CREATOR, 'character-1', 'target-class', {});
  expect(result.error).toBeNull();
  expect(result.data.class_id).toBe('target-class');
  expect(calls).toEqual([['updateClass', 'character-1', 'profile-1', 'target-class', 'Upgraded Class']]);
});

// A hidden button protects only half the feature: upgradeClass validates the
// POST against the same scoped candidate list, so wire the REAL lookup in and
// pass a cross-format id directly.
const familyScopedAdapter = (calls, rows) => makeAdapter(calls, {
  fetchCharacterOwnership: async () => ok({
    id: 'character-1', creator_id: 'profile-1', class_id: 'gunslinger-v1'
  }),
  findUpgradeTargets: (classId) => findUpgradeTargetsFor(classId, classesStub(rows))
});

test('CharacterService.upgradeClass rejects a cross-format target id passed directly', async () => {
  const calls = [];
  const service = new CharacterService(familyScopedAdapter(calls, GUNSLINGER_FAMILY_AND_FORK));

  const result = await service.upgradeClass(CREATOR, 'character-1', 'gunslinger-aspirant-v1', {});
  expect(result).toEqual({
    data: null, error: 'Target class is not a valid upgrade for this character'
  });
  expect(calls).toEqual([]);
});

test('CharacterService.upgradeClass still accepts the in-family v2 target id', async () => {
  const calls = [];
  const service = new CharacterService(familyScopedAdapter(calls, GUNSLINGER_FAMILY_AND_FORK));

  const result = await service.upgradeClass(CREATOR, 'character-1', 'gunslinger-v2', {});
  expect(result.error).toBeNull();
  expect(result.data.class_id).toBe('gunslinger-v2');
  expect(calls).toEqual([['updateClass', 'character-1', 'profile-1', 'gunslinger-v2', 'Gunslinger']]);
});

test('CharacterService.updateStats throws for a non-creator actor', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ ...OWNED_CHARACTER })
  }));
  await expect(service.updateStats(STRANGER, 'character-1', { vitality: 5 })).rejects.toThrow(AuthorizationError);
  expect(calls).toEqual([]);
});

test('CharacterService.updateStats succeeds for the creator', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ ...OWNED_CHARACTER })
  }));
  const result = await service.updateStats(CREATOR, 'character-1', { vitality: '5' });
  expect(result.error).toBeNull();
  expect(result.data.stats.vitality).toBe(5);
  // normalizeStatsPayload fills every stat in statList (defaulting to 0),
  // not just the ones present in the raw payload.
  expect(calls[0][0]).toBe('updateOwnedFields');
  expect(calls[0][3].vitality).toBe(5);
  expect(Object.keys(calls[0][3]).length).toBe(12);
});

test('CharacterService.levelUp throws for a non-creator actor', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ ...OWNED_CHARACTER })
  }));
  await expect(service.levelUp(STRANGER, 'character-1', { level: 2 })).rejects.toThrow(AuthorizationError);
  expect(calls).toEqual([]);
});

test('CharacterService.levelUp sends named backfill missions in one atomic commit', async () => {
  const atomic = [];
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({ ...OWNED_CHARACTER }),
    createBackfillMission: async () => { throw new Error('Independent mission writes are forbidden'); },
    levelUpAtomic: async args => { atomic.push(args); return ok({ id: 'character-1', ...args.fields }); }
  }));
  const result = await service.levelUp(CREATOR, 'character-1', {
    level: 2, completed_missions: 999, mission_names: ['Op Alpha', 'Op Bravo'], stats: {}
  });
  expect(result.error).toBeNull();
  expect(result.data.completed_missions).toBe(2);
  expect(result.data.commissary_reward).toBe(4);
  expect(atomic).toHaveLength(1);
  expect(atomic[0].missionNames).toEqual(['Op Alpha', 'Op Bravo']);
  expect(atomic[0].creditSourceIds).toEqual([]);
  expect(atomic[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
});

const FORK_FAMILY_ROWS = [
  { id: 'gs-advent', base_class_id: null, rules_edition: 'advent', content_format: 'advent' },
  { id: 'gs-fork', base_class_id: 'gs-advent', rules_edition: 'aspirant', content_format: 'aspirant' }
];

test('levelUp stores Merx with a fork character\'s Advent-origin Signature at the own rate', async () => {
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({
      ...OWNED_CHARACTER, class_id: 'gs-fork', creator_mode: 'aspirant',
      gear: [{ name: 'Duster', class_id: 'gs-advent', enchantment: null, mods: [] }]
    }),
    getClassRulesVersion: async () => ({ data: 'v2', contentFormat: 'aspirant', error: null }),
    getClassFamilyRows: async () => ok(FORK_FAMILY_ROWS),
    getRealMissions: async () => ok([{ outcome: 'success' }])
  }));
  const result = await service.levelUp(CREATOR, 'character-1', {
    level: 2, completed_missions: 1, mission_names: ['Op Delta'], use_conduit_credit: false, stats: {}
  });
  expect(result.error).toBeNull();
  expect(result.data.commissary_reward)
    .toBe(CREATION_GRANT.aspirant + 2 * MERX_PER_MISSION_SUCCESS - priceOfSignature({ crossClass: false }));
});

test('CharacterService.levelUp returns atomic failure without independently committing backfill', async () => {
  const error = new AuthorizationError('Mission not found', { reason: 'not_found' });
  let atomicCalls = 0;
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({ ...OWNED_CHARACTER }),
    createBackfillMission: async () => { throw new Error('Independent writes are forbidden'); },
    levelUpAtomic: async () => { atomicCalls++; return { data: null, error }; }
  }));
  const result = await service.levelUp(CREATOR, 'character-1', {
    level: 2, mission_names: ['Op Charlie', 'Op Delta'], stats: {}
  });
  expect(result.data).toBeNull();
  expect(result.error).toBe(error);
  expect(atomicCalls).toBe(1);
});

// The two missions are what pays for the Perk: levelUp runs the same ratchet
// updateCharacter does, and an advent character earns its first Perk by
// reaching level 2 (util/perk-economy.js). Without them the save is refused
// as a Perk deficit and this test would never reach the payload it asserts on.
test('levelUp persists via a single levelUpAtomic call (not updateOwnedFields + insertPerks)', async () => {
  const calls = [];
  const adapter = {
    ...minimalRequiredAdapter(),
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: 'class-1', level: 1, completed_missions: 0, commissary_reward: 0, abilities: [] }),
    getRealMissions: async () => ok([{ outcome: 'success' }, { outcome: 'success' }]),
    listOffscreenMissions: async () => ok([]),
    getClassRulesVersion: async () => ok('v2'),
    fetchAllowedAbilityIds: async () => ok([{ id: 'ab-1' }]),
    fetchExistingPerks: async () => ok([]),
    levelUpAtomic: async (args) => { calls.push(args); return ok({ id: 'character-1', name: 'Hero', level: 2, completed_missions: 0, commissary_reward: 0 }); },
    updateOwnedFields: async () => { throw new Error('updateOwnedFields must not be called by levelUp'); },
  };
  const svc = new CharacterService(adapter);
  const { data, error } = await svc.levelUp(CREATOR, 'character-1', {
    level: 2,
    ability_perks: [{ class_ability_id: 'ab-1', text: 'New perk', ref: 'r1' }]
  });
  expect(error).toBeNull();
  expect(data.level).toBe(2);
  expect(calls).toHaveLength(1);
  expect(calls[0].characterId).toBe('character-1');
  expect(calls[0].creatorId).toBe('profile-1');
  expect(calls[0].perks[0]).toMatchObject({ class_ability_id: 'ab-1', text: 'New perk', position: 0 });
});

// Validation runs before the batch's compound links are resolved (rows carry
// compounds_with: null until then), so it must read the intended link from
// the parallel meta array -- otherwise a compound is held to the baseline
// 25-word limit instead of the +5 Advent pg. 30 grants it.
test('levelUp allows a compounded perk five more words than the baseline limit', async () => {
  const calls = [];
  const compoundText = Array.from({ length: 28 }, (_, i) => `w${i}`).join(' ');
  const adapter = {
    ...minimalRequiredAdapter(),
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: 'class-1', level: 2, completed_missions: 0, commissary_reward: 0, abilities: [] }),
    // Four missions carry an advent character to level 3 and so to two earned
    // Perks, which is what the two Perks below cost; see the ratchet note on
    // the test above.
    getRealMissions: async () => ok([
      { outcome: 'success' }, { outcome: 'success' }, { outcome: 'success' }, { outcome: 'success' }
    ]),
    listOffscreenMissions: async () => ok([]),
    getClassRulesVersion: async () => ok('v2'),
    fetchAllowedAbilityIds: async () => ok([{ id: 'ab-1' }]),
    fetchExistingPerks: async () => ok([]),
    levelUpAtomic: async (args) => { calls.push(args); return ok({ id: 'character-1', name: 'Hero', level: 3, completed_missions: 0, commissary_reward: 0 }); },
    updateOwnedFields: async () => { throw new Error('updateOwnedFields must not be called by levelUp'); },
  };
  const svc = new CharacterService(adapter);
  const { data, error } = await svc.levelUp(CREATOR, 'character-1', {
    level: 3,
    ability_perks: [
      { class_ability_id: 'ab-1', text: 'New perk', ref: 'r1' },
      { class_ability_id: 'ab-1', text: compoundText, ref: 'r2', compounds_with: 'new:r1' }
    ]
  });
  expect(error).toBeNull();
  expect(data.level).toBe(3);
  expect(calls).toHaveLength(1);
  expect(calls[0].perks[1]).toMatchObject({ class_ability_id: 'ab-1', text: compoundText, position: 1, compounds_with: 'position-0' });
});

test('levelUp hands each new perk\'s name to the atomic level-up', async () => {
  const calls = [];
  const adapter = {
    ...minimalRequiredAdapter(),
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: 'class-1', level: 1, completed_missions: 0, commissary_reward: 0, abilities: [] }),
    getRealMissions: async () => ok([{ outcome: 'success' }, { outcome: 'success' }]),
    listOffscreenMissions: async () => ok([]),
    getClassRulesVersion: async () => ok('v2'),
    fetchAllowedAbilityIds: async () => ok([{ id: 'ab-1' }]),
    fetchExistingPerks: async () => ok([]),
    levelUpAtomic: async (args) => { calls.push(args); return ok({ id: 'character-1', name: 'Hero', level: 2, completed_missions: 0, commissary_reward: 0 }); }
  };
  const svc = new CharacterService(adapter);
  const { error } = await svc.levelUp(CREATOR, 'character-1', {
    level: 2,
    ability_perks: [{ class_ability_id: 'ab-1', name: ' Dead Eye ', text: 'Crits on a 19', ref: 'r1' }]
  });
  expect(error).toBeNull();
  expect(calls[0].perks[0]).toMatchObject({ class_ability_id: 'ab-1', name: 'Dead Eye', text: 'Crits on a 19' });
});

test('levelUp rejects a runaway requested level without spending credits', async () => {
  const writes = [];
  const svc = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({ ...OWNED_CHARACTER, level: 5 }),
    createOffscreenMissionRow: async args => { writes.push(args); return ok({}); },
    levelUpAtomic: async args => { writes.push(args); return ok({}); }
  }));
  const { error } = await svc.levelUp(CREATOR, 'character-1', { level: 999, use_conduit_credit: true });
  expect(error.status).toBe(409);
  expect(writes).toEqual([]);
});

test('levelUp still refuses a non-owner with AuthorizationError', async () => {
  const svc = new CharacterService({ ...minimalRequiredAdapter(),
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', abilities: [] }) });
  await expect(svc.levelUp(STRANGER, 'character-1', {})).rejects.toBeInstanceOf(AuthorizationError);
});

// --- Fix round 2: the per-stat Cap on the two mutation paths that bypass
// normalizeCharacterInput entirely (updateStats, levelUp's Stat write) -----
//
// PATCH /:id/stats (public/js/alpine-components.js:355, the live stat editor
// on the character page) and the Stats portion of POST /:id/level-up write
// through normalizeStatsPayload straight to the adapter, so validateStatLimits
// never sees them. Both already hold the full character (traits,
// stat_cap_purchases) via requireOwnedCharacter, so the Cap check costs no
// catalogue fetch -- only resolveMutationEconomy's one-row class lookup, and
// only for an 'aspirant' creator_mode (see its own comment). Neither path
// enforces the creation allotment or the +++ ceiling: both are creation-only
// rules, and levelUp legitimately raises the allotment.
const aspirantStatsCharacter = (overrides = {}) => ({
  id: 'character-1', creator_id: 'profile-1', class_id: ASPIRANT_CLASS_ID, creator_mode: 'aspirant',
  name: 'Hero', level: 1, completed_missions: 0, commissary_reward: 0, is_deceased: false,
  gear: [], common_items: [], abilities: [], traits: [], stat_cap_purchases: {},
  ...overrides
});

const aspirantMutationAdapter = (calls, overrides = {}) => makeAdapter(calls, {
  getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'aspirant', error: null }),
  ...overrides
});

test('updateStats refuses a V1 Stat over its Cap', async () => {
  const calls = [];
  const service = new CharacterService(aspirantMutationAdapter(calls, {
    getCharacter: async () => ok(aspirantStatsCharacter())
  }));
  const result = await service.updateStats(CREATOR, 'character-1', { vitality: 6 });
  expect(result.data).toBeNull();
  expect(result.error).toMatchObject({ status: 400 });
  // The same sentence the creation path produces, from the same formatter --
  // the { status, message } shape this path returns for sendRouteError is what
  // differs, not the wording.
  expect(result.error.message).toBe(capBreachMessage({ stat: 'vitality', value: 6, cap: 5 }));
});

test('updateStats accepts the same value once a Trait raises the Cap', async () => {
  const calls = [];
  const service = new CharacterService(aspirantMutationAdapter(calls, {
    getCharacter: async () => ok(aspirantStatsCharacter({ traits: [{ name: 'brave', stat: 'vitality' }] }))
  }));
  const result = await service.updateStats(CREATOR, 'character-1', { vitality: 6 });
  expect(result.error).toBeNull();
});

test('updateStats accepts the same value once a purchase raises the Cap', async () => {
  const calls = [];
  const service = new CharacterService(aspirantMutationAdapter(calls, {
    getCharacter: async () => ok(aspirantStatsCharacter({ stat_cap_purchases: { vitality: 1 } }))
  }));
  const result = await service.updateStats(CREATOR, 'character-1', { vitality: 6 });
  expect(result.error).toBeNull();
});

test('updateStats leaves an advent character unaffected by an absurd Stat', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok(aspirantStatsCharacter({ class_id: ADVENT_CLASS_ID, creator_mode: 'advent' }))
  }));
  const result = await service.updateStats(CREATOR, 'character-1', { vitality: 999 });
  expect(result.error).toBeNull();
});

// Fix round 3, Important: economyFor (util/merx-economy.js) only ever reads
// creator_mode to special-case 'aspiring' -- every other split is decided by
// the class's content_format. creator_mode does not filter which class a
// character can hold (routes/characters.js:190), so a creator_mode of null
// -- 318 of the 327 live characters' actual value -- paired with an
// aspirant-format class is a real possibility, and resolveMutationEconomy
// must not treat "not aspirant" as "safe to skip the content_format read."
test("updateStats refuses a Cap breach even when creator_mode is null, if the class is aspirant-format", async () => {
  const calls = [];
  const service = new CharacterService(aspirantMutationAdapter(calls, {
    getCharacter: async () => ok(aspirantStatsCharacter({ creator_mode: null }))
  }));
  const result = await service.updateStats(CREATOR, 'character-1', { vitality: 6 });
  expect(result.data).toBeNull();
  expect(result.error).toMatchObject({ status: 400 });
  expect(result.error.message).toMatch(/Cap/);
});

// The only shortcuts that skip the content_format read are the ones that
// genuinely don't need it: 'aspiring' (class-less; economyFor decides it
// before ever consulting content_format) and no class_id at all.
test('updateStats does not fetch class data for an aspiring (class-less) character', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok(aspirantStatsCharacter({ class_id: null, creator_mode: 'aspiring' })),
    getClassRulesVersion: async () => { calls.push(['getClassRulesVersion']); return ok('v1'); }
  }));
  await service.updateStats(CREATOR, 'character-1', { vitality: 999 });
  expect(calls.filter(c => c[0] === 'getClassRulesVersion')).toHaveLength(0);
});

test('updateStats does not fetch class data for a character with no class_id', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok(aspirantStatsCharacter({ class_id: null, creator_mode: null })),
    getClassRulesVersion: async () => { calls.push(['getClassRulesVersion']); return ok('v1'); }
  }));
  await service.updateStats(CREATOR, 'character-1', { vitality: 999 });
  expect(calls.filter(c => c[0] === 'getClassRulesVersion')).toHaveLength(0);
});

const levelUpWithStats = (service, stats) => service.levelUp(CREATOR, 'character-1', {
  level: 2, completed_missions: 0, mission_names: [], use_conduit_credit: false, stats
});

test('a level-up that would breach a Cap is refused', async () => {
  const calls = [];
  const service = new CharacterService(aspirantMutationAdapter(calls, {
    getCharacter: async () => ok(aspirantStatsCharacter()),
    getRealMissions: async () => ok([{ outcome: 'success' }, { outcome: 'success' }])
  }));
  const result = await levelUpWithStats(service, { arcane: 7 });
  expect(result.data).toBeNull();
  expect(result.error).toMatchObject({ status: 400 });
  expect(result.error.message).toMatch(/Cap/);
});

test('a level-up that merely spends its new pluses is accepted', async () => {
  const calls = [];
  const service = new CharacterService(aspirantMutationAdapter(calls, {
    getCharacter: async () => ok(aspirantStatsCharacter()),
    getRealMissions: async () => ok([{ outcome: 'success' }, { outcome: 'success' }])
  }));
  const result = await levelUpWithStats(service, { arcane: 3 });
  expect(result.error).toBeNull();
});

// --- Offscreen-mission capabilities ----------------------------------

const offscreenAdapter = (overrides = {}) => ({
  // Baseline first so the specific offscreen stubs below (and per-test
  // `overrides`) take precedence — object-spread/property order means a
  // later same-named key wins, and minimalRequiredAdapter() also defines
  // generic versions of the six offscreen methods (for constructor
  // validation elsewhere), so it must not be spread after them here.
  ...minimalRequiredAdapter(),
  getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', name: 'Hero', abilities: [] }),
  getOffscreenMissionRow: async () => ok({ id: 'om-1', character_id: 'character-1' }),
  getSourceMissionForCredit: async () => ok({ id: 'm-1', name: 'Raid', date: '2026-01-01', host_id: 'profile-1' }),
  getConduitCredits: async () => ok({ balance: 3 }),
  insertOffscreenMission: async () => ({ error: null }),
  updateOffscreenMissionRow: async () => ({ error: null }),
  deleteOffscreenMissionRow: async () => ({ error: null }),
  ...overrides
});

test('createOffscreenMission refuses a non-owner with AuthorizationError', async () => {
  const svc = new CharacterService(offscreenAdapter());
  await expect(svc.createOffscreenMission(STRANGER, 'character-1', { name: 'x', summary: 'y' }))
    .rejects.toBeInstanceOf(AuthorizationError);
});

test('createOffscreenMission requires name and summary', async () => {
  const svc = new CharacterService(offscreenAdapter());
  // Supply a valid freeform source so this isolates the name/summary check —
  // resolveOffscreenSource runs first (route parity), so a request missing
  // both would surface the source error instead.
  const { error } = await svc.createOffscreenMission(CREATOR, 'character-1', {
    name: '', summary: '', source_mission_name_other: 'Freeform', source_mission_date_other: '2026-02-02'
  });
  expect(error).toEqual({ status: 400, message: 'Name and summary are required.' });
});

test('createOffscreenMission rejects a source mission the actor does not host', async () => {
  const svc = new CharacterService(offscreenAdapter({
    getSourceMissionForCredit: async () => ok({ id: 'm-1', name: 'Raid', date: '2026-01-01', host_id: 'someone-else' })
  }));
  const { error } = await svc.createOffscreenMission(CREATOR, 'character-1', {
    name: 'n', summary: 's', source_mission_id: 'm-1'
  });
  expect(error.status).toBe(400);
});

test('createOffscreenMission gates a hosted source on the credit balance', async () => {
  const svc = new CharacterService(offscreenAdapter({
    getConduitCredits: async () => ok({ balance: 0 })
  }));
  const { error } = await svc.createOffscreenMission(CREATOR, 'character-1', {
    name: 'n', summary: 's', source_mission_id: 'm-1'
  });
  expect(error).toEqual({ status: 400, message: 'No Conduit Credits available.' });
});

test('createOffscreenMission inserts on the happy path', async () => {
  const calls = [];
  const svc = new CharacterService(offscreenAdapter({
    insertOffscreenMission: async (args) => { calls.push(args); return { error: null }; }
  }));
  const { error } = await svc.createOffscreenMission(CREATOR, 'character-1', {
    name: 'n', summary: 's', source_mission_name_other: 'Freeform', source_mission_date_other: '2026-02-02'
  });
  expect(error).toBeNull();
  expect(calls[0].characterId).toBe('character-1');
});

test('updateOffscreenMission refuses a non-owner with AuthorizationError', async () => {
  const svc = new CharacterService(offscreenAdapter());
  await expect(svc.updateOffscreenMission(STRANGER, 'character-1', 'om-1', { name: 'n', summary: 's' }))
    .rejects.toBeInstanceOf(AuthorizationError);
});

test('updateOffscreenMission 404s when the row belongs to another character', async () => {
  const svc = new CharacterService(offscreenAdapter({
    getOffscreenMissionRow: async () => ok({ id: 'om-1', character_id: 'other-char' })
  }));
  const { error } = await svc.updateOffscreenMission(CREATOR, 'character-1', 'om-1', { name: 'n', summary: 's' });
  expect(error.status).toBe(404);
});

test('deleteOffscreenMission refuses a non-owner with AuthorizationError', async () => {
  const svc = new CharacterService(offscreenAdapter());
  await expect(svc.deleteOffscreenMission(STRANGER, 'character-1', 'om-1'))
    .rejects.toBeInstanceOf(AuthorizationError);
});

// --- Class item resolution -------------------------------------------
//
// A character's gear/ability rows carry the class_id of the class the item
// came from. The global name->class_id map is last-writer-wins across the
// whole public catalogue, so a player-created class sharing an item name with
// a canonical class poisons every other character's row. Resolution must
// prefer the character's OWN class, then its version family, then the class
// named by the submitted "ClassName::ItemName" value, and only then the
// global map.

// gunslinger-v2 is an in-family upgrade of gunslinger-v1 (same rules_edition);
// pcc-class is an unrelated player-created class that happens to reuse both
// Gunslinger gear names; haberdasher-class owns a name no Gunslinger defines.
const CLASS_ROWS = [
  { id: 'gunslinger-v1', name: 'Gunslinger', base_class_id: null, rules_edition: 'advent', rules_version: 'v1' },
  { id: 'gunslinger-v2', name: 'Gunslinger', base_class_id: 'gunslinger-v1', rules_edition: 'advent', rules_version: 'v2' },
  { id: 'pcc-class', name: 'Seamus McGlide — Gunslinger (PCC)', base_class_id: null, rules_edition: 'advent', rules_version: 'v2' },
  { id: 'haberdasher-class', name: 'Haberdasher', base_class_id: null, rules_edition: 'advent', rules_version: 'v2' },
  { id: 'wanderer-class', name: 'Wanderer', base_class_id: null, rules_edition: 'advent', rules_version: 'v2' }
];

const ITEMS_BY_CLASS_ID = new Map([
  ['gunslinger-v1', {
    gear: new Map([['Sharps Rifle', 'A long gun.']]),
    abilities: new Map()
  }],
  ['gunslinger-v2', {
    gear: new Map([['Revolver', 'A six-shooter.']]),
    abilities: new Map()
  }],
  ['pcc-class', {
    gear: new Map([['Revolver', 'A PCC six-shooter.'], ['Sharps Rifle', 'A PCC long gun.']]),
    abilities: new Map()
  }],
  ['haberdasher-class', {
    gear: new Map([['Borrowed Duster', 'A very fine coat.']]),
    abilities: new Map()
  }],
  ['wanderer-class', {
    gear: new Map([['Walking Stick', 'A road-worn stick.']]),
    abilities: new Map()
  }]
]);

// The class NAME the edit form submits as the "ClassName::ItemName" prefix,
// trimmed and lower-cased, to every class id carrying that name. "Gunslinger"
// is genuinely ambiguous in the real catalogue (advent/v1 and advent/v2).
const CLASSES_BY_NAME = () => new Map([
  ['gunslinger', ['gunslinger-v1', 'gunslinger-v2']],
  ['seamus mcglide — gunslinger (pcc)', ['pcc-class']],
  ['haberdasher', ['haberdasher-class']],
  ['wanderer', ['wanderer-class']]
]);

// The production poisoning: the PCC is concatenated last, so it wins globally
// for every name it shares with a canonical class.
const POISONED_GLOBAL_MAPS = () => ({
  gearNameToClassId: new Map([
    ['Revolver', 'pcc-class'],
    ['Sharps Rifle', 'pcc-class'],
    ['Borrowed Duster', 'haberdasher-class']
  ]),
  gearNameToDescription: new Map(),
  abilityNameToClassId: new Map(),
  abilityNameToDescription: new Map(),
  itemsByClassId: ITEMS_BY_CLASS_ID,
  classesByName: CLASSES_BY_NAME(),
  classRows: CLASS_ROWS
});

// Saves gear through updateCharacter for a character whose (immutable) stored
// class is `classId`, reporting both the service result and whatever reached
// adapter.saveCharacterAtomic (null when the save was refused before the write).
const saveGearAsClass = async (classId, gear) => {
  let saved = null;
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: classId, abilities: [] }),
    getClassContentLookupMaps: async () => POISONED_GLOBAL_MAPS(),
    saveCharacterAtomic: async (args) => {
      saved = args;
      return ok({ id: 'character-1' });
    }
  }));
  const result = await service.updateCharacter('character-1', { name: 'Hero', gear }, { id: 'profile-1' });
  return { result, saved };
};

// Gear rows handed to saveCharacterAtomic for a character of `classId`.
const saveGearForClass = async (classId, gear) => {
  const { result, saved } = await saveGearAsClass(classId, gear);
  expect(result.error).toBeNull();
  return saved.gear;
};

const saveGearForGunslinger = gear => saveGearForClass('gunslinger-v2', gear);

test('gear resolves to the character\'s own class, not a player-created class that reuses the name', async () => {
  const gear = await saveGearForGunslinger(['Revolver']);
  expect(gear).toEqual([{ name: 'Revolver', class_id: 'gunslinger-v2', description: 'A six-shooter.' }]);
});

test('gear the character\'s own class lacks resolves within its version family', async () => {
  const gear = await saveGearForGunslinger(['Sharps Rifle']);
  expect(gear[0].class_id).toBe('gunslinger-v1');
});

test('gear no class in the character\'s family defines still falls back to the global map', async () => {
  const gear = await saveGearForGunslinger(['Borrowed Duster']);
  expect(gear[0].class_id).toBe('haberdasher-class');
});

test('an explicit class_id on a gear item wins over every fallback', async () => {
  const gear = await saveGearForGunslinger([{ name: 'Revolver', class_id: 'pcc-class' }]);
  expect(gear[0].class_id).toBe('pcc-class');
});

test('borrowed gear resolves to the class the form named, not the player-created class the global map points at', async () => {
  const gear = await saveGearForClass('wanderer-class', ['Gunslinger::Revolver']);
  expect(gear).toEqual([{ name: 'Revolver', class_id: 'gunslinger-v2', description: 'A six-shooter.' }]);
});

test('a submitted class name that does not define the item falls through to the global map', async () => {
  const gear = await saveGearForClass('wanderer-class', ['Haberdasher::Revolver']);
  expect(gear[0].class_id).toBe('pcc-class');
});

test('an ambiguous class name resolves to the class id that defines the item', async () => {
  const gear = await saveGearForClass('wanderer-class', ['Gunslinger::Sharps Rifle']);
  expect(gear[0].class_id).toBe('gunslinger-v1');
});

test('gear no class defines any more falls back to the character\'s own class instead of failing the save', async () => {
  const { result, saved } = await saveGearAsClass('gunslinger-v2', ['Renamed Peacemaker']);
  expect(result.error).toBeNull();
  expect(saved.gear).toEqual([{ name: 'Renamed Peacemaker', class_id: 'gunslinger-v2', description: null }]);
});

test('gear no class defines still fails the save when the character has no class to fall back to', async () => {
  const { result, saved } = await saveGearAsClass(null, ['Renamed Peacemaker']);
  expect(result.error).toBe('[setCharacterGear] Missing class_id for gear item "Renamed Peacemaker"');
  expect(saved).toBeNull();
});

// Every version of a class restates the same item names, so the edit form
// submits the class id as the prefix ("<classId>::Item[::type]") and the save
// must keep exactly that id -- even when the character's own class, its
// family, and the global map would all pick a different version.
const SHARED_ACROSS_VERSIONS_MAPS = () => ({
  gearNameToClassId: new Map([['Peacemaker', 'gunslinger-v2']]),
  gearNameToDescription: new Map(),
  abilityNameToClassId: new Map([['Quick Draw', 'gunslinger-v2']]),
  abilityNameToDescription: new Map(),
  itemsByClassId: new Map([
    ['gunslinger-v1', {
      gear: new Map([['Peacemaker', 'The v1 revolver.']]),
      abilities: new Map([['Quick Draw', 'The v1 draw.']])
    }],
    ['gunslinger-v2', {
      gear: new Map([['Peacemaker', 'The v2 revolver.']]),
      abilities: new Map([['Quick Draw', 'The v2 draw.']])
    }]
  ]),
  classesByName: new Map([['gunslinger', ['gunslinger-v1', 'gunslinger-v2']]]),
  classRows: CLASS_ROWS
});

const saveSharedItemsAsGunslingerV2 = async (submission) => {
  let saved = null;
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: 'gunslinger-v2', abilities: [] }),
    getClassContentLookupMaps: async () => SHARED_ACROSS_VERSIONS_MAPS(),
    saveCharacterAtomic: async (args) => {
      saved = args;
      return ok({ id: 'character-1' });
    }
  }));
  const result = await service.updateCharacter('character-1', { name: 'Hero', ...submission }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  return saved;
};

test('gear submitted with a class id prefix is saved against exactly that class', async () => {
  const { gear } = await saveSharedItemsAsGunslingerV2({ gear: ['gunslinger-v1::Peacemaker'] });
  expect(gear).toEqual([{ name: 'Peacemaker', class_id: 'gunslinger-v1', description: 'The v1 revolver.' }]);
});

test('an ability submitted with a class id prefix is saved against exactly that class', async () => {
  const { abilities } = await saveSharedItemsAsGunslingerV2({ abilities: ['gunslinger-v1::Quick Draw::core'] });
  expect(abilities).toEqual([{ name: 'Quick Draw', type: 'core', class_id: 'gunslinger-v1', description: 'The v1 draw.' }]);
});

// --- Enchantment and Mods forwarding (atomic path, p_gear) -------------
//
// saveCharacterAtomic builds the payload for save_character_atomic, which is
// the path production uses (services/character/repository.js wires it
// whenever supabaseAdmin.rpc exists, and CharacterService prefers it). The
// RPC's contract keys on whether 'enchantment'/'mods' are present on a p_gear
// item at all, so these pin the payload's shape, not just its values.

test('a submitted Enchantment and Mods reach the atomic gear payload', async () => {
  const gear = await saveGearForGunslinger([{
    name: 'Revolver',
    enchantment: { source: 'custom', name: 'Ported', description: 'Retooled.' },
    mods: [{ name: 'Lined', description: 'Warm.' }]
  }]);
  expect(gear[0]).toEqual({
    name: 'Revolver',
    class_id: 'gunslinger-v2',
    description: 'A six-shooter.',
    enchantment: { source: 'custom', name: 'Ported', description: 'Retooled.' },
    mods: [{ name: 'Lined', description: 'Warm.' }]
  });
});

// An OBJECT submission that never mentions equipment, not the bare-string
// shape the edit form sends -- the string shape carries no equipment keys
// regardless of this code, so it cannot show whether an object's absence is
// preserved. Before normalizeGearEquipment used an `in` check (and before
// this mapping forwarded the fields at all), this shape reached the RPC as
// enchantment: null, mods: [], which reads as "remove the Enchantment".
test('a gear item submitted as an object with no equipment keys reaches the atomic payload with none either', async () => {
  const gear = await saveGearForGunslinger([{ name: 'Revolver' }]);
  expect(gear).toEqual([{ name: 'Revolver', class_id: 'gunslinger-v2', description: 'A six-shooter.' }]);
});

test('an explicit null Enchantment reaches the atomic payload as null, leaving an unmentioned Mods key absent', async () => {
  const gear = await saveGearForGunslinger([{ name: 'Revolver', enchantment: null }]);
  expect(gear[0]).toEqual({
    name: 'Revolver', class_id: 'gunslinger-v2', description: 'A six-shooter.', enchantment: null
  });
  expect('mods' in gear[0]).toBe(false);
});

// --- Enchantment and Mods forwarding (fallback path, reconcileGear) ----
//
// The fake-client unit tests above never define adapter.saveCharacterAtomic,
// so updateCharacter falls back to reconcileGear -- the path a real
// supabaseAdmin without an rpc method would take.

const HIP_FLASK_MAPS = () => ({
  gearNameToClassId: new Map([['Hip Flask', 'class-1']]),
  gearNameToDescription: new Map([['Hip Flask', 'A flask.']]),
  abilityNameToClassId: new Map(),
  abilityNameToDescription: new Map(),
  itemsByClassId: new Map(),
  classesByName: new Map(),
  classRows: []
});

const ENCHANTED_GEAR_ROW = {
  id: 'gear-row-1', name: 'Hip Flask', class_id: 'class-1', description: 'A flask.',
  enchantment: { source: 'default' }, mods: [{ name: 'Lined', description: 'Warm.' }]
};

test('reconcileGear leaves a stored Enchantment and Mods alone when the submitted item omits them', async () => {
  const calls = [];
  const adapter = makeAdapter(calls, {
    getChildRows: async (table) => ok(table === 'class_gear' ? [ENCHANTED_GEAR_ROW] : []),
    getClassContentLookupMaps: async () => HIP_FLASK_MAPS()
  });
  const service = new CharacterService(adapter);
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', gear: [{ name: 'Hip Flask', class_id: 'class-1' }]
  }, { id: 'profile-1' });

  expect(result.error).toBeNull();
  expect(calls.filter(c => c[0] === 'updateChildRow' && c[1] === 'class_gear')).toEqual([]);
  expect(calls.filter(c => c[0] === 'insertChildRows' && c[1] === 'class_gear')).toEqual([]);
  expect(calls.filter(c => c[0] === 'deleteChildRows' && c[1] === 'class_gear')).toEqual([]);
});

test('reconcileGear clears a stored Enchantment when the submitted item sets it to null', async () => {
  const calls = [];
  const adapter = makeAdapter(calls, {
    getChildRows: async (table) => ok(table === 'class_gear' ? [ENCHANTED_GEAR_ROW] : []),
    getClassContentLookupMaps: async () => HIP_FLASK_MAPS()
  });
  const service = new CharacterService(adapter);
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', gear: [{ name: 'Hip Flask', class_id: 'class-1', enchantment: null }]
  }, { id: 'profile-1' });

  expect(result.error).toBeNull();
  const update = calls.find(c => c[0] === 'updateChildRow' && c[1] === 'class_gear');
  expect(update[3]).toEqual({ enchantment: null });
});

// --- Stat forwarding (traits) ------------------------------------------
//
// public.save_character_atomic (supabase/migrations/
// 20260919000002_save_character_atomic_trait_stat.sql) is the path production
// uses (see the gear comment above), so the atomic-path test calls
// saveCharacterAtomic directly with a childData.traits shaped {name, stat} --
// the shape services/character/input.js#normalizeCharacterInput now produces
// (see services/character/input.test.js for its resolution rules).

test('shaped traits reach the atomic p_traits payload with both name and stat', async () => {
  let saved = null;
  const service = new CharacterService(makeAdapter([], {
    saveCharacterAtomic: async (args) => {
      saved = args;
      return ok({ id: 'character-1' });
    }
  }));
  const result = await service.saveCharacterAtomic({
    id: null,
    actor: { id: 'profile-1' },
    characterInput: { name: 'Hero' },
    childData: { traits: [{ name: 'brave', stat: 'might' }, { name: 'calm', stat: 'will' }] },
    rulesVersion: 'v1',
    previousAbilities: []
  });
  expect(result.error).toBeNull();
  expect(saved.traits).toEqual([
    { name: 'brave', stat: 'might' },
    { name: 'calm', stat: 'will' }
  ]);
});

test('a v2 save hands each perk\'s name to the atomic p_perks payload', async () => {
  let saved = null;
  const service = new CharacterService(makeAdapter([], {
    saveCharacterAtomic: async (args) => {
      saved = args;
      return ok({ id: 'character-1' });
    }
  }));
  const result = await service.saveCharacterAtomic({
    id: 'character-1',
    actor: { id: 'profile-1' },
    characterInput: { name: 'Hero' },
    childData: { abilityPerks: [{ class_ability_id: 'ability-1', name: 'Dead Eye', text: 'Crits on a 19', position: 0 }] },
    rulesVersion: 'v2',
    previousAbilities: [{ id: 'ability-1', name: 'Quick Draw' }]
  });
  expect(result.error).toBeNull();
  expect(saved.perks).toHaveLength(1);
  expect(saved.perks[0]).toMatchObject({ ability_name: 'Quick Draw', name: 'Dead Eye', text: 'Crits on a 19' });
});

test('reconcilePerks persists a renamed perk as an update to its existing row', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getChildRows: async (table) => ok(table === 'character_perks'
      ? [{ id: 'perk-1', class_ability_id: 'ability-1', name: 'Old Name', text: 'Crits on a 19', position: 0, compounds_with: null }]
      : [])
  }));
  const result = await service.reconcilePerks('character-1', [
    { class_ability_id: 'ability-1', name: 'Dead Eye', text: 'Crits on a 19', position: 0 }
  ]);
  expect(result.error).toBeNull();
  const update = calls.find(c => c[0] === 'updateChildRow' && c[1] === 'character_perks');
  expect(update).toBeDefined();
  expect(update[2]).toBe('perk-1');
  expect(update[3]).toMatchObject({ name: 'Dead Eye' });
});

// The fallback path (reconcileTraits) is what an adapter without
// saveCharacterAtomic takes -- exercised directly, the same way the
// reconcileAbilities tests below call that method rather than going through
// updateCharacter/createCharacter.
test('reconcileTraits carries stat into an inserted row', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls));
  await service.reconcileTraits('character-1', [{ name: 'brave', stat: 'might' }]);
  const inserted = calls.find(c => c[0] === 'insertChildRows' && c[1] === 'traits');
  expect(inserted[3]).toEqual([{ name: 'brave', stat: 'might' }]);
});

// --- Auto-calculate economy -------------------------------------------
//
// deriveCharacterTotals prices gear differently depending on which economy
// the character's class belongs to (util/merx-economy.js#economyFor), keyed
// on the stored class's content_format. The service must resolve that economy
// itself rather than let deriveCharacterTotals default to advent.
//
// Reuses GUNSLINGER_FAMILY_AND_FORK's two ends: gunslinger-v1 (content_format
// advent) and gunslinger-aspirant-v1 (content_format aspirant).
const ASPIRANT_CLASS_ID = 'gunslinger-aspirant-v1';
const ADVENT_CLASS_ID = 'gunslinger-v1';

// Saves gear through updateCharacter with auto_calculate on, for a character
// whose (immutable) stored class is `classId`. Mirrors saveGearAsClass above,
// but exercises the derived Merx totals rather than gear-resolution.
const autoCalculateOnClass = async (classId, gear, storedGear) => {
  let saved = null;
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({
      id: 'character-1', creator_id: 'profile-1', class_id: classId, abilities: [], gear: storedGear
    }),
    getClassRulesVersion: async () => ({ data: 'v2',
      classRules: GUNSLINGER_FAMILY_AND_FORK.find(row => row.id === classId),
      contentFormat: GUNSLINGER_FAMILY_AND_FORK.find(row => row.id === classId).content_format, error: null }),
    getClassContentLookupMaps: async () => ({
      gearNameToClassId: new Map(),
      gearNameToDescription: new Map(),
      abilityNameToClassId: new Map(),
      abilityNameToDescription: new Map(),
      itemsByClassId: new Map(),
      classesByName: new Map(),
      classRows: GUNSLINGER_FAMILY_AND_FORK
    }),
    saveCharacterAtomic: async (args) => {
      saved = args.character;
      return ok({ id: 'character-1' });
    }
  }));
  const result = await service.updateCharacter('character-1', { name: 'Hero', gear, auto_calculate: true,
    trait0: 'brave', trait1: 'calm', trait2: 'alert' }, { id: 'profile-1' });
  return { result, saved };
};

test('auto-calculate prices a V1 character under the aspirant economy', async () => {
  const gear = [
    { name: 'S0', class_id: ASPIRANT_CLASS_ID },
    { name: 'S1', class_id: ASPIRANT_CLASS_ID }
  ];
  const { result, saved } = await autoCalculateOnClass(ASPIRANT_CLASS_ID, gear);
  expect(result.error).toBeNull();
  // Aspirant grants 12 Merx at creation and charges 2 Merx per own-class
  // Signature with no free allotment, so two Signatures (4 spent) leave an
  // 8 Merx reward. Misresolved to advent -- which grants 0 Merx but gives the
  // first four Signatures free -- this same character would show 0 instead.
  expect(saved.commissary_reward).toBe(8);
});

test('auto-calculate leaves an Advent character on the advent economy', async () => {
  const gear = [
    { name: 'S0', class_id: ADVENT_CLASS_ID },
    { name: 'S1', class_id: ADVENT_CLASS_ID },
    { name: 'S2', class_id: ADVENT_CLASS_ID },
    { name: 'S3', class_id: ADVENT_CLASS_ID }
  ];
  const { result, saved } = await autoCalculateOnClass(ADVENT_CLASS_ID, gear);
  expect(result.error).toBeNull();
  // Four own-class Signatures sit inside Advent's four-item free allotment,
  // so nothing is charged and the reward stays 0 -- unchanged from before
  // this task, since Advent was always the default economy.
  expect(saved.commissary_reward).toBe(0);
});

// Whole-plan review, Important 2: auto-calculate priced the SUBMITTED gear
// list, but the edit form's purchase surface omits `enchantment` and `mods`
// for every row the player did not touch -- the preserve-on-absent contract
// normalizeGearEquipment keeps. So an untouched build was re-priced as bare
// Signatures and the difference was written back as commissary_reward the
// character could spend a second time. The derivation now prices what the
// save LEAVES.
test('auto-calculate keeps charging for Enchantments an untouched edit does not mention', async () => {
  const storedGear = Array.from({ length: 3 }, (_, i) => ({
    name: `S${i}`, class_id: ASPIRANT_CLASS_ID, enchantment: { source: 'default' }, mods: []
  }));
  const submitted = storedGear.map(({ name, class_id }) => ({ name, class_id }));
  const { result, saved } = await autoCalculateOnClass(ASPIRANT_CLASS_ID, submitted, storedGear);
  expect(result.error).toBeNull();
  // Three own-class Signatures at 2, each with a Default Enchantment at 2:
  // 12 Merx of the 12-Merx grant, so nothing is left over. Priced on the bare
  // submission it would read 6 spent and hand back 6.
  expect(saved.commissary_reward).toBe(0);
});

test('auto-calculate keeps charging for Mods an untouched edit does not mention', async () => {
  const storedGear = [{
    name: 'S0', class_id: ASPIRANT_CLASS_ID, enchantment: null,
    mods: [{ name: 'Scope' }, { name: 'Sling' }]
  }];
  const { result, saved } = await autoCalculateOnClass(
    ASPIRANT_CLASS_ID, [{ name: 'S0', class_id: ASPIRANT_CLASS_ID }], storedGear
  );
  expect(result.error).toBeNull();
  // One own-class Signature at 2 plus its first and second Mods at 1 and 2:
  // 5 of the 12-Merx grant, leaving 7. Priced on the bare submission it would
  // read 2 spent and leave 10.
  expect(saved.commissary_reward).toBe(7);
});

test('an edit that omits the gear field still charges for stored gear', async () => {
  const { result, saved } = await autoCalculateOnClass(ASPIRANT_CLASS_ID, undefined, [
    { name: 'S0', class_id: ASPIRANT_CLASS_ID, enchantment: { source: 'default' } }
  ]);
  expect(result.error).toBeNull();
  expect(saved.commissary_reward).toBe(8);
});

test('an edit that explicitly strips its equipment is priced as stripped', async () => {
  const storedGear = [{
    name: 'S0', class_id: ASPIRANT_CLASS_ID, enchantment: { source: 'custom', name: 'Hex', description: 'd' },
    mods: [{ name: 'Scope' }]
  }];
  const { result, saved } = await autoCalculateOnClass(
    ASPIRANT_CLASS_ID,
    [{ name: 'S0', class_id: ASPIRANT_CLASS_ID, enchantment: null, mods: [{ name: ' ', description: '' }] }],
    storedGear
  );
  expect(result.error).toBeNull();
  // A bare own-class Signature: 2 of 12.
  expect(saved.commissary_reward).toBe(10);
});

// --- commissary_reward derived at creation -----------------------------
//
// The wizard sends its own agreeing commissary_reward figure, but for the
// two V1 economies createCharacter recomputes it rather than trusting the
// client's number -- the Merx grant minus what the submitted gear spends,
// with no missions yet to add to it. A disagreement between what the player
// was shown and what gets stored would be worse than the redundant
// computation. Advent keeps trusting the submitted value: nothing here
// recalculates a budget-less character's reward.
const makeServiceOnClass = () => {
  const saved = {};
  const adapter = makeAdapter([], {
    getClassContentLookupMaps: async () => ({
      gearNameToClassId: new Map(),
      gearNameToDescription: new Map(),
      abilityNameToClassId: new Map(),
      abilityNameToDescription: new Map(),
      itemsByClassId: new Map(),
      classesByName: new Map(),
      classRows: GUNSLINGER_FAMILY_AND_FORK
    }),
    saveCharacterAtomic: async (args) => {
      Object.assign(saved, args.character);
      return ok({ id: 'character-1', ...args.character });
    }
  });
  return { service: new CharacterService(adapter), saved };
};

const makeServiceOnAspirantClass = makeServiceOnClass;
const makeServiceOnAdventClass = makeServiceOnClass;

test('a created V1 character keeps the Merx it did not spend', async () => {
  // Four own-class Signatures cost 8 of the 12-Merx grant.
  const { service, saved } = makeServiceOnAspirantClass({});
  await service.createCharacter({
    name: 'Thrifty', class_id: ASPIRANT_CLASS_ID, creator_mode: 'aspirant',
    gear: Array.from({ length: 4 }, (_, i) => ({ name: `S${i}`, class_id: ASPIRANT_CLASS_ID })),
    commissary_reward: 0, trait0: 'brave', trait1: 'calm', trait2: 'alert'
  }, { id: 'profile-1' });
  expect(saved.commissary_reward).toBe(4);
});

test('a created Advent character keeps the reward it submitted', async () => {
  const { service, saved } = makeServiceOnAdventClass({});
  await service.createCharacter({
    name: 'Legacy', class_id: ADVENT_CLASS_ID, creator_mode: 'advent',
    gear: [], commissary_reward: 7
  }, { id: 'profile-1' });
  expect(saved.commissary_reward).toBe(7);
});

// Review round 1, Finding 1: the classic/expert create form submits gear as
// bare "ClassName::Item" strings with no class_id at all
// (views/partials/character-class-gear.handlebars:9), and a string has no
// `.class_id` for isCrossClass to read, so an unresolved string always priced
// as own-class -- 3 own-class (6 Merx) + 3 cross-class (which should be 9,
// not 6, at 3 each) would wrongly total 12 instead of 15 and slide under the
// 12-Merx grant. createCharacter must resolve gear to real class_ids (the
// same way saveCharacterAtomic and the reward derivation already do) before
// the economy gate ever sees it.
test('string-format gear is resolved to its real class before the economy gate prices it', async () => {
  const calls = [];
  const gearNameToClassId = new Map([
    ['Own0', ASPIRANT_CLASS_ID], ['Own1', ASPIRANT_CLASS_ID], ['Own2', ASPIRANT_CLASS_ID],
    ['Cross0', 'other-class'], ['Cross1', 'other-class'], ['Cross2', 'other-class']
  ]);
  const adapter = makeAdapter(calls, {
    getClassContentLookupMaps: async () => ({
      gearNameToClassId,
      gearNameToDescription: new Map(),
      abilityNameToClassId: new Map(),
      abilityNameToDescription: new Map(),
      itemsByClassId: new Map(),
      classesByName: new Map(),
      classRows: GUNSLINGER_FAMILY_AND_FORK
    })
  });
  const service = new CharacterService(adapter);
  const result = await service.createCharacter({
    name: 'Mixed', class_id: ASPIRANT_CLASS_ID, creator_mode: 'aspirant',
    gear: ['A::Own0', 'A::Own1', 'A::Own2', 'B::Cross0', 'B::Cross1', 'B::Cross2'],
    commissary_reward: 0
  }, { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toMatch(/Merx/);
});

// Four own-class Signatures cost 8 of the 12-Merx grant; priced as the
// cross-class copies the global map points at, they would cost all 12.
test('string gear with no class id is priced against the character\'s own class before the global map', async () => {
  const signatureNames = ['S0', 'S1', 'S2', 'S3'];
  const saved = {};
  const service = new CharacterService(makeAdapter([], {
    getClassContentLookupMaps: async () => ({
      gearNameToClassId: new Map(signatureNames.map(name => [name, 'other-class'])),
      gearNameToDescription: new Map(),
      abilityNameToClassId: new Map(),
      abilityNameToDescription: new Map(),
      itemsByClassId: new Map([
        [ASPIRANT_CLASS_ID, { gear: new Map(signatureNames.map(name => [name, null])), abilities: new Map() }],
        ['other-class', { gear: new Map(signatureNames.map(name => [name, null])), abilities: new Map() }]
      ]),
      classesByName: new Map([['gunslinger', [ASPIRANT_CLASS_ID]]]),
      classRows: GUNSLINGER_FAMILY_AND_FORK
    }),
    saveCharacterAtomic: async (args) => {
      Object.assign(saved, args.character);
      return ok({ id: 'character-1', ...args.character });
    }
  }));
  const result = await service.createCharacter({
    name: 'Legacy Form', class_id: ASPIRANT_CLASS_ID, creator_mode: 'aspirant',
    gear: signatureNames.map(name => `Gunslinger::${name}`),
    commissary_reward: 0, trait0: 'brave', trait1: 'calm', trait2: 'alert'
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  expect(saved.commissary_reward).toBe(4);
});

// Task 5: an Aspiring character's three chosen Signatures are its own-class
// answer; anything else -- including a fourth Signature the grant can still
// afford -- prices at the cross-class rate.
test('a created aspiring character prices its fourth Signature against the pool', async () => {
  const { service, saved } = makeServiceOnClass();
  await service.createCharacter({
    name: 'Vesper', creator_mode: 'aspiring', class_id: null,
    pseudo_class: { name: 'Ashwalker', tagline: '', description: '' },
    aspiring_signatures: [
      { class_id: 'a', name: 'A' },
      { class_id: 'b', name: 'B' },
      { class_id: 'c', name: 'C' }
    ],
    gear: [
      { name: 'A', class_id: 'a' },
      { name: 'B', class_id: 'b' },
      { name: 'C', class_id: 'c' },
      { name: 'D', class_id: 'd' }
    ],
    trait0: 'brave', trait1: 'calm', trait2: 'alert',
    commissary_reward: 0
  }, { id: 'profile-1' });
  // Three own-class picks at 2 (6) plus one cross-class fourth at 3 (9) of the
  // 10-Merx grant leaves 1 -- priced against an empty pool the fourth would
  // misread as own-class too and leave 2.
  expect(saved.commissary_reward).toBe(1);
});

test('an auto-calculated aspiring update recomputes commissary_reward from the stored pool', async () => {
  const pool = [
    { class_id: 'a', name: 'A' },
    { class_id: 'b', name: 'B' },
    { class_id: 'c', name: 'C' }
  ];
  let saved = null;
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({
      id: 'character-1', creator_id: 'profile-1', class_id: null, creator_mode: 'aspiring',
      abilities: [], gear: [], aspiring_signatures: pool
    }),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat: undefined, error: null }),
    saveCharacterAtomic: async (args) => { saved = args.character; return ok({ id: 'character-1' }); }
  }));
  const gear = [
    { name: 'A', class_id: 'a' },
    { name: 'B', class_id: 'b' },
    { name: 'C', class_id: 'c' },
    { name: 'D', class_id: 'd' }
  ];
  const result = await service.updateCharacter('character-1', {
    name: 'Vesper', creator_mode: 'aspiring', gear, auto_calculate: true,
    trait0: 'brave', trait1: 'calm', trait2: 'alert'
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  // The submitted payload carries no pool at all (Step 4 deletes it on an
  // update), so this figure can only come from existing.data.aspiring_
  // signatures -- reading characterInput's (absent) pool instead would price
  // the fourth Signature as own-class too and leave 2, not 1.
  expect(saved.commissary_reward).toBe(1);
  // save_character_atomic treats a PRESENT aspiring_signatures key as
  // authoritative and an absent one as "keep whatever is stored" -- so a
  // present empty key reaching it here would delete the character's invented
  // Class, while the absence this asserts preserves it.
  expect('aspiring_signatures' in saved).toBe(false);
});

// The classic/expert edit form has no creator_mode field at all, so its
// payload never carries one. Guards updateCharacter's own class_id-style
// preservation: without it, normalizeCharacterInput coerces the absent key
// to explicit null and that null reaches the save, which for an aspiring
// character (class_id already null) is the only signal economyFor has --
// silently reverting it to the advent economy on its next edit.
test('an update never drops creator_mode from an aspiring character', async () => {
  let saved = null;
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({
      id: 'character-1', creator_id: 'profile-1', class_id: null, creator_mode: 'aspiring',
      abilities: [], gear: [], aspiring_signatures: [
        { class_id: 'a', name: 'A' }, { class_id: 'b', name: 'B' }, { class_id: 'c', name: 'C' }
      ]
    }),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat: undefined, error: null }),
    saveCharacterAtomic: async (args) => { saved = args.character; return ok({ id: 'character-1' }); }
  }));
  // No creator_mode key at all -- matches what the classic edit form sends.
  const result = await service.updateCharacter('character-1', {
    name: 'Vesper', trait0: 'brave', trait1: 'calm', trait2: 'alert'
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  expect(saved.creator_mode).toBe('aspiring');
});

// updateCharacter threads the stored class's content_format into
// normalizeCharacterInput, on the one getClassRulesVersion query it already
// makes, so an aspirant-content character's edit is judged under the aspirant
// economy. An edit enforces no Merx budget: a played character owns mission
// rows this call cannot fetch, so a check against the bare grant would refuse
// a purchase its mission income could fund. Nor does anything enforce the
// Signature Cap, which limits what a character brings on a mission, not what
// it owns.
const aspirantUpdateAdapter = (calls) => makeAdapter(calls, {
  getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: ASPIRANT_CLASS_ID, abilities: [] }),
  getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'aspirant', error: null })
});

test('an aspirant-content character may own more Signatures than a mission allows', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: ASPIRANT_CLASS_ID, abilities: [] }),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'aspirant', error: null }),
    saveCharacterAtomic: async () => ok({ id: 'character-1' })
  }));
  const gear = Array.from({ length: 13 }, (_, i) => ({ name: `S${i}`, class_id: ASPIRANT_CLASS_ID }));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ASPIRANT_CLASS_ID, gear,
    trait0: 'brave', trait1: 'calm', trait2: 'alert'
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
});

test('an update does not refuse a purchase earned Merx could fund', async () => {
  const calls = [];
  const service = new CharacterService(aspirantUpdateAdapter(calls));
  // 7 own-class Signatures spend 14 Merx -- over the bare 12-Merx grant, which
  // would fail if the budget were enforced here -- so the save must go through:
  // a character only reaches 7 Signatures by having earned Merx from missions,
  // and refusing this save would refuse a purchase that Merx paid for.
  const gear = Array.from({ length: 7 }, (_, i) => ({ name: `S${i}`, class_id: ASPIRANT_CLASS_ID }));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ASPIRANT_CLASS_ID, gear,
    trait0: 'brave', trait1: 'calm', trait2: 'alert'
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
});

// An update resolves no gear before it saves. These payloads submit no
// abilities, so the only getClassContentLookupMaps call they make is
// saveCharacterAtomic's own, and it happens exactly once regardless of gear
// count or economy. Pinning the count at 1 (not 0) for BOTH an advent and an
// aspirant-content update, rather than checking just one economy, proves no
// economy triggers a second, economy-gated read.
const expectExactlyOneCatalogueFetch = async (contentFormat, classId) => {
  const calls = [];
  const adapter = makeAdapter(calls, {
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: classId, abilities: [] }),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat, error: null }),
    getClassContentLookupMaps: async () => {
      calls.push(['getClassContentLookupMaps']);
      return {
        gearNameToClassId: new Map(),
        gearNameToDescription: new Map(),
        abilityNameToClassId: new Map(),
        abilityNameToDescription: new Map(),
        itemsByClassId: new Map(),
        classesByName: new Map(),
        classRows: GUNSLINGER_FAMILY_AND_FORK
      };
    },
    saveCharacterAtomic: async () => ok({ id: 'character-1' })
  });
  const service = new CharacterService(adapter);
  const gear = Array.from({ length: 5 }, (_, i) => ({ name: `S${i}`, class_id: classId }));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: classId, gear,
    trait0: 'brave', trait1: 'calm', trait2: 'alert'
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  expect(calls.filter(c => c[0] === 'getClassContentLookupMaps')).toHaveLength(1);
};

test('an advent update fetches the class catalogue exactly once, never a second time for the cap', async () => {
  await expectExactlyOneCatalogueFetch('advent', ADVENT_CLASS_ID);
});

test('an aspirant-content update fetches the class catalogue exactly once too', async () => {
  await expectExactlyOneCatalogueFetch('aspirant', ASPIRANT_CLASS_ID);
});

// --- Task 8: validateStatLimits (util/stat-caps.js via services/character/
// input.js) wired into both save paths -----------------------------------
const aspirantCreateAdapter = (calls, { classRows = GUNSLINGER_FAMILY_AND_FORK } = {}) => makeAdapter(calls, {
  getClassContentLookupMaps: async () => {
    calls.push(['getClassContentLookupMaps']);
    return {
      gearNameToClassId: new Map(),
      gearNameToDescription: new Map(),
      abilityNameToClassId: new Map(),
      abilityNameToDescription: new Map(),
      itemsByClassId: new Map(),
      classesByName: new Map(),
      classRows
    };
  }
});

// calm -> will, alert -> sensory, giving -> spirit (util/enclave-consts.js
// personalityMap), satisfying validateTraits' "exactly 3, no shared Stat"
// rule for the non-advent economies these tests exercise.
const aspirantCreatePayload = (overrides = {}) => ({
  name: 'Hero', class_id: ASPIRANT_CLASS_ID, creator_mode: 'aspirant',
  trait0: 'calm', trait1: 'alert', trait2: 'giving',
  commissary_reward: 0,
  ...overrides
});

test('createCharacter refuses a V1 payload whose stats breach a Cap', async () => {
  const calls = [];
  const service = new CharacterService(aspirantCreateAdapter(calls));
  // might carries no Trait, so its Cap is the base 5 (util/stat-caps.js).
  const result = await service.createCharacter(aspirantCreatePayload({ might: 6 }), { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toMatch(/Cap/);
});

test('createCharacter refuses a V1 payload that exceeds the creation allotment', async () => {
  const calls = [];
  const service = new CharacterService(aspirantCreateAdapter(calls));
  // will(3) + arcane(3) + skill(2) totals 8 Stat pluses against a level-1
  // aspirant allotment of 6 (CREATION_PLUSES.aspirant). None of the three
  // exceeds its own Cap of 5-or-6, and none exceeds the +++ creation ceiling
  // of 3, so only the allotment check can be what refuses this.
  const result = await service.createCharacter(aspirantCreatePayload({
    will: 3, arcane: 3, skill: 2
  }), { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toMatch(/allotment/i);
});

test('createCharacter fetches the class catalogue exactly once, Stat validation included', async () => {
  const calls = [];
  const service = new CharacterService(aspirantCreateAdapter(calls));
  const result = await service.createCharacter(aspirantCreatePayload({ will: 2, arcane: 1 }), { id: 'profile-1' });
  expect(result.error).toBeNull();
  expect(calls.filter(c => c[0] === 'getClassContentLookupMaps')).toHaveLength(1);
});

// Fix round 1: the allotment used to be checked against a class-spread-
// adjusted "assigned" figure, so a class's stat_spread could change the
// verdict -- that was the bug (a real spread let a total four over the book's
// maximum pass). The fix compares the stored total directly, which has no
// parameter for a spread to occupy, so this pins that two classes with
// different stat_spread values, given the identical submitted Stats, produce
// the identical verdict.
test("createCharacter's allotment verdict does not depend on the class's stat_spread", async () => {
  const runWith = async (statSpread) => {
    const calls = [];
    const classRows = GUNSLINGER_FAMILY_AND_FORK.map(row =>
      row.id === ASPIRANT_CLASS_ID ? { ...row, stat_spread: statSpread } : row);
    const service = new CharacterService(aspirantCreateAdapter(calls, { classRows }));
    return service.createCharacter(aspirantCreatePayload({ will: 3, arcane: 3, skill: 2 }), { id: 'profile-1' });
  };

  const bare = await runWith({});
  const generous = await runWith({ arcane: 1, sensory: 2 });
  expect(bare.data).toBeNull();
  expect(generous.data).toBeNull();
  expect(bare.error).toBe(generous.error);
  expect(bare.error).toMatch(/allotment/i);
});

const aspirantStatUpdateAdapter = (calls) => makeAdapter(calls, {
  getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: ASPIRANT_CLASS_ID, abilities: [] }),
  getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'aspirant', error: null })
});

test('updateCharacter refuses a Cap breach', async () => {
  const calls = [];
  const service = new CharacterService(aspirantStatUpdateAdapter(calls));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ASPIRANT_CLASS_ID,
    trait0: 'calm', trait1: 'alert', trait2: 'giving',
    might: 6
  }, { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toMatch(/Cap/);
});

// enforceCreationAllotment: false on the update path (services/character/
// service.js) means this is accepted even though 5+3+3=11 Stat pluses total
// would fail the same level-1 allotment of 6 that refused it above at
// creation -- a levelled or Cap-purchased character legitimately sits above
// that budget, and updateCharacter has no way to know which happened.
test('updateCharacter accepts stats that would breach the creation allotment', async () => {
  const calls = [];
  const service = new CharacterService(aspirantStatUpdateAdapter(calls));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ASPIRANT_CLASS_ID,
    trait0: 'calm', trait1: 'alert', trait2: 'giving',
    will: 5, arcane: 3, skill: 3
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
});

// The update path must not fetch any class data for the Stat Cap check:
// enforceCreationAllotment is false, so the allotment (the only check that
// would ever have used a class's stat_spread) is never run, and a lookup
// here would cost every V1 edit a query for nothing (see the comment on
// updateCharacter in service.js).
test('updateCharacter does not fetch the class catalogue for the Stat Cap check', async () => {
  const calls = [];
  const service = new CharacterService(aspirantStatUpdateAdapter(calls));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ASPIRANT_CLASS_ID,
    trait0: 'calm', trait1: 'alert', trait2: 'giving',
    will: 2
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  expect(calls.filter(c => c[0] === 'getClassContentLookupMaps')).toHaveLength(0);
});

test('an advent create is unaffected by an out-of-range Stat', async () => {
  const { service, saved } = makeServiceOnAdventClass();
  const result = await service.createCharacter({
    name: 'Legacy', class_id: ADVENT_CLASS_ID, creator_mode: 'advent',
    gear: [], commissary_reward: 7, might: 999
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  expect(saved.might).toBe(999);
});

test('an advent update is unaffected by an out-of-range Stat', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({ id: 'character-1', creator_id: 'profile-1', class_id: ADVENT_CLASS_ID, abilities: [], gear: [] }),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'advent', error: null }),
    saveCharacterAtomic: async (args) => ok({ id: 'character-1', ...args.character })
  }));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ADVENT_CLASS_ID, gear: [], might: 999
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
});

// The wizard sends type on every aspiring ability
// (public/js/character-wizard.js:3225,3228), but both write paths projected
// abilities down to {name, class_id, description}. A dropped tag makes an
// aspiring character's abilities indistinguishable from any other's.
test('reconcileAbilities persists the core/advanced tag', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls));
  await service.reconcileAbilities('character-1', [
    { name: 'Dodge', class_id: 'class-a', type: 'core' },
    { name: 'Overdrive', class_id: 'class-b', type: 'advanced' }
  ]);
  const inserted = calls.find(c => c[0] === 'insertChildRows' && c[1] === 'class_abilities');
  expect(inserted[3]).toEqual([
    { name: 'Dodge', class_id: 'class-a', description: null, type: 'core' },
    { name: 'Overdrive', class_id: 'class-b', description: null, type: 'advanced' }
  ]);
});

// An untagged ability is core. Advent characters submit no type at all, and a
// null would violate the NOT NULL added by 20260913000000.
test('an ability submitted without a type defaults to core', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls));
  await service.reconcileAbilities('character-1', [{ name: 'Dodge', class_id: 'class-a' }]);
  const inserted = calls.find(c => c[0] === 'insertChildRows' && c[1] === 'class_abilities');
  expect(inserted[3][0].type).toBe('core');
});

// type is an attribute, not identity: retagging an existing ability must update
// the row in place rather than delete and reinsert it, or character_perks
// (class_ability_id ON DELETE CASCADE) is destroyed.
test('retagging an ability updates the row instead of replacing it', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getChildRows: async (table, id) => {
      calls.push(['getChildRows', table, id]);
      return ok([{ id: 'row-1', name: 'Dodge', class_id: 'class-a', description: null, type: 'core' }]);
    }
  }));
  await service.reconcileAbilities('character-1', [{ name: 'Dodge', class_id: 'class-a', type: 'advanced' }]);
  expect(calls.some(c => c[0] === 'deleteChildRows' && c[3].length)).toBe(false);
  const updated = calls.find(c => c[0] === 'updateChildRow');
  expect(updated[3]).toEqual({ type: 'advanced' });
});

// type is an attribute, not identity: the edit form submits abilities with no
// type at all, so a save that says nothing about type must leave the stored tag
// alone rather than silently retagging an advanced ability core.
test('an ability submitted without a type keeps the stored type of an existing row', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getChildRows: async (table, id) => {
      calls.push(['getChildRows', table, id]);
      return ok([{ id: 'row-1', name: 'Dodge', class_id: 'class-a', description: null, type: 'advanced' }]);
    }
  }));
  await service.reconcileAbilities('character-1', [{ name: 'Dodge', class_id: 'class-a' }]);
  expect(calls.some(c => c[0] === 'updateChildRow' && c[3].type === 'core')).toBe(false);
  expect(calls.some(c => c[0] === 'deleteChildRows' && c[3].length)).toBe(false);
  expect(calls.some(c => c[0] === 'insertChildRows' && c[3].length)).toBe(false);
});

// --- Task 9: the ability cap and Perk balance wired into both save paths ---
//
// A new character must be legal
// outright (enforceAbilityLimits: true), but an edit delegates to Task 10's
// ratchet (enforceAbilityLimits: false) so an already-breaching character
// stays editable.

test('createCharacter refuses a V1 payload over the Ability cap', async () => {
  const calls = [];
  const service = new CharacterService(aspirantCreateAdapter(calls));
  // 7 own-class Core Abilities breach the aspirant cap of 6 outright, whether
  // or not the Perk balance would also object.
  const abilities = Array.from({ length: 7 }, (_, i) => ({ name: `A${i}`, class_id: ASPIRANT_CLASS_ID, type: 'core' }));
  const result = await service.createCharacter(aspirantCreatePayload({ abilities }), { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toMatch(/7 Abilities, and the cap is 6/);
});

test('createCharacter refuses a V1 payload over its Perk balance', async () => {
  const calls = [];
  const service = new CharacterService(aspirantCreateAdapter(calls));
  // Aspirant's first three Core Abilities are free; a fourth Core and an
  // Advanced spend 1 and 2 respectively -- 3 Perks against the aspirant
  // grant of 1.
  const abilities = [
    { name: 'A0', class_id: ASPIRANT_CLASS_ID, type: 'core' },
    { name: 'A1', class_id: ASPIRANT_CLASS_ID, type: 'core' },
    { name: 'A2', class_id: ASPIRANT_CLASS_ID, type: 'core' },
    { name: 'A3', class_id: ASPIRANT_CLASS_ID, type: 'core' },
    { name: 'A4', class_id: ASPIRANT_CLASS_ID, type: 'advanced' }
  ];
  const result = await service.createCharacter(aspirantCreatePayload({ abilities }), { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toMatch(/Perks spent of 1 earned/);
});

test('createCharacter accepts a V1 payload within the Ability cap and Perk balance', async () => {
  const calls = [];
  const service = new CharacterService(aspirantCreateAdapter(calls));
  const abilities = [
    { name: 'A0', class_id: ASPIRANT_CLASS_ID, type: 'core' },
    { name: 'A1', class_id: ASPIRANT_CLASS_ID, type: 'core' },
    { name: 'A2', class_id: ASPIRANT_CLASS_ID, type: 'core' }
  ];
  const result = await service.createCharacter(aspirantCreatePayload({ abilities }), { id: 'profile-1' });
  expect(result.error).toBeNull();
});

// An aspiring character's three chosen Abilities are its own-class answer,
// matched on class_id AND name (util/character-derived.js#tagAbilities),
// exactly the pair util/merx-economy.js's inAspiringPool uses for Signatures.
// An ability outside the pool prices at the cross-class rate even though the
// pool can still afford it -- an empty-pool bug would price it own-class
// instead and let this through.
test('a created aspiring character prices an Ability outside the pool at the cross-class rate', async () => {
  const { service } = makeServiceOnClass();
  const pool = [
    { class_id: 'a', name: 'A' },
    { class_id: 'b', name: 'B' },
    { class_id: 'c', name: 'C' }
  ];
  const result = await service.createCharacter({
    name: 'Vesper', creator_mode: 'aspiring', class_id: null,
    pseudo_class: { name: 'Ashwalker', tagline: '', description: '' },
    aspiring_signatures: pool,
    aspiring_abilities: pool,
    gear: [],
    abilities: [
      { name: 'A', class_id: 'a', type: 'core' },
      { name: 'B', class_id: 'b', type: 'core' },
      { name: 'Outsider', class_id: 'd', type: 'core' }
    ],
    trait0: 'brave', trait1: 'calm', trait2: 'alert',
    commissary_reward: 0
  }, { id: 'profile-1' });
  // 2 in-pool Core at 1 each, plus the out-of-pool Core at the cross-class
  // rate of 3: 5 Perks against the aspiring grant of 3.
  expect(result.data).toBeNull();
  expect(result.error).toMatch(/5 Perks spent of 3 earned/);
});

test('a created aspiring character prices all three pool Abilities as own-class', async () => {
  const { service, saved } = makeServiceOnClass();
  const pool = [
    { class_id: 'a', name: 'A' },
    { class_id: 'b', name: 'B' },
    { class_id: 'c', name: 'C' }
  ];
  const result = await service.createCharacter({
    name: 'Vesper', creator_mode: 'aspiring', class_id: null,
    pseudo_class: { name: 'Ashwalker', tagline: '', description: '' },
    aspiring_signatures: pool,
    aspiring_abilities: pool,
    gear: [],
    abilities: [
      { name: 'A', class_id: 'a', type: 'core' },
      { name: 'B', class_id: 'b', type: 'core' },
      { name: 'C', class_id: 'c', type: 'core' }
    ],
    trait0: 'brave', trait1: 'calm', trait2: 'alert',
    commissary_reward: 0
  }, { id: 'profile-1' });
  // 3 own-class Core Abilities at 1 each spend exactly the 3-Perk grant.
  expect(result.error).toBeNull();
  // Derived for display only -- never a stored column.
  expect('perks' in saved).toBe(false);
});

// The update path delegates the ability cap and Perk balance to Task 10's
// ratchet: an absolute check here would refuse every save by an already-
// breaching character, exactly as the Merx budget is left unenforced on an
// edit. Reuses aspirantUpdateAdapter, whose stored character carries `abilities: []` -- a LEGAL build,
// so going to 7 is a fresh breach, not a grandfathered one, and the ratchet
// (below) refuses it same as a creation would.
test('an update introducing a fresh Ability-cap breach is refused', async () => {
  const calls = [];
  const service = new CharacterService(aspirantUpdateAdapter(calls));
  const abilities = Array.from({ length: 7 }, (_, i) => ({ name: `A${i}`, class_id: ASPIRANT_CLASS_ID, type: 'core' }));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ASPIRANT_CLASS_ID, abilities,
    trait0: 'brave', trait1: 'calm', trait2: 'alert'
  }, { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toMatchObject({ status: 400 });
  expect(result.error.message).toMatch(/cap/);
});

// --- Task 10: the ratchet on the update path ----------------------------
//
// A character already outside the ability cap must stay renameable and
// editable forever -- grandfathered, not locked out -- while a save that
// makes the breach WORSE is refused. Aisuna Kor-Ragna: 6 Abilities under the
// advent economy (cap 3, util/perk-economy.js#ABILITY_CAP), overage 3.
const AISUNA_ABILITIES = Array.from({ length: 6 }, (_, i) => ({
  id: `ability-${i}`, class_id: ADVENT_CLASS_ID, name: `Ability ${i}`, type: 'core'
}));

const aisunaAdapter = (calls) => makeAdapter(calls, {
  getCharacter: async () => ok({
    id: 'character-1', creator_id: 'profile-1', class_id: ADVENT_CLASS_ID, creator_mode: null,
    name: 'Aisuna Kor-Ragna', level: 1, gear: [], common_items: [], stat_cap_purchases: {},
    aspiring_abilities: [], aspiring_signatures: [],
    abilities: AISUNA_ABILITIES, ability_perks: []
  })
});

const submittedAbilityPayload = (count) => Array.from({ length: count }, (_, i) => ({
  name: `Ability ${i}`, class_id: ADVENT_CLASS_ID
}));

test('a grandfathered over-cap character still saves unchanged', async () => {
  const calls = [];
  const service = new CharacterService(aisunaAdapter(calls));
  const result = await service.updateCharacter('character-1', {
    name: 'Aisuna Kor-Ragna', class_id: ADVENT_CLASS_ID, abilities: submittedAbilityPayload(6)
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
});

test('a grandfathered character cannot add a seventh ability', async () => {
  const calls = [];
  const service = new CharacterService(aisunaAdapter(calls));
  const result = await service.updateCharacter('character-1', {
    name: 'Aisuna Kor-Ragna', class_id: ADVENT_CLASS_ID, abilities: submittedAbilityPayload(7)
  }, { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toMatchObject({ status: 400 });
  expect(result.error.message).toMatch(/cap/);
});

test('a grandfathered character may drop an ability', async () => {
  const calls = [];
  const service = new CharacterService(aisunaAdapter(calls));
  const result = await service.updateCharacter('character-1', {
    name: 'Aisuna Kor-Ragna', class_id: ADVENT_CLASS_ID, abilities: submittedAbilityPayload(5)
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
});

// --- Task 10 / controller ruling: classFamilyOf wired through the service
// layer -----------------------------------------------------------------
//
// An ability row can carry an earlier or later version of the character's
// OWN class as its class_id -- 22 of 327 live characters hold exactly such a
// row. Without classFamilyOf (util/class-family.js#computeVersionFamily),
// tagAbilities (util/character-derived.js) falls back to a raw class_id
// comparison and mis-tags a same-family pick cross-class, pricing it 3 Perks
// instead of free -- which the ratchet just above would then refuse as a
// fresh perk-deficit breach that is not real. gunslinger-v1/gunslinger-v2
// (GUNSLINGER_FAMILY_AND_FORK) are the same class's two versions: same
// rules_edition and content_format, linked by base_class_id.
test('an ability carried over from the same version family prices as own-class, not cross-class', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({
      id: 'character-1', creator_id: 'profile-1', class_id: ADVENT_CLASS_ID, creator_mode: null,
      level: 1, gear: [], common_items: [], stat_cap_purchases: {},
      aspiring_abilities: [], aspiring_signatures: [],
      abilities: [{ id: 'a1', class_id: ADVENT_CLASS_ID, name: 'Quickdraw', type: 'core' }],
      ability_perks: []
    }),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'advent', error: null }),
    getClassFamilyRows: async () => ok(GUNSLINGER_FAMILY_AND_FORK)
  }));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ADVENT_CLASS_ID,
    abilities: [
      { name: 'Quickdraw', class_id: ADVENT_CLASS_ID },
      // gunslinger-v2: the same class's v2 fork -- same version family,
      // a different class_id.
      { name: 'Trick Shot', class_id: 'gunslinger-v2' }
    ]
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
});

// --- The economy gate prices RESOLVED abilities --------------------------
//
// Every other ability fixture in this file hand-supplies `class_id` and
// `type`. The classic/expert form does not: it submits an ability as a bare
// "ClassName::AbilityName" string carrying neither (views/partials/character-
// class-abilities.handlebars). tagAbilities (util/character-derived.js) reads
// exactly those two fields, so an unresolved list tags every ability
// own-class Core -- and for an aspirant character an own-class Core is one of
// the three the economy gives away (FREE_CORE_ABILITIES, util/perk-economy.js),
// i.e. free. Resolving the list before the gate is what makes the bare form
// cost what it should.
const SNIPER_CLASS_ID = 'sniper-aspirant-v1';
const BARE_STRING_CLASS_ROWS = [
  ...GUNSLINGER_FAMILY_AND_FORK,
  // A different class in the same edition and content format, so it is not in
  // the Gunslinger version family and a pick from it is genuinely cross-class.
  {
    id: SNIPER_CLASS_ID, name: 'Sniper', rules_edition: 'aspirant',
    rules_version: 'v1', content_format: 'aspirant', base_class_id: null
  }
];

const bareStringMaps = () => ({
  gearNameToClassId: new Map(),
  gearNameToDescription: new Map(),
  abilityNameToClassId: new Map([['Cross Shot', SNIPER_CLASS_ID], ['Quick Draw', ASPIRANT_CLASS_ID]]),
  abilityNameToDescription: new Map(),
  itemsByClassId: new Map([
    [ASPIRANT_CLASS_ID, { gear: new Map(), abilities: new Map([['Quick Draw', 'Draw first.']]) }],
    [SNIPER_CLASS_ID, { gear: new Map(), abilities: new Map([['Cross Shot', 'Shoot far.']]) }]
  ]),
  classesByName: new Map([['gunslinger', [ASPIRANT_CLASS_ID]], ['sniper', [SNIPER_CLASS_ID]]]),
  classRows: BARE_STRING_CLASS_ROWS
});

const createWithBareAbilities = (abilities) => new CharacterService(makeAdapter([], {
  getClassContentLookupMaps: async () => bareStringMaps()
})).createCharacter({
  name: 'Hero', class_id: ASPIRANT_CLASS_ID, creator_mode: 'aspirant',
  trait0: 'calm', trait1: 'alert', trait2: 'giving',
  commissary_reward: 0, abilities
}, { id: 'profile-1' });

test('a bare "Class::Ability" string from another class is priced at the cross-class rate on create', async () => {
  const result = await createWithBareAbilities(['Sniper::Cross Shot']);
  expect(result.data).toBeNull();
  // 3 is ABILITY_PRICE.cross.core against an aspirant's level-1 grant of 1
  // (PERK_GRANT, util/perk-economy.js). Tagged own-class -- which is what an
  // unresolved list produces -- this same pick is a free Core and the
  // creation is accepted, so the figure is what pins the fix.
  expect(result.error).toMatch(/3 Perks spent of 1 earned/);
});

test('a bare "Class::Ability" string from the character\'s own class stays free on create', async () => {
  const result = await createWithBareAbilities(['Gunslinger::Quick Draw']);
  expect(result.error).toBeNull();
});

// The ratchet compared the stored rows (which carry class_id and type) with
// the raw submission (which carries neither), so a clean character could add a
// cross-class ability, register no new breach, save, and be grandfathered from
// then on -- while its own page, reading the stored rows, called the result
// illegal.
test('adding a bare cross-class ability to a clean character is refused, not grandfathered', async () => {
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({
      id: 'character-1', creator_id: 'profile-1', class_id: ASPIRANT_CLASS_ID, creator_mode: 'aspirant',
      level: 1, gear: [], common_items: [], stat_cap_purchases: {},
      aspiring_abilities: [], aspiring_signatures: [], abilities: [], ability_perks: []
    }),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'aspirant', error: null }),
    getClassFamilyRows: async () => ok(BARE_STRING_CLASS_ROWS),
    getClassContentLookupMaps: async () => bareStringMaps()
  }));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ASPIRANT_CLASS_ID, abilities: ['Sniper::Cross Shot'],
    trait0: 'calm', trait1: 'alert', trait2: 'giving'
  }, { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toMatchObject({ status: 400 });
  expect(result.error.message).toMatch(/3 Perks spent of 1 earned/);
});

// --- The ratchet scores each side at its own level ------------------------
//
// `overage` is what the ratchet compares precisely so that levelling up and
// spending the newly-earned Perk saves cleanly. Scoring the submission against
// the STORED level defeats that: the two Perks below cost exactly the two an
// aspirant character has earned by level 2 (PERK_GRANT 1 + PERKS_PER_LEVEL),
// but only one at the level the save replaces.
test('a save that raises the level may spend the Perk that level earns', async () => {
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({
      id: 'character-1', creator_id: 'profile-1', class_id: ASPIRANT_CLASS_ID, creator_mode: 'aspirant',
      level: 1, gear: [], common_items: [], stat_cap_purchases: {},
      aspiring_abilities: [], aspiring_signatures: [],
      abilities: [{ id: 'ability-1', class_id: ASPIRANT_CLASS_ID, name: 'Quick Draw', type: 'core' }],
      ability_perks: []
    }),
    getClassRulesVersion: async () => ({ data: 'v2', contentFormat: 'aspirant', error: null }),
    getClassFamilyRows: async () => ok(BARE_STRING_CLASS_ROWS),
    getClassContentLookupMaps: async () => bareStringMaps()
  }));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ASPIRANT_CLASS_ID, level: 2,
    abilities: ['Gunslinger::Quick Draw'],
    trait0: 'calm', trait1: 'alert', trait2: 'giving',
    ability_perks: [
      { class_ability_id: 'ability-1', text: 'Hits harder.' },
      { class_ability_id: 'ability-1', text: 'Hits faster.' }
    ]
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
});

// --- The ratchet on the level-up path -------------------------------------
//
// Two completed missions legitimately earn level 2 and one Perk. Attaching
// two Perks must fail the economy ratchet before the atomic commit.
test('levelUp refuses a Perk the character has not earned', async () => {
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({
      id: 'character-1', creator_id: 'profile-1', class_id: ADVENT_CLASS_ID, creator_mode: null,
      level: 1, completed_missions: 0, commissary_reward: 0, gear: [], common_items: [],
      abilities: [{ id: 'ab-1', class_id: ADVENT_CLASS_ID, name: 'Quickdraw', type: 'core' }],
      ability_perks: []
    }),
    getRealMissions: async () => ok([{ outcome: 'success' }, { outcome: 'success' }]),
    getClassRulesVersion: async () => ({ data: 'v2', contentFormat: 'advent', error: null }),
    getClassFamilyRows: async () => ok(GUNSLINGER_FAMILY_AND_FORK),
    fetchAllowedAbilityIds: async () => ok([{ id: 'ab-1' }]),
    levelUpAtomic: async () => { throw new Error('levelUpAtomic must not be reached by an unaffordable level-up'); }
  }));
  const result = await service.levelUp(CREATOR, 'character-1', {
    level: 2,
    ability_perks: [{ class_ability_id: 'ab-1', text: 'New perk', ref: 'r1' }, { class_ability_id: 'ab-1', text: 'Second perk', ref: 'r2' }]
  });
  expect(result.data).toBeNull();
  expect(result.error).toMatchObject({ status: 400 });
  expect(result.error.message).toMatch(/2 Perks spent of 1 earned/);
});

// --- classFamilyOf on the create path -------------------------------------
//
// Unlocks span a whole version family, so the ability picker offers another
// version of the character's own class. Without classFamilyOf the gate falls
// back to a raw class_id comparison and tags such a pick cross-class, which
// disagrees with the character page about the very build it just accepted --
// an advent character carrying it would wrongly get the soft "not available
// in this edition" notice (util/perk-economy.js#CROSS_CLASS_EDITION_RULE) for
// an ability that is genuinely its own class at another version.
// gunslinger-v1/gunslinger-v2 are one family.
test('an ability from another version of the character\'s own class is own-class on create', async () => {
  const service = new CharacterService(makeAdapter([], {
    getClassContentLookupMaps: async () => ({
      gearNameToClassId: new Map(),
      gearNameToDescription: new Map(),
      abilityNameToClassId: new Map([['Trick Shot', 'gunslinger-v2']]),
      abilityNameToDescription: new Map(),
      itemsByClassId: new Map(),
      classesByName: new Map(),
      classRows: GUNSLINGER_FAMILY_AND_FORK
    })
  }));
  const result = await service.createCharacter({
    name: 'Hero', class_id: ADVENT_CLASS_ID, creator_mode: 'advent', commissary_reward: 0,
    abilities: [{ name: 'Trick Shot', class_id: 'gunslinger-v2', type: 'core' }]
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
});

// Resolving abilities before the gate must not cost a second catalogue read:
// updateCharacter fetches the maps at most once and hands them to
// saveCharacterAtomic rather than letting it fetch its own.
test('an update that submits abilities still fetches the class catalogue exactly once', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter(calls, {
    getCharacter: async () => ok({
      id: 'character-1', creator_id: 'profile-1', class_id: ASPIRANT_CLASS_ID, creator_mode: 'aspirant',
      level: 1, gear: [], common_items: [], stat_cap_purchases: {},
      aspiring_abilities: [], aspiring_signatures: [], abilities: [], ability_perks: []
    }),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'aspirant', error: null }),
    getClassFamilyRows: async () => ok(BARE_STRING_CLASS_ROWS),
    getClassContentLookupMaps: async () => {
      calls.push(['getClassContentLookupMaps']);
      return bareStringMaps();
    },
    saveCharacterAtomic: async () => ok({ id: 'character-1' })
  }));
  const result = await service.updateCharacter('character-1', {
    name: 'Hero', class_id: ASPIRANT_CLASS_ID, abilities: ['Gunslinger::Quick Draw'],
    trait0: 'calm', trait1: 'alert', trait2: 'giving'
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  expect(calls.filter(c => c[0] === 'getClassContentLookupMaps')).toHaveLength(1);
});

// --- An Aspirant character is on the v2 character rules whatever its class --

const NIGHT_OWL = { name: 'Night Owl', downside: 'Sleeps through mornings.', upside: 'Sees in the dark.' };

const onAdventV1Class = (creatorMode) => {
  let saved = null;
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({
      id: 'character-1', creator_id: 'profile-1', class_id: ADVENT_CLASS_ID, creator_mode: creatorMode,
      level: 1, gear: [], ability_perks: [],
      abilities: [{ id: 'ab-1', name: 'Quickdraw', class_id: ADVENT_CLASS_ID, type: 'core' }]
    }),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'advent', error: null }),
    saveCharacterAtomic: async (args) => {
      saved = args;
      return ok({ id: 'character-1' });
    }
  }));
  const save = () => service.updateCharacter('character-1', {
    name: 'Hero', level: 1, trait0: 'brave', trait1: 'calm', trait2: 'alert',
    perks: 'Old v1 prose',
    quirks: [NIGHT_OWL],
    accessories: [{ name: 'Pocket Watch' }],
    ability_perks: [{ class_ability_id: 'ab-1', text: 'Steady hands.', position: 0 }]
  }, { id: 'profile-1' });
  return { save, saved: () => saved };
};

test('an Aspirant character on an Advent v1 class keeps its Quirk, Accessories and Ability Perks', async () => {
  const { save, saved } = onAdventV1Class('aspirant');
  expect((await save()).error).toBeNull();
  expect(saved().character.quirks).toEqual([NIGHT_OWL]);
  expect(saved().character.accessories).toEqual([{ name: 'Pocket Watch' }]);
  expect(saved().perks).toEqual([expect.objectContaining({ ability_name: 'Quickdraw', text: 'Steady hands.' })]);
});

// The v1 free-text Perk is left out of the payload, which save_character_atomic
// reads as "keep what is stored": the text survives, shown as a Deprecated field.
test('an Aspirant character\'s save leaves its stored v1 free text alone', async () => {
  const { save, saved } = onAdventV1Class('aspirant');
  await save();
  expect(saved().character).not.toHaveProperty('perks');
});

test('an Advent character on the same class still saves under v1', async () => {
  const { save, saved } = onAdventV1Class(null);
  expect((await save()).error).toBeNull();
  expect(saved().character).not.toHaveProperty('quirks');
  expect(saved().perks).toBeNull();
});

// Four missions: level 3 on the v2 curve (2 + 2), level 2 on the v1 curve (2 + 3).
test('levelUp puts an Aspirant character on an Advent v1 class on the v2 curve', async () => {
  const calls = [];
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({ ...OWNED_CHARACTER, level: 2, class_id: ADVENT_CLASS_ID, creator_mode: 'aspirant' }),
    listOffscreenMissions: async () => ok(Array.from({ length: 4 }, () => ({ merx_gained: 0 }))),
    getClassRulesVersion: async () => ({ data: 'v1', contentFormat: 'advent', error: null }),
    levelUpAtomic: async (args) => {
      calls.push(args);
      return ok({ id: 'character-1', ...args.fields });
    }
  }));
  const result = await service.levelUp(CREATOR, 'character-1', { level: 3 });
  expect(result.error).toBeNull();
  expect(calls[0].fields.level).toBe(3);
});

test('a created Aspirant character on an Advent v1 class keeps its Defining Quirk', async () => {
  const { service, saved } = makeServiceOnClass();
  const result = await service.createCharacter(
    aspirantCreatePayload({ class_id: ADVENT_CLASS_ID, quirks: [NIGHT_OWL] }),
    { id: 'profile-1' }
  );
  expect(result.error).toBeNull();
  expect(saved.quirks).toEqual([NIGHT_OWL]);
});

// --- convertToAspirant / planAspirantConversion -----------------------------

const CONVERSION_CLASSES = [
  { id: 'gunslinger-v1', name: 'Gunslinger', rules_edition: 'advent', content_format: 'advent', base_class_id: null,
    gear: [{ name: 'Revolver' }], abilities: [{ name: 'Trickshot' }], advanced_abilities: [] },
  { id: 'gunslinger-v2', name: 'Gunslinger', rules_edition: 'advent', content_format: 'advent', base_class_id: 'gunslinger-v1',
    gear: [{ name: 'Revolver' }], abilities: [{ name: 'Trickshot' }], advanced_abilities: [] },
  { id: 'gunslinger-aspirant', name: 'Gunslinger', rules_edition: 'aspirant', content_format: 'aspirant', base_class_id: 'gunslinger-v1',
    gear: [{ name: 'Revolver', description: 'Aspirant six-shooter.' }], abilities: [{ name: 'Trickshot', description: 'Aspirant trick.' }], advanced_abilities: [] },
  { id: 'wanderer-v1', name: 'Wanderer', rules_edition: 'advent', content_format: 'advent', base_class_id: null,
    gear: [], abilities: [{ name: 'Familiar Face' }], advanced_abilities: [] }
];

const CONVERSION_TRAITS = [
  { name: 'Brave', stat: 'might' }, { name: 'Clever', stat: 'intelligence' }, { name: 'Lucky', stat: 'luck' }
];

const adventGunslinger = (overrides = {}) => ({
  id: 'character-1', creator_id: 'profile-1', name: 'Caroline', class: 'Gunslinger',
  class_id: 'gunslinger-v2', creator_mode: null, level: 3, common_items: [], stat_cap_purchases: {},
  ...Object.fromEntries(statList.map(stat => [stat, 1])),
  traits: CONVERSION_TRAITS,
  gear: [{ id: 'g1', name: 'Revolver', class_id: 'gunslinger-v1', enchantment: null, mods: [] }],
  abilities: [{ id: 'ab-1', name: 'Trickshot', class_id: 'gunslinger-v1', type: 'core' }],
  ability_perks: [{ id: 'p1', class_ability_id: 'ab-1', text: 'Off the wall.', position: 0, compounds_with: null }],
  ...overrides
});

const conversionAdapter = (calls, character = adventGunslinger()) => makeAdapter(calls, {
  getCharacter: async () => ok(character),
  getConversionClasses: async () => ok(CONVERSION_CLASSES),
  getAccessibleClassIds: async () => ok(new Set(CONVERSION_CLASSES.map(row => row.id))),
  getClassRulesVersion: async (classId) => ({
    data: 'v1',
    contentFormat: (CONVERSION_CLASSES.find(row => row.id === classId) || {}).content_format,
    error: null
  }),
  saveCharacterAtomic: async (args) => {
    calls.push(['saveCharacterAtomic', args]);
    return ok({ id: 'character-1', name: character.name, class_id: character.class_id, creator_mode: args.character.creator_mode });
  }
});

// Nothing has an Aspirant version: only the mode changes, and every row keeps its id.
const MODE_ONLY_SAVE = {
  characterId: 'character-1',
  creatorId: 'profile-1',
  character: { creator_mode: 'aspirant' },
  traits: CONVERSION_TRAITS,
  gear: null,
  abilities: null,
  perks: null
};

test('convertToAspirant throws for a non-owner and saves nothing', async () => {
  const calls = [];
  const service = new CharacterService(conversionAdapter(calls));
  await expect(service.convertToAspirant(STRANGER, 'character-1')).rejects.toBeInstanceOf(AuthorizationError);
  expect(calls).toEqual([]);
});

test('convertToAspirant moves the class and its matching rows onto the Aspirant version in one save', async () => {
  const calls = [];
  const result = await new CharacterService(conversionAdapter(calls)).convertToAspirant(CREATOR, 'character-1');
  expect(result.error).toBeNull();
  expect(calls).toEqual([['saveCharacterAtomic', {
    characterId: 'character-1',
    creatorId: 'profile-1',
    character: { creator_mode: 'aspirant', class_id: 'gunslinger-aspirant', class: 'Gunslinger' },
    traits: CONVERSION_TRAITS,
    gear: [{ name: 'Revolver', class_id: 'gunslinger-aspirant', description: 'Aspirant six-shooter.', enchantment: null, mods: [] }],
    abilities: [{ name: 'Trickshot', class_id: 'gunslinger-aspirant', description: 'Aspirant trick.', type: 'core' }],
    perks: [{ class_ability_id: null, ability_name: 'Trickshot', text: 'Off the wall.', position: 0, compounds_with: null }]
  }]]);
});

test('a compound-linked Perk on a moved Ability reaches the save as a position sentinel', async () => {
  const calls = [];
  const character = adventGunslinger({
    ability_perks: [
      { id: 'p1', class_ability_id: 'ab-1', text: 'Off the wall.', position: 0, compounds_with: null },
      { id: 'p2', class_ability_id: 'ab-1', text: 'Twice as far.', position: 1, compounds_with: 'position-0' }
    ]
  });
  const result = await new CharacterService(conversionAdapter(calls, character)).convertToAspirant(CREATOR, 'character-1');
  expect(result.error).toBeNull();
  expect(calls[0][1].perks).toEqual([
    { class_ability_id: null, ability_name: 'Trickshot', text: 'Off the wall.', position: 0, compounds_with: null },
    { class_ability_id: null, ability_name: 'Trickshot', text: 'Twice as far.', position: 1, compounds_with: 'position-0' }
  ]);
});

test('an admin conversion keeps the owner as the row\'s creator', async () => {
  const calls = [];
  const result = await new CharacterService(conversionAdapter(calls)).convertToAspirant(ADMIN, 'character-1');
  expect(result.error).toBeNull();
  expect(calls[0][1].creatorId).toBe('profile-1');
});

test('a class with no Aspirant version converts all the same, changing only the mode', async () => {
  const calls = [];
  const service = new CharacterService(conversionAdapter(calls, adventGunslinger({
    class: 'Wanderer', class_id: 'wanderer-v1', gear: [],
    abilities: [{ id: 'ab-2', name: 'Familiar Face', class_id: 'wanderer-v1', type: 'core' }],
    ability_perks: []
  })));
  expect((await service.convertToAspirant(CREATOR, 'character-1')).error).toBeNull();
  expect(calls).toEqual([['saveCharacterAtomic', MODE_ONLY_SAVE]]);
});

test('a cross-class item moves to its donor\'s Aspirant version while the class stays', async () => {
  const calls = [];
  const service = new CharacterService(conversionAdapter(calls, adventGunslinger({
    class: 'Wanderer', class_id: 'wanderer-v1', abilities: [], ability_perks: []
  })));
  expect((await service.convertToAspirant(CREATOR, 'character-1')).error).toBeNull();
  expect(calls[0][1].character).toEqual({ creator_mode: 'aspirant' });
  expect(calls[0][1].gear).toEqual([
    { name: 'Revolver', class_id: 'gunslinger-aspirant', description: 'Aspirant six-shooter.', enchantment: null, mods: [] }
  ]);
});

test('a family with two Aspirant versions converts as if it had none', async () => {
  const calls = [];
  const warn = spyOn(console, 'warn').mockImplementation(() => {});
  const service = new CharacterService({
    ...conversionAdapter(calls),
    getConversionClasses: async () => ok([...CONVERSION_CLASSES, {
      ...CONVERSION_CLASSES[2], id: 'gunslinger-aspirant-b', base_class_id: 'gunslinger-v2'
    }])
  });
  expect((await service.convertToAspirant(CREATOR, 'character-1')).error).toBeNull();
  expect(calls).toEqual([['saveCharacterAtomic', MODE_ONLY_SAVE]]);
  warn.mockRestore();
});

test('a character with no class and no rows converts, changing only the mode', async () => {
  const calls = [];
  const service = new CharacterService(conversionAdapter(calls, adventGunslinger({
    class: 'Drifter', class_id: null, gear: [], abilities: [], ability_perks: []
  })));
  expect((await service.convertToAspirant(CREATOR, 'character-1')).error).toBeNull();
  expect(calls).toEqual([['saveCharacterAtomic', MODE_ONLY_SAVE]]);
});

// pg. 85: the Signature Cap limits what a character brings on a mission.
test('Signatures past what a mission allows do not block conversion', async () => {
  const calls = [];
  const gear = Array.from({ length: 15 }, (_, i) => ({ id: `g${i}`, name: 'Revolver', class_id: 'gunslinger-v1', enchantment: null, mods: [] }));
  const service = new CharacterService(conversionAdapter(calls, adventGunslinger({ gear })));
  expect((await service.convertToAspirant(CREATOR, 'character-1')).error).toBeNull();
  expect(calls).toHaveLength(1);
});

test('convertToAspirant refuses a blocked build, listing every blocker, and saves nothing', async () => {
  const calls = [];
  const character = adventGunslinger({
    reflex: BASE_STAT_CAP + 2,
    traits: [{ name: 'Brave', stat: 'might' }, { name: 'Bold', stat: 'might' }, { name: 'Lucky', stat: 'luck' }]
  });
  const result = await new CharacterService(conversionAdapter(calls, character)).convertToAspirant(CREATOR, 'character-1');
  expect(result.data).toBeNull();
  expect(result.error.status).toBe(400);
  expect(result.error.message).toContain('Caroline cannot convert to Aspirant yet.');
  expect(result.error.message).toContain('Two Traits may not share a Stat (might).');
  expect(result.error.message).toContain(capBreachMessage({ stat: 'reflex', value: BASE_STAT_CAP + 2, cap: BASE_STAT_CAP }));
  expect(calls).toEqual([]);
});

// A stale edit page can still show the Convert button after the character was
// converted in another tab; the POST must explain itself and change nothing.
test('convertToAspirant refuses a character already converted', async () => {
  const calls = [];
  const service = new CharacterService(conversionAdapter(calls, adventGunslinger({ creator_mode: 'aspirant' })));
  expect(await service.convertToAspirant(CREATOR, 'character-1')).toEqual({
    data: null,
    error: { status: 400, message: 'Caroline is not on the Advent rules, so there is nothing to convert.' }
  });
  expect(calls).toEqual([]);
});

test('convertToAspirant refuses an Advent-mode character on an Aspirant-format class', async () => {
  const calls = [];
  const service = new CharacterService(conversionAdapter(calls, adventGunslinger({ class_id: 'gunslinger-aspirant' })));
  expect((await service.convertToAspirant(CREATOR, 'character-1')).error.status).toBe(400);
  expect(calls).toEqual([]);
});

test('planAspirantConversion returns the plan for an eligible character', async () => {
  const { data, error } = await new CharacterService(conversionAdapter([])).planAspirantConversion(CREATOR, 'character-1');
  expect(error).toBeNull();
  expect(Object.keys(data).sort()).toEqual(['blockers', 'breaches', 'merxBreakdown', 'perkBreakdown', 'upgrade']);
  expect(data.upgrade.target.id).toBe('gunslinger-aspirant');
  expect(data.blockers).toEqual([]);
  expect(data.perkBreakdown).not.toBeNull();
});

// Advent Ardent is free to play; its Aspirant version is unlock-only. The
// player's own access decides the target, so an admin converting someone
// else's character reads the owner's access, not the admin's.
const ARDENT_CLASSES = [
  { id: 'ardent-advent', name: 'Ardent', rules_edition: 'advent', content_format: 'advent', base_class_id: null,
    free_play_access: true, prerelease_section: 'exclusive',
    gear: [{ name: 'Brand' }], abilities: [{ name: 'Kindle' }], advanced_abilities: [] },
  { id: 'ardent-aspirant', name: 'Ardent', rules_edition: 'aspirant', content_format: 'aspirant', base_class_id: 'ardent-advent',
    gear: [{ name: 'Brand', description: 'Aspirant brand.' }], abilities: [{ name: 'Kindle', description: 'Aspirant kindle.' }], advanced_abilities: [] }
];

const ardentConversionAdapter = (calls, accessibleIds) => ({
  ...conversionAdapter(calls, adventGunslinger({
    name: 'Ember', class: 'Ardent', class_id: 'ardent-advent',
    gear: [{ id: 'g1', name: 'Brand', class_id: 'ardent-advent', enchantment: null, mods: [] }],
    abilities: [{ id: 'ab-1', name: 'Kindle', class_id: 'ardent-advent', type: 'core' }],
    ability_perks: []
  })),
  getConversionClasses: async () => ok(ARDENT_CLASSES),
  getClassRulesVersion: async (classId) => ({
    data: 'v1', contentFormat: (ARDENT_CLASSES.find(row => row.id === classId) || {}).content_format, error: null
  }),
  getAccessibleClassIds: async (ownerProfileId) => {
    calls.push(['getAccessibleClassIds', ownerProfileId]);
    return ok(new Set(accessibleIds));
  }
});

test('convertToAspirant keeps the class and items on Advent when the player has not unlocked the Aspirant version', async () => {
  const calls = [];
  const service = new CharacterService(ardentConversionAdapter(calls, ['ardent-advent']));
  expect((await service.convertToAspirant(CREATOR, 'character-1')).error).toBeNull();
  expect(calls.filter(([name]) => name === 'saveCharacterAtomic')).toEqual([['saveCharacterAtomic', MODE_ONLY_SAVE]]);
});

test('convertToAspirant moves onto the Aspirant version the character\'s owner has unlocked, whoever converts', async () => {
  const calls = [];
  const service = new CharacterService(ardentConversionAdapter(calls, ['ardent-advent', 'ardent-aspirant']));
  expect((await service.convertToAspirant(ADMIN, 'character-1')).error).toBeNull();
  expect(calls).toContainEqual(['getAccessibleClassIds', 'profile-1']);
  const [, save] = calls.find(([name]) => name === 'saveCharacterAtomic');
  expect(save.character).toEqual({ creator_mode: 'aspirant', class_id: 'ardent-aspirant', class: 'Ardent' });
});

test('planAspirantConversion does not advertise an Aspirant version the player cannot access', async () => {
  const { data } = await new CharacterService(ardentConversionAdapter([], ['ardent-advent']))
    .planAspirantConversion(CREATOR, 'character-1');
  expect(data.upgrade.target).toBeNull();
  expect(data.upgrade.moved).toEqual([]);
  expect(data.blockers).toEqual([]);
});

test('planAspirantConversion returns no plan for an ineligible character', async () => {
  const service = new CharacterService(conversionAdapter([], adventGunslinger({ creator_mode: 'aspirant' })));
  expect(await service.planAspirantConversion(CREATOR, 'character-1')).toEqual({ data: null, error: null });
});

test('planAspirantConversion throws for a non-owner', async () => {
  const service = new CharacterService(conversionAdapter([]));
  await expect(service.planAspirantConversion(STRANGER, 'character-1')).rejects.toBeInstanceOf(AuthorizationError);
});

test('a class read failure is returned, not thrown, and saves nothing', async () => {
  const calls = [];
  const service = new CharacterService({
    ...conversionAdapter(calls),
    getConversionClasses: async () => ({ data: null, error: { message: 'boom' } })
  });
  expect(await service.convertToAspirant(CREATOR, 'character-1')).toEqual({ data: null, error: { message: 'boom' } });
  expect(calls).toEqual([]);
});

// pg. 85: the Signature Cap limits what a character brings on a mission. A
// creation is held to its Merx grant alone.
test('a creation over its Merx is refused on Merx alone, with no Signature Cap', async () => {
  const service = new CharacterService(aspirantCreateAdapter([]));
  const result = await service.createCharacter(aspirantCreatePayload({
    gear: Array.from({ length: 13 }, (_, i) => ({ name: `S${i}`, class_id: ASPIRANT_CLASS_ID }))
  }), { id: 'profile-1' });
  expect(result.data).toBeNull();
  expect(result.error).toBe('This character spends 26 Merx of 12.');
});

// --- Own class across an Aspirant version ---------------------------------

const forkResolutionMaps = () => ({
  gearNameToClassId: new Map([['Duster', 'tailor-v1'], ['Revolver', 'tailor-v1']]),
  gearNameToDescription: new Map(),
  abilityNameToClassId: new Map(),
  abilityNameToDescription: new Map(),
  itemsByClassId: new Map([
    ['gs-advent', { gear: new Map([['Duster', null], ['Revolver', null]]), abilities: new Map() }],
    ['gs-fork', { gear: new Map([['Revolver', 'Aspirant six-shooter.']]), abilities: new Map() }],
    ['tailor-v1', { gear: new Map([['Duster', null], ['Revolver', null]]), abilities: new Map() }]
  ]),
  classesByName: new Map(),
  classRows: [
    { id: 'gs-advent', base_class_id: null, rules_edition: 'advent', content_format: 'advent' },
    { id: 'gs-fork', base_class_id: 'gs-advent', rules_edition: 'aspirant', content_format: 'aspirant' },
    { id: 'tailor-v1', base_class_id: null, rules_edition: 'advent', content_format: 'advent' }
  ]
});

test('a fork character\'s bare item names resolve to the fork first, then its Advent origin, never another class', () => {
  expect(resolveSubmittedGear(['Revolver', 'Duster'], { maps: forkResolutionMaps(), ownClassId: 'gs-fork' })).toEqual([
    { name: 'Revolver', class_id: 'gs-fork' },
    { name: 'Duster', class_id: 'gs-advent' }
  ]);
});

describe('one Ability name per character', () => {
  const RAVEN = { id: 'character-1', creator_id: 'profile-1', class_id: 'class-1', name: 'Raven', abilities: [] };
  const UNIQUE_VIOLATION = {
    code: '23505',
    message: 'duplicate key value violates unique constraint "class_abilities_character_name_key"',
    details: 'Key (character_id, lower(btrim(name)))=(character-1, veneer) already exists.'
  };
  const saveAbilities = async (abilities, saveResult = ok({ id: 'character-1' })) => {
    let saved = null;
    const service = new CharacterService(makeAdapter([], {
      getCharacter: async () => ok(RAVEN),
      saveCharacterAtomic: async (args) => {
        saved = args;
        return saveResult;
      }
    }));
    const result = await service.updateCharacter('character-1', { abilities }, { id: 'profile-1' });
    return { result, saved };
  };

  test('an edit that holds one name twice is refused before the save', async () => {
    const { result, saved } = await saveAbilities([
      { name: 'Veneer', class_id: 'class-1' },
      { name: 'veneer', class_id: 'class-2' }
    ]);
    expect(result.error).toBe('Raven already has Veneer.');
    expect(saved).toBeNull();
  });

  test('the database\'s unique violation reads as the same refusal', async () => {
    const { result } = await saveAbilities([{ name: 'Veneer', class_id: 'class-1' }], { data: null, error: UNIQUE_VIOLATION });
    expect(result).toEqual({ data: null, error: { status: 400, message: 'Raven already has Veneer.' } });
  });

  test('any other unique violation passes through untouched', async () => {
    const error = { code: '23505', message: 'duplicate key value violates unique constraint "traits_pkey"', details: '' };
    const { result } = await saveAbilities([{ name: 'Veneer', class_id: 'class-1' }], { data: null, error });
    expect(result.error).toBe(error);
  });
});

test('convertToAspirant reads a raced duplicate-Ability violation as the friendly refusal', async () => {
  const calls = [];
  const violation = {
    code: '23505',
    message: 'duplicate key value violates unique constraint "class_abilities_character_name_key"',
    details: 'Key (character_id, lower(btrim(name)))=(character-1, trickshot) already exists.'
  };
  const adapter = conversionAdapter(calls);
  adapter.saveCharacterAtomic = async () => ({ data: null, error: violation });
  const result = await new CharacterService(adapter).convertToAspirant(CREATOR, 'character-1');
  expect(result).toEqual({ data: null, error: { status: 400, message: 'Caroline already has Trickshot.' } });
});

for (const state of ['none', 'expired', null]) {
  test(`Aspirant book ${state}: refuses creation, conversion and progression before writing`, async () => {
    const calls = [];
    const service = new CharacterService(makeAdapter(calls, {
      getEditionAccess: async () => state ? { aspirant: { state } } : null,
      getCharacter: async () => ok({ ...OWNED_CHARACTER, creator_mode: 'aspiring', class_id: null }),
    }));
    for (const mode of ['aspiring', 'aspirant']) {
      expect((await service.createCharacter({ name: 'Locked', creator_mode: mode }, { id: 'profile-1' })).error.status).toBe(403);
    }
    expect((await service.updateCharacter('character-1', {}, { id: 'profile-1' })).error.status).toBe(403);
    expect((await service.convertToAspirant(CREATOR, 'character-1')).error.status).toBe(403);
    expect((await service.planAspirantConversion(CREATOR, 'character-1')).data).toBeNull();
    expect((await service.updateStats(CREATOR, 'character-1', {})).error.status).toBe(403);
    expect((await service.levelUp(CREATOR, 'character-1')).error.status).toBe(403);
    expect(calls).toEqual([]);
  });
}

test('an individually unlocked Aspirant-format class still requires its book', async () => {
  const calls = [];
  const adapter = makeAdapter(calls, {
    getEditionAccess: async () => ({ aspirant: { state: 'none' } }),
    getClassContentLookupMaps: async () => ({ classRows: [{ id: 'asp-class', content_format: 'aspirant' }] }),
  });
  const result = await new CharacterService(adapter).createCharacter({ name: 'Locked', class_id: 'asp-class', creator_mode: 'advent' }, { id: 'profile-1' });
  expect(result.error.status).toBe(403);
  expect(calls).toEqual([]);
});

test('active trial book access permits Aspirant features', async () => {
  const service = new CharacterService(makeAdapter([], { getEditionAccess: async () => ({ aspirant: { state: 'trial' } }) }));
  expect(await service.aspirantAccessError(CREATOR)).toBeNull();
});

describe('edition-aware atomic level-up preflight', () => {
  const classRules = { rules_edition: 'aspirant', rules_version: 'v1', content_format: 'advent' };
  const history = count => Array.from({ length: count }, (_, i) => ({ id: `mission-${i}`, outcome: 'success' }));
  const fixture = (overrides = {}) => {
    const writes = [];
    const service = new CharacterService(makeAdapter([], {
      getCharacter: async () => ok({ ...OWNED_CHARACTER, level: 4, creator_mode: null, updated_at: '2026-10-01T00:00:00Z' }),
      getClassRulesVersion: async () => ({ data: 'v1', classRules, contentFormat: 'advent', error: null }),
      getRealMissions: async () => ok(history(11)),
      createBackfillMission: async () => { throw new Error('Independent mission writes forbidden'); },
      createOffscreenMissionRow: async () => { throw new Error('Independent credit writes forbidden'); },
      levelUpAtomic: async args => { writes.push(args); return ok({ id: 'character-1', ...args.fields }); },
      ...overrides
    }));
    return { service, writes };
  };
  test('legacy Aspirant v1 without mode reaches level 5 at 11 missions and retains Advent economy', async () => {
    const { service, writes } = fixture();
    const result = await service.levelUp(CREATOR, 'character-1', { level: 5 });
    expect(result.error).toBeNull();
    expect(result.data.level).toBe(5);
    expect(result.data.commissary_reward).toBe(CREATION_GRANT.advent + 11);
    expect(writes[0].snapshot.class_rules).toEqual(classRules);
    expect(writes[0].snapshot.creator_mode).toBe(null);
    expect(writes[0].snapshot.missions).toHaveLength(11);
    expect(writes[0].snapshot.updated_at).toBe('2026-10-01T00:00:00Z');
  });
  for (const [name, overrides, body, status] of [
    ['insufficient recorded history', { getRealMissions: async () => ok(history(4)) }, { level: 5, completed_missions: 999 }, 409],
    ['history implies a jump', { getRealMissions: async () => ok(history(34)) }, { level: 5 }, 409],
    ['level 10 ceiling', { getCharacter: async () => ok({ ...OWNED_CHARACTER, level: 10 }) }, { level: 11 }, 409],
    ['invalid request ID', {}, { level: 5, request_id: 'bad-id' }, 400],
    ['incompatible backfill sources', {}, { level: 5, mission_names: ['Named'], use_conduit_credit: true }, 400],
    ['insufficient credits', { getRealMissions: async () => ok(history(7)) }, { level: 5, use_conduit_credit: true }, 400]
  ]) {
    test(`${name} causes no persistence`, async () => {
      const { service, writes } = fixture(overrides);
      const result = await service.levelUp(CREATOR, 'character-1', body);
      expect(result.data).toBeNull();
      expect(result.error.status).toBe(status);
      expect(writes).toEqual([]);
    });
  }
  test('rules lookup failure stops promotion before any persistence', async () => {
    const error = new Error('Class unavailable');
    const { service, writes } = fixture({ getClassRulesVersion: async () => ({ data: null, error }) });
    expect((await service.levelUp(CREATOR, 'character-1', { level: 5 })).error).toBe(error);
    expect(writes).toEqual([]);
  });
  test('credit IDs and derived progress enter the same atomic operation', async () => {
    const { service, writes } = fixture({ getRealMissions: async () => ok(history(7)),
      getAvailableHostedMissions: async () => ok([{ id: 'credit-1' }, { id: 'credit-2' }, { id: 'credit-3' }]) });
    const result = await service.levelUp(CREATOR, 'character-1', { level: 5, use_conduit_credit: true });
    expect(result.error).toBeNull();
    expect(writes[0].creditSourceIds).toEqual(['credit-1', 'credit-2', 'credit-3']);
    expect(writes[0].fields.completed_missions).toBe(10);
    expect(writes[0].fields.commissary_reward).toBe(CREATION_GRANT.advent + 7);
  });
  test('retry returns committed result before deriving another promotion', async () => {
    const committed = { id: 'character-1', level: 5, completed_missions: 11, commissary_reward: 13 };
    const { service, writes } = fixture({
      getCharacter: async () => ok({ ...OWNED_CHARACTER, level: 5 }),
      getLevelUpResult: async () => ok(committed),
      getRealMissions: async () => { throw new Error('Replay must not rederive'); }
    });
    const result = await service.levelUp(CREATOR, 'character-1', { level: 5, request_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' });
    expect(result.data).toEqual(committed);
    expect(writes).toEqual([]);
  });
});

test('class-name creation resolves the final Aspirant identity before gating v2 fields', async () => {
  let lookedUp;
  let saved;
  const service = new CharacterService(makeAdapter([], {
    resolveClassReference: async input => ({ ...input, class_id: 'resolved-aspirant' }),
    getClassRulesVersion: async classId => {
      lookedUp = classId;
      return { data: 'v1', classRules: { rules_edition: 'aspirant', rules_version: 'v1' }, contentFormat: 'advent', error: null };
    },
    createCharacterRow: async input => { saved = input; return ok([{ id: 'new-character', ...input }]); }
  }));
  const result = await service.createCharacter({ name: 'Legacy', class: 'Soldier', quirks: [NIGHT_OWL], accessories: [{ name: 'Ring' }] }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  expect(lookedUp).toBe('resolved-aspirant');
  expect(saved.quirks).toEqual([NIGHT_OWL]);
  expect(saved.accessories).toEqual([{ name: 'Ring' }]);
});

test('editing corrected Aspirant v1 retains v2 fields and manual progression with legacy Advent economy', async () => {
  let saved;
  const service = new CharacterService(makeAdapter([], {
    getCharacter: async () => ok({ ...OWNED_CHARACTER, creator_mode: null, level: 5, completed_missions: 11, auto_calculate: false }),
    getClassRulesVersion: async () => ({ data: 'v1', classRules: { rules_edition: 'aspirant', rules_version: 'v1', content_format: 'advent' }, contentFormat: 'advent', error: null }),
    getRealMissions: async () => { throw new Error('Ordinary manual edits must not reconcile history'); },
    saveCharacterAtomic: async args => { saved = args; return ok({ id: 'character-1', ...args.character }); }
  }));
  const result = await service.updateCharacter('character-1', {
    name: 'Legacy', level: 5, completed_missions: 11, commissary_reward: 7, auto_calculate: false,
    quirks: [NIGHT_OWL], accessories: [{ name: 'Ring' }]
  }, { id: 'profile-1' });
  expect(result.error).toBeNull();
  expect(saved.character.quirks).toEqual([NIGHT_OWL]);
  expect(saved.character.accessories).toEqual([{ name: 'Ring' }]);
  expect(saved.character.level).toBe(5);
  expect(saved.character.completed_missions).toBe(11);
  expect(saved.character.commissary_reward).toBe(7);
  expect(saved.perks).toEqual([]);
});
