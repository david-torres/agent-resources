const { test, expect, describe } = require('bun:test');
const {
  DRAFT_PACKS, isSeed, newSeed, drawPacks, draftSlots, poolOf, narrowClasses, verifyAgainstDraft,
  encodePicks, decodePicks, verifyPicks
} = require('./random-draft');
const { commonItemList } = require('./enclave-consts');

const names = (prefix, n) => Array.from({ length: n }, (_, i) => ({ name: `${prefix} ${i + 1}` }));
const cls = (id, { gear = 6, core = 3, advanced = 0 } = {}) => ({
  id,
  name: `Class ${id}`,
  class_gear: names(`${id} gear`, gear),
  abilities: names(`${id} core`, core),
  advanced_abilities: names(`${id} adv`, advanced)
});

// Shaped like the real roster: Advent classes print no Advanced abilities,
// Aspirant-format ones print three.
const ROSTER = [
  cls('a1'), cls('a2'), cls('a3'), cls('a4'),
  cls('v1', { advanced: 3 }), cls('v2', { advanced: 3 })
];

describe('seeds', () => {
  test('newSeed makes a valid seed', () => {
    expect(isSeed(newSeed())).toBe(true);
  });
  test('rejects anything but a short decimal string', () => {
    for (const bad of ['', 'abc', '12a', '12345678901', null, undefined, 12]) {
      expect(isSeed(bad)).toBe(false);
    }
  });
  test('drawPacks rejects a bad seed and an unknown mode', () => {
    expect(drawPacks({ roster: ROSTER, mode: 'aspirant', seed: 'x' }).error).toBeTruthy();
    expect(drawPacks({ roster: ROSTER, mode: 'advent', seed: '1' }).error).toBeTruthy();
  });
});

describe('aspirant draft', () => {
  const deal = (seed, roster = ROSTER) => drawPacks({ roster, mode: 'aspirant', seed, commonItems: commonItemList });

  test('deals the planned six-card packs', () => {
    const { packs, error } = deal('42');
    expect(error).toBeNull();
    expect(packs).toHaveLength(DRAFT_PACKS.aspirant.packs);
    for (const p of packs) {
      expect(p.classId).toBeTruthy();
      expect(p.signatures).toHaveLength(DRAFT_PACKS.aspirant.signatures);
      // No Advanced ability: an Aspirant's one Perk cannot buy one.
      expect(p.advanced).toEqual([]);
      // One 1-Merx common per pack, so leftover Merx always has a use.
      expect(p.common).toHaveLength(DRAFT_PACKS.aspirant.common);
      expect(p.core).toEqual([]);
      expect(1 + p.signatures.length + p.common.length).toBe(6);
    }
    const commons = packs.flatMap((p) => p.common.map((c) => c.name));
    expect(new Set(commons).size).toBe(commons.length);
    expect(commons.every((n) => commonItemList.some((item) => item.name === n))).toBe(true);
  });

  test('adding commons left the Signature deal of a seed unchanged', () => {
    const withCommons = deal('42').packs;
    const without = drawPacks({ roster: ROSTER, mode: 'aspirant', seed: '42' }).packs;
    expect(without.map((p) => p.signatures)).toEqual(withCommons.map((p) => p.signatures));
    expect(without.every((p) => p.common.length === 0)).toBe(true);
  });

  test('two Signatures are the class\' own, one comes from each other dealt class', () => {
    const { packs } = deal('42');
    const dealtClasses = packs.map((p) => p.classId);
    for (const p of packs) {
      const own = p.signatures.filter((s) => s.classId === p.classId);
      const cross = p.signatures.filter((s) => s.classId !== p.classId);
      expect(own).toHaveLength(DRAFT_PACKS.aspirant.ownSignatures);
      expect(cross).toHaveLength(2);
      for (const s of cross) expect(dealtClasses).toContain(s.classId);
      expect(new Set(cross.map((s) => s.classId)).size).toBe(2);
    }
    const all = packs.flatMap((p) => p.signatures);
    expect(new Set(all.map((s) => `${s.classId}:${s.name}`)).size).toBe(all.length);
  });

  test('the same seed deals the same packs, whatever order the roster arrives in', () => {
    expect(deal('7')).toEqual(deal('7', ROSTER.slice().reverse()));
  });

  test('different seeds usually deal differently', () => {
    const deals = new Set(['1', '2', '3', '4', '5'].map((s) => JSON.stringify(deal(s).packs)));
    expect(deals.size).toBeGreaterThan(1);
  });

  test('no class or Signature is dealt twice', () => {
    for (const seed of ['1', '99', '123456']) {
      const { packs } = deal(seed);
      expect(new Set(packs.map((p) => p.classId)).size).toBe(packs.length);
      const all = packs.flatMap((p) => p.signatures.map((s) => `${s.classId}:${s.name}`));
      expect(new Set(all).size).toBe(all.length);
    }
  });

  test('only deals cards the roster has', () => {
    const { packs } = deal('5');
    const known = new Set(ROSTER.flatMap((c) => c.class_gear.map((g) => `${c.id}:${g.name}`)));
    for (const s of packs.flatMap((p) => p.signatures)) expect(known.has(`${s.classId}:${s.name}`)).toBe(true);
  });

  test('a roster too thin for the packs is refused', () => {
    expect(deal('1', ROSTER.slice(0, 2)).error).toMatch(/at least 3 classes/);
    expect(deal('1', [cls('x', { gear: 2 }), cls('y', { gear: 2 }), cls('z', { gear: 2 })]).error).toBeTruthy();
  });
});

describe('aspiring draft', () => {
  const deal = (seed, roster = ROSTER) => drawPacks({ roster, mode: 'aspiring', seed });

  test('deals three full spreads: 9 Signatures, 6 Core, 3 Advanced', () => {
    const pool = poolOf(deal('11').packs);
    expect(pool.signatures).toHaveLength(9);
    expect(pool.core).toHaveLength(6);
    expect(pool.advanced).toHaveLength(3);
  });

  test('every pack follows the different-classes rules, with no repeated cards', () => {
    for (const seed of ['1', '2', '3', '77', '4040']) {
      const { packs, error } = deal(seed);
      expect(error).toBeNull();
      expect(packs).toHaveLength(DRAFT_PACKS.aspiring.packs);
      for (const p of packs) {
        expect(p.signatures).toHaveLength(3);
        expect(p.core).toHaveLength(2);
        expect(p.advanced).toHaveLength(1);
        expect(new Set(p.signatures.map((s) => s.classId)).size).toBe(3);
        expect(new Set(p.core.map((s) => s.classId)).size).toBe(2);
        expect(['v1', 'v2']).toContain(p.advanced[0].classId);
      }
      const pool = poolOf(packs);
      for (const list of [pool.signatures, pool.core, pool.advanced]) {
        expect(new Set(list.map((c) => `${c.classId}:${c.name}`)).size).toBe(list.length);
      }
    }
  });

  test('is refused without a class that prints Advanced abilities', () => {
    expect(deal('1', ROSTER.slice(0, 4)).error).toBeTruthy();
  });

  test('is refused when the roster cannot fill three spreads without repeats', () => {
    // Three classes with one Signature each can fill only one spread.
    const thin = [
      cls('a', { gear: 1, core: 2, advanced: 0 }),
      cls('b', { gear: 1, core: 2, advanced: 0 }),
      cls('c', { gear: 1, core: 2, advanced: 0 }),
      cls('v', { gear: 1, core: 2, advanced: 3 })
    ];
    expect(deal('1', thin).error).toMatch(/not have enough|needs 3 packs/);
  });

  test('is deterministic and deals one complete spread per pack', () => {
    expect(deal('11')).toEqual(deal('11', ROSTER.slice().reverse()));
    const { packs } = deal('11');
    expect(packs.map((p) => p.className)).toEqual(['Pack 1', 'Pack 2', 'Pack 3']);
    for (const p of packs) {
      expect(p.classId).toBeNull();
      expect(p.common).toEqual([]);
    }
  });
});

describe('draftSlots', () => {
  test('aspiring shows one growing Signatures box and one Abilities box', () => {
    const { packs } = drawPacks({ roster: ROSTER, mode: 'aspiring', seed: '11' });
    const slots = draftSlots(packs, 'aspiring');
    expect(slots.map((s) => s.label)).toEqual(['Signatures', 'Abilities', 'Extra items', 'Perks']);
    expect(slots[0]).toMatchObject({ key: 'signatures', kind: 'signature', capacity: 3, accepts: 'signature:3' });
    expect(slots[0].cards).toHaveLength(9);
    expect(slots[1]).toMatchObject({ key: 'abilities', capacity: 3, accepts: 'core:2,advanced:1' });
    expect(slots[1].cards.filter((c) => c.kind === 'core')).toHaveLength(6);
    expect(slots[1].cards.filter((c) => c.kind === 'advanced')).toHaveLength(3);
    // Signatures that do not count as class items: Merx is the only limit.
    expect(slots[2]).toMatchObject({ key: 'extras', kind: 'signature', capacity: 9, accepts: 'signature:9', extra: true });
    expect(slots[2].fixed).toBeUndefined();
    expect(slots[3]).toMatchObject({ kind: 'perk', capacity: 3, isStatic: true });
  });

  test('aspirant shows a class slot, one auto-filled Core box and one Signatures box', () => {
    const { packs } = drawPacks({ roster: ROSTER, mode: 'aspirant', seed: '42', commonItems: commonItemList });
    const slots = draftSlots(packs, 'aspirant');
    expect(slots).toHaveLength(3);
    expect(slots[0]).toMatchObject({ key: 'class', label: 'Class', kind: 'class', capacity: 1 });
    expect(slots[0].cards).toHaveLength(3);
    expect(slots[1]).toMatchObject({ key: 'core', kind: 'core', isStatic: true });
    expect(slots[1].note).toMatch(/Filled from your class/);
    // Every dealt Signature fits the one append-only items slot; Merx is
    // the real limit, not a slot count.
    expect(slots[2]).toMatchObject({ key: 'items', label: 'Signatures & items', kind: 'signature' });
    expect(slots[2].capacity).toBe(15);
    expect(slots[2].cards).toHaveLength(15);
    expect(slots[2].accepts).toBe('signature:12,common:3');
    expect(slots.some((s) => ['advanced', 'perk'].includes(s.kind))).toBe(false);
    expect(slots.every((s) => !s.label.includes('Class '))).toBe(true);
  });
});

describe('narrowClasses', () => {
  test('aspirant keeps only the dealt classes and their dealt Signatures, but all of their abilities', () => {
    const { packs } = drawPacks({ roster: ROSTER, mode: 'aspirant', seed: '3', commonItems: commonItemList });
    const narrowed = narrowClasses(ROSTER, poolOf(packs), 'aspirant');
    expect(narrowed.map((c) => c.id).sort()).toEqual(packs.map((p) => p.classId).sort());
    for (const c of narrowed) {
      const dealtForClass = packs.flatMap((p) => p.signatures)
        .filter((s) => s.classId === c.id)
        .map((s) => s.name)
        .sort();
      expect(c.class_gear.map((g) => g.name).sort()).toEqual(dealtForClass);
      expect(c.abilities).toHaveLength(3);
    }
  });

  test('aspiring keeps each class only for what it dealt', () => {
    const { packs } = drawPacks({ roster: ROSTER, mode: 'aspiring', seed: '9' });
    const pool = poolOf(packs);
    const narrowed = narrowClasses(ROSTER, pool, 'aspiring');
    const gear = narrowed.flatMap((c) => c.class_gear.map((g) => `${c.id}:${g.name}`)).sort();
    expect(gear).toEqual(pool.signatures.map((s) => `${s.classId}:${s.name}`).sort());
    const abilities = narrowed.flatMap((c) => [...c.abilities, ...c.advanced_abilities]).length;
    expect(abilities).toBe(pool.core.length + pool.advanced.length);
  });
});

describe('draft picks', () => {
  const deal = (seed, roster = ROSTER) => drawPacks({ roster, mode: 'aspiring', seed }).packs;

  test('picks survive the round trip through the link', () => {
    const packs = deal('11');
    const picks = [
      { kind: 'signature', classId: packs[0].signatures[0].classId, name: packs[0].signatures[0].name },
      { kind: 'core', classId: packs[0].core[0].classId, name: packs[0].core[0].name },
      { kind: 'advanced', classId: packs[0].advanced[0].classId, name: packs[0].advanced[0].name }
    ];
    expect(decodePicks(encodePicks(picks))).toEqual(picks);
  });

  test('a name with a separator in it still round trips', () => {
    const picks = [{ kind: 'signature', classId: 'a|b', name: 'Cudgel | Bash' }];
    expect(decodePicks(encodePicks(picks))).toEqual(picks);
  });

  test('a common item round trips without a class id', () => {
    const picks = [{ kind: 'common', classId: '', name: 'Chalk' }];
    expect(decodePicks(encodePicks(picks))).toEqual(picks);
  });

  test('rubbish decodes to nothing rather than to cards', () => {
    expect(decodePicks('')).toEqual([]);
    expect(decodePicks('not-base64!!')).toEqual([]);
    expect(decodePicks('bogus:####')).toEqual([]);
    expect(decodePicks('unknown:YWJj')).toEqual([]);
  });

  test('a Signature\'s extra flag, Enchantment and Mods round trip', () => {
    const picks = [
      {
        kind: 'signature', classId: 'a1', name: 'Hook',
        extra: true,
        enchantment: { source: 'custom', name: 'Barbed', description: 'Snags on a hit.' },
        mods: [{ name: 'Long Haft', description: '' }, { name: 'Weighted', description: '' }]
      },
      { kind: 'signature', classId: 'a2', name: 'Lamp', enchantment: { source: 'default' } },
      { kind: 'core', classId: 'a1', name: 'Plain' }
    ];
    expect(decodePicks(encodePicks(picks))).toEqual(picks);
  });

  // An ability pick the character does not acquire still round trips, flag
  // and all -- it defines the class but is not bought (pg. 90 step 3b).
  test('an ability pick that is not acquired round trips', () => {
    const picks = [
      { kind: 'core', classId: 'a1', name: 'Plain', acquired: false },
      { kind: 'advanced', classId: 'a2', name: 'Deep', acquired: false }
    ];
    expect(decodePicks(encodePicks(picks))).toEqual(picks);
  });

  test('only a Signature may carry purchases in its link entry', () => {
    const [entry] = encodePicks([{ kind: 'signature', classId: 'a1', name: 'Hook', extra: true }]).split('~');
    const asCore = entry.replace(/^signature:/, 'core:');
    expect(decodePicks(asCore)).toEqual([]);
    expect(decodePicks(`${entry.split(':').slice(0, 3).join(':')}:not-json`)).toEqual([]);
  });

  // An ability's link entry carries ONE thing: whether the character
  // acquires it. A Signature's purchases -- its extra flag, its Enchantment,
  // its Mods -- are still refused on an ability, because an ability has
  // none of them.
  test('an ability may carry its acquisition flag, but none of a Signature purchases', () => {
    const notAcquired = { kind: 'core', classId: 'a1', name: 'Hook', acquired: false };
    expect(decodePicks(encodePicks([notAcquired]))).toEqual([notAcquired]);

    const acquired = { kind: 'advanced', classId: 'a1', name: 'Lamp' };
    expect(decodePicks(encodePicks([acquired]))).toEqual([acquired]);

    // A Signature's extras smuggled onto an ability are dropped, not read.
    const [sigEntry] = encodePicks([
      { kind: 'signature', classId: 'a1', name: 'Hook', extra: true, mods: [{ name: 'Spiked', description: '' }] }
    ]).split('~');
    const asCore = sigEntry.replace(/^signature:/, 'core:');
    expect(decodePicks(asCore)).toEqual([]);
  });

  test('an Aspiring build may buy extra Signatures beyond its three class items', () => {
    const packs = deal('11');
    const classPicks = [
      ...packs[0].signatures.map((c) => ({ kind: 'signature', classId: c.classId, name: c.name })),
      ...packs[0].core.map((c) => ({ kind: 'core', classId: c.classId, name: c.name })),
      ...packs[0].advanced.map((c) => ({ kind: 'advanced', classId: c.classId, name: c.name }))
    ];
    const extra = { kind: 'signature', classId: packs[1].signatures[0].classId, name: packs[1].signatures[0].name, extra: true, mods: [{ name: 'Spiked', description: '' }] };
    const checked = verifyPicks([...classPicks, extra], packs, 'aspiring');
    expect(checked.error).toBeNull();
    expect(checked.picks.signature).toHaveLength(3);
    expect(checked.picks.extraSignature).toEqual([extra]);

    // An extra must still be a dealt card, and is bought only once.
    expect(verifyPicks([...classPicks, { ...extra, name: 'Never Dealt' }], packs, 'aspiring').error).toMatch(/not from this draft/);
    const twice = { ...classPicks[0], extra: true };
    expect(verifyPicks([...classPicks, twice], packs, 'aspiring').error).toMatch(/only once/);
    // Marking a class Signature extra leaves the Class two short.
    const short = classPicks.map((p, i) => (i === 0 ? { ...p, extra: true } : p));
    expect(verifyPicks(short, packs, 'aspiring').error).toMatch(/three Signature picks/);
  });

  test('a Signature\'s purchases are checked against the rules', () => {
    const packs = deal('11');
    const classPicks = [
      ...packs[0].signatures.map((c) => ({ kind: 'signature', classId: c.classId, name: c.name })),
      ...packs[0].core.map((c) => ({ kind: 'core', classId: c.classId, name: c.name })),
      ...packs[0].advanced.map((c) => ({ kind: 'advanced', classId: c.classId, name: c.name }))
    ];
    const threeMods = classPicks.map((p, i) => (i === 0
      ? { ...p, mods: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] }
      : p));
    expect(verifyPicks(threeMods, packs, 'aspiring').error).toMatch(/no more than two Mods/);
    // The test roster prints no Default Enchantments.
    const withDefault = classPicks.map((p, i) => (i === 0 ? { ...p, enchantment: { source: 'default' } } : p));
    expect(verifyPicks(withDefault, packs, 'aspiring').error).toMatch(/no Default Enchantment/);
    const withCustom = classPicks.map((p, i) => (i === 0 ? { ...p, enchantment: { source: 'custom', name: 'Glow', description: '' } } : p));
    expect(verifyPicks(withCustom, packs, 'aspiring').error).toBeNull();
  });

  test('an Aspirant build has no extras to mark', () => {
    const packs = drawPacks({ roster: ROSTER, mode: 'aspirant', seed: '21', commonItems: commonItemList }).packs;
    const own = packs[0];
    const picks = [
      { kind: 'class', classId: own.classId, name: own.className },
      { kind: 'signature', classId: own.signatures[0].classId, name: own.signatures[0].name, extra: true }
    ];
    expect(verifyPicks(picks, packs, 'aspirant').error).toMatch(/not from this draft/);
  });

  test('a full spread of dealt cards verifies', () => {
    const packs = deal('11');
    const picks = [
      ...packs[0].signatures.map((c) => ({ kind: 'signature', classId: c.classId, name: c.name })),
      ...packs[0].core.map((c) => ({ kind: 'core', classId: c.classId, name: c.name })),
      ...packs[0].advanced.map((c) => ({ kind: 'advanced', classId: c.classId, name: c.name }))
    ];
    const checked = verifyPicks(picks, packs, 'aspiring');
    expect(checked.error).toBeNull();
    expect(checked.picks.signature).toHaveLength(3);
    expect(checked.picks.core).toHaveLength(2);
    expect(checked.picks.advanced).toHaveLength(1);
  });

  test('a card the draft never dealt is refused', () => {
    const packs = deal('11');
    const picks = [
      ...packs[0].signatures.map((c) => ({ kind: 'signature', classId: c.classId, name: c.name })),
      ...packs[0].core.map((c) => ({ kind: 'core', classId: c.classId, name: c.name })),
      { kind: 'advanced', classId: 'a1', name: 'Never Dealt' }
    ];
    expect(verifyPicks(picks, packs, 'aspiring').error).toMatch(/not from this draft/);
  });

  test('an Aspirant spread verifies its class and Signatures', () => {
    const packs = drawPacks({ roster: ROSTER, mode: 'aspirant', seed: '21', commonItems: commonItemList }).packs;
    const own = packs[0];
    const picks = [
      { kind: 'class', classId: own.classId, name: own.className },
      ...own.signatures.map((c) => ({ kind: 'signature', classId: c.classId, name: c.name }))
    ];
    const checked = verifyPicks(picks, packs, 'aspirant');
    expect(checked.error).toBeNull();
    expect(checked.picks.signature).toHaveLength(4);
    expect(checked.picks.advanced).toHaveLength(0);

    const bad = picks.map((p) => p.kind === 'signature'
      ? { ...p, name: 'Never Dealt' }
      : p);
    expect(verifyPicks(bad, packs, 'aspirant').error).toMatch(/not from this draft/);

    const core = { kind: 'core', classId: own.classId, name: `${own.classId} core 1` };
    expect(verifyPicks([...picks, core], packs, 'aspirant').error).toMatch(/not from this draft/);

    // Dealt commons are fine; one that was not dealt is refused.
    const dealt = { kind: 'common', classId: '', name: own.common[0].name };
    expect(verifyPicks([...picks, dealt], packs, 'aspirant').picks.common).toHaveLength(1);
    const dealtNames = new Set(packs.flatMap((p) => p.common.map((c) => c.name)));
    const other = commonItemList.find((item) => !dealtNames.has(item.name));
    expect(verifyPicks([...picks, { kind: 'common', classId: '', name: other.name }], packs, 'aspirant').error)
      .toMatch(/not from this draft/);
  });

  test('an incomplete or illegal build is refused', () => {
    const packs = deal('11');
    const twoSigs = packs[0].signatures.slice(0, 2)
      .map((c) => ({ kind: 'signature', classId: c.classId, name: c.name }));
    expect(verifyPicks(twoSigs, packs, 'aspiring').error).toBeTruthy();

    // Two Signatures from the same class break the different-classes rule.
    const sameClass = packs[0].signatures[0];
    const other = packs.flatMap((p) => p.signatures)
      .find((c) => c.classId === sameClass.classId && c.name !== sameClass.name);
    if (other) {
      const picks = [
        { kind: 'signature', classId: sameClass.classId, name: sameClass.name },
        { kind: 'signature', classId: other.classId, name: other.name },
        { kind: 'signature', classId: packs[1].signatures[0].classId, name: packs[1].signatures[0].name },
        ...packs[0].core.map((c) => ({ kind: 'core', classId: c.classId, name: c.name })),
        { kind: 'advanced', classId: packs[0].advanced[0].classId, name: packs[0].advanced[0].name }
      ];
      expect(verifyPicks(picks, packs, 'aspiring').error).toMatch(/three different classes/);
    }
  });
});

describe('verifyAgainstDraft', () => {
  const aspirantPacks = drawPacks({ roster: ROSTER, mode: 'aspirant', seed: '21' }).packs;
  const own = aspirantPacks[0];
  const other = aspirantPacks[1];
  const aspirantPayload = (extra = {}) => ({
    creator_mode: 'aspirant',
    class_id: own.classId,
    gear: [...own.signatures, other.signatures[0]].map((s) => ({ name: s.name, class_id: s.classId })),
    abilities: [{ class_id: own.classId, name: `${own.classId} core 1`, type: 'core' }],
    ...extra
  });

  test('an aspirant build from the dealt cards passes', () => {
    expect(verifyAgainstDraft(aspirantPayload(), aspirantPacks)).toBeNull();
  });

  test('an aspirant build with an undealt class or Signature is refused', () => {
    const undealt = ROSTER.find((c) => !aspirantPacks.some((p) => p.classId === c.id));
    expect(verifyAgainstDraft(aspirantPayload({ class_id: undealt.id }), aspirantPacks)).toMatch(/did not deal/);
    expect(verifyAgainstDraft(aspirantPayload({ gear: [{ name: 'Nope', class_id: own.classId }] }), aspirantPacks)).toMatch(/did not deal/);
  });

  test('lineageOf lets a shop row stand in for its dealt class', () => {
    const fromOther = aspirantPacks.flatMap((p) => p.signatures).find((s) => s.classId === other.classId);
    const payload = aspirantPayload({ gear: [{ name: fromOther.name, class_id: 'shop-row' }] });
    expect(verifyAgainstDraft(payload, aspirantPacks)).toMatch(/did not deal/);
    expect(verifyAgainstDraft(payload, aspirantPacks, { lineageOf: (id) => (id === 'shop-row' ? other.classId : id) })).toBeNull();
  });

  const aspiringPacks = drawPacks({ roster: ROSTER, mode: 'aspiring', seed: '8' }).packs;
  const pool = poolOf(aspiringPacks);
  const pick = (c, type) => ({ class_id: c.classId, name: c.name, ...(type ? { type } : {}) });
  const aspiringPayload = (extra = {}) => ({
    creator_mode: 'aspiring',
    // Build from one spread's worth of cards, not the whole deal on offer.
    aspiring_signatures: pool.signatures.slice(0, 3).map((s) => pick(s)),
    aspiring_abilities: [
      ...pool.core.slice(0, 2).map((s) => pick(s, 'core')),
      pick(pool.advanced[0], 'advanced')
    ],
    gear: pool.signatures.slice(0, 2).map((s) => pick(s)),
    abilities: [pick(pool.core[0], 'core')],
    common_items: ['Chalk'],
    ...extra
  });

  test('an aspiring build of the dealt picks passes, with any common items', () => {
    expect(verifyAgainstDraft(aspiringPayload(), aspiringPacks)).toBeNull();
  });

  test('an aspiring build with a swapped pick is refused', () => {
    const swapped = aspiringPayload();
    swapped.aspiring_signatures[0] = { class_id: 'a1', name: 'Undealt Signature' };
    expect(verifyAgainstDraft(swapped, aspiringPacks)).toMatch(/did not deal/);
    const ability = aspiringPayload({ abilities: [{ class_id: 'zzz', name: 'zzz', type: 'core' }] });
    expect(verifyAgainstDraft(ability, aspiringPacks)).toMatch(/did not deal/);
  });

  test('other modes are refused', () => {
    expect(verifyAgainstDraft({ creator_mode: 'advent' }, aspirantPacks)).toBeTruthy();
  });
});
