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
  const board = document.querySelector('[data-draft-slots]');
  if (!board) return;
  const budget = board.querySelector('[data-draft-budget]');
  const nameEl = document.getElementById('draftClassName');
  const assignEl = document.getElementById('draftAssign');
  const remainingEl = board.querySelector('[data-merx-remaining]');
  const perkEl = board.querySelector('[data-perk-remaining]');
  const hint = board.querySelector('[data-draft-hint]');
  const mode = table.dataset.draftMode;
  const merxGrant = Number(budget && budget.dataset.merxGrant) || 0;
  const perkGrant = Number(budget && budget.dataset.perkGrant) || 0;

  const origins = new Map();
  const assigned = new Map();
  let merxSpent = 0;
  let hintTimer = null;

  // The route ships the printed Core names of the three dealt classes. The
  // board fills its ability slots from whichever class card is sorted.
  const classAbilities = (() => {
    const island = document.getElementById('draftClassAbilities');
    if (!island) return {};
    try { return JSON.parse(island.textContent || '{}') || {}; } catch { return {}; }
  })();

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
      bounded: el.hasAttribute('data-slot-fixed')
    };
  };
  const countKind = (drop, kind) => drop.querySelectorAll(`.draft-card[data-card-kind="${kind}"]`).length;
  const KIND_LABEL = { signature: 'Signature', core: 'Core', advanced: 'Advanced', class: 'Class', common: 'Item' };

  const setHint = (message) => {
    if (!hint) return;
    hint.textContent = message;
    window.clearTimeout(hintTimer);
    hintTimer = window.setTimeout(() => {
      hint.textContent = 'Click a card to sort it into a slot. Click it again to take it back.';
    }, 3500);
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

  const priceOf = (card) => {
    const kind = card.dataset.cardKind;
    if (kind === 'class') return 0;
    if (kind === 'common') return 1;
    if (mode === 'aspiring') return kind === 'advanced' ? 2 : kind === 'core' ? 1 : 2;
    const classId = sortedClassId();
    const cross = !!classId && !!card.dataset.cardId && card.dataset.cardId !== classId;
    return cross ? 3 : 2;
  };

  const renderBudget = () => {
    const remaining = merxGrant - merxSpent;
    if (remainingEl) remainingEl.textContent = String(remaining);
    if (perkEl) perkEl.textContent = String(perkGrant);
    if (budget) budget.classList.toggle('is-over', remaining < 0);
    for (const [card] of assigned) card.dataset.price = String(priceOf(card));
    // Grey out whatever the player can no longer afford. Class choice moves
    // a Signature between the 2- and 3-Merx tiers, so this refreshes on every
    // sort, return and class change via renderBudget().
    for (const card of cards) {
      if (!assigned.has(card)) card.classList.toggle('is-unaffordable', priceOf(card) > remaining);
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

  // The picks the player has made, as `kind:base64(classId):base64(name)`
  // entries. The two fields are encoded separately so a class id or card
  // name containing a separator still round trips. The wizard reads them
  // from the link and checks them against the draft it re-derives, so this
  // is a convenience, not the authority.
  // base64url: the standard alphabet's `+` and `/` do not survive URL
  // decoding (`+` becomes a space), which would silently break a pick.
  const b64 = (text) => btoa(unescape(encodeURIComponent(String(text))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const encodePicks = (picks) => picks
    .filter((p) => p && p.kind && p.name && (p.classId || p.kind === 'common'))
    .map((p) => `${p.kind}:${b64(p.classId || '')}:${b64(p.name)}`)
    .join('~');

  // Keep the build link carrying whatever is currently on the board, so the
  // character is built from this selection alone -- no re-picking in the
  // wizard. Common items carry no class id (the game prints them).
  const updateBuildLink = () => {
    if (!build) return;
    const picks = [];
    for (const [card] of assigned) {
      const kind = card.dataset.cardKind;
      picks.push({
        kind,
        classId: card.dataset.cardId || '',
        name: card.dataset.cardName
      });
    }
    const href = build.getAttribute('href') || '';
    const base = href.split('&picks=')[0];
    const encoded = encodePicks(picks);
    const name = nameEl ? nameEl.value.trim() : '';
    const params = [];
    if (encoded) params.push(`picks=${encodeURIComponent(encoded)}`);
    if (name) params.push(`name=${encodeURIComponent(name)}`);
    // Whether the drafted cards are paid for (and therefore owned) or only
    // define the class is the player's choice, so it rides in the link too.
    if (assignEl) params.push(`assign=${assignEl.checked ? '1' : '0'}`);
    build.setAttribute('href', params.length ? `${base}&${params.join('&')}` : base);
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

  const unsort = (card, { silent = false } = {}) => {
    const drop = assigned.get(card);
    if (!drop) return;
    assigned.delete(card);
    const origin = origins.get(card);
    const sibling = origin && origin.next && origin.next.parentNode === origin.parent ? origin.next : null;
    if (origin && origin.parent) origin.parent.insertBefore(card, sibling);
    card.classList.remove('is-sorted', 'is-refused');
    card.setAttribute('aria-pressed', 'false');
    delete card.dataset.price;
    renderSlot(drop);
    renderAutoAbilities();
    merxSpent = Array.from(assigned.keys()).reduce((sum, c) => sum + priceOf(c), 0);
    renderBudget();
    updateBuildLink();
    if (!silent) setHint(`${card.dataset.cardName || 'Card'} returned to its pack.`);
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
    const price = card.dataset.cardKind === 'class' ? 0 : priceOf(card);
    if (merxSpent + price > merxGrant) {
      setHint(`Not enough Merx for ${card.dataset.cardName || 'that card'} (${price} Merx).`);
      return flash(card);
    }

    assigned.set(card, drop);
    drop.appendChild(card);
    card.classList.remove('is-unaffordable');
    card.classList.add('is-sorted');
    card.setAttribute('aria-pressed', 'true');
    card.dataset.price = String(price);
    renderSlot(drop);
    renderAutoAbilities();
    merxSpent += price;
    renderBudget();
    updateBuildLink();
    setHint(`${card.dataset.cardName || 'Card'} sorted · ${price} Merx.`);
  };

  const toggle = (card) => (assigned.has(card) ? unsort(card) : sort(card));

  document.addEventListener('click', (event) => {
    const card = event.target.closest && event.target.closest('.draft-card[data-card-kind]');
    if (card && (table.contains(card) || assigned.has(card))) {
      event.preventDefault();
      toggle(card);
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target.closest && event.target.closest('.draft-card[data-card-kind]');
    if (card && (table.contains(card) || assigned.has(card))) {
      event.preventDefault();
      toggle(card);
    }
  });

  if (nameEl) {
    nameEl.addEventListener('input', updateBuildLink);
  }
  if (assignEl) {
    assignEl.addEventListener('change', updateBuildLink);
  }

  slotDrops.forEach(renderSlot);
  renderAutoAbilities();
  renderBudget();
  updateBuildLink();
})();
