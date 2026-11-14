const { test, expect, beforeAll } = require('bun:test');
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');
const customHelpers = require('../../util/handlebars');
const { statList } = require('../../util/enclave-consts');
const { setupAlpine, render, tick, settle } = require('../../test/helpers/alpine-dom');

const hbsHelpers = require('handlebars-helpers')();
const rangeHelper = require('handlebars-helper-range');

const STAT_BLOCKS_SRC = fs.readFileSync(
  path.join(__dirname, 'stat-blocks.handlebars'), 'utf8'
);

// Renders the REAL stat-blocks partial into the fixture rather than a
// hand-copied stand-in, so a regression in the shipped partial fails here
// too instead of only in stat-blocks.test.js.
const statBlocks = (stat, value) => {
  const hb = Handlebars.create();
  hb.registerHelper(hbsHelpers);
  hb.registerHelper(customHelpers);
  hb.registerHelper('range', rangeHelper);
  return hb.compile(STAT_BLOCKS_SRC)({
    stat, name: stat, value, max: 5, model: `stats.${stat}`
  });
};

const STATS = { vitality: 3, might: 2, resilience: 1 };

// The x-data attribute is single-quote delimited (not double) because
// JSON.stringify(stats) produces double-quoted keys; embedding that inside
// a double-quoted attribute truncates it at the first key's opening quote
// -- the same collision the plan's Global Constraints warn about for
// {{json}} vs {{{json}}} in the real templates, just triggered here by the
// test's own literal HTML instead of Handlebars.
const mount = (stats) => render(`
  <div x-data='characterStats(${JSON.stringify('char-1')}, ${JSON.stringify(stats)})'>
    <button id="edit" x-show="!editing" @click="edit()"></button>
    <div id="readonly" x-show="!editing"></div>
    <form id="editor" x-show="editing" @submit.prevent="save()">
      ${statBlocks('vitality', stats.vitality)}
      ${statBlocks('might', stats.might)}
      ${statBlocks('resilience', stats.resilience)}
      <strong id="statsTotalSum" x-text="total"></strong>
      <button id="cancel" type="button" @click="cancel()"></button>
      <button id="save" type="submit" :disabled="saving"></button>
    </form>
    <div id="err" x-show="error" x-text="error"></div>
  </div>
`);

beforeAll(async () => {
  await setupAlpine();
  globalThis.CharacterCommon = { getAuthHeader: () => ({}) };
  require('../../public/js/alpine-components.js');
  document.dispatchEvent(new window.CustomEvent('alpine:init'));
});

test('starts in read-only mode with the editor hidden', async () => {
  await mount(STATS);
  expect(document.getElementById('editor').style.display).toBe('none');
  expect(document.getElementById('readonly').style.display).not.toBe('none');
});

test('Edit reveals the editor and hides the read-only grid', async () => {
  await mount(STATS);
  document.getElementById('edit').click();
  await settle();
  expect(document.getElementById('editor').style.display).not.toBe('none');
  expect(document.getElementById('readonly').style.display).toBe('none');
});

test('Edit moves focus to the first stat block', async () => {
  await mount(STATS);
  document.getElementById('edit').click();
  await settle();
  // Not a truthy-only assertion: statList starts with 'vitality', and both
  // #statsReadOnly and #statsEditor iterate it, so the first .stat-blocks in
  // DOM order is vitality's. Focus landing on the wrong stat's control must
  // fail here, which a bare "something is focused" check would not catch.
  const first = document.querySelector('.stat-blocks[data-stat="vitality"] [role="radio"][tabindex="0"]');
  expect(first).not.toBe(null);
  expect(document.activeElement).toBe(first);
});

test('total sums the seeded stats', async () => {
  await mount(STATS);
  expect(document.getElementById('statsTotalSum').textContent).toBe('6');
});

test('total recomputes as blocks are clicked', async () => {
  await mount(STATS);
  document.getElementById('edit').click();
  await tick();
  // vitality 3 -> 5, so 3+2+1 = 6 becomes 5+2+1 = 8.
  document.querySelectorAll('.stat-blocks[data-stat="vitality"] [role="radio"]')[4].click();
  await tick();
  expect(document.getElementById('statsTotalSum').textContent).toBe('8');
});

test('Cancel restores the original values and exits edit mode', async () => {
  await mount(STATS);
  document.getElementById('edit').click();
  await tick();
  document.querySelectorAll('.stat-blocks[data-stat="vitality"] [role="radio"]')[4].click();
  await tick();
  expect(document.getElementById('statsTotalSum').textContent).toBe('8');

  document.getElementById('cancel').click();
  await settle();
  expect(document.getElementById('editor').style.display).toBe('none');
  expect(document.getElementById('statsTotalSum').textContent).toBe('6');
});

test('save PATCHes the block-set value to the stats endpoint', async () => {
  await mount(STATS);
  let captured = null;
  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    return { ok: true, json: async () => ({ character: {} }) };
  };
  // Stub navigation at the jsdom boundary rather than adding a test seam to
  // the component. jsdom's window.location is a non-configurable,
  // non-writable own property (confirmed: Object.defineProperty throws
  // "Cannot redefine property: location", and plain reassignment routes
  // through jsdom's real navigation setter and logs "Not implemented"
  // instead of replacing anything), so the property itself cannot be
  // redefined. Proxy the `window` global instead so `window.location`
  // resolves to a stub, without touching jsdom's real Location object or
  // adding a reload seam to the component.
  let reloaded = false;
  const realWindow = window;
  const locationStub = { reload: () => { reloaded = true; } };
  globalThis.window = new Proxy(realWindow, {
    get(target, prop, receiver) {
      if (prop === 'location') return locationStub;
      return Reflect.get(target, prop, receiver);
    }
  });

  try {
    document.getElementById('edit').click();
    await tick();
    document.querySelectorAll('.stat-blocks[data-stat="vitality"] [role="radio"]')[4].click();
    await tick();

    document.getElementById('editor').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true })
    );
    await tick();
    await tick();
  } finally {
    globalThis.window = realWindow;
  }

  expect(captured.url).toBe('/characters/char-1/stats');
  expect(captured.options.method).toBe('PATCH');
  expect(JSON.parse(captured.options.body).vitality).toBe(5);
  expect(reloaded).toBe(true);
});

// The blocks can only ever produce 0..max, so clicking them can never reach
// save()'s 0-20 clamp or its NaN/negative floor. Those two lines still guard
// everything the control does NOT produce: a legacy value stored above 20, a
// negative, or a null column that parseInt turns into NaN. Seed that state
// directly -- the clamp is unreachable from the UI, which is exactly why a
// click-driven test cannot pin it. (Deleting both lines leaves every other
// test in this file green.)
const submitAndCapturePayload = async () => {
  let captured = null;
  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    return { ok: true, json: async () => ({ character: {} }) };
  };
  // Same jsdom-location workaround as the test above; see its comment.
  const realWindow = window;
  const locationStub = { reload: () => {} };
  globalThis.window = new Proxy(realWindow, {
    get(target, prop, receiver) {
      if (prop === 'location') return locationStub;
      return Reflect.get(target, prop, receiver);
    }
  });
  try {
    document.getElementById('editor').dispatchEvent(
      new realWindow.Event('submit', { bubbles: true, cancelable: true })
    );
    await tick();
    await tick();
  } finally {
    globalThis.window = realWindow;
  }
  return JSON.parse(captured.options.body);
};

test('save clamps stored values the blocks cannot produce', async () => {
  await mount({ vitality: 25, might: -3, resilience: 1 });
  expect(await submitAndCapturePayload()).toEqual({ vitality: 20, might: 0, resilience: 1 });
});

test('save coerces a null stat to zero rather than PATCHing NaN', async () => {
  await mount({ vitality: null, might: 2, resilience: 1 });
  expect(await submitAndCapturePayload()).toEqual({ vitality: 0, might: 2, resilience: 1 });
});

test('save surfaces a server error and re-enables the button', async () => {
  await mount(STATS);
  globalThis.fetch = async () => ({ ok: false, status: 403, text: async () => 'Forbidden' });

  document.getElementById('edit').click();
  await settle();
  // Before the failed save, the error box must actually be hidden, not
  // merely empty of text -- x-text and x-show are independent bindings,
  // so a broken or dropped x-show would leave this element visible (with
  // no text) the whole time and a text-only assertion would never notice.
  expect(document.getElementById('err').style.display).toBe('none');

  document.getElementById('editor').dispatchEvent(
    new window.Event('submit', { bubbles: true, cancelable: true })
  );
  await settle();

  expect(document.getElementById('err').style.display).not.toBe('none');
  expect(document.getElementById('err').textContent).toContain('Forbidden');
  expect(document.getElementById('save').disabled).toBe(false);
});

test('character.handlebars carries the Alpine directives and drops the old script tag', () => {
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'character.handlebars'),
    'utf8'
  );

  expect(src).toContain('x-data="characterStats({{json character.id}}');
  expect(src).toContain('x-show="!editing" @click="edit()"');
  expect(src).toContain('id="statsReadOnly" class="wizard-stat-grid" x-show="!editing"');
  expect(src).toContain('id="statsEditor" x-show="editing" x-cloak');

  // The ownership guard around the Edit button must be untouched.
  expect(src).toContain("{{#if (eq character.creator_id profile.id)}}");

  expect(src).not.toContain('character-stats.js');
  expect(src).not.toContain('CharacterStats');
  expect(src).not.toContain('id="statsEditor" hidden');
});

test('character-stats-editor.handlebars carries the Alpine bindings', () => {
  const src = fs.readFileSync(
    path.join(__dirname, 'character-stats-editor.handlebars'),
    'utf8'
  );

  expect(src).toContain('x-text="total"');
  expect(src).toContain('{{> stat-blocks');
  expect(src).toContain('model=(concat "stats." this)');
  expect(src).toContain('@submit.prevent="save()"');
  expect(src).toContain('@click="cancel()"');
  expect(src).toContain(':disabled="saving"');
  // Object form, matching every other :class in these views: the string form
  // can only add a class, never remove one Alpine did not add itself.
  expect(src).toContain(":class=\"{ 'is-loading': saving }\"");
  expect(src).toContain('x-show="error" x-text="error"');

  // The number inputs this replaced must be gone, not merely hidden.
  expect(src).not.toContain('stats-input');
  expect(src).not.toContain('type="number"');
  expect(src).not.toContain('character-stats.js');
  expect(src).not.toContain('CharacterStats');
});

// --- ar-7v3k fix wave, Fix 3 --------------------------------------------
//
// The x-data seed above only asserted its *prefix*
// (`x-data="characterStats({{json character.id}}`), which never exercised
// the per-stat loop building the rest of the object literal. That loop
// used `{{lookup ../character this}}` for each stat's value with no
// wrapping helper: Handlebars renders a null/undefined stat as an empty
// string, so a missing stat emits e.g. `luck:  })` -- invalid JS. Alpine
// throws evaluating that expression, and the WHOLE characterStats
// component fails to initialize (not just that one stat): Edit does
// nothing and #statsEditor stays permanently hidden behind x-cloak. The DB
// declares every stat column NOT NULL, so this is latent, not live -- one
// nullable column away from a total feature outage.
//
// This extracts the REAL x-data expression straight off #statsBox in
// character.handlebars (still containing its Handlebars syntax) and
// compiles it with the app's real helpers, mirroring the technique in
// views/mission-list.test.js's extractRootXData -- mounting the actual
// expression, not a hand-copied stand-in, so a regression in the real
// template is what makes this fail.
const CHARACTER_SRC = fs.readFileSync(
  path.join(__dirname, '..', 'character.handlebars'),
  'utf8'
);

const extractStatsXData = () => {
  const marker = 'id="statsBox"';
  const idx = CHARACTER_SRC.indexOf(marker);
  if (idx === -1) throw new Error('#statsBox not found in character.handlebars');
  const attrStart = CHARACTER_SRC.indexOf('x-data="', idx) + 'x-data="'.length;
  const attrEnd = CHARACTER_SRC.indexOf('"', attrStart);
  return CHARACTER_SRC.slice(attrStart, attrEnd);
};

const mountRealStatsSeed = (character) => {
  const hb = Handlebars.create();
  hb.registerHelper(customHelpers);
  const template = hb.compile(`
    <div id="stats-root" x-data="${extractStatsXData()}">
      <strong id="statsTotalSum" x-text="total"></strong>
    </div>
  `);
  return render(template({ character, statList }));
};

const ELEVEN_STATS = {
  vitality: 3, might: 2, resilience: 1, spirit: 0, arcane: 4,
  will: 2, sensory: 1, reflex: 3, vigor: 2, skill: 1, intelligence: 0
};

test('the real #statsBox x-data seed mounts and totals correctly with well-formed stats', async () => {
  await mountRealStatsSeed({ id: 'char-well-formed', ...ELEVEN_STATS, luck: 5 });
  await tick();
  expect(document.getElementById('statsTotalSum').textContent).toBe('24');
});

test('the real #statsBox x-data seed survives a null stat instead of throwing a SyntaxError', async () => {
  await mountRealStatsSeed({ id: 'char-null-luck', ...ELEVEN_STATS, luck: null });
  await tick();
  // luck coerces to 0 in characterStats' `total` getter, same as any other
  // nullable-in-practice value -- the point of this test is that the
  // component initializes AT ALL, not a specific null-handling rule.
  expect(document.getElementById('statsTotalSum').textContent).toBe('19');
});

test('the real #statsBox x-data seed survives a missing (undefined) stat', async () => {
  const { luck, ...withoutLuck } = { id: 'char-missing-luck', ...ELEVEN_STATS, luck: 0 };
  await mountRealStatsSeed(withoutLuck);
  await tick();
  expect(document.getElementById('statsTotalSum').textContent).toBe('19');
});

// --- unify-readonly-grid ------------------------------------------------
//
// #statsReadOnly used to hand-roll its own boxes with the WIZARD's
// vocabulary (.is-class filled / .is-locked dashed), while #statsEditor
// (revealed by the very same Edit click) used the stat-blocks control's
// vocabulary (.is-set / .is-empty), and /lfg/:id used a third rendering via
// stat-blocks-readonly. Same stat, three different looks. This extracts the
// REAL #statsReadOnly markup out of character.handlebars (still containing
// its Handlebars syntax, Handlebars source and all) and compiles it with the
// app's real helpers plus the real stat-blocks-readonly partial -- mirroring
// extractStatsXData above -- so a regression in the shipped template fails
// here, not just in a hand-copied stand-in.
const extractStatsReadOnlyBlock = () => {
  const startMarker = '<div id="statsReadOnly"';
  const endMarker = '<div id="statsEditor"';
  const startIdx = CHARACTER_SRC.indexOf(startMarker);
  if (startIdx === -1) throw new Error('#statsReadOnly not found in character.handlebars');
  const endIdx = CHARACTER_SRC.indexOf(endMarker, startIdx);
  if (endIdx === -1) throw new Error('#statsEditor not found after #statsReadOnly');
  return CHARACTER_SRC.slice(startIdx, endIdx);
};

const renderStatsReadOnly = (character) => {
  const hb = Handlebars.create();
  hb.registerHelper(hbsHelpers);
  hb.registerHelper(customHelpers);
  hb.registerHelper('range', rangeHelper);
  for (const name of ['stat-blocks-readonly', 'stat-value', 'stat-scaling-entry']) {
    hb.registerPartial(name, fs.readFileSync(path.join(__dirname, `${name}.handlebars`), 'utf8'));
  }
  return hb.compile(extractStatsReadOnlyBlock())({ character, statList });
};

const count = (html, cls) => (html.match(new RegExp(cls, 'g')) || []).length;

// Isolates one stat's row out of the rendered grid by slicing from its
// data-stat marker to the next one (or end of string for the last stat).
// The sliced tail carries a few harmless characters of the next row's own
// opening tag, but nothing in that prefix can match is-set/is-empty/points,
// so it never contaminates the count.
const statRowHtml = (html, stat) => {
  const start = html.indexOf(`data-stat="${stat}"`);
  if (start === -1) throw new Error(`data-stat="${stat}" not found in rendered grid`);
  const nextStart = html.indexOf('data-stat="', start + 1);
  return html.slice(start, nextStart === -1 ? html.length : nextStart);
};

const ZERO_STATS = Object.fromEntries(statList.map((stat) => [stat, 0]));

test('the read-only grid uses is-set/is-empty and no longer emits the wizard vocabulary', () => {
  const html = renderStatsReadOnly({ ...ZERO_STATS, might: 3 });
  expect(html).toContain('is-set');
  expect(html).toContain('is-empty');
  expect(html).not.toContain('is-class');
  expect(html).not.toContain('is-locked');
});

test('a stat of 3 renders 3 filled and 2 empty blocks', () => {
  const html = renderStatsReadOnly({ ...ZERO_STATS, might: 3 });
  const row = statRowHtml(html, 'might');
  expect(count(row, 'is-set')).toBe(3);
  expect(count(row, 'is-empty')).toBe(2);
});

test('a stat of 0 renders an all-empty row', () => {
  const html = renderStatsReadOnly(ZERO_STATS);
  const row = statRowHtml(html, 'vitality');
  expect(count(row, 'is-set')).toBe(0);
  expect(count(row, 'is-empty')).toBe(5);
});

test('a stat above 5 caps the row at 5 blocks and surfaces the real number', () => {
  // Today {{#range 0 7}} renders seven boxes and spills the grid cell.
  // stat-blocks-readonly caps at max, but a capped row alone would silently
  // read as "5" for a stat of 7 -- the numeral alongside the row is what
  // keeps that legible, same as the LFG party-stats caller and the editable
  // control's "N points" text.
  const html = renderStatsReadOnly({ ...ZERO_STATS, might: 7 });
  const row = statRowHtml(html, 'might');
  expect(count(row, 'is-set')).toBe(5);
  expect(count(row, 'is-empty')).toBe(0);
  expect(row).toContain('7 points');
});

test('a stat within range shows no overflow numeral', () => {
  const html = renderStatsReadOnly({ ...ZERO_STATS, might: 3 });
  const row = statRowHtml(html, 'might');
  expect(row).not.toContain('points');
});

test('the read-only row keeps data-stat as a live selector hook', () => {
  const html = renderStatsReadOnly({ ...ZERO_STATS, might: 3 });
  expect(html).toContain('data-stat="might"');
});

test('the dead data-value attribute is gone from character.handlebars', () => {
  expect(CHARACTER_SRC).not.toContain('data-value=');
});

test('the lost title tooltips are gone from the read-only row', () => {
  const html = renderStatsReadOnly({ ...ZERO_STATS, might: 3 });
  const row = statRowHtml(html, 'might');
  expect(row).not.toContain('title=');
});

test('the #statsReadOnly container line is unchanged by the conversion', () => {
  expect(CHARACTER_SRC).toContain('id="statsReadOnly" class="wizard-stat-grid" x-show="!editing"');
});

// --- the per-Stat Cap on the live stat editor -----------------------------
//
// PATCH /:id/stats already refuses a value over the real Cap and accepts one a
// Trait or a purchase raised (statCapError, services/character/service.js), so a
// literal max=5 here made the raised Cap unspendable on a surface the server
// would have taken. The Cap is computed server-side by statCapMap
// (util/stat-caps.js) from the traits and stat_cap_purchases the character route
// already loads, and passed in per Stat -- no figure reaches the client.

const { statCapMap } = require('../../util/stat-caps');

const EDITOR_SRC = fs.readFileSync(
  path.join(__dirname, 'character-stats-editor.handlebars'), 'utf8'
);

const renderEditor = (character, economy, statBudget) => {
  const hb = Handlebars.create();
  hb.registerHelper(hbsHelpers);
  hb.registerHelper(customHelpers);
  hb.registerHelper('range', rangeHelper);
  hb.registerPartial('stat-blocks', STAT_BLOCKS_SRC);
  for (const name of ['stat-scaling-row', 'stat-scaling-entry', 'stat-budget-line']) {
    hb.registerPartial(name, fs.readFileSync(path.join(__dirname, `${name}.handlebars`), 'utf8'));
  }
  return hb.compile(EDITOR_SRC)({
    statList,
    character,
    statCaps: statCapMap({
      statList,
      economy,
      traits: character.traits,
      capPurchases: character.stat_cap_purchases
    }),
    statBudget
  });
};

// Boxes rendered for one Stat, counted off the row in the served HTML.
// Boxes rendered for one Stat: from that Stat's row marker to the start of the
// next row, so the count cannot bleed into a neighbouring Stat.
const editorBoxes = (html, stat) => {
  const start = html.indexOf(`data-stat="${stat}"`);
  const next = html.indexOf('class="wizard-stat-row"', start);
  const row = html.slice(start, next === -1 ? html.length : next);
  return (row.match(/role="radio"/g) || []).length;
};

const V1_TRAITS = [
  { name: 'brave', stat: 'might' },
  { name: 'calm', stat: 'will' },
  { name: 'alert', stat: 'sensory' }
];

test('the stat editor renders a Trait-raised Cap and leaves other Stats alone', () => {
  const html = renderEditor({ might: 6, traits: V1_TRAITS, stat_cap_purchases: {} }, 'aspirant');
  expect(editorBoxes(html, 'might')).toBe(6);
  expect(editorBoxes(html, 'luck')).toBe(5);
});

test('the stat editor renders a purchased Cap', () => {
  const html = renderEditor({ traits: V1_TRAITS, stat_cap_purchases: { luck: 2 } }, 'aspirant');
  expect(editorBoxes(html, 'luck')).toBe(7);
});

// advent has no Trait-Cap mechanic (pg. 3 is an Aspirant rule) and 26 live
// advent characters carry two Traits on one Stat, which would otherwise read
// as a Cap of 7.
test('the stat editor is unchanged for an advent character', () => {
  const html = renderEditor({
    might: 2,
    traits: [
      { name: 'brave', stat: 'might' },
      { name: 'forceful', stat: 'might' },
      { name: 'calm', stat: 'will' }
    ],
    stat_cap_purchases: {}
  }, 'advent');
  for (const stat of statList) expect(editorBoxes(html, stat)).toBe(5);
});

// --- Stat-plus counter on the live stat editor ------------------------------
//
// Same "Spent N of M pluses" line as the edit form, but driven from
// characterStats' own `stats` (the stat-blocks x-model into it), so Cancel
// resets the counter along with the values. The budget is statBudget's output
// (util/stat-caps.js); the level is the one the sheet shows.

// An aspirant character with one Cap purchase: 2 pluses on top of the 6 in
// STATS. At level 3 the allotment is 10, leaving 2 available.
const BUDGET = {
  allotmentByLevel: [6, 8, 10, 12, 14, 16, 18, 20, 22, 24],
  capPlusesSpent: 2,
  stats: STATS
};

const mountWithBudget = (stats, budget, level) => render(`
  <div x-data='characterStats(${JSON.stringify('char-1')}, ${JSON.stringify(stats)}, ${JSON.stringify(budget)}, ${JSON.stringify(level)})'>
    <button id="edit" x-show="!editing" @click="edit()"></button>
    <form id="editor" x-show="editing" @submit.prevent="save()">
      ${statBlocks('vitality', stats.vitality)}
      ${statBlocks('might', stats.might)}
      ${statBlocks('resilience', stats.resilience)}
      <strong id="statBudgetSpent" x-text="spent"></strong>
      <strong id="statBudgetAvailable" x-text="available"></strong>
      <span id="statBudgetRemaining" x-text="remaining"></span>
      <button id="cancel" type="button" @click="cancel()"></button>
    </form>
  </div>
`);

const budgetText = (id) => document.getElementById(id).textContent;

test('the stat editor counts seeded stats plus Cap purchases against the level allotment', async () => {
  await mountWithBudget(STATS, BUDGET, 3);
  expect(budgetText('statBudgetSpent')).toBe('8');
  expect(budgetText('statBudgetAvailable')).toBe('10');
  expect(budgetText('statBudgetRemaining')).toBe('2');
});

test('the stat editor counter follows block clicks and Cancel restores it', async () => {
  await mountWithBudget(STATS, BUDGET, 3);
  document.getElementById('edit').click();
  await tick();
  // vitality 3 -> 5: spent 8 -> 10, remaining 2 -> 0.
  document.querySelectorAll('.stat-blocks[data-stat="vitality"] [role="radio"]')[4].click();
  await tick();
  expect(budgetText('statBudgetSpent')).toBe('10');
  expect(budgetText('statBudgetRemaining')).toBe('0');

  document.getElementById('cancel').click();
  await settle();
  expect(budgetText('statBudgetSpent')).toBe('8');
  expect(budgetText('statBudgetRemaining')).toBe('2');
});

test('the stat editor partial renders the counter only when a budget is passed', () => {
  const character = { ...STATS, traits: [], stat_cap_purchases: {} };
  const ids = ['statBudgetSpent', 'statBudgetAvailable', 'statBudgetRemaining'];

  const withBudget = renderEditor(character, 'aspirant', BUDGET);
  for (const id of ids) expect(withBudget).toContain(`id="${id}"`);
  expect(withBudget).toContain('includes 2 spent on Cap increases');

  const withoutBudget = renderEditor(character, 'aspirant', null);
  for (const id of ids) expect(withoutBudget).not.toContain(id);
});
