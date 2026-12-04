// test/character-wizard-draft-handoff.test.js
//
// The Random Draft page is the class-build step: the player sorts the dealt
// cards into slots there, and the picks travel to the wizard in the link.
// These tests cover the wizard's half of that handoff -- it opens on the
// Personality & Stats step, with the build already made.
const { test, expect, describe } = require('bun:test');
const { bootWizard, fixture } = require('./helpers/wizard-fixture');

const CLASS_A = {
  id: 'hand-a',
  name: 'Class A',
  content_format: 'aspirant',
  stat_spread: {},
  gear: [],
  class_gear: [{ name: 'A Sig 1' }, { name: 'A Sig 2' }],
  base_gear: [],
  abilities: [{ name: 'A Core 1' }],
  abilities_html: [{ name: 'A Core 1', description_html: '<p>A Core 1.</p>' }],
  advanced_abilities: [{ name: 'A Adv 1' }],
  advanced_abilities_html: [{ name: 'A Adv 1', description_html: '<p>A Adv 1.</p>' }]
};

const CLASS_B = {
  id: 'hand-b',
  name: 'Class B',
  content_format: 'aspirant',
  stat_spread: {},
  gear: [],
  class_gear: [{ name: 'B Sig 1' }],
  base_gear: [],
  abilities: [{ name: 'B Core 1' }],
  abilities_html: [{ name: 'B Core 1', description_html: '<p>B Core 1.</p>' }],
  advanced_abilities: [{ name: 'B Adv 1' }],
  advanced_abilities_html: [{ name: 'B Adv 1', description_html: '<p>B Adv 1.</p>' }]
};

const CLASS_C = {
  id: 'hand-c',
  name: 'Class C',
  content_format: 'aspirant',
  stat_spread: {},
  gear: [],
  class_gear: [{ name: 'C Sig 1' }],
  base_gear: [],
  abilities: [{ name: 'C Core 1' }],
  abilities_html: [{ name: 'C Core 1', description_html: '<p>C Core 1.</p>' }],
  advanced_abilities: [{ name: 'C Adv 1' }],
  advanced_abilities_html: [{ name: 'C Adv 1', description_html: '<p>C Adv 1.</p>' }]
};

const CLASSES = [CLASS_A, CLASS_B, CLASS_C];

const draftData = (picks, name = null) => ({
  seed: '42',
  picks,
  name
});

const PICKS = {
  signature: [
    { kind: 'signature', classId: 'hand-a', name: 'A Sig 1' },
    { kind: 'signature', classId: 'hand-b', name: 'B Sig 1' },
    { kind: 'signature', classId: 'hand-c', name: 'C Sig 1' }
  ],
  core: [
    { kind: 'core', classId: 'hand-a', name: 'A Core 1' },
    { kind: 'core', classId: 'hand-b', name: 'B Core 1' }
  ],
  advanced: [
    { kind: 'advanced', classId: 'hand-c', name: 'C Adv 1' }
  ]
};

describe('a draft hands its picks to the wizard', () => {
  test('the wizard opens on the Personality & Stats step, not class selection', () => {
    const wizard = bootWizard(fixture({
      mode: 'aspiring',
      classes: CLASSES,
      draft: draftData(PICKS)
    }));
    expect(wizard.getState().step).toBe(2);
    // And the panel is actually revealed, not just the state number moved.
    expect(document.querySelector('[data-step-panel="1"]').hidden).toBe(true);
    expect(document.querySelector('[data-step-panel="2"]').hidden).toBe(false);
  });

  test('the picks are not loaded into the ordinary class builder', () => {
    const wizard = bootWizard(fixture({
      mode: 'aspiring',
      classes: CLASSES,
      draft: draftData(PICKS)
    }));
    const build = wizard.getState().classBuild;
    expect(build.classGear.map((s) => s.itemName)).toEqual([null, null, null]);
    expect(build.coreAbilities.map((s) => s.abilityName)).toEqual([null, null]);
    expect(build.advancedAbility.abilityName).toBeNull();
  });

  test('only stats / personality and the bio are in the flow', () => {
    const wizard = bootWizard(fixture({
      mode: 'aspiring',
      classes: CLASSES,
      draft: draftData(PICKS)
    }));
    // 1, 3 and 4 are never reached -- the draft page did the building.
    expect(document.querySelector('[data-step-panel="1"]').hidden).toBe(true);
    expect(document.querySelector('[data-step-panel="3"]').hidden).toBe(true);
    expect(document.querySelector('[data-step-panel="4"]').hidden).toBe(true);

    // Next from stats goes straight to the bio, and Back returns to stats.
    wizard.saveAndGoNext();
    expect(wizard.getState().step).toBe(5);
    expect(document.querySelector('[data-step-panel="2"]').hidden).toBe(true);
    wizard.goBack();
    expect(wizard.getState().step).toBe(2);
    expect(document.querySelector('[data-step-panel="2"]').hidden).toBe(false);
  });

  test('the Aspiring class name the draft page took is the character\'s class', () => {
    const wizard = bootWizard(fixture({
      mode: 'aspiring',
      classes: CLASSES,
      draft: draftData(PICKS, 'Tide-Turner')
    }));
    const state = wizard.getState();
    expect(state.pseudoClass.name).toBe('Aspiring Tide-Turner');
    expect(state.step).toBe(2);
  });

  test('a draft with no picks leaves the class step in place', () => {
    const wizard = bootWizard(fixture({
      mode: 'aspiring',
      classes: CLASSES,
      draft: { seed: '42', picks: null, name: null }
    }));
    expect(wizard.getState().step).toBe(1);
  });

  test('the picks are submitted as the character\'s build', () => {
    const wizard = bootWizard(fixture({
      mode: 'aspiring',
      classes: CLASSES,
      draft: draftData(PICKS, 'Tide-Turner')
    }));
    const payload = wizard.serializePayload();
    expect(payload.aspiring_signatures.map((s) => s.name)).toEqual(['A Sig 1', 'B Sig 1', 'C Sig 1']);
    expect(payload.aspiring_abilities.map((a) => a.type)).toEqual(['core', 'core', 'advanced']);
    expect(payload.abilities.map((a) => a.name)).toEqual(['A Core 1', 'B Core 1', 'C Adv 1']);
    expect(payload.gear.map((g) => g.name)).toEqual(['A Sig 1', 'B Sig 1', 'C Sig 1']);
    expect(payload.pseudo_class.name).toBe('Aspiring Tide-Turner');
  });

  test('extra Signatures and the purchases on them are bought with the build', () => {
    const picks = {
      ...PICKS,
      signature: PICKS.signature.map((p, i) => (i === 0
        ? { ...p, enchantment: { source: 'custom', name: 'Barbed', description: 'Snags.' }, mods: [{ name: 'Long Haft', description: '' }] }
        : p)),
      extraSignature: [{ kind: 'signature', classId: 'hand-a', name: 'A Sig 2', extra: true, mods: [{ name: 'Spiked', description: '' }] }]
    };
    const wizard = bootWizard(fixture({
      mode: 'aspiring',
      classes: CLASSES,
      draft: draftData(picks, 'Tide-Turner')
    }));
    const payload = wizard.serializePayload();
    // The extra is not part of the Class, so the server prices it cross-class.
    expect(payload.aspiring_signatures.map((s) => s.name)).toEqual(['A Sig 1', 'B Sig 1', 'C Sig 1']);
    expect(payload.gear.map((g) => g.name)).toEqual(['A Sig 1', 'B Sig 1', 'C Sig 1', 'A Sig 2']);
    expect(payload.gear[0].enchantment).toEqual({ source: 'custom', name: 'Barbed', description: 'Snags.' });
    expect(payload.gear[0].mods).toEqual([{ name: 'Long Haft', description: '' }]);
    expect(payload.gear[1]).toMatchObject({ enchantment: null, mods: [] });
    expect(payload.gear[3].mods).toEqual([{ name: 'Spiked', description: '' }]);
  });

  test('an ability left unticked on the board defines the class but is not acquired', () => {
    const picks = {
      ...PICKS,
      advanced: [{ kind: 'advanced', classId: 'hand-c', name: 'C Adv 1', acquired: false }]
    };
    const payload = bootWizard(fixture({
      mode: 'aspiring',
      classes: CLASSES,
      draft: draftData(picks, 'Tide-Turner')
    })).serializePayload();
    // All three picks still make the Class...
    expect(payload.aspiring_abilities.map((a) => a.name)).toEqual(['A Core 1', 'B Core 1', 'C Adv 1']);
    // ...but only the ticked ones are owned: 2 Perks of 3, a save the server accepts.
    expect(payload.abilities.map((a) => a.name)).toEqual(['A Core 1', 'B Core 1']);
    // The board's flag is not a column, so it is not sent.
    for (const row of [...payload.aspiring_abilities, ...payload.abilities]) {
      expect('acquired' in row).toBe(false);
    }
    // Signatures are always bought: there is no checkbox to opt out any more.
    expect(payload.gear.map((g) => g.name)).toEqual(['A Sig 1', 'B Sig 1', 'C Sig 1']);
  });

  test('an Aspirant draft builds the class, gear and free Core abilities from its picks', () => {
    const draft = {
      seed: '42',
      picks: {
        class: [{ kind: 'class', classId: 'hand-a', name: 'Class A' }],
        signature: PICKS.signature.slice(0, 2),
        common: [], core: [], advanced: []
      },
      name: null
    };
    const wizard = bootWizard(fixture({
      mode: 'aspirant',
      classes: CLASSES,
      draft
    }));
    expect(wizard.getState().step).toBe(2);
    expect(wizard.getState().classId).toBe('hand-a');
    const payload = wizard.serializePayload();
    expect(payload.class_id).toBe('hand-a');
    expect(payload.gear.map((g) => g.name)).toEqual(['A Sig 1', 'B Sig 1']);
    expect(payload.common_items).toBeUndefined();
    // Core abilities come with the class; an Aspirant's Perk buys no Advanced.
    expect(payload.abilities.map((a) => a.name)).toEqual(['A Core 1']);
    expect(payload.abilities[0].type).toBe('core');
  });
});
