const { test, expect } = require('bun:test');
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');
const hbsHelpers = require('handlebars-helpers')();
const customHelpers = require('../util/handlebars');
const { DRAFT_PACKS, drawPacks, draftSlots } = require('../util/random-draft');
const { commonItemList } = require('../util/enclave-consts');

const SRC = fs.readFileSync(path.join(__dirname, 'character-draft.handlebars'), 'utf8');
const hb = Handlebars.create();
hb.registerHelper(hbsHelpers);
hb.registerHelper(customHelpers);
hb.registerPartial('breadcrumbs', '');
const template = hb.compile(SRC);

const names = (prefix, n) => Array.from({ length: n }, (_, i) => ({ name: `${prefix} ${i + 1}` }));
const ROSTER = ['a', 'b', 'c', 'd'].map((id, i) => ({
  id,
  name: `Class ${id}`,
  class_gear: names(`${id} gear`, 6),
  abilities: names(`${id} core`, 3),
  advanced_abilities: i < 2 ? names(`${id} adv`, 3) : []
}));

const render = (mode, extra = {}) => {
  const { packs } = drawPacks({ roster: ROSTER, mode, seed: '5', commonItems: commonItemList });
  return template({
    mode,
    seed: '5',
    spec: DRAFT_PACKS[mode],
    packs,
    slots: draftSlots(packs, mode),
    classAbilities: Object.fromEntries(packs.map((p) => [p.classId, [`${p.classId} core 1`, `${p.classId} core 2`]])),
    merxGrant: mode === 'aspirant' ? 12 : 10,
    perkGrant: mode === 'aspirant' ? 1 : 3,
    ...extra
  });
};
const count = (html, kind) => (html.match(new RegExp(`data-draft-card="${kind}"`, 'g')) || []).length;

test('an aspirant draft shows 3 six-card packs with no Advanced cards', () => {
  const html = render('aspirant');
  expect((html.match(/data-draft-pack="/g) || []).length).toBe(3);
  expect(count(html, 'class')).toBe(3);
  expect(count(html, 'signature')).toBe(12);
  expect(count(html, 'advanced')).toBe(0);
  expect(count(html, 'common')).toBe(3);
  expect(count(html, 'core')).toBe(0);
});

test('an aspiring draft shows three full spreads and no class cards', () => {
  const html = render('aspiring');
  expect((html.match(/data-draft-pack="/g) || []).length).toBe(3);
  expect(count(html, 'class')).toBe(0);
  expect(count(html, 'signature')).toBe(9);
  expect(count(html, 'core')).toBe(6);
  expect(count(html, 'advanced')).toBe(3);
});

test('shows the character slot board beneath the open packs', () => {
  const aspirant = render('aspirant');
  expect(aspirant).toContain('data-draft-slots');
  expect((aspirant.match(/data-draft-slot="/g) || []).length).toBe(3);
  expect((aspirant.match(/class="draft-slot-empty"/g) || []).length).toBe(3);
  expect(aspirant).toContain('Filled from your class.');
  expect(aspirant).toContain('data-merx-grant="12"');
  expect(aspirant).toContain('data-perk-grant="1"');
  expect(aspirant).toContain('data-slot-kind="class" data-slot-capacity="1"');
  expect(aspirant).toContain('data-draft-slot="core" data-slot-kind="core"');
  expect(aspirant).not.toContain('Core abilities 2');
  expect(aspirant).toContain('data-draft-slot="items" data-slot-kind="signature"');
  expect(aspirant).toContain('id="draftClassAbilities"');
  expect(aspirant).toContain('id="draftEconomy"');
  expect(aspirant).not.toContain('data-slot-extra');
  expect(aspirant).not.toContain('data-slot-kind="perk"');
  expect(aspirant).not.toContain('data-slot-kind="advanced"');
  expect(aspirant).not.toMatch(/<p class="draft-slot-label">Signature ·/);

  const aspiring = render('aspiring');
  expect((aspiring.match(/data-draft-slot="/g) || []).length).toBe(4);
  // Signatures that do not count as class items land here, Merx-limited.
  expect(aspiring).toMatch(/data-draft-slot="extras" data-slot-kind="signature"[^>]*data-slot-extra/);
  expect(aspiring).toContain('Counts as class item');
  expect(aspiring).toContain('data-draft-slot="signatures" data-slot-kind="signature" data-slot-capacity="3" data-slot-accepts="signature:3" data-slot-fixed');
  expect(aspiring).toContain('data-slot-accepts="core:2,advanced:1"');
  expect(aspiring).toContain('data-slot-tally');
  expect(aspiring).not.toContain('Signature slot 1');
  expect(aspiring).toContain('data-merx-grant="10"');
  expect(aspiring).toContain('data-perk-grant="3"');
  expect(aspiring).toContain('data-slot-kind="perk" data-slot-capacity="3"');
});

test('Build sends the player to the wizard on the same draft', () => {
  const html = render('aspirant');
  expect(html).toContain('href="/characters/wizard?mode=aspirant&draft=5&fresh=1"');
  expect(html).toContain('/js/character-draft.js');
});

test('the build button sits at the bottom, below the slot board', () => {
  const html = render('aspirant');
  const board = html.indexOf('data-draft-slots');
  const build = html.indexOf('data-draft-build');
  expect(board).toBeGreaterThan(-1);
  expect(build).toBeGreaterThan(board);
  // The pack-opening control stays with the packs, above the board.
  expect(html.indexOf('data-draft-open-all')).toBeLessThan(board);
});

test('an aspiring draft asks for the class name the wizard will not', () => {
  const html = render('aspiring');
  expect(html).toContain('id="draftClassName"');
});

test('neither form has an Assign Perks & Merx checkbox: buying is decided per card', () => {
  for (const mode of ['aspiring', 'aspirant']) {
    const html = render(mode);
    expect(html).not.toContain('id="draftAssign"');
    expect(html).not.toContain('Assign Perks');
  }
  expect(render('aspiring')).toContain('Acquire this ability');
});

test('a draft that cannot be dealt says why and offers the regular wizard', () => {
  const html = template({ mode: 'aspirant', seed: '5', draftError: 'Not enough classes.', packs: [] });
  expect(html).toContain('Not enough classes.');
  expect(html).toContain('/characters/wizard?mode=aspirant');
  expect(html).not.toContain('data-draft-build');
});
