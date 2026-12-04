// Random Draft (issue #145): a character's options dealt as card packs.
//
// Pure and deterministic. A draft is identified by a seed; given the same
// roster and the same seed, drawPacks deals the same cards, so the server can
// re-derive a draft at every step (the draft page, the wizard that builds
// from it, and the save that checks it) without storing anything.
//
// The two modes deal differently, because their rules leave different room
// for choice (docs/superpowers/plans/2026-11-29-random-draft.md):
//
//   - aspirant: three packs of six cards each -- a class card, two
//     Signatures from that class, one from each other dealt class and one
//     common item. Signatures cost 2 or 3 Merx, so without the 1-Merx common
//     about half of all boards stranded 1-2 Merx with nothing left to buy;
//     one common per pack makes that rare (~4%). Whichever class is picked
//     has 4 own-priced Signatures on the table and 8 cross-class ones. An Aspirant's
//     one Perk cannot buy an Advanced ability, so none is dealt. Choosing a
//     class card makes it the character's class, brings its Cores free and
//     prices its own Signatures at the own-class tier.
//   - aspiring: three full packs, each a random complete spread -- three
//     Signatures, two Core abilities and one Advanced ability. Every card
//     stays on the table; the form below is where ONE character is built.
//
// `draftSlots(packs, mode)` lays the cards out as the slots of the character
// they can build, for the board below the open packs.

const DRAFT_MODES = ['aspirant', 'aspiring'];

const DRAFT_PACKS = {
  aspirant: { packs: 3, classCard: true, ownSignatures: 2, signatures: 4, common: 1 },
  aspiring: { packs: 3, classCard: false, signatures: 3, core: 2, advanced: 1 }
};

// Seeds are short decimal strings so they sit in a URL and a form field
// without escaping.
const SEED_PATTERN = /^\d{1,10}$/;
const isSeed = (value) => typeof value === 'string' && SEED_PATTERN.test(value);

const newSeed = (random = Math.random) => String(Math.floor(random() * 4294967296));

// mulberry32: small, fast and good enough for dealing cards. Not for secrets:
// a player who can read this file can predict a seed's deal, which is fine --
// they could equally reload the draft page until they like what they see.
const makeRng = (seed) => {
  let a = Number(seed) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

// Fisher-Yates on a copy, then take the first n.
const sample = (rng, list, n) => {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
};

const named = (list) => (Array.isArray(list) ? list : []).filter((x) => x && x.name);
const gearOf = (c) => named(c.class_gear || c.gear);
const coreOf = (c) => named(c.abilities);
const advancedOf = (c) => named(c.advanced_abilities);

// The roster in a fixed order, so the deal depends on the seed and the
// roster's contents, never on the order a query happened to return rows in.
const canonical = (roster) => (Array.isArray(roster) ? roster : [])
  .filter((c) => c && c.id)
  .slice()
  .sort((a, b) => String(a.id).localeCompare(String(b.id)));

const card = (c, item) => {
  const out = { classId: c.id, className: c.name || '', name: item.name, description: item.description || '' };
  // A Signature that prints a Default Enchantment can buy it on the draft
  // board, so the card carries its name. Abilities never have one.
  const enchantment = item.default_enchantment;
  if (enchantment && typeof enchantment === 'object' && enchantment.name) {
    out.defaultEnchantment = String(enchantment.name);
  }
  return out;
};

const THIN_DEAL = 'A Random Draft needs more Signatures to deal its packs; your classes do not have enough.';

// Classes that can fill an aspirant pack.
const eligibleAspirantClasses = (roster) => canonical(roster)
  .filter((c) => gearOf(c).length >= DRAFT_PACKS.aspirant.signatures);

const drawAspirant = ({ roster, rng, commonItems = [] }) => {
  const spec = DRAFT_PACKS.aspirant;
  const classes = eligibleAspirantClasses(roster);
  if (classes.length < spec.packs) {
    return { packs: null, error: `A Random Draft needs at least ${spec.packs} classes with ${spec.signatures} or more Signatures; you have access to ${classes.length}.` };
  }
  const dealtClasses = sample(rng, classes, spec.packs);
  const used = new Set();

  const takeSignature = (c) => {
    const available = gearOf(c).map((item) => card(c, item))
      .filter((s) => !used.has(pairKey(s.classId, s.name)));
    if (!available.length) return null;
    const chosen = sample(rng, available, 1)[0];
    used.add(pairKey(chosen.classId, chosen.name));
    return chosen;
  };

  // Reserve each class's own Signatures before any cross-class picks, so a
  // thin roster cannot have its later class card stripped of its own gear.
  const ownByClass = new Map();
  for (const c of dealtClasses) {
    const own = [];
    for (let j = 0; j < spec.ownSignatures; j++) {
      const sig = takeSignature(c);
      if (!sig) return { packs: null, error: THIN_DEAL };
      own.push(sig);
    }
    ownByClass.set(c.id, own);
  }

  // Each pack gets the rest from the other dealt classes. Spread the spare
  // picks by a random rotation so every pack ends up with a full quota.
  const crossQuota = spec.signatures - spec.ownSignatures;
  const spare = crossQuota - (dealtClasses.length - 1);
  const direction = sample(rng, [1, 2], 1)[0];
  const crossByPack = dealtClasses.map(() => []);
  for (let s = 0; s < dealtClasses.length; s++) {
    const source = dealtClasses[s];
    const counts = dealtClasses.map((_, p) => (p === s ? 0 : 1));
    for (let k = 0; k < spare; k++) {
      const target = (s + direction + k) % dealtClasses.length;
      if (target !== s) counts[target]++;
    }
    for (let p = 0; p < counts.length; p++) {
      for (let j = 0; j < counts[p]; j++) {
        const sig = takeSignature(source);
        if (!sig) return { packs: null, error: THIN_DEAL };
        crossByPack[p].push(sig);
      }
    }
  }

  // Commons are dealt after every Signature, so adding them left the
  // Signature deal of an existing seed unchanged. A short list deals what it
  // has rather than refusing the draft: commons are filler, not a rule.
  const commonPool = (Array.isArray(commonItems) ? commonItems : [])
    .filter((item) => item && item.name)
    .slice()
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const dealtCommons = sample(rng, commonPool, spec.common * dealtClasses.length)
    .map((item) => ({ name: item.name, description: item.description || '' }));

  const packs = dealtClasses.map((c, i) => ({
    classId: c.id,
    className: c.name || '',
    signatures: [...ownByClass.get(c.id), ...crossByPack[i]],
    core: [],
    advanced: [],
    common: dealtCommons.slice(i * spec.common, (i + 1) * spec.common)
  }));
  return { packs, error: null };
};

// Each Aspiring pack is a complete spread of random cards. Nothing here
// guarantees a legal build -- the form below the packs is where the player
// picks one character's worth of cards from everything that was dealt.
const drawAspiring = ({ roster, rng }) => {
  const spec = DRAFT_PACKS.aspiring;
  const classes = canonical(roster);
  const pools = {
    signatures: new Map(classes.map((c) => [c.id, gearOf(c).map((item) => card(c, item))])),
    core: new Map(classes.map((c) => [c.id, coreOf(c).map((item) => card(c, item))])),
    advanced: new Map(classes.map((c) => [c.id, advancedOf(c).map((item) => card(c, item))]))
  };
  const used = {
    signatures: new Set(), core: new Set(), advanced: new Set()
  };

  const unusedClasses = (kind) => classes.filter((c) =>
    (pools[kind].get(c.id) || []).some((item) => !used[kind].has(pairKey(item.classId, item.name))));
  const take = (kind, c) => {
    const available = (pools[kind].get(c.id) || [])
      .filter((item) => !used[kind].has(pairKey(item.classId, item.name)));
    if (!available.length) return null;
    const chosen = sample(rng, available, 1)[0];
    used[kind].add(pairKey(chosen.classId, chosen.name));
    return chosen;
  };

  const packs = [];
  for (let i = 0; i < spec.packs; i++) {
    const sigClasses = sample(rng, unusedClasses('signatures'), spec.signatures);
    const coreClasses = sample(rng, unusedClasses('core'), spec.core);
    const advancedClasses = sample(rng, unusedClasses('advanced'), spec.advanced);
    if (sigClasses.length < spec.signatures
      || coreClasses.length < spec.core
      || advancedClasses.length < spec.advanced) {
      return {
        packs: null,
        error: `A Random Draft needs ${spec.packs} packs with Signatures from ${spec.signatures} classes, Core abilities from ${spec.core} classes and an Advanced ability each; your classes do not have enough cards.`
      };
    }
    const signatures = sigClasses.map((c) => take('signatures', c));
    const core = coreClasses.map((c) => take('core', c));
    const advanced = advancedClasses.map((c) => take('advanced', c));
    if ([...signatures, ...core, ...advanced].some((item) => !item)) {
      return { packs: null, error: 'A Random Draft needs more cards to deal its packs; your classes do not have enough.' };
    }
    packs.push({
      classId: null,
      className: `Pack ${i + 1}`,
      signatures,
      core,
      advanced,
      common: []
    });
  }
  return { packs, error: null };
};

/**
 * Deal a draft. `roster` is the classes the user can build with, each with
 * `id`, `name`, `class_gear` (or `gear`), `abilities` and `advanced_abilities`
 * as {name}[] lists. Returns { packs, error }.
 */
const drawPacks = ({ roster, mode, seed, commonItems = [] } = {}) => {
  if (!DRAFT_MODES.includes(mode)) return { packs: null, error: `Random Draft is not available for mode: ${mode}` };
  if (!isSeed(String(seed))) return { packs: null, error: 'Invalid draft.' };
  const rng = makeRng(seed);
  return mode === 'aspirant'
    ? drawAspirant({ roster, rng, commonItems })
    : drawAspiring({ roster, rng });
};

// The same packs with every class id passed through `fn` -- used to key a
// draft by class lineage, so a shop row that stands in for a dealt class (an
// older or forked version of it) still matches.
const remapClassIds = (packs, fn) => (packs || []).map((p) => {
  const cards = (list) => (list || []).map((c) => ({ ...c, classId: fn(c.classId) }));
  return {
    ...p,
    classId: p.classId ? fn(p.classId) : p.classId,
    signatures: cards(p.signatures),
    core: cards(p.core),
    advanced: cards(p.advanced)
  };
});

const pairKey = (classId, name) => `${classId}\u0000${name}`;

// The picks the player made on the draft page travel to the wizard in the
// link: one entry per card, separated by `~`. Each entry is
// `kind:base64(classId):base64(name)` -- the two fields are encoded
// separately, so a class id or card name containing any separator still
// round trips. The route re-derives the draft from its seed and checks every
// pick against the pool, so a hand-edited link cannot smuggle in a card the
// draft never dealt.
// base64url, not base64: the standard alphabet's `+` and `/` are mangled by
// URL decoding (`+` becomes a space), which would silently break a pick.
const b64 = (text) => btoa(unescape(encodeURIComponent(text)))
  .replace(/\+/g, '-')
  .replace(/\//g, '_');

const unb64 = (text) => {
  try {
    return decodeURIComponent(escape(atob(
      text.replace(/-/g, '+').replace(/_/g, '/')
    )));
  } catch (_) {
    return null;
  }
};

const PICK_KINDS = ['signature', 'core', 'advanced', 'class', 'common'];

// A Signature pick may carry what was bought on it, as an optional fourth
// field: base64(JSON) of { x, e, m }.
//   x: 1 -- an Aspiring extra: bought with Merx at the cross-class tier, not
//        one of the three Signatures that make the Class (pg. 90).
//   e: the Enchantment, { source: 'default' } or
//        { source: 'custom', name, description }.
//   m: the Mods, [{ name, description }], at most MODS_PER_SIGNATURE.
// The server still re-checks all of it (shapeEnchantment / shapeMods) on save;
// this only keeps a malformed link from reaching the wizard.
const MODS_PER_SIGNATURE = 2;
const ENCHANTMENT_SOURCES = ['default', 'custom'];

const cleanText = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

const cleanEnchantment = (value) => {
  if (!value || typeof value !== 'object' || !ENCHANTMENT_SOURCES.includes(value.source)) return null;
  if (value.source === 'default') return { source: 'default' };
  const name = cleanText(value.name, 120);
  if (!name) return null;
  return { source: 'custom', name, description: cleanText(value.description, 2000) };
};

const cleanMods = (value) => (Array.isArray(value) ? value : [])
  .map((m) => (m && typeof m === 'object'
    ? { name: cleanText(m.name, 120), description: cleanText(m.description, 500) }
    : null))
  .filter((m) => m && m.name);

const extrasOf = (pick) => {
  const out = {};
  if (pick.extra) out.x = 1;
  // An ability pick the character does NOT acquire: it defines the class but
  // is not bought (pg. 90 step 3b, "not immediately (or at all)"). Only
  // written when it is false, so a pick with no flag means "acquired".
  if (pick.acquired === false) out.u = 1;
  const enchantment = cleanEnchantment(pick.enchantment);
  if (enchantment) out.e = enchantment;
  const mods = cleanMods(pick.mods);
  if (mods.length) out.m = mods;
  return Object.keys(out).length ? out : null;
};

// Common items carry no class id (they are printed by the game, not a Class),
// so the id field is empty for them. Every other kind needs both fields.
const pickOk = (p) => p && p.kind && p.name && (p.classId || p.kind === 'common');

const encodePicks = (picks) => (picks || [])
  .filter(pickOk)
  .map((p) => {
    const base = `${p.kind}:${b64(String(p.classId || ''))}:${b64(String(p.name))}`;
    // The extras field carries per-pick state: a Signature's extra flag,
    // Enchantment and Mods, an ability's acquisition flag.
    const extras = (p.kind === 'signature' || p.kind === 'core' || p.kind === 'advanced')
      ? extrasOf(p)
      : null;
    return extras ? `${base}:${b64(JSON.stringify(extras))}` : base;
  })
  .join('~');

const decodePicks = (value) => {
  if (!value || typeof value !== 'string') return [];
  return value.split('~').map((entry) => {
    const parts = entry.split(':');
    if (parts.length !== 3 && parts.length !== 4) return null;
    const [kind, classId, name, extras] = parts;
    if (!PICK_KINDS.includes(kind)) return null;
    const decodedId = unb64(classId);
    const decodedName = unb64(name);
    if (decodedId === null || !decodedName) return null;
    if (kind !== 'common' && !decodedId) return null;
    const pick = { kind, classId: decodedId, name: decodedName };
    if (extras !== undefined) {
      let parsed = null;
      try { parsed = JSON.parse(unb64(extras) || 'null'); } catch (_) { return null; }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      if (kind === 'signature') {
        // Only a Signature can hold an Enchantment or Mods, or be an extra.
        if (parsed.x) pick.extra = true;
        const enchantment = cleanEnchantment(parsed.e);
        if (enchantment) pick.enchantment = enchantment;
        const mods = cleanMods(parsed.m);
        if (mods.length) pick.mods = mods;
      } else if (kind === 'core' || kind === 'advanced') {
        // An ability pick the character does NOT acquire: it defines the
        // class but is not bought (pg. 90 step 3b, "not immediately (or at
        // all)"). Absent means acquired -- the reading an older link gets.
        //
        // An ability carries NOTHING else, so an extras field holding a
        // Signature's keys is not ours to read: it is refused outright, the
        // way any other kind's extras field is.
        const keys = Object.keys(parsed);
        if (keys.some((key) => key !== 'u')) return null;
        if (parsed.u) pick.acquired = false;
      } else {
        // An extras field on any other kind is not ours to interpret.
        return null;
      }
    }
    return pick;
  }).filter(Boolean);
};

// What a draft lets a character use, as lookup sets.
const poolOf = (packs) => {
  const all = (kind) => (packs || []).flatMap((p) => p[kind] || []);
  return {
    classIds: new Set((packs || []).map((p) => p.classId).filter(Boolean)),
    signatures: all('signatures'),
    core: all('core'),
    advanced: all('advanced'),
    common: new Set(all('common').map((c) => c.name)),
    signatureKeys: new Set(all('signatures').map((c) => pairKey(c.classId, c.name))),
    abilityKeys: new Set([...all('core'), ...all('advanced')].map((c) => pairKey(c.classId, c.name)))
  };
};

// Narrow wizard class rows (the shape routes/characters.js serves) to a
// draft: drop classes the draft did not deal from, and each remaining class's
// lists to the dealt names. `lineageOf` maps a class id to the id the draft
// knows it by, for shop rows that stand in for their lineage.
const narrowClasses = (classes, pool, mode, { lineageOf = (id) => id } = {}) => {
  const dealt = (keys, c, item) => keys.has(pairKey(lineageOf(c.id), item.name));
  const keep = (c, field, keys) => (Array.isArray(c[field]) ? c[field].filter((item) => item && dealt(keys, c, item)) : c[field]);
  const used = new Set([...pool.signatures, ...pool.core, ...pool.advanced].map((c) => c.classId));
  const included = mode === 'aspirant' ? pool.classIds : used;
  return (classes || [])
    .filter((c) => c && included.has(lineageOf(c.id)))
    .map((c) => {
      const out = { ...c, class_gear: keep(c, 'class_gear', pool.signatureKeys) };
      if (Array.isArray(c.gear)) out.gear = keep(c, 'gear', pool.signatureKeys);
      // Aspirant keeps the class's own abilities: choosing the class card
      // brings its Core roster, and the ability shop is the economy's own.
      if (mode === 'aspiring') {
        for (const field of ['abilities', 'abilities_html', 'advanced_abilities', 'advanced_abilities_html']) {
          out[field] = keep(c, field, pool.abilityKeys);
        }
      }
      return out;
    });
};

/**
 * Check a normalized wizard payload against its draft. Returns an error
 * message, or null when every class, Signature, ability and common item it
 * uses was dealt. `lineageOf` maps a submitted class id to the id the draft
 * dealt it under. A dealt Advanced ability may belong to a class that was not
 * dealt.
 */
const verifyAgainstDraft = (payload, packs, { lineageOf = (id) => id } = {}) => {
  const pool = poolOf(remapClassIds(packs, lineageOf));
  const off = 'That build uses cards the draft did not deal. Start a new draft.';
  const sigOk = (g) => g && pool.signatureKeys.has(pairKey(lineageOf(g.class_id), g.name));
  const abilityOk = (a) => a && pool.abilityKeys.has(pairKey(lineageOf(a.class_id), a.name));
  const gear = Array.isArray(payload.gear) ? payload.gear : [];

  if (payload.creator_mode === 'aspiring') {
    const picks = Array.isArray(payload.aspiring_signatures) ? payload.aspiring_signatures : [];
    const abilityPicks = Array.isArray(payload.aspiring_abilities) ? payload.aspiring_abilities : [];
    if (!picks.every(sigOk) || !abilityPicks.every(abilityOk)) return off;
    if (!gear.every(sigOk)) return off;
    const owned = Array.isArray(payload.abilities) ? payload.abilities : [];
    if (!owned.every(abilityOk)) return off;
    return null;
  }

  if (payload.creator_mode === 'aspirant') {
    if (!pool.classIds.has(lineageOf(payload.class_id))) return off;
    if (!gear.every(sigOk)) return off;
    const commons = Array.isArray(payload.common_items) ? payload.common_items : [];
    if (!commons.every((name) => pool.common.has(typeof name === 'string' ? name : name && name.name))) return off;
    // Core abilities come with the class card; a drafted Advanced ability
    // may come from any class in the roster, so check it against the cards
    // the draft actually dealt.
    const abilities = Array.isArray(payload.abilities) ? payload.abilities : [];
    if (!abilities.every((a) => a && (
      pool.classIds.has(lineageOf(a.class_id))
      || pool.abilityKeys.has(pairKey(lineageOf(a.class_id), a.name))
    ))) return off;
    return null;
  }

  return 'Random Draft is only for Aspirant and Aspiring characters.';
};

// The dealt cards as the slots of the character they can build. Both modes
// deal three packs for ONE character: Aspirant gets a class slot, one box
// its class's Core abilities fill themselves, and one Merx-limited box for
// Signatures and common items; Aspiring gets one Signatures box (3) and one Abilities box (2 Core +
// 1 Advanced) that grow as the player sorts cards into them.
const draftSlots = (packs, mode) => {
  const all = (kind) => (packs || []).flatMap((p) => p[kind] || []);
  const slot = (key, label, kind, cards, capacity = 1, extra = {}) => ({
    key, label, kind, cards, capacity, ...extra
  });

  const field = { signature: 'signatures', core: 'core', advanced: 'advanced', common: 'common' };
  const withKind = (kind) => all(field[kind]).map((c) => ({ ...c, kind }));

  if (mode === 'aspiring') {
    // The three Signatures make the class. One box holds the Signature picks
    // and one holds the ability picks (Core + Advanced), each growing as the
    // player sorts cards in; `accepts` caps each kind inside a box.
    // 3x Signature (2) + 2x Core (1) + Advanced (2) spends the 10-Merx grant.
    // `cards` is the choice on offer, not a pre-filled pick.
    const spec = DRAFT_PACKS.aspiring;
    const abilityCards = [...withKind('core'), ...withKind('advanced')];
    return [
      slot('signatures', 'Signatures', 'signature', withKind('signature'), spec.signatures, {
        accepts: `signature:${spec.signatures}`, fixed: true
      }),
      slot('abilities', 'Abilities', 'ability', abilityCards, spec.core + spec.advanced, {
        accepts: `core:${spec.core},advanced:${spec.advanced}`, fixed: true
      }),
      // Signatures unchecked as class items: bought with whatever Merx is
      // left, at the cross-class tier (pg. 90), so Merx is the only limit.
      slot('extras', 'Extra items', 'signature', [], withKind('signature').length, {
        accepts: `signature:${withKind('signature').length}`, extra: true,
        note: 'Uncheck “Counts as class item” on a Signature to buy it here (cross-class price).'
      }),
      slot('perk', 'Perks', 'perk', [], 3, {
        isStatic: true,
        note: 'Untick “Acquire this ability” on a pick to keep it in your class without buying it yet.'
      })
    ];
  }

  const classCards = (packs || []).filter((p) => p.classId).map((p) => ({
    classId: p.classId,
    className: p.className,
    name: p.className,
    kind: 'class'
  }));
  // An Aspirant picks one class; its Core abilities load themselves into the
  // one ability box, and every other pick is an item paid for with Merx.
  // There is no Advanced slot: the one Perk does not buy an Advanced ability.
  const signatureCards = withKind('signature');
  const commonCards = withKind('common');
  return [
    slot('class', 'Class', 'class', classCards),
    slot('core', 'Core abilities', 'core', [], 3, {
      isStatic: true, note: 'Filled from your class.'
    }),
    // One box for everything Merx buys; Merx, not a card count, is the limit.
    slot('items', 'Signatures & items', 'signature', [...signatureCards, ...commonCards],
      signatureCards.length + commonCards.length, {
        accepts: `signature:${signatureCards.length},common:${commonCards.length || 0}`
      })
  ];
};

/**
 * Check the picks the player made on the draft page against the pool the
 * draft dealt. Every pick must be a card that was dealt, and the build must
 * satisfy the mode's rules: an Aspiring build takes three Signatures from
 * three different classes, two Core abilities from two different classes and
 * one Advanced ability; an Aspirant build names one dealt class and may take
 * the Signatures and one Advanced ability it dealt.
 *
 * Returns { picks, error }. `picks` is the normalized list, grouped the way
 * the wizard's builder wants it.
 */
const verifyPicks = (picks, packs, mode) => {
  const pool = poolOf(packs);
  const off = 'Those picks are not from this draft. Start a new draft.';
  const list = Array.isArray(picks) ? picks : [];

  // `extraSignature` holds the Aspiring Signatures bought beyond the three
  // that make the Class; `signature` holds only those three (or, for an
  // Aspirant, every Signature bought).
  const byKind = { signature: [], extraSignature: [], core: [], advanced: [], class: [], common: [] };
  for (const pick of list) {
    const bucket = pick.kind === 'signature' && pick.extra ? byKind.extraSignature : byKind[pick.kind];
    if (!bucket || pick.kind === 'extraSignature') return { picks: null, error: off };
    bucket.push(pick);
  }
  const allSignatures = [...byKind.signature, ...byKind.extraSignature];
  const sigOk = (p) => pool.signatureKeys.has(pairKey(p.classId, p.name));
  const abilityOk = (p) => pool.abilityKeys.has(pairKey(p.classId, p.name));
  if (!allSignatures.every(sigOk)) return { picks: null, error: off };
  if (!byKind.core.every(abilityOk)) return { picks: null, error: off };
  if (!byKind.advanced.every(abilityOk)) return { picks: null, error: off };
  // A Signature is bought once: its Enchantment and Mods hang off that one
  // purchase.
  if (new Set(allSignatures.map((p) => pairKey(p.classId, p.name))).size !== allSignatures.length) {
    return { picks: null, error: 'Each Signature can be picked only once.' };
  }
  if (allSignatures.some((p) => Array.isArray(p.mods) && p.mods.length > MODS_PER_SIGNATURE)) {
    return { picks: null, error: 'A Signature may hold no more than two Mods.' };
  }
  // A Default Enchantment is only for a Signature that prints one.
  const dealtDefault = new Map(pool.signatures.map((c) => [pairKey(c.classId, c.name), c.defaultEnchantment || null]));
  if (allSignatures.some((p) => p.enchantment && p.enchantment.source === 'default'
    && !dealtDefault.get(pairKey(p.classId, p.name)))) {
    return { picks: null, error: 'That Signature has no Default Enchantment.' };
  }

  if (mode === 'aspiring') {
    if (byKind.signature.length !== DRAFT_PACKS.aspiring.signatures) return { picks: null, error: 'An Aspiring character needs three Signature picks.' };
    if (new Set(byKind.signature.map((p) => p.classId)).size !== DRAFT_PACKS.aspiring.signatures) {
      return { picks: null, error: 'An Aspiring character\'s three Signatures must come from three different classes.' };
    }
    if (byKind.core.length !== DRAFT_PACKS.aspiring.core) return { picks: null, error: 'An Aspiring character needs two Core ability picks.' };
    if (new Set(byKind.core.map((p) => p.classId)).size !== DRAFT_PACKS.aspiring.core) {
      return { picks: null, error: 'An Aspiring character\'s two Core Abilities must come from two different classes.' };
    }
    if (byKind.advanced.length !== DRAFT_PACKS.aspiring.advanced) return { picks: null, error: 'An Aspiring character needs one Advanced ability pick.' };
    if (byKind.class.length || byKind.common.length) return { picks: null, error: off };
    return { picks: { ...byKind }, error: null };
  }

  if (mode === 'aspirant') {
    // An Aspirant's Class is its class card; there is no "extra" to mark.
    if (byKind.extraSignature.length) return { picks: null, error: off };
    if (byKind.class.length !== 1) return { picks: null, error: 'An Aspirant character needs one class from its draft.' };
    const classId = byKind.class[0].classId;
    if (!pool.classIds.has(classId)) return { picks: null, error: off };
    if (!byKind.signature.every((p) => pool.signatureKeys.has(pairKey(p.classId, p.name)))) return { picks: null, error: off };
    if (byKind.advanced.length > 1) return { picks: null, error: 'An Aspirant character takes one Advanced ability.' };
    // Core abilities arrive with the class.
    if (byKind.core.length) return { picks: null, error: off };
    if (!byKind.common.every((p) => pool.common.has(p.name))) return { picks: null, error: off };
    return { picks: { ...byKind }, error: null };
  }

  return { picks: null, error: 'Random Draft is only for Aspirant and Aspiring characters.' };
};

module.exports = {
  DRAFT_MODES,
  DRAFT_PACKS,
  isSeed,
  newSeed,
  makeRng,
  eligibleAspirantClasses,
  drawPacks,
  draftSlots,
  remapClassIds,
  poolOf,
  narrowClasses,
  verifyAgainstDraft,
  encodePicks,
  decodePicks,
  verifyPicks
};
