// Deterministic fake rows for the local mock data service and the opt-in
// Supabase-compatible client. Nothing here talks to Supabase or writes to
// disk: every start gets the same fresh in-memory snapshot, so a debug session
// can be reproduced from the fixture ids.

const {
  classGearList,
  classAbilityList,
  classStatSpread,
  commonItemList,
  statList
} = require('../util/enclave-consts');
const { CORE_CLASS_UNLOCKS, STARTER_RULES_PDF_ID } = require('../util/starter-content');

const clone = (value) => JSON.parse(JSON.stringify(value));
const CREATED_AT = '2026-01-01T00:00:00.000Z';
const FUTURE = '2099-01-01T00:00:00.000Z';

const CLASS_SPECS = Object.entries(CORE_CLASS_UNLOCKS).flatMap(([edition, roster]) =>
  Object.entries(roster).map(([name, ids]) => ({ name, id: ids[0], edition }))
);

const named = (prefix, classIndex, names) => names.map((item, i) => ({
  id: `${prefix}-${classIndex + 1}-${i + 1}`,
  name: typeof item === 'string' ? item : item.name,
  description: `Fake ${prefix} ${i + 1} for local debugging.`,
  ...(typeof item === 'object' && item.description ? { description: item.description } : {})
}));

const fakeClasses = CLASS_SPECS.map(({ name, id, edition }, index) => {
  const gear = classGearList[name] || Array.from(
    { length: 6 }, (_, i) => `${name} Gear ${i + 1}`
  );
  const core = classAbilityList[name] || Array.from(
    { length: 3 }, (_, i) => `${name} Ability ${i + 1}`
  );
  const isAspirant = edition === 'aspirant';

  return {
    id,
    name,
    edition,
    format: isAspirant ? 'aspirant' : 'advent',
    status: 'active',
    is_public: true,
    is_player_created: false,
    created_by: 'profile-1',
    base_class_id: null,
    rules_edition: edition,
    content_format: edition,
    free_play_access: true,
    description: `**${name}** is a fake class used by the local mock data service.`,
    tips: 'Debug data only. No rules text is loaded from the database.',
    class_gear: named('signature', index, gear),
    abilities: named('core', index, core),
    advanced_abilities: isAspirant
      ? named('advanced', index, ['First Advance', 'Second Advance', 'Third Advance'])
      : [],
    stat_spread: classStatSpread[name] || Object.fromEntries(
      statList.slice(0, 3).map((stat) => [stat, 1])
    ),
    created_at: CREATED_AT,
    updated_at: CREATED_AT
  };
});

const fakeUsers = [
  { id: 'user-1', email: 'mock-admin@testing.local', display_name: 'Mock Admin', role: 'admin', created_at: CREATED_AT },
  { id: 'user-2', email: 'mock-player@testing.local', display_name: 'Mock Player', role: 'player', created_at: CREATED_AT },
  { id: 'user-3', email: 'mock-gm@testing.local', display_name: 'Mock GM', role: 'gm', created_at: CREATED_AT }
];

const fakeProfiles = [
  {
    id: 'profile-1', user_id: 'user-1', name: 'Mock Admin', role: 'admin',
    timezone: 'UTC', onboarding: true, is_public: true, image_url: null,
    bio: 'Local debugging admin.', discord_id: null, conduit_briefing: false,
    starter_granted_at: CREATED_AT, created_at: CREATED_AT, updated_at: CREATED_AT
  },
  {
    id: 'profile-2', user_id: 'user-2', name: 'Mock Player', role: 'player',
    timezone: 'UTC', onboarding: true, is_public: true, image_url: null,
    bio: 'Local debugging player.', discord_id: null, conduit_briefing: false,
    starter_granted_at: CREATED_AT, created_at: CREATED_AT, updated_at: CREATED_AT
  },
  {
    id: 'profile-3', user_id: 'user-3', name: 'Mock GM', role: 'gm',
    timezone: 'UTC', onboarding: true, is_public: true, image_url: null,
    bio: 'Local debugging GM.', discord_id: null, conduit_briefing: false,
    starter_granted_at: CREATED_AT, created_at: CREATED_AT, updated_at: CREATED_AT
  }
];

const fakeCharacters = [
  {
    id: 'character-1', name: 'Debugger', creator_id: 'profile-2', user_id: 'user-2',
    class_id: fakeClasses[0].id, class: fakeClasses[0].name,
    creator_mode: 'advent', level: 1,
    stats: { vitality: 2, might: 2, resilience: 2 },
    gear: ['signature-1-1', 'signature-1-2'],
    abilities: ['core-1-1', 'core-1-2'],
    common_items: ['Bedroll'], quirks: [], accessories: [],
    is_public: true, is_deceased: false,
    created_at: CREATED_AT, updated_at: CREATED_AT
  },
  {
    id: 'character-2', name: 'Fixture', creator_id: 'profile-3', user_id: 'user-3',
    class_id: fakeClasses[6].id, class: fakeClasses[6].name,
    creator_mode: 'aspirant', level: 3,
    stats: { spirit: 3, arcane: 3, will: 2 },
    gear: ['signature-7-1'],
    abilities: ['core-7-1', 'advanced-7-1'],
    common_items: ['Rations (3 days)', 'Flint & Steel'],
    quirks: [], accessories: [], is_public: true, is_deceased: false,
    created_at: CREATED_AT, updated_at: CREATED_AT
  }
];

const fakeRulesPdfs = [
  {
    id: STARTER_RULES_PDF_ID, title: 'Enclave: Advent v1', edition: 'v1',
    rules_edition: 'advent', book_type: 'core', is_active: true, created_at: CREATED_AT
  },
  {
    id: 'rules-pdf-aspirant', title: 'Enclave: Aspirant v1', edition: 'v1',
    rules_edition: 'aspirant', book_type: 'core', is_active: true, created_at: CREATED_AT
  }
];

const fakeRuleUnlocks = fakeUsers.flatMap((user, i) => fakeRulesPdfs.map((pdf, j) => ({
  id: `unlock-${i + 1}-${j + 1}`,
  user_id: user.id,
  profile_id: `profile-${i + 1}`,
  rules_pdf_id: pdf.id,
  granted_by: 'profile-1',
  unlocked_at: CREATED_AT,
  expires_at: null
})));

const fakeNavItems = [
  { id: 'nav-1', label: 'Home', type: 'link', url: '/', parent_id: null, position: 1, is_active: true, requires_auth: false, requires_admin: false, page_id: null },
  { id: 'nav-2', label: 'Characters', type: 'link', url: '/characters', parent_id: null, position: 2, is_active: true, requires_auth: false, requires_admin: false, page_id: null },
  { id: 'nav-3', label: 'Classes', type: 'link', url: '/classes', parent_id: null, position: 3, is_active: true, requires_auth: false, requires_admin: false, page_id: null },
  { id: 'nav-4', label: 'Mock Page', type: 'page', url: null, parent_id: null, position: 4, is_active: true, requires_auth: false, requires_admin: false, page_id: 'page-1' },
  { id: 'nav-5', label: 'Manage', type: 'link', url: '/manage', parent_id: null, position: 5, is_active: true, requires_auth: true, requires_admin: true, page_id: null }
];

const fakeTables = [
  { id: 'table-1', name: 'Mock Table', game: 'Enclave', seats: 4, status: 'open', created_by: 'profile-2', creator_id: 'profile-2' },
  { id: 'table-2', name: 'Another Mock Table', game: 'Enclave', seats: 6, status: 'full', created_by: 'profile-3', creator_id: 'profile-3' }
];

const fakeMissions = [
  {
    id: 'mission-1', title: 'Find the fake macguffin', status: 'open', difficulty: 'low',
    author_id: 'profile-3', creator_id: 'profile-3', host_id: 'profile-3', is_public: true,
    date: FUTURE, description: 'A fake mission for local debugging.', created_at: CREATED_AT
  },
  {
    id: 'mission-2', title: 'Debug the missing fixture', status: 'complete', difficulty: 'high',
    author_id: 'profile-2', creator_id: 'profile-2', host_id: null, is_public: true,
    date: FUTURE, description: 'Another fake mission.', created_at: CREATED_AT
  }
];

const fakeLfgPosts = [
  {
    id: 'lfg-1', title: 'Mock game night', creator_id: 'profile-2', host_id: null,
    is_public: true, status: 'open', game: 'Enclave', date: FUTURE,
    description: 'Join the fake table.', created_at: CREATED_AT
  }
];

const fakeBadges = [
  { id: 'badge-1', name: 'First Debug', description: 'Awarded for starting the mock service.' },
  { id: 'badge-2', name: 'Fixture Finder', description: 'Awarded for finding a fake bug.' }
];

const fakePages = [
  { id: 'page-1', slug: 'mock-home', title: 'Mock Page', body: '# Hello from the mock data service', published: true }
];

const makeFixtures = () => ({
  users: clone(fakeUsers),
  profiles: clone(fakeProfiles),
  characters: clone(fakeCharacters),
  classes: clone(fakeClasses),
  common_items: clone(commonItemList.map((item, i) => ({ id: `item-${i + 1}`, ...item }))),
  nav_items: clone(fakeNavItems),
  rules_pdfs: clone(fakeRulesPdfs),
  rules_pdf_unlocks: clone(fakeRuleUnlocks),
  rules_pdf_unlock_codes: [],
  class_unlocks: [],
  traits: [],
  class_abilities: [],
  class_gear: [],
  character_abilities: [],
  character_gear: [],
  character_perks: [],
  missions: clone(fakeMissions),
  mission_characters: [],
  lfg_posts: clone(fakeLfgPosts),
  lfg_join_requests: [],
  offscreen_missions: [],
  game_tables: clone(fakeTables),
  game_table_members: [],
  game_table_member_state: [],
  agent_api_tokens: [],
  pending_bot_links: [],
  profile_badges: [],
  badges: clone(fakeBadges),
  pages: clone(fakePages)
});

module.exports = {
  makeFixtures,
  fakeClasses,
  fakeUsers,
  fakeProfiles,
  fakeCharacters
};
