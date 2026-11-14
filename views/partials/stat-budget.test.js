const { test, expect, beforeAll } = require('bun:test');
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');
const customHelpers = require('../../util/handlebars');
const { setupAlpine, render, settle } = require('../../test/helpers/alpine-dom');

const hbsHelpers = require('handlebars-helpers')();
const rangeHelper = require('handlebars-helper-range');

const STAT_BLOCKS_SRC = fs.readFileSync(
  path.join(__dirname, 'stat-blocks.handlebars'), 'utf8'
);

// The real stat-blocks partial, unbound (no `model`): the counter must learn
// of changes from the bubbling stat-change event alone, as on the edit form.
const statBlocks = (stat, value) => {
  const hb = Handlebars.create();
  hb.registerHelper(hbsHelpers);
  hb.registerHelper(customHelpers);
  hb.registerHelper('range', rangeHelper);
  return hb.compile(STAT_BLOCKS_SRC)({ stat, name: stat, value, max: 5 });
};

const STATS = { vitality: 3, might: 2, resilience: 1 };

// The shape statBudget (util/stat-caps.js) returns for an aspirant character
// with one Cap purchase: 2 pluses on top of the 6 in STATS. At level 2 the
// allotment is 8, so the seeded character is exactly on budget.
const BUDGET = {
  allotmentByLevel: [6, 8, 10, 12, 14, 16, 18, 20, 22, 24],
  capPlusesSpent: 2,
  stats: STATS
};

// The Level input sits outside the counter, as on the real form, where htmx
// may swap it -- the component has to find it by id on every read.
const mount = (level = '2') => render(`
  <input type="number" id="char-level" name="level" value="${level}">
  <div x-data='statBudget(${JSON.stringify(BUDGET)})'
       @stat-change="onStatChange($event)"
       @input.document="onLevelInput($event)">
    ${statBlocks('vitality', STATS.vitality)}
    ${statBlocks('might', STATS.might)}
    ${statBlocks('resilience', STATS.resilience)}
    <span id="statBudgetSpent" x-text="spent"></span>
    <span id="statBudgetAvailable" x-text="available"></span>
    <span id="statBudgetRemaining" x-text="remaining"></span>
  </div>
`);

const text = (id) => document.getElementById(id).textContent;

const clickBlock = async (stat, position) => {
  document.querySelectorAll(`.stat-blocks[data-stat="${stat}"] [role="radio"]`)[position - 1].click();
  await settle();
};

const setLevel = async (value) => {
  const input = document.getElementById('char-level');
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await settle();
};

beforeAll(async () => {
  await setupAlpine();
  require('../../public/js/alpine-components.js');
  document.dispatchEvent(new window.CustomEvent('alpine:init'));
});

test('initial render counts seeded stats plus Cap purchases against the level allotment', async () => {
  await mount('2');
  expect(text('statBudgetSpent')).toBe('8');
  expect(text('statBudgetAvailable')).toBe('8');
  expect(text('statBudgetRemaining')).toBe('0');
});

test('clicking a stat block updates spent and remaining', async () => {
  await mount('3');
  // might 2 -> 3: spent 8 -> 9 against level 3's 10.
  await clickBlock('might', 3);
  expect(text('statBudgetSpent')).toBe('9');
  expect(text('statBudgetRemaining')).toBe('1');
});

test('editing the Level input updates the available allotment', async () => {
  await mount('2');
  await setLevel('4');
  expect(text('statBudgetAvailable')).toBe('12');
  expect(text('statBudgetRemaining')).toBe('4');
  // Out-of-range and blank levels clamp rather than blanking the counter.
  await setLevel('99');
  expect(text('statBudgetAvailable')).toBe('24');
  await setLevel('');
  expect(text('statBudgetAvailable')).toBe('6');
});

test('remaining goes negative when the stats are over budget', async () => {
  await mount('1');
  // vitality 3 -> 5: spent 10 against level 1's 6.
  await clickBlock('vitality', 5);
  expect(text('statBudgetSpent')).toBe('10');
  expect(text('statBudgetRemaining')).toBe('-4');
});
