// Random Draft page (views/character-draft.handlebars): opens the dealt packs
// one after another, then leaves every card on the table. The deal itself is
// rendered by the server; this script only reveals it. Without JavaScript the
// packs simply render open (the sealed look is scoped to `.is-js`).
(function () {
  const table = document.getElementById('draftTable');
  if (!table) return;
  table.classList.add('is-js');

  // Keep the seed in the URL, so a reload shows the same draft rather than
  // dealing a new one. "Deal a new draft" is the way to reroll.
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('seed') !== table.dataset.draftSeed) {
      url.searchParams.set('mode', table.dataset.draftMode);
      url.searchParams.set('seed', table.dataset.draftSeed);
      window.history.replaceState(null, '', url.toString());
    }
  } catch (_) { /* old browser: a reload just deals again */ }

  const packs = Array.from(table.querySelectorAll('[data-draft-pack]'));
  // The build button lives below the slot board, outside the pack table.
  const build = document.querySelector('[data-draft-build]');
  const openAllBtn = table.querySelector('[data-draft-open-all]');
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const OPEN_MS = reducedMotion ? 0 : 650;   // the wrapper's burst
  const GAP_MS = reducedMotion ? 0 : 900;    // pause before the next pack

  // Number the cards so CSS can stagger their entrance.
  packs.forEach((pack) => {
    pack.querySelectorAll('.draft-card').forEach((card, i) => card.style.setProperty('--card-index', i));
  });

  const setBuildReady = (ready) => {
    if (!build) return;
    build.classList.toggle('is-static', !ready);
    build.setAttribute('aria-disabled', ready ? 'false' : 'true');
  };
  if (build) {
    build.addEventListener('click', (e) => {
      if (build.getAttribute('aria-disabled') === 'true') e.preventDefault();
    });
  }

  const allOpen = () => packs.every((p) => !p.classList.contains('is-sealed'));
  const checkDone = () => {
    if (!allOpen()) return;
    setBuildReady(true);
    if (openAllBtn) openAllBtn.classList.add('is-hidden');
  };

  const openPack = (pack, { instant = false } = {}) => {
    if (!pack.classList.contains('is-sealed') || pack.classList.contains('is-opening')) return;
    const finish = () => {
      pack.classList.remove('is-sealed', 'is-opening');
      pack.classList.add('is-open');
      checkDone();
    };
    if (instant || OPEN_MS === 0) return finish();
    pack.classList.add('is-opening');
    window.setTimeout(finish, OPEN_MS);
  };

  let timer = null;
  const openNext = () => {
    const next = packs.find((p) => p.classList.contains('is-sealed') && !p.classList.contains('is-opening'));
    if (!next) return;
    openPack(next);
    timer = window.setTimeout(openNext, OPEN_MS + GAP_MS);
  };

  packs.forEach((pack) => {
    const btn = pack.querySelector('[data-draft-open]');
    if (btn) btn.addEventListener('click', () => openPack(pack));
  });
  if (openAllBtn) {
    openAllBtn.addEventListener('click', () => {
      window.clearTimeout(timer);
      packs.forEach((p) => openPack(p, { instant: true }));
    });
  }

  setBuildReady(false);
  if (reducedMotion) {
    packs.forEach((p) => openPack(p, { instant: true }));
  } else {
    timer = window.setTimeout(openNext, 400);
  }

  // --- Sortable character slots -------------------------------------------
  // Clicking a dealt card moves the real node into the matching character
  // slot; clicking it there moves it back to its pack. Merx is recalculated
  // from the sorted cards, so the board mirrors the economy the wizard uses.
  //
  // A sorted Signature also carries controls of its own: an Enchantment, a
  // tag list of Mods and, for Aspiring, "Counts as class item". Unchecking
  // that moves the Signature out of the three that make the Class into the
  // Extra items box, bought at the cross-class price, so the player can keep
  // picking until the Merx runs out.
  const board = document.querySelector('[data-draft-slots]');
  if (!board) return;
  const budget = board.querySelector('[data-draft-budget]');
  const nameEl = document.getElementById('draftClassName');
  const remainingEl = board.querySelector('[data-merx-remaining]');
  const perkEl = board.querySelector('[data-perk-remaining]');
  const hint = board.querySelector('[data-draft-hint]');
  const mode = table.dataset.draftMode;
  const merxGrant = Number(budget && budget.dataset.merxGrant) || 0;
  const perkGrant = Number(budget && budget.dataset.perkGrant) || 0;

  const readIsland = (id) => {
    const island = document.getElementById(id);
    if (!island) return {};
    try { return JSON.parse(island.textContent || '{}') || {}; } catch { return {}; }
  };
  // The route ships the printed Core names of the three dealt classes. The
  // board fills its ability slots from whichever class card is sorted.
  const classAbilities = readIsland('draftClassAbilities');
  // util/merx-economy.js's price table, so the board never keeps its own copy.
  // The fallback mirrors it for a page rendered without the island.
  const economy = readIsland('draftEconomy');
  const PRICES = economy.prices || {
    commonItem: 1,
    signature: { own: 2, cross: 3 },
    defaultEnchantment: { own: 2, cross: 3 },
    customEnchantment: { own: 3, cross: 4 },
    mod: { own: [1, 2], cross: [2, 3] }
  };
  const MODS_PER_SIGNATURE = Number(economy.modsPerSignature) || 2;
  const ENCHANTMENT_WORDS = Number(economy.enchantmentWordLimit) || 40;

  // Abilities cost PERKS, never Merx (util/perk-economy.js: pg. 7, and pg. 90
  // step 3b for the aspiring figures). Merx buys equipment -- Signatures,
  // Enchantments, Mods and Common Items. So the board keeps two budgets, and
  // an ability card is charged to the Perk one.
  //
  // This used to charge abilities against Merx at 1 (Core) and 2 (Advanced)
  // -- the same numbers the Perk prices happen to be, which is exactly why it
  // went unnoticed. It was still wrong twice over: it took the wrong currency
  // from the wrong budget, and it ignored the cross-class tier (3 and 4).
  //
  // Only the OWN tier is used. An Aspiring character's three picks ARE its
  // class (pg. 90 steps 3a/4b), so they are its own roster, never a
  // cross-class purchase -- and Aspiring is the only mode whose abilities
  // this board prices at all (an Aspirant's abilities come free with its
  // class).
  const perkEconomy = readIsland('draftPerkEconomy');
  const PERK_PRICES = perkEconomy.prices || {
    ability: { own: { core: 1, advanced: 2 }, cross: { core: 3, advanced: 4 } }
  };

  const origins = new Map();
  const assigned = new Map();
  // What was bought on each sorted Signature: { enchantment, mods }.
  const purchases = new Map();
  // Which ability picks the character ACQUIRES, as opposed to merely having
  // them define its class.
  //
  // pg. 90 step 3b: the picks "need not be acquired immediately (or at all)",
  // and the grant (3 Perks) is deliberately short of buying all three
  // (1 + 1 + 2 = 4). The server REFUSES a character that acquires more than
  // the grant covers ("4 Perks spent of 3 earned"), so the board must let the
  // player put a pick in the box WITHOUT buying it -- exactly as the wizard's
  // step 3b leaves a pick unbought when the Perks run out, and exactly as a
  // Signature can be in the class box but not bought (its "Counts as class
  // item" toggle).
  //
  // Unchecked by default on an ability whose cost the grant cannot cover:
  // the pick defines the class, and the Perks go to the ones that can be
  // bought.
  const acquired = new Set();
  let merxSpent = 0;
  let perkSpent = 0;
  let hintTimer = null;

  const cards = Array.from(table.querySelectorAll('.draft-card[data-card-kind]'));
  cards.forEach((card) => {
    origins.set(card, { parent: card.parentNode, next: card.nextSibling });
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    card.setAttribute('aria-pressed', 'false');
    card.title = 'Click to sort into a slot; click again to return it to the pack.';
  });

  const slotDrops = Array.from(board.querySelectorAll('[data-slot-drop]'));
  // A box may take several kinds, each with its own cap:
  // data-slot-accepts="core:2,advanced:1". Without it the box takes only
  // data-slot-kind, up to data-slot-capacity cards.
  const parseAccepts = (text) => {
    const caps = {};
    String(text || '').split(',').forEach((part) => {
      const [kind, max] = part.split(':');
      if (kind && Number(max) > 0) caps[kind.trim()] = Number(max);
    });
    return caps;
  };
  const slotInfo = (drop) => {
    const el = drop.closest('[data-draft-slot]');
    const capacity = Number(el.dataset.slotCapacity) || 0;
    const accepts = el.dataset.slotAccepts
      ? parseAccepts(el.dataset.slotAccepts)
      : { [el.dataset.slotKind]: capacity };
    return {
      el,
      key: el.dataset.draftSlot,
      kind: el.dataset.slotKind,
      capacity,
      accepts,
      // A fixed box has a set number of picks (Aspiring); the others are
      // limited by Merx, so they show a plain count.
      bounded: el.hasAttribute('data-slot-fixed'),
      extra: el.hasAttribute('data-slot-extra')
    };
  };
  const isExtraDrop = (drop) => !!drop && !!drop.closest('[data-slot-extra]');
  const extraDrop = slotDrops.find(isExtraDrop) || null;
  const classSignatureDrop = mode === 'aspiring'
    ? slotDrops.find((drop) => !isExtraDrop(drop) && slotInfo(drop).accepts.signature) || null
    : null;
  const countKind = (drop, kind) => drop.querySelectorAll(`.draft-card[data-card-kind="${kind}"]`).length;
  const KIND_LABEL = { signature: 'Signature', core: 'Core', advanced: 'Advanced', class: 'Class', common: 'Item' };
  const DEFAULT_HINT = 'Click a card to sort it into a slot. Click it again to take it back.';

  const setHint = (message) => {
    if (!hint) return;
    hint.textContent = message;
    window.clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => { hint.textContent = DEFAULT_HINT; }, 3500);
  };

  const flash = (el) => {
    if (!el) return;
    el.classList.remove('is-refused');
    // Reading offsetWidth restarts the animation on repeated clicks.
    void el.offsetWidth;
    el.classList.add('is-refused');
  };

  const sortedClassId = () => {
    for (const [card] of assigned) {
      if (card.dataset.cardKind === 'class') return card.dataset.cardId;
    }
    return null;
  };

  // Core abilities are not cards on the table: they arrive with the class.
  // Spread them across the ability box(es) as soon as a class is picked, and
  // restore the static notes when the class is returned.
  const coreDrops = Array.from(board.querySelectorAll('[data-draft-slot^="core"].is-static [data-slot-drop]'));
  const corePlaceholders = coreDrops.map((drop) => drop.innerHTML);
  const renderAutoAbilities = () => {
    const classId = sortedClassId();
    const names = classId && Array.isArray(classAbilities[classId]) ? classAbilities[classId] : [];
    const per = Math.ceil(names.length / Math.max(coreDrops.length, 1)) || 1;
    const groups = coreDrops.map((_, i) => names.slice(i * per, (i + 1) * per));
    coreDrops.forEach((drop, i) => {
      if (!classId) {
        drop.innerHTML = corePlaceholders[i];
        return;
      }
      const group = groups[i] || [];
      drop.innerHTML = '';
      if (!group.length) {
        const empty = document.createElement('span');
        empty.className = 'draft-slot-empty';
        empty.textContent = 'No abilities to show.';
        drop.appendChild(empty);
        return;
      }
      for (const name of group) {
        // Same stacked-card shape as a dealt card, but without data-card-kind
        // so it is display-only: the Core title stays readable in the slot.
        const ability = document.createElement('article');
        ability.className = 'draft-card is-core draft-auto-ability';
        const kind = document.createElement('p');
        kind.className = 'draft-card-kind';
        kind.textContent = 'Core ability';
        const title = document.createElement('p');
        title.className = 'draft-card-name';
        title.textContent = name;
        ability.appendChild(kind);
        ability.appendChild(title);
        drop.appendChild(ability);
      }
    });
  };

  // --- Prices --------------------------------------------------------------
  // Which tier a Signature buys at. Aspiring: the three class Signatures are
  // own-class (pg. 90) and every extra is cross-class. Aspirant: a Signature
  // from another class than the sorted class card is cross-class.
  const isCross = (card, drop) => {
    if (card.dataset.cardKind !== 'signature') return false;
    if (mode === 'aspiring') return isExtraDrop(drop);
    const classId = sortedClassId();
    return !!classId && !!card.dataset.cardId && card.dataset.cardId !== classId;
  };
  const tier = (cross) => (cross ? 'cross' : 'own');

  // Which currency a card is bought with. Abilities are the only thing here
  // that is not bought with Merx.
  const isAbility = (card) => {
    const kind = card.dataset.cardKind;
    return kind === 'core' || kind === 'advanced';
  };

  // The currency word for a card, pluralised: "1 Perk", "2 Perks", "3 Merx".
  // Merx is the same word either way.
  const currencyWord = (card, amount) => {
    if (!isAbility(card)) return 'Merx';
    return amount === 1 ? 'Perk' : 'Perks';
  };

  // An ability's price in PERKS. Own class is the tier for every ability an
  // Aspiring character picks: the three picks ARE its class (pg. 90 steps
  // 3a/4b), so they are its own roster, not a cross-class purchase. The
  // cross tier is what the wizard charges for an ability OUTSIDE the pool.
  const abilityPrice = (card) => {
    const rank = card.dataset.cardKind === 'advanced' ? 'advanced' : 'core';
    return PERK_PRICES.ability.own[rank];
  };

  // The card's own price in MERX, in `drop` (where it is or would go). An
  // ability is not bought with Merx at all, so it costs nothing here.
  const merxPriceOf = (card, drop) => {
    const kind = card.dataset.cardKind;
    if (kind === 'class') return 0;
    if (kind === 'common') return PRICES.commonItem;
    if (isAbility(card)) return 0;
    return PRICES.signature[tier(isCross(card, drop))];
  };

  // The card's own price in PERKS. Only abilities cost Perks, and only the
  // ones the character ACQUIRES: a pick that merely defines the class is not
  // bought, so it is not paid for.
  //
  // `bought` says whether the card is being acquired. It is a parameter
  // rather than a read of the `acquired` set, because the set is what this
  // decision is about to change: asking "what does this cost" before adding
  // the card to it would answer with the old state.
  const perkPriceOf = (card, bought) => {
    if (!isAbility(card)) return 0;
    if (mode !== 'aspiring') return 0;
    if (!bought) return 0;
    return abilityPrice(card);
  };

  const enchantmentPrice = (enchantment, cross) => {
    if (!enchantment || !enchantment.source) return 0;
    const table = enchantment.source === 'custom' ? PRICES.customEnchantment : PRICES.defaultEnchantment;
    return table[tier(cross)];
  };
  // pg. 87: the second Mod costs more than the first.
  const modPrice = (index, cross) => {
    const list = PRICES.mod[tier(cross)];
    return index in list ? list[index] : list[list.length - 1];
  };
  const addOnPrice = (purchase, cross) => {
    if (!purchase) return 0;
    const mods = purchase.mods || [];
    return enchantmentPrice(purchase.enchantment, cross)
      + mods.reduce((sum, _m, i) => sum + modPrice(i, cross), 0);
  };
  // What the card costs in each currency. An Enchantment or a Mod is bought
  // with Merx even on a Signature, so the add-ons always land in the Merx
  // column; only the ability itself moves to the Perk column.
  const merxPrice = (card, drop = assigned.get(card), purchase = purchases.get(card)) => {
    const cross = isCross(card, drop);
    return merxPriceOf(card, drop) + addOnPrice(purchase, cross);
  };
  // What the card costs in Perks as it stands: an ability the character has
  // ticked to acquire costs its price; one it has not costs nothing.
  const perkPrice = (card, drop = assigned.get(card)) => perkPriceOf(card, acquired.has(card));
  // The total across both budgets -- what a card costs the character.
  const totalPrice = (card, drop = assigned.get(card), purchase = purchases.get(card)) =>
    merxPrice(card, drop, purchase) + perkPrice(card, drop);
  const recompute = () => {
    merxSpent = Array.from(assigned.keys()).reduce((sum, c) => sum + merxPrice(c), 0);
    perkSpent = Array.from(assigned.keys()).reduce((sum, c) => sum + perkPrice(c), 0);
  };

  const compatibleDrop = (card) => {
    const kind = card.dataset.cardKind;
    return slotDrops.find((drop) => {
      const info = slotInfo(drop);
      const max = info.accepts[kind];
      if (!max || info.el.classList.contains('is-static')) return false;
      return countKind(drop, kind) < max
        && drop.querySelectorAll('.draft-card[data-card-kind]').length < info.capacity;
    });
  };

  const renderBudget = () => {
    const remaining = merxGrant - merxSpent;
    const perkRemaining = perkGrant - perkSpent;
    if (remainingEl) remainingEl.textContent = String(remaining);
    if (perkEl) perkEl.textContent = String(perkRemaining);
    if (budget) budget.classList.toggle('is-over', remaining < 0 || perkRemaining < 0);
    for (const [card] of assigned) {
      // The card's price in the currency IT is bought with -- a Merx figure on
      // a Signature, a Perk figure on an ability -- so the two never read as
      // the same unit. The currency word is written out here rather than
      // assembled in CSS, because "1 Perk" and "2 Perks" need the plural and
      // attr() cannot pluralise.
      if (isAbility(card) && !perkPrice(card)) {
        // An ability the character does not acquire costs nothing, and the
        // badge says so in words rather than showing "0 Perks".
        card.dataset.price = 'not';
        card.dataset.currency = 'acquired';
      } else if (isAbility(card)) {
        card.dataset.price = String(perkPrice(card));
        card.dataset.currency = currencyWord(card, perkPrice(card));
      } else {
        card.dataset.price = String(merxPrice(card));
        card.dataset.currency = currencyWord(card, merxPrice(card));
      }
      refreshControlPrices(card);
    }
    // Grey out whatever the player can no longer afford. Class choice moves
    // a Signature between the 2- and 3-Merx tiers, and a full class box sends
    // the next Aspiring Signature to Extra items at 3, so this refreshes on
    // every sort, return, move and class change. An ability is checked
    // against the Perk budget, everything else against the Merx one.
    for (const card of cards) {
      if (assigned.has(card)) continue;
      const drop = compatibleDrop(card);
      if (!drop) continue;
      const unaffordable = isAbility(card)
        ? perkPriceOf(card, drop) > perkRemaining
        : merxPriceOf(card, drop) > remaining;
      card.classList.toggle('is-unaffordable', unaffordable);
    }
  };

  const renderSlot = (drop) => {
    const empty = drop.querySelector('.draft-slot-empty');
    const held = drop.querySelectorAll('.draft-card[data-card-kind]').length;
    if (empty) empty.classList.toggle('is-hidden', !!drop.querySelector('.draft-card'));
    const el = drop.closest('[data-draft-slot]');
    if (!el) return;
    el.classList.toggle('is-filled', !!drop.querySelector('.draft-card'));
    if (el.classList.contains('is-static')) return;
    const info = slotInfo(drop);
    const count = el.querySelector('[data-slot-count]');
    if (count) count.textContent = info.bounded ? `${held} / ${info.capacity}` : String(held);
    el.classList.toggle('is-complete', info.bounded && held >= info.capacity);
    // A box holding more than one kind shows how far along each kind is.
    const tally = el.querySelector('[data-slot-tally]');
    if (tally) {
      tally.textContent = Object.entries(info.accepts)
        .map(([kind, max]) => `${KIND_LABEL[kind] || kind} ${countKind(drop, kind)}/${max}`)
        .join(' · ');
    }
  };

  // --- Build link ----------------------------------------------------------
  // The picks the player has made, as `kind:base64(classId):base64(name)`
  // entries, with an optional fourth base64(JSON) field for a Signature: x
  // (an Aspiring extra), e (its Enchantment) and m (its Mods). The fields
  // are encoded separately so a class id or card name containing a separator
  // still round trips. The wizard reads them from the link and checks them
  // against the draft it re-derives (util/random-draft.js decodePicks), so
  // this is a convenience, not the authority.
  // base64url: the standard alphabet's `+` and `/` do not survive URL
  // decoding (`+` becomes a space), which would silently break a pick.
  const b64 = (text) => btoa(unescape(encodeURIComponent(String(text))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const extrasOf = (p) => {
    const out = {};
    if (p.extra) out.x = 1;
    // An ability pick the character does not ACQUIRE: it defines the class
    // but is not bought (pg. 90 step 3b, "not immediately (or at all)"). The
    // flag is only written when the pick is NOT acquired, so a pick with no
    // flag means "acquired" -- the reading a pick written by an older board
    // gets, and the one the server defaults to.
    if (p.acquired === false) out.u = 1;
    if (p.enchantment && p.enchantment.source === 'default') out.e = { source: 'default' };
    if (p.enchantment && p.enchantment.source === 'custom' && p.enchantment.name) {
      out.e = { source: 'custom', name: p.enchantment.name, description: p.enchantment.description || '' };
    }
    const mods = (p.mods || []).filter((m) => m && m.name);
    if (mods.length) out.m = mods.map((m) => ({ name: m.name, description: m.description || '' }));
    return Object.keys(out).length ? out : null;
  };

  const encodePicks = (picks) => picks
    .filter((p) => p && p.kind && p.name && (p.classId || p.kind === 'common'))
    .map((p) => {
      const base = `${p.kind}:${b64(p.classId || '')}:${b64(p.name)}`;
      // The extras field is per-pick state, so an ability's acquisition flag
      // rides in it too -- not only a Signature's Enchantment and Mods.
      const extras = (p.kind === 'signature' || p.kind === 'core' || p.kind === 'advanced')
        ? extrasOf(p)
        : null;
      return extras ? `${base}:${b64(JSON.stringify(extras))}` : base;
    })
    .join('~');

  // Keep the build link carrying whatever is currently on the board, so the
  // character is built from this selection alone -- no re-picking in the
  // wizard. Common items carry no class id (the game prints them).
  const updateBuildLink = () => {
    if (!build) return;
    const picks = [];
    for (const [card, drop] of assigned) {
      const purchase = purchases.get(card) || {};
      picks.push({
        kind: card.dataset.cardKind,
        classId: card.dataset.cardId || '',
        name: card.dataset.cardName,
        extra: mode === 'aspiring' && isExtraDrop(drop),
        // An ability pick the character does not acquire. Absent means
        // acquired, so an older link (or a pick with no flag) is read as
        // bought -- the safe direction for the server's budget check.
        acquired: isAbility(card) ? acquired.has(card) : undefined,
        enchantment: purchase.enchantment || null,
        mods: purchase.mods || []
      });
    }
    const href = build.getAttribute('href') || '';
    const base = href.split('&picks=')[0];
    const encoded = encodePicks(picks);
    const name = nameEl ? nameEl.value.trim() : '';
    const params = [];
    if (encoded) params.push(`picks=${encodeURIComponent(encoded)}`);
    if (name) params.push(`name=${encodeURIComponent(name)}`);
    build.setAttribute('href', params.length ? `${base}&${params.join('&')}` : base);
  };

  const refresh = () => {
    recompute();
    renderBudget();
    updateBuildLink();
  };

  // A change to a sorted card is refused when it cannot be paid for. `drop`
  // and `purchase` describe the card after the change. The check runs in the
  // currency the card is bought with: an ability against the Perk budget, an
  // item against the Merx one.
  //
  // `bought` says whether an ability is being acquired by this change. It
  // defaults to the card's current state, so a plain re-check (an Enchantment
  // change on a Signature) reads the same as before.
  const affords = (card, { drop = assigned.get(card), purchase = purchases.get(card), bought } = {}) => {
    if (isAbility(card)) {
      const acquires = bought === undefined ? acquired.has(card) : bought;
      const after = perkPriceOf(card, acquires);
      const before = perkPriceOf(card, acquired.has(card));
      return perkSpent - before + after <= perkGrant;
    }
    const after = merxPrice(card, drop, purchase);
    return merxSpent - merxPrice(card) + after <= merxGrant;
  };

  // --- Per-Signature controls ---------------------------------------------
  const el = (tag, className, attrs = {}) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const [key, value] of Object.entries(attrs)) {
      if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value);
    }
    return node;
  };
  const words = (text) => String(text || '').trim().split(/\s+/).filter(Boolean).length;

  const renderModTags = (card) => {
    const controls = card.querySelector('[data-card-controls]');
    if (!controls) return;
    const tags = controls.querySelector('[data-mod-tags]');
    const input = controls.querySelector('[data-mod-input]');
    const mods = (purchases.get(card) || {}).mods || [];
    tags.innerHTML = '';
    mods.forEach((mod, i) => {
      const tag = el('span', 'tag is-info is-light draft-mod-tag');
      tag.appendChild(el('span', '', { text: mod.name }));
      tag.appendChild(el('button', 'delete is-small', {
        type: 'button', 'data-mod-remove': String(i), 'aria-label': `Remove Mod ${mod.name}`
      }));
      tags.appendChild(tag);
    });
    tags.classList.toggle('is-hidden', mods.length === 0);
    if (input) input.closest('.control').classList.toggle('is-hidden', mods.length >= MODS_PER_SIGNATURE);
  };

  // Prices in the controls follow the card's tier, which moves with the class
  // card (Aspirant) or the class-item checkbox (Aspiring).
  function refreshControlPrices(card) {
    const controls = card.querySelector('[data-card-controls]');
    if (!controls) return;
    const cross = isCross(card, assigned.get(card));
    const select = controls.querySelector('[data-enchantment]');
    if (select) {
      for (const option of select.options) {
        const label = option.dataset.label;
        if (!label) continue;
        const price = enchantmentPrice({ source: option.value }, cross);
        option.textContent = `${label} (${price} Merx)`;
      }
    }
    const input = controls.querySelector('[data-mod-input]');
    if (input) {
      const index = ((purchases.get(card) || {}).mods || []).length;
      input.placeholder = `Add a Mod, press Enter (${modPrice(index, cross)} Merx)`;
    }
    const classItem = controls.querySelector('[data-class-item]');
    if (classItem) classItem.checked = !isExtraDrop(assigned.get(card));
  }

  // The acquisition checkbox on an ability card: ticked when the character
  // buys the pick, unticked when the pick only defines its class.
  //
  // The default is the one the rules make normal: a pick the grant can cover
  // is acquired, and a pick it cannot is not -- because the server refuses a
  // character that spends more Perks than it earned, and the grant (3) is
  // deliberately short of buying all three picks (4).
  const refreshAcquireState = (card) => {
    const box = card.querySelector('[data-acquire]');
    if (!box) return;
    // What the grant could cover with this pick in it: the other acquired
    // picks, plus this one.
    const others = Array.from(assigned.keys())
      .filter((c) => c !== card && acquired.has(c))
      .reduce((sum, c) => sum + perkPrice(c), 0);
    const affordable = others + abilityPrice(card) <= perkGrant;
    if (acquired.has(card)) {
      box.checked = true;
      return;
    }
    if (!box.dataset.touched) {
      // Default: acquired when the grant covers it, unbought when it does
      // not. The server refuses a character that spends more Perks than it
      // earned, so a pick the grant cannot cover must not be bought by
      // default -- it still defines the class, which is the whole point.
      box.checked = affordable;
      if (affordable) acquired.add(card);
    }
  };

  const buildControls = (card) => {
    if (card.querySelector('[data-card-controls]')) return;
    // An ability gets its own control: whether the character ACQUIRES it.
    // Nothing else -- an ability carries no Enchantment or Mods.
    if (isAbility(card)) {
      if (mode !== 'aspiring') return;
      const controls = el('div', 'draft-card-controls', { 'data-card-controls': '' });
      const label = el('label', 'checkbox is-size-7 draft-acquire');
      const box = el('input', '', { type: 'checkbox', 'data-acquire': '' });
      label.appendChild(box);
      label.appendChild(document.createTextNode(' Acquire this ability'));
      controls.appendChild(label);
      card.appendChild(controls);
      refreshAcquireState(card);
      return;
    }
    if (card.dataset.cardKind !== 'signature') return;
    const purchase = purchases.get(card) || { enchantment: null, mods: [] };
    purchases.set(card, purchase);
    const controls = el('div', 'draft-card-controls', { 'data-card-controls': '' });

    if (mode === 'aspiring') {
      const label = el('label', 'checkbox is-size-7 draft-class-item');
      const box = el('input', '', { type: 'checkbox', 'data-class-item': '' });
      label.appendChild(box);
      label.appendChild(document.createTextNode(' Counts as class item'));
      controls.appendChild(label);
    }

    const enchantField = el('div', 'field mb-1');
    enchantField.appendChild(el('label', 'label is-size-7 mb-1', { text: 'Enchantment' }));
    const selectWrap = el('div', 'select is-small is-fullwidth');
    const select = el('select', '', { 'data-enchantment': '', 'aria-label': `Enchantment for ${card.dataset.cardName}` });
    select.appendChild(el('option', '', { value: '', text: 'None' }));
    const defaultName = card.dataset.defaultEnchantment;
    if (defaultName) {
      const option = el('option', '', { value: 'default' });
      option.dataset.label = `Default: ${defaultName}`;
      select.appendChild(option);
    }
    const custom = el('option', '', { value: 'custom' });
    custom.dataset.label = 'Custom';
    select.appendChild(custom);
    selectWrap.appendChild(select);
    enchantField.appendChild(selectWrap);
    const customBox = el('div', 'draft-custom-enchantment is-hidden', { 'data-custom-enchantment': '' });
    customBox.appendChild(el('input', 'input is-small mt-1', {
      type: 'text', maxlength: '120', placeholder: 'Enchantment name', 'data-ench-name': ''
    }));
    customBox.appendChild(el('textarea', 'textarea is-small mt-1', {
      rows: '2', placeholder: `What it does (up to ${ENCHANTMENT_WORDS} words)`, 'data-ench-desc': ''
    }));
    enchantField.appendChild(customBox);
    controls.appendChild(enchantField);

    const modField = el('div', 'field mb-0');
    modField.appendChild(el('label', 'label is-size-7 mb-1', { text: `Mods (up to ${MODS_PER_SIGNATURE})` }));
    modField.appendChild(el('div', 'tags mb-1 draft-mod-tags', { 'data-mod-tags': '' }));
    const control = el('div', 'control');
    control.appendChild(el('input', 'input is-small', {
      type: 'text', maxlength: '120', 'data-mod-input': '', 'aria-label': `Add a Mod to ${card.dataset.cardName}`
    }));
    modField.appendChild(control);
    controls.appendChild(modField);

    card.appendChild(controls);
    // Restore what was bought (a card moved between boxes keeps it).
    if (purchase.enchantment) {
      select.value = purchase.enchantment.source;
      if (purchase.enchantment.source === 'custom') {
        customBox.classList.remove('is-hidden');
        customBox.querySelector('[data-ench-name]').value = purchase.enchantment.name || '';
        customBox.querySelector('[data-ench-desc]').value = purchase.enchantment.description || '';
      }
    }
    renderModTags(card);
    refreshControlPrices(card);
  };

  const removeControls = (card) => {
    const controls = card.querySelector('[data-card-controls]');
    if (controls) controls.remove();
    purchases.delete(card);
    // A returned ability is no longer bought: sorting it back in decides
    // afresh, against the Perks left at that time.
    acquired.delete(card);
  };

  // A Custom Enchantment needs a name to be stored; until it has one the
  // name field is flagged rather than the purchase silently dropped.
  const markUnnamed = (customBox, enchantment) => {
    const nameInput = customBox.querySelector('[data-ench-name]');
    nameInput.classList.toggle('is-danger', !!enchantment && enchantment.source === 'custom' && !enchantment.name);
  };

  const setEnchantment = (card, source) => {
    const purchase = purchases.get(card);
    const controls = card.querySelector('[data-card-controls]');
    const customBox = controls.querySelector('[data-custom-enchantment]');
    const next = source === 'custom'
      ? {
          source: 'custom',
          name: customBox.querySelector('[data-ench-name]').value.trim(),
          description: customBox.querySelector('[data-ench-desc]').value.trim()
        }
      : source === 'default' ? { source: 'default' } : null;
    if (!affords(card, { purchase: { ...purchase, enchantment: next } })) {
      controls.querySelector('[data-enchantment]').value = purchase.enchantment ? purchase.enchantment.source : '';
      setHint(`Not enough Merx for that Enchantment on ${card.dataset.cardName}.`);
      return flash(card);
    }
    purchase.enchantment = next;
    customBox.classList.toggle('is-hidden', source !== 'custom');
    markUnnamed(customBox, next);
    refresh();
    setHint(next
      ? `${card.dataset.cardName}: ${next.source === 'custom' ? 'Custom' : 'Default'} Enchantment · ${enchantmentPrice(next, isCross(card, assigned.get(card)))} Merx.`
      : `${card.dataset.cardName}: Enchantment removed.`);
  };

  const addMod = (card, name) => {
    const purchase = purchases.get(card);
    const mods = purchase.mods || [];
    const trimmed = name.trim();
    if (!trimmed) return false;
    if (mods.length >= MODS_PER_SIGNATURE) {
      setHint(`A Signature may hold no more than ${MODS_PER_SIGNATURE} Mods.`);
      flash(card);
      return false;
    }
    if (mods.some((m) => m.name.toLowerCase() === trimmed.toLowerCase())) {
      setHint(`${card.dataset.cardName} already has that Mod.`);
      flash(card);
      return false;
    }
    const next = { ...purchase, mods: [...mods, { name: trimmed, description: '' }] };
    if (!affords(card, { purchase: next })) {
      setHint(`Not enough Merx for another Mod on ${card.dataset.cardName}.`);
      flash(card);
      return false;
    }
    purchase.mods = next.mods;
    renderModTags(card);
    refresh();
    setHint(`Mod “${trimmed}” added to ${card.dataset.cardName}.`);
    return true;
  };

  const removeMod = (card, index) => {
    const purchase = purchases.get(card);
    purchase.mods = (purchase.mods || []).filter((_, i) => i !== index);
    renderModTags(card);
    refresh();
  };

  // Aspiring: acquire an ability pick, or leave it unbought (it still defines
  // the class). Ticking it is refused when the Perks cannot cover it, because
  // the server refuses a character that spends more Perks than it earned.
  const setAcquire = (card, buys) => {
    const box = card.querySelector('[data-acquire]');
    if (!box) return;
    box.dataset.touched = '1';
    if (!buys) {
      acquired.delete(card);
      refresh();
      setHint(`${card.dataset.cardName} defines your class but is not acquired.`);
      return;
    }
    if (!affords(card, { bought: true })) {
      box.checked = false;
      acquired.delete(card);
      refresh();
      setHint(`Not enough Perks to acquire ${card.dataset.cardName} (${abilityPrice(card)} Perks).`);
      return flash(card);
    }
    acquired.add(card);
    refresh();
    setHint(`${card.dataset.cardName} acquired for ${abilityPrice(card)} Perk${abilityPrice(card) === 1 ? '' : 's'}.`);
  };

  // Aspiring: move a sorted Signature between the class box and Extra items.
  const setClassItem = (card, counts) => {
    const from = assigned.get(card);
    const to = counts ? classSignatureDrop : extraDrop;
    const box = card.querySelector('[data-class-item]');
    if (!to || to === from) return;
    if (counts && countKind(to, 'signature') >= slotInfo(to).accepts.signature) {
      if (box) box.checked = false;
      setHint('Your class already has three Signatures: uncheck one of them first.');
      return flash(card);
    }
    if (!affords(card, { drop: to })) {
      if (box) box.checked = !counts;
      setHint(`Not enough Merx to buy ${card.dataset.cardName} as an extra item (cross-class price).`);
      return flash(card);
    }
    assigned.set(card, to);
    to.appendChild(card);
    renderSlot(from);
    renderSlot(to);
    refresh();
    setHint(counts
      ? `${card.dataset.cardName} counts as a class item.`
      : `${card.dataset.cardName} moved to Extra items (cross-class price).`);
  };

  // --- Sorting -------------------------------------------------------------
  const unsort = (card, { silent = false } = {}) => {
    const drop = assigned.get(card);
    if (!drop) return;
    const refunded = totalPrice(card);
    const currency = currencyWord(card, refunded);
    assigned.delete(card);
    removeControls(card);
    const origin = origins.get(card);
    const sibling = origin && origin.next && origin.next.parentNode === origin.parent ? origin.next : null;
    if (origin && origin.parent) origin.parent.insertBefore(card, sibling);
    card.classList.remove('is-sorted', 'is-refused');
    card.setAttribute('aria-pressed', 'false');
    delete card.dataset.price;
    delete card.dataset.currency;
    renderSlot(drop);
    renderAutoAbilities();
    refresh();
    if (!silent) setHint(`${card.dataset.cardName || 'Card'} returned to its pack · ${refunded} ${currency} back.`);
  };

  const sort = (card) => {
    if (card.classList.contains('is-class') && mode !== 'aspirant') return;
    const currentClass = sortedClassId() && Array.from(assigned.keys())
      .find((c) => c.dataset.cardKind === 'class');
    if (currentClass && currentClass !== card && card.dataset.cardKind === 'class') {
      unsort(currentClass, { silent: true });
    }

    const drop = compatibleDrop(card);
    if (!drop) {
      const kind = card.dataset.cardKind;
      setHint(kind === 'class'
        ? 'A class is already sorted.'
        : `No room for another ${KIND_LABEL[kind] || 'card'}: take one back first.`);
      return flash(card);
    }
    // An ability's price depends on whether it is acquired, and that is only
    // settled once the card is in a slot and its controls exist. So the
    // affordability gate below runs on the price the card WILL cost, and the
    // message afterwards reports the same figure.
    const price = isAbility(card) ? abilityPrice(card) : merxPrice(card, drop);
    const currency = currencyWord(card, price);
    const spent = isAbility(card) ? perkSpent : merxSpent;
    const grant = isAbility(card) ? perkGrant : merxGrant;
    // An ability is acquired by default only if the grant covers it, so the
    // gate asks whether acquiring it is possible -- not what it costs now.
    const wouldAcquire = isAbility(card)
      ? perkSpent + abilityPrice(card) <= perkGrant
      : false;
    const cost = isAbility(card) ? (wouldAcquire ? abilityPrice(card) : 0) : price;
    if (spent + cost > grant) {
      setHint(`Not enough ${currency} for ${card.dataset.cardName || 'that card'} (${cost} ${currency}).`);
      return flash(card);
    }

    assigned.set(card, drop);
    drop.appendChild(card);
    card.classList.remove('is-unaffordable');
    card.classList.add('is-sorted');
    card.setAttribute('aria-pressed', 'true');
    buildControls(card);
    renderSlot(drop);
    renderAutoAbilities();
    refresh();
    if (isAbility(card)) {
      // The card may have been left unbought, so the price is read back from
      // the board rather than assumed.
      const paid = perkPrice(card);
      setHint(paid > 0
        ? `${card.dataset.cardName} sorted and acquired · ${paid} ${currencyWord(card, paid)}.`
        : `${card.dataset.cardName} sorted · it defines your class but is not acquired.`);
      return;
    }
    setHint(isExtraDrop(drop)
      ? `${card.dataset.cardName} added as an extra item · ${price} Merx (cross-class).`
      : `${card.dataset.cardName || 'Card'} sorted · ${price} ${currency}.`);
  };

  const toggle = (card) => (assigned.has(card) ? unsort(card) : sort(card));

  // Clicks and keys inside a card's own controls edit the purchase; they do
  // not sort the card or send it back.
  const insideControls = (target) => !!(target && target.closest && target.closest('[data-card-controls]'));
  const controlCard = (target) => target.closest('.draft-card[data-card-kind]');

  document.addEventListener('click', (event) => {
    if (insideControls(event.target)) {
      const remove = event.target.closest('[data-mod-remove]');
      if (remove) {
        event.preventDefault();
        removeMod(controlCard(remove), Number(remove.dataset.modRemove));
      }
      return;
    }
    const card = event.target.closest && event.target.closest('.draft-card[data-card-kind]');
    if (card && (table.contains(card) || assigned.has(card))) {
      event.preventDefault();
      toggle(card);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (insideControls(event.target)) {
      if (event.key === 'Enter' && event.target.matches('[data-mod-input]')) {
        event.preventDefault();
        if (addMod(controlCard(event.target), event.target.value)) event.target.value = '';
      }
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target.closest && event.target.closest('.draft-card[data-card-kind]');
    if (card && (table.contains(card) || assigned.has(card))) {
      event.preventDefault();
      toggle(card);
    }
  });
  document.addEventListener('change', (event) => {
    if (!insideControls(event.target)) return;
    const card = controlCard(event.target);
    if (!card || !assigned.has(card)) return;
    if (event.target.matches('[data-class-item]')) setClassItem(card, event.target.checked);
    else if (event.target.matches('[data-enchantment]')) setEnchantment(card, event.target.value);
    else if (event.target.matches('[data-acquire]')) setAcquire(card, event.target.checked);
  });
  // A Custom Enchantment's name and text change nothing about its price, so
  // typing only updates the purchase and the link.
  document.addEventListener('input', (event) => {
    if (!event.target.matches || !event.target.matches('[data-ench-name], [data-ench-desc]')) return;
    const card = controlCard(event.target);
    const purchase = card && purchases.get(card);
    if (!purchase || !purchase.enchantment || purchase.enchantment.source !== 'custom') return;
    const box = event.target.closest('[data-custom-enchantment]');
    purchase.enchantment.name = box.querySelector('[data-ench-name]').value.trim();
    const desc = box.querySelector('[data-ench-desc]');
    purchase.enchantment.description = desc.value.trim();
    desc.classList.toggle('is-danger', words(desc.value) > ENCHANTMENT_WORDS);
    markUnnamed(box, purchase.enchantment);
    updateBuildLink();
  });

  if (nameEl) {
    nameEl.addEventListener('input', updateBuildLink);
  }
  slotDrops.forEach(renderSlot);
  renderAutoAbilities();
  refresh();
})();
