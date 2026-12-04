// Character Creator wizard — step 1 (class kiosk) + shell scaffolding for steps 2-5.
// Vanilla JS, single IIFE, no deps beyond what's already loaded (htmx on the layout).
// window-assigned (not `const`) so it survives hx-boost re-execution — see
// character-common.js for the full rationale.
window.CharacterWizard = (function () {
  const { missionsForLevel } = CharacterCommon;
  const STORAGE_KEY = 'agentResources.characterWizard';
  const OVERSCROLL_THRESHOLD = 3; // wheel events past the end before triggering random pick
  // Trackpad/mouse wheel deltas land directly on the kiosk's scrollLeft, so
  // the raw delta makes the row whip past. Dialing it down keeps the scroll
  // feeling deliberate without losing the link between input and motion.
  const SCROLL_SENSITIVITY = 0.5;

  // ---------- Data ----------
  const dataEl = document.getElementById('wizard-data');
  const DATA = dataEl ? JSON.parse(dataEl.textContent || 'null') : null;
  if (!DATA) { console.warn('wizard: no data'); return; }

  // A draft whose picks are already made is a different, shorter creator.
  // The draft page built the Class; all that is left is stats / personality
  // and the character bio. Steps 1 (class builder), 3 (ability primer) and 4
  // (gear) are never shown: the selection carried here IS the character's
  // build. Ordinary wizards keep the full five-step path.
  const draftFlow = !!(DATA.draft && DATA.draft.picks);
  const FLOW_STEPS = draftFlow ? [2, 5] : [1, 2, 3, 4, 5];
  const STEP_COUNT = FLOW_STEPS.length;

  // Every price, grant, cap and limit comes from the server. util/merx-economy.js
  // and util/stat-caps.js are the only places these are written down; the route
  // serves them through the JSON island above. Nothing here may hold its own copy.
  const ECONOMY = DATA.economy;
  const STAT_FIGURES = DATA.statCaps;
  const PERKS = DATA.perks;

  // Which economy a character is under. Resolved on the server by economyFor
  // and served per class id, so this cannot drift from the save path the way
  // a mirrored rule did: `?mode=advent` on a V1 class priced at 2 here and 12
  // there. Parameterised on `s` so the ability-shop helpers below can resolve
  // the economy of a state a caller hands them (a test fixture, most often)
  // rather than only the module's own live `state`; economyForState is that
  // same lookup pinned to the live state, which is what every other call
  // site in this file still wants.
  const economyOf = (s) => (
    (s && s.classId && DATA.economyByClassId[s.classId]) || DATA.economyWhenClassless
  );
  const economyForState = () => economyOf(state);
  const progressionForState = () => state.classId
    ? (DATA.progressionByClassId || {})[state.classId]
    : DATA.progressionWhenClassless;

  const params = new URLSearchParams(window.location.search);
  const forceFresh = params.get('fresh') === '1';

  // ---------- State ----------
  const defaultState = () => {
    return {
      mode: DATA.mode,
      // The Random Draft this build is made from (util/random-draft.js), or
      // null. The server re-derives the draft's cards from it.
      draftSeed: (DATA.draft && DATA.draft.seed) || null,
      step: 1,
      classId: DATA.preselectedClassId || null,
      traits: [null, null, null],
      // Picked stat for each trait slot (split UI: aspirant/aspiring). Used to
      // filter the trait datalist; not persisted server-side — the trait name
      // and the personalityMap lookup are what grant the stat bonuses.
      traitStats: [null, null, null],
      userStats: {},
      stats: {},
      level: 1,
      successfulMissions: 0,
      gear: [],
      commonItems: [],
      quirks: [],
      accessories: [],
      abilityPerks: [],
      // Which of the class-build's own picks an aspiring character has paid
      // Perks to actually own, as { classId, abilityName, type }. Nothing
      // adds to this yet -- the buy surface lands in a later task -- so an
      // aspiring character created now owns none of its picks, which pg. 90
      // step 3b allows.
      acquiredAbilities: [],
      name: '',
      appearance: '',
      background: '',
      perk: '',
      // The Perk's optional name, kept apart from its text because a name
      // does not count toward the Perk word limit.
      perkName: '',
      // Name of the ability the perk is currently attached to in aspirant
      // mode. Null while the perk is unspent (no + button clicked yet or the
      // user cleared the textarea). Persisted via writeStorage so a draft
      // resumed from localStorage keeps the assignment.
      perkAbilityName: null,
      // The class state.gear's picks were made against, which syncBaseGear
      // compares the selected class to. Null while nothing has been picked
      // for any class.
      gearClassId: null,
      // Which cell of step 4's printed Signature grid is open, as
      // { name, classId }. Null means the drawer is closed.
      openSignature: null,
      // Step 4 filter controls — both empty strings mean "no filter."
      // gearSearch does a case-insensitive name match against every pool
      // entry; gearClassFilter narrows class items to a single origin class.
      gearSearch: '',
      gearClassFilter: '',
      // Aspiring-mode class builder. The user fills 6 slots — 3 class-gear
      // picks (one item each from 3 distinct classes) and 3 ability picks
      // (2 core abilities from 2 distinct classes, + 1 advanced ability that
      // may repeat either core's class — pg. 90 step 4a). A class-gear pick
      // can also repeat an ability pick's class; the two lists are checked
      // separately. Cost is tracked separately in merx (items priced at
      // ECONOMY.prices.signature.own, signaturePriceFor below) and perks
      // (PERKS.prices.ability.own.core / .advanced) against the grant. Only
      // populated in aspiring mode; other modes leave every slot null.
      classBuild: {
        classGear: [
          { classId: null, itemName: null },
          { classId: null, itemName: null },
          { classId: null, itemName: null }
        ],
        coreAbilities: [
          { classId: null, abilityName: null },
          { classId: null, abilityName: null }
        ],
        advancedAbility: { classId: null, abilityName: null }
      },
      // Aspiring-mode pseudo-class metadata — what the user types in the
      // "Name Your Class" form on step 1. Aspiring is class-less: the player
      // invents a one-off class rather than picking from the catalog, so this
      // is persisted onto the character itself, not as a classes row.
      pseudoClass: {
        name: '',
        tagline: '',
        description: ''
      },
      isPublic: true,
      hideFromSearch: false,
      updatedAt: Date.now()
    };
  };

  const readStorage = () => {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); }
    catch (_) { return null; }
  };
  const writeStorage = (s) => {
    s.updatedAt = Date.now();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); }
    catch (_) { /* quota / private mode — non-fatal */ }
  };

  let state;
  if (forceFresh) {
    state = defaultState();
  } else {
    const stored = readStorage();
    state = stored && stored.mode ? stored : defaultState();
    // Every gear entry is a purchase, and SignatureEntry prices one from its
    // own shape -- an `owned` flag, the class_id that prints it, its
    // Enchantment and its Mods. A restored entry that reaches the pricer
    // without that shape prices at 0, a loadout the wizard would call free
    // and the save would refuse, so the shape is stamped on the way in.
    //
    // A draft may name the printing class `origin_class_id`. Dropping that
    // name loses the origin silently three ways over: the Signature prices at
    // the own-class tier instead of Cross-Class, its saved class_gear row is
    // attributed to the character's own class, and the shop stops recognising
    // it as held.
    state.gear = (Array.isArray(state.gear) ? state.gear : [])
      .filter((g) => g && g.name)
      .map((g) => ({
        name: g.name,
        kind: 'class',
        subtype: g.subtype || 'elective',
        class_id: g.class_id || g.origin_class_id || null,
        class_name: g.class_name || g.origin_class_name || '',
        owned: true,
        enchantment: g.enchantment || null,
        mods: Array.isArray(g.mods) ? g.mods : [],
        cost: g.cost
      }));
    // If the query pins a mode that differs from storage and we're not forcing
    // fresh, honor the query (lets the selector's "Resume" still work because
    // it navigates with the stored mode; a direct ?mode= link updates it).
    if (DATA.mode && state.mode !== DATA.mode) state.mode = DATA.mode;
    if (DATA.preselectedClassId && !state.classId) state.classId = DATA.preselectedClassId;
  }
  // A stored build belongs to one draft (or none). Opening a different draft
  // starts over, since the stored picks may not be among its cards; opening
  // the wizard without a draft just leaves the draft behind.
  if (DATA.draft && state.draftSeed !== DATA.draft.seed) {
    state = defaultState();
  } else if (!DATA.draft && state.draftSeed) {
    state.draftSeed = null;
  }
  // The only class identity a drafted build needs: Aspirant names its dealt
  // class; Aspiring names its invented one. No class-builder state is filled
  // in -- the cards themselves are carried through to the submit payload.
  if (draftFlow) {
    if (DATA.mode === 'aspirant' && (DATA.draft.picks.class || [])[0]) {
      state.classId = DATA.draft.picks.class[0].classId;
    }
    if (DATA.mode === 'aspiring' && DATA.draft.name) {
      state.pseudoClass = state.pseudoClass || { name: '', tagline: '', description: '' };
      state.pseudoClass.name = `Aspiring ${DATA.draft.name}`;
    }
  }

  // ---------- DOM refs ----------
  const kiosk = document.getElementById('classKiosk');
  if (kiosk && DATA.mode === 'aspiring') kiosk.classList.add('is-readonly');
  const track = document.getElementById('classKioskTrack');
  const kioskTabs = document.getElementById('classKioskTabs');
  const search = document.getElementById('classSearch');
  const selectedPanel = document.getElementById('selectedClassPanel');
  const step1Next = document.getElementById('step1Next');
  // Aspiring pseudo-class form (step 1) — name/tagline/description fields
  // for the player's custom class.
  const pseudoClassNameEl = document.getElementById('pseudoClassName');
  const pseudoClassTaglineEl = document.getElementById('pseudoClassTagline');
  const pseudoClassDescriptionEl = document.getElementById('pseudoClassDescription');
  const steps = Array.from(document.querySelectorAll('.wizard-step'));
  const stepIndicators = Array.from(document.querySelectorAll('.wizard-steps li'));
  const summaryClass = document.getElementById('summaryClass');
  const summaryStats = document.getElementById('summaryStats');
  const summaryAbilities = document.getElementById('summaryAbilities');
  const summaryGear = document.getElementById('summaryGear');
  // Step 2
  const trait1Select = document.getElementById('trait1Select');
  const trait2Select = document.getElementById('trait2Select');
  const trait3Select = document.getElementById('trait3Select');
  // Aspirant and aspiring modes use a split UI: a <select> for the stat
  // paired with a free-form text input whose suggestions come from a
  // <datalist>. The view renders one set or the other based on mode, so
  // the unused refs are null for advent.
  const trait1StatSelect = document.getElementById('trait1StatSelect');
  const trait2StatSelect = document.getElementById('trait2StatSelect');
  const trait3StatSelect = document.getElementById('trait3StatSelect');
  const trait1Custom = document.getElementById('trait1Custom');
  const trait2Custom = document.getElementById('trait2Custom');
  const trait3Custom = document.getElementById('trait3Custom');
  const trait1Datalist = document.getElementById('trait1Datalist');
  const trait2Datalist = document.getElementById('trait2Datalist');
  const trait3Datalist = document.getElementById('trait3Datalist');
  const trait1StatLabel = document.getElementById('trait1StatLabel');
  const trait2StatLabel = document.getElementById('trait2StatLabel');
  const statsBox = document.getElementById('statsBox');
  const statPointsTotal = document.getElementById('statPointsTotal');
  const statPointsAssigned = document.getElementById('statPointsAssigned');
  const statPointsRemaining = document.getElementById('statPointsRemaining');
  const statPointsLine = document.getElementById('statPointsLine');
  const statGrid = document.getElementById('statGrid');
  const levelInput = document.getElementById('wizardLevel');
  const summaryMissionsEl = document.getElementById('summaryMissions');
  const summarySuccessfulInput = document.getElementById('summarySuccessful');
  const step2Next = document.getElementById('step2Next');
  // Step 3
  const abilityPrimerList = document.getElementById('abilityPrimerList');
  // Step 4
  const baseGearColumn = document.getElementById('baseGearColumn');
  const baseGearList = document.getElementById('baseGearList');
  const spendColumn = document.getElementById('spendMerxColumn');
  const gearStepIntro = document.getElementById('gearStepIntro');
  const spendList = document.getElementById('spendList');
  // The printed Signature grid and the entry it opens into. The view renders
  // the panel in every mode; renderGearStep hides it where the economy has no
  // grid to show.
  const signaturePanel = document.getElementById('signaturePanel');
  const signatureGrid = document.getElementById('signatureGrid');
  const yourSignatures = document.getElementById('yourSignatures');
  const signatureDrawer = document.getElementById('signatureDrawer');
  const merxSpentEl = document.getElementById('merxSpent');
  const merxBudgetEl = document.getElementById('merxBudget');
  const merxRemainderNote = document.getElementById('merxRemainderNote');
  const commonCountBadge = document.getElementById('commonCountBadge');
  const classCountBadge = document.getElementById('classCountBadge');
  const step4Next = document.getElementById('step4Next');
  // Host for the pending-removal dialog (created lazily by
  // ensurePendingRemovalDialog): a plain descendant of the step 4 panel, so
  // it hides with the rest of step 4 without its own hidden-step wiring.
  const step4Panel = steps.find((el) => el.getAttribute('data-step-panel') === '4') || null;
  const shopTabs = Array.from(document.querySelectorAll('[data-shop-tab]'));
  const customCommonItemInput = document.getElementById('customCommonItemInput');
  const customCommonItemAdd = document.getElementById('customCommonItemAdd');
  // Step 5
  const appearanceEl = document.getElementById('wizardAppearance');
  const backgroundEl = document.getElementById('wizardBackground');
  const nameEl = document.getElementById('wizardName');
  // The aspirant perk is edited inline inside its ability's cartouche on
  // step 3 — no standalone textarea on step 5 anymore.
  // Step 4 gear filter controls: text search across all pool names, plus
  // an origin-class dropdown that only appears when the pool actually spans
  // multiple classes (i.e., aspirant mode with the selected class's items
  // present alongside others). The wrapping <p> is hidden by default;
  // renderGearStep un-hides it on demand.
  const gearSearchEl = document.getElementById('gearSearch');
  const gearClassFilterEl = document.getElementById('gearClassFilter');
  const gearClassFilterWrap = document.getElementById('gearClassFilterWrap');
  const isPublicEl = document.getElementById('wizardIsPublic');
  const hideFromSearchEl = document.getElementById('wizardHideFromSearch');
  const submitEl = document.getElementById('wizardSubmit');
  // Advent's three Default Signatures (pg. 3), which arrive free. Every other
  // economy replaced them with a Merx grant, so there is nothing free to load.
  // Counted off state.gear rather than answered from a rule (DATA.mode, or
  // the resolved economy): a rule says what OUGHT to be free, and what the
  // player may spend against is what syncBaseGear actually put there. This
  // counts the leading run of state.gear entries syncBaseGear itself stamped
  // cost: 0, so it can never disagree with what is in the list. Marker is cost, not
  // subtype: 'base' -- a paid duplicate pick of a base-subtype shop item
  // (pickShopItem) also carries subtype: 'base', so subtype can't tell a
  // free auto-load apart from a paid re-pick of the same slot; only
  // syncBaseGear ever stamps cost: 0, and nothing else does. A gear entry
  // rehydrated from an old localStorage draft with no `cost` at all reads as
  // paid (undefined !== 0), not free -- the safe direction, so a stale draft
  // over-charges rather than claims a free item that was never verified.
  const freeBaseCount = () => {
    const gear = Array.isArray(state.gear) ? state.gear : [];
    let n = 0;
    while (n < gear.length && gear[n] && gear[n].cost === 0) n++;
    return n;
  };

  // Aspiring mode hides the kiosk (step 1 is the pseudo-class form
  // instead). Don't bail on a missing kiosk/track in that mode — the rest
  // of the wizard still needs to init.
  if (DATA.mode !== 'aspiring' && (!kiosk || !track)) return;

  // ---------- Class helpers ----------
  const classesById = {};
  DATA.classes.forEach((c) => { classesById[c.id] = c; });

  const selectedClass = () => {
    return state.classId ? classesById[state.classId] || null : null;
  };

  // Names compare trimmed and case-folded (util/item-name.js#nameKey).
  const nameKey = (value) => String(value == null ? '' : value).trim().toLowerCase();

  // The route resolves each card's own class (util/class-family.js#ownClassIds).
  const ownClassIdsOf = (classId) => {
    const cls = classId ? classesById[classId] : null;
    return (cls && cls.own_class_ids) || [];
  };

  const shopClassNames = {};
  DATA.shopClasses.forEach((c) => { shopClassNames[c.id] = c.name; });

  // What the shops sell beside the selected class: every other served class.
  // DATA.shopClasses holds each name once per lineage already; the classes of
  // the selected class's own lineage also drop the names it prints, which
  // puts it first in util/class-lineage.js#lineageCatalogue's order.
  const shopClassesFor = (s) => {
    const own = s && s.classId ? classesById[s.classId] : null;
    const ownGear = new Set(((own && own.class_gear) || []).map((g) => nameKey(g && g.name)));
    const ownAbilities = new Set(((own && own.abilities) || []).concat((own && own.advanced_abilities) || [])
      .map((a) => nameKey(a && a.name)));
    const notOwn = (names) => (item) => !!(item && item.name) && !names.has(nameKey(item.name));
    return DATA.shopClasses
      .filter((cls) => cls && cls.id && !(own && cls.id === own.id))
      .map((cls) => (own && own.lineage_id && cls.lineage_id === own.lineage_id
        ? Object.assign({}, cls, {
          class_gear: (cls.class_gear || []).filter(notOwn(ownGear)),
          abilities: (cls.abilities || []).filter(notOwn(ownAbilities)),
          advanced_abilities: (cls.advanced_abilities || []).filter(notOwn(ownAbilities))
        })
        : cls));
  };

  // Escape helper for injecting into innerHTML (limited, but enough for teaser text).
  const esc = (s) => {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  // Build a CSS background-image value for the class art. Uses
  // background-size: cover so the image fills the 2:3 card without being
  // stretched: it scales to cover, preserves the source's aspect ratio,
  // and crops the overflow. (The previous 100/crop.w × 100/crop.h math only
  // preserved aspect ratio when the crop and the card shared one; the new
  // 2:3 card stretches square source images, hence the switch to cover.)
  const artBackgroundStyle = (c) => {
    if (!c || !c.image_url) return '';
    const src = c.image_url;
    return 'background-image:url(' + esc(src) + ');'
      + 'background-size:cover;'
      + 'background-position:center;'
      + 'background-color:#222;';
  };

  // Edition label for the bottom ribbon, e.g. "Advent v1" / "Aspirant v1".
  const editionLabel = (c) => {
    const edRaw = (c.rules_edition || 'advent');
    const ed = edRaw === 'aspirant' ? 'Aspirant' : (edRaw.charAt(0).toUpperCase() + edRaw.slice(1));
    const ver = (c.rules_version || 'v1').toUpperCase();
    return ed + ' · ' + ver;
  };

  // ---------- Section tabs ----------
  // Server-stamped section ('yours' | 'prerelease' | 'pcc'); classes without
  // one (older fixtures, aspirant-format rows) default to 'yours'.
  const SECTION_ORDER = ['yours', 'prerelease', 'pcc'];
  const SECTION_LABELS = { yours: 'Your classes', prerelease: 'Pre-release', pcc: 'PCCs' };
  const sectionOf = (c) => (c && c.section) || 'yours';
  let activeSection = null;
  const nonEmptySections = () => SECTION_ORDER.filter((sec) =>
    DATA.classes.some((c) => sectionOf(c) === sec));
  const renderKioskTabs = () => {
    if (!kioskTabs) return;
    kioskTabs.innerHTML = '<ul>' + nonEmptySections().map((sec) => {
      const count = DATA.classes.filter((c) => sectionOf(c) === sec).length;
      const activeCls = sec === activeSection ? ' class="is-active"' : '';
      return '<li' + activeCls + ' data-section="' + sec + '">'
        + '<a role="button">' + esc(SECTION_LABELS[sec]) + ' (' + count + ')</a>'
        + '</li>';
    }).join('') + '</ul>';
  };
  if (kioskTabs) {
    kioskTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-section]');
      if (!tab) return;
      activeSection = tab.getAttribute('data-section');
      renderKioskTabs();
      applySearch();
    });
  }

  // ---------- Render: kiosk cards ----------
  const STAMPS = {
    prerelease: { label: 'Pre-release', cls: '' },
    pcc: { label: 'In development', cls: ' is-in-development' }
  };
  // FNV-1a: ids that differ in one character still land far apart on the wheel.
  const cardHue = (id) => {
    let h = 0x811c9dc5;
    const s = String(id);
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return (h >>> 0) % 360;
  };
  const plainText = (html) => {
    const el = document.createElement('div');
    el.innerHTML = html || '';
    return el.textContent.trim();
  };
  const capitalize = (s) => {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
  };
  const dossierHtml = (c) => {
    const stampDef = STAMPS[sectionOf(c)];
    const stamp = stampDef
      ? '<span class="wizard-kiosk-stamp' + stampDef.cls + '">' + esc(stampDef.label) + '</span>'
      : '';
    const teaser = plainText(c.teaser_html) || plainText(c.overview_html);
    const spread = c.stat_spread || {};
    const chips = Object.keys(spread)
      .filter((k) => spread[k] > 0)
      .sort((a, b) => spread[b] - spread[a])
      .map((k) => '<span class="wizard-kiosk-stat">' + esc('+'.repeat(spread[k]) + capitalize(k)) + '</span>')
      .join('');
    return ''
      + '<div class="wizard-kiosk-dossier">'
      +   stamp
      +   (teaser ? '<p class="wizard-kiosk-dossier-teaser">' + esc(teaser) + '</p>' : '')
      +   (chips ? '<div class="wizard-kiosk-stats">' + chips + '</div>' : '')
      + '</div>';
  };
  const kioskCardHtml = (c, { summary }) => {
    const artless = !c.image_url;
    const pccTag = c.is_player_created
      ? '<span class="wizard-kiosk-ribbon-pcc">PCC</span>'
      : '';
    const classes = 'wizard-kiosk-card'
      + (summary ? ' is-summary mb-3' : '')
      + (artless ? ' is-artless' : '');
    const attrs = summary ? '' : ' data-id="' + esc(c.id) + '" data-name="' + esc(c.name) + '"';
    const style = artless ? ' style="--card-hue:' + cardHue(c.id) + '"' : '';
    const body = artless
      ? dossierHtml(c)
      : '<div class="wizard-kiosk-art" style="' + artBackgroundStyle(c) + '"></div>';
    return ''
      + '<div class="' + classes + '"' + attrs + style + '>'
      +   body
      +   '<div class="wizard-kiosk-ribbon-top">'
      +     '<span class="wizard-kiosk-ribbon-name">' + esc(c.name) + '</span>'
      +     pccTag
      +   '</div>'
      +   '<div class="wizard-kiosk-ribbon-bottom">'
      +     '<span class="wizard-kiosk-ribbon-edition">' + esc(editionLabel(c)) + '</span>'
      +   '</div>'
      + '</div>';
  };
  const renderKiosk = () => {
    track.innerHTML = DATA.classes.map((c) => kioskCardHtml(c, { summary: false })).join('');
  };

  // ---------- Selection ring positioning ----------
  // The ring is positioned on the currently selected card, not at the kiosk's
  // center. Scrolling is decoupled from selection: the user can scroll the
  // track freely to browse, and the ring follows the selected card.
  const frame = document.querySelector('.wizard-kiosk-frame');
  const positionRing = () => {
    if (!frame) return;
    const id = state.classId;
    if (!id) { frame.style.display = 'none'; return; }
    const cardEl = track.querySelector('[data-id="' + id.replace(/"/g, '\\"') + '"]');
    if (!cardEl) { frame.style.display = 'none'; return; }
    frame.style.display = '';
    const kioskRect = kiosk.getBoundingClientRect();
    const cardRect = cardEl.getBoundingClientRect();
    const ringRect = frame.getBoundingClientRect();
    const cardLeft = cardRect.left - kioskRect.left;
    const cardTop = cardRect.top - kioskRect.top;
    // Center the ring's border-box on the card. The ring's static CSS keeps
    // it centered as a fallback before JS measures things; we override with
    // pixel values and clear the centering rules so they don't fight us.
    frame.style.left = (cardLeft + (cardRect.width - ringRect.width) / 2) + 'px';
    frame.style.top = (cardTop + (cardRect.height - ringRect.height) / 2) + 'px';
    frame.style.right = 'auto';
    frame.style.margin = '0';
    frame.style.transform = 'none';
  };

  // Throttle ring updates to one per animation frame. Scrolling fires a lot
  // of events; rAF keeps the ring glued to the card without thrashing layout.
  let ringUpdateScheduled = false;
  const scheduleRingUpdate = () => {
    if (ringUpdateScheduled) return;
    ringUpdateScheduled = true;
    requestAnimationFrame(() => {
      ringUpdateScheduled = false;
      positionRing();
    });
  };

  // Keep the ring pinned to the selected card as the user scrolls the deck.
  // Aspiring hides the kiosk — skip the listener there.
  if (kiosk) kiosk.addEventListener('scroll', scheduleRingUpdate, { passive: true });

  // ---------- Selected-class description panel ----------
  // Single entry point for changing the selected class. Updates state.classId
  // and (in advent mode) reloads step 4's base gear, since the auto-loaded
  // left-list gear is class-bound and the right-list picks were made against
  // the old class's elective pool.
  const setClassId = (id) => {
    const prev = state.classId;
    state.classId = id;
    if (prev !== id) {
      state.abilityClassFilter = '';
      state.gearClassFilter = '';
    }
    if (prev !== id && DATA.mode === 'advent') {
      // resetBaseGear() is defined further down — guarded by a flag to
      // avoid a forward-reference issue (we're called from kiosk code that
      // runs before step 4 listeners are wired up).
      if (typeof syncBaseGear === 'function') syncBaseGear();
    }
    // Toggle selected/not-selected state on the cards. Tracked alongside
    // state.classId so CSS can dim non-selected cards and emphasize the
    // selected one (the .wizard-kiosk-frame corner brackets still mark the
    // pick visually, but the card itself now also signals its state).
    const cards = track.querySelectorAll('.wizard-kiosk-card');
    for (let i = 0; i < cards.length; i++) {
      const cid = cards[i].getAttribute('data-id');
      if (cid === id) {
        cards[i].classList.add('is-selected');
        cards[i].classList.remove('is-not-selected');
      } else {
        cards[i].classList.add('is-not-selected');
        cards[i].classList.remove('is-selected');
      }
    }
  };

  const renderSelectedPanel = () => {
    const c = selectedClass();
    if (!c) {
      selectedPanel.innerHTML = '<p class="has-text-grey">No class selected.</p>';
      return;
    }
    // Overview/tips come pre-rendered as sanitized HTML from the server
    // (see routes/characters.js → renderMarkdown on c.overview/c.tips).
    // Falling back to the teaser keeps the panel populated for classes that
    // only have a short blurb.
    const desc = c.overview_html || c.teaser_html || '<p class="has-text-grey">No description available.</p>';
    const stat = DATA.statList.map((k) => {
      const v = (c.stat_spread && c.stat_spread[k]) || 0;
      if (!v) return '';
      return '<span class="tag is-light mr-1">' + esc(k) + ': +' + v + '</span>';
    }).join('');
    // The 19 imported classes carry the heading the source document prints
    // above their tips ("Quick Tips", "Tips on Playing an Ardent"); everything
    // else, and any class whose heading is blank, keeps the generic one.
    let tipsBlock = '';
    if (c.tips_html) {
      const tipsHeading = (c.tips_heading || '').trim() || 'Tips';
      tipsBlock = ''
        + '<div class="wizard-tips mt-3">'
        +   '<h5 class="title is-6 mb-1">' + esc(tipsHeading) + '</h5>'
        +   '<div class="content mb-0">' + c.tips_html + '</div>'
        + '</div>';
    }
    selectedPanel.innerHTML = ''
      + '<h4 class="title is-5">' + esc(c.name)
      +   ' <span class="tag is-small is-info is-light">' + esc(editionLabel(c)) + '</span>'
      + '</h4>'
      + '<div class="content">' + desc + '</div>'
      + (stat ? '<div><strong>Stat spread:</strong> ' + stat + '</div>' : '')
      + tipsBlock;
  };

  // ---------- Summary panel ----------
  // Update the static level/missions/successful inputs that live in the
  // summary aside (they're outside #wizardSummaryBody so the dynamic innerHTML
  // re-render below doesn't touch them).
  const renderSummaryMeta = () => {
    const lvl = state.level || 1;
    const progression = progressionForState();
    if (!progression) { updateSubmitButton(); return; }
    const missions = missionsForLevel(lvl, progression);
    let successful = parseInt(state.successfulMissions, 10) || 0;
    if (successful < 0) successful = 0;
    if (successful > missions) successful = missions;
    state.successfulMissions = successful;
    if (levelInput && levelInput.value !== String(lvl)) levelInput.value = String(lvl);
    if (summaryMissionsEl) summaryMissionsEl.value = String(missions);
    if (summarySuccessfulInput && summarySuccessfulInput.value !== String(successful)) {
      summarySuccessfulInput.value = String(successful);
    }
  };

  const renderSummary = () => {
    renderSummaryMeta();
    const c = selectedClass();

    // ----- Header: class card + traits -----
    let headerHtml = '';
    if (c) {
      // Render the same kiosk-card markup (scaled down via .is-summary) so
      // the selected class is visible at a glance after step 1.
      headerHtml += kioskCardHtml(c, { summary: true });
    } else if (DATA.mode === 'aspiring' && (state.pseudoClass && state.pseudoClass.name || '').trim()) {
      const pc = state.pseudoClass;
      headerHtml += '<p class="is-size-7"><strong>' + esc(pc.name.trim()) + '</strong></p>';
      if ((pc.tagline || '').trim()) {
        headerHtml += '<p class="has-text-grey is-size-7">' + esc(pc.tagline.trim()) + '</p>';
      }
    } else {
      headerHtml += '<p class="has-text-grey is-size-7">Step 1: pick a class to begin.</p>';
    }
    if (state.traits.some((t) => t)) {
      headerHtml += '<p class="is-size-7"><strong>Traits:</strong> ' + state.traits.map(esc).filter(Boolean).join(', ') + '</p>';
    }
    if (summaryClass) summaryClass.innerHTML = headerHtml;

    // ----- Stats column -----
    // Compute the combined stats on the fly so the summary reflects step 2
    // picks before the user clicks Next (state.stats only gets persisted on
    // saveAndGoNext).
    let statsHtml = '';
    const combined = (typeof getCombinedStats === 'function') ? getCombinedStats() : (state.stats || {});
    const statEntries = Object.keys(combined).filter((k) => combined[k] > 0);
    if (statEntries.length) {
      statsHtml = '<ul class="is-size-7">' + statEntries.map((k) => {
        return '<li>' + esc(k) + ' <strong>' + combined[k] + '</strong></li>';
      }).join('') + '</ul>';
    } else {
      statsHtml = '<p class="has-text-grey is-size-7">Pick traits to allocate stats.</p>';
    }
    if (summaryStats) summaryStats.innerHTML = statsHtml;

    // ----- Abilities column -----
    // A drafted build's abilities come from the picks, not from a class
    // builder the player never visited.
    let abilitiesHtml = '';
    const drafted = draftFlow ? DATA.draft.picks : null;
    const draftedAbilities = drafted
      ? [...(drafted.core || []), ...(drafted.advanced || [])].map((p) => p && p.name).filter(Boolean)
      : [];
    if (draftedAbilities.length) {
      abilitiesHtml = '<ul class="is-size-7">' + draftedAbilities
        .map((name) => '<li><strong>' + esc(name) + '</strong></li>').join('') + '</ul>';
    } else if (c && Array.isArray(c.abilities_html) && c.abilities_html.length) {
      abilitiesHtml = '<ul class="is-size-7">' + c.abilities_html.map((a) => {
        return '<li><strong>' + esc(a.name) + '</strong></li>';
      }).join('') + '</ul>';
    } else {
      abilitiesHtml = '<p class="has-text-grey is-size-7">—</p>';
    }
    if (summaryAbilities) summaryAbilities.innerHTML = abilitiesHtml;

    // ----- Gear column -----
    // List each class gear entry with a Base / Picked tag (the first
    // freeBaseCount() entries are auto-loaded and free; anything beyond
    // that was picked from the shop at its Signature price). Custom common
    // items get a "Custom" tag so the user can tell apart their typed-in
    // items from the seeded list.
    let gearHtml = '';
    // A drafted Signature lists what was bought on it; an Aspiring extra
    // (bought beyond the three that make the Class) is tagged as such.
    const draftedGear = drafted
      ? [
          ...(drafted.signature || []),
          ...(drafted.extraSignature || []).map((p) => p && Object.assign({}, p, { extra: true })),
          ...(drafted.common || [])
        ].filter((p) => p && p.name)
      : [];
    const hasGear = draftedGear.length > 0
      || (Array.isArray(state.gear) && state.gear.length)
      || (Array.isArray(state.commonItems) && state.commonItems.length);
    if (draftedGear.length) {
      gearHtml = '<ul class="is-size-7">' + draftedGear.map((p) => {
        const extra = p.extra ? ' <span class="tag is-warning is-light is-small">Extra</span>' : '';
        const enchantment = p.enchantment
          ? ' <span class="tag is-link is-light is-small">'
            + esc(p.enchantment.source === 'custom' ? (p.enchantment.name || 'Custom Enchantment') : 'Default Enchantment')
            + '</span>'
          : '';
        const mods = (p.mods || []).map((m) => ' <span class="tag is-info is-light is-small">' + esc(m.name) + '</span>').join('');
        return '<li>' + esc(p.name) + extra + enchantment + mods + '</li>';
      }).join('') + '</ul>';
    } else if (hasGear) {
      gearHtml = '<ul class="is-size-7">';
      if (Array.isArray(state.gear)) {
        state.gear.forEach((g, idx) => {
          if (!g || !g.name) return;
          const isFree = idx < freeBaseCount();
          const tag = isFree
            ? ' <span class="tag is-success is-light is-small">Base</span>'
            : ' <span class="tag is-warning is-light is-small">Picked</span>';
          gearHtml += '<li>' + esc(g.name) + tag + '</li>';
        });
      }
      if (Array.isArray(state.commonItems)) {
        state.commonItems.forEach((i) => {
          if (!i || !i.name) return;
          const customTag = i.custom
            ? ' <span class="tag is-link is-light is-small">Custom</span>'
            : '';
          gearHtml += '<li>' + esc(i.name) + customTag + '</li>';
        });
      }
      gearHtml += '</ul>';
    } else {
      gearHtml = '<p class="has-text-grey is-size-7">—</p>';
    }
    if (summaryGear) summaryGear.innerHTML = gearHtml;
  };

  // ---------- Scroll helpers ----------
  // Center `id`'s card inside the kiosk. Uses scrollIntoView with
  // { inline: 'center' } because the kiosk has scroll-snap-type: x mandatory
  // and cards have scroll-snap-align: center: a raw scrollBy() can be
  // overridden by the browser's snap pass on the next frame, leaving the
  // kiosk on a *different* card than the one we just picked. scrollIntoView
  // is the documented way to compose with scroll-snap and lands on the
  // exact target card on first try. `smooth` controls the animation; the
  // snap target is the same either way.
  const scrollToCard = (id, smooth) => {
    const el = track.querySelector('[data-id="' + id.replace(/"/g, '\\"') + '"]');
    if (!el) return;
    el.scrollIntoView({
      inline: 'center',
      block: 'nearest',
      behavior: smooth ? 'smooth' : 'auto'
    });
  };

  // Briefly tag the card as "just selected" so CSS can flash a flourish. Re-run
  // safe: removes any prior tag, forces a reflow, then re-adds.
  const flashSelectedCard = (id) => {
    const el = track.querySelector('[data-id="' + (id || '').replace(/"/g, '\\"') + '"]');
    if (!el) return;
    el.classList.remove('is-flash');
    // force reflow so the animation re-runs
    void el.offsetWidth;
    el.classList.add('is-flash');
  };

  const pickRandomAndScroll = () => {
    // Aspirant-style classless build: no random pick — the user picks
    // class parts on step 3 instead.
    if (DATA.mode === 'aspiring') return;
    // Only pick from classes matching the current search filter (the visible set),
    // so the user sees the result land on a card they're already looking at.
    const visible = Array.from(track.querySelectorAll('.wizard-kiosk-card')).filter((el) => {
      return el.offsetParent !== null;
    });
    if (visible.length === 0) return;
    const target = visible[Math.floor(Math.random() * visible.length)];
    setClassId(target.getAttribute('data-id'));
    renderSelectedPanel();
    renderSummary();
    scrollToCard(state.classId, true);
    positionRing();
    flashSelectedCard(state.classId);
  };

  // ---------- Overscroll detection (wheel) ----------
  let overscrollCount = 0;
  let overscrollTimer = null;
  const onWheel = (e) => {
    // Translate vertical wheel (and trackpad gestures) into horizontal scroll
    // so mouse users can browse the row without holding shift. Browsers that
    // emit deltaX for true horizontal scroll (shift+wheel, trackpad two-finger
    // sideways) will just use the larger axis. Pinch-zoom (ctrlKey) is left
    // alone so the user can still zoom the page over the kiosk.
    if (e.ctrlKey) return;
    const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (dx !== 0) {
      kiosk.scrollLeft += dx * SCROLL_SENSITIVITY;
      e.preventDefault();
    }

    const atLeft = kiosk.scrollLeft <= 0;
    const atRight = kiosk.scrollLeft + kiosk.clientWidth >= kiosk.scrollWidth - 1;
    const goingPast = (atLeft && dx < 0) || (atRight && dx > 0);
    if (!goingPast) { overscrollCount = 0; return; }
    overscrollCount++;
    clearTimeout(overscrollTimer);
    overscrollTimer = setTimeout(() => { overscrollCount = 0; }, 400);
    if (overscrollCount >= OVERSCROLL_THRESHOLD) {
      overscrollCount = 0;
      pickRandomAndScroll();
    }
  };
  if (kiosk) kiosk.addEventListener('wheel', onWheel, { passive: false });

  // ---------- Search filter ----------
  const kioskEmpty = document.getElementById('classKioskEmpty');
  const kioskEmptyTerm = document.getElementById('classKioskEmptyTerm');
  const applySearch = () => {
    const q = (search.value || '').trim().toLowerCase();
    let visibleCount = 0;
    track.querySelectorAll('.wizard-kiosk-card').forEach((el) => {
      const name = (el.getAttribute('data-name') || '').toLowerCase();
      // A search term overrides the active tab and matches across every
      // section; an empty search shows only the active section's cards.
      const hit = q ? name.indexOf(q) !== -1 : sectionOf(classesById[el.getAttribute('data-id')]) === activeSection;
      el.style.display = hit ? '' : 'none';
      if (hit) visibleCount += 1;
    });
    // Surface a "no matches" message instead of a silently empty scroller.
    // textContent (not innerHTML) keeps the user's raw query safe to echo.
    if (kioskEmpty) {
      kioskEmpty.hidden = visibleCount !== 0;
      if (kioskEmptyTerm) kioskEmptyTerm.textContent = search.value || '';
    }
  };
  if (search) search.addEventListener('input', applySearch);

  // ---------- Click to select ----------
  // Cards are clickable. Scroll the picked card to center so the ring lands
  // on it, then flash it the same way arrow-key / random picks do.
  const selectCardById = (id) => {
    if (!id) return;
    // Aspirant-style classless build: the kiosk is a read-only preview.
    // The user picks class parts on step 3 instead — no single class to
    // pin to state.classId, and the right-column gear pool / ability
    // primer would key off a null selection.
    if (DATA.mode === 'aspiring') return;
    setClassId(id);
    renderSelectedPanel();
    renderSummary();
    scrollToCard(id, true);
    positionRing();
    flashSelectedCard(id);
  };
  if (track) {
    track.addEventListener('click', (e) => {
      const card = e.target.closest('.wizard-kiosk-card');
      if (!card || card.style.display === 'none') return;
      if (DATA.mode === 'aspiring') return; // read-only kiosk in aspiring
      selectCardById(card.getAttribute('data-id'));
    });
  }

  // ---------- Arrow key navigation ----------
  // Left/Right step the centered card to the previous/next visible card;
  // Home/End jump to the first/last. The selection ring is anchored at the
  // kiosk's center, so scrolling a different card to center effectively
  // "moves" the ring onto it. Instant scroll (not smooth) so the
  // IntersectionObserver doesn't fire for every intermediate card on the
  // way to the target.
  //
  // hx-boost swaps the <body> on navigation while keeping the JS realm alive
  // (see character-common.js), so this module re-runs on every boosted page
  // change. `document` is NOT swapped, so registering a fresh keydown listener
  // each run would pile them up on `document` — a slow leak of handlers plus
  // stale closures over the detached DOM. Remove the previous run's handler
  // before registering this one.
  if (window.__wizardKeydownHandler) {
    document.removeEventListener('keydown', window.__wizardKeydownHandler);
  }
  const onKioskKeydown = (e) => {
    if (state.step !== 1) return;
    // Don't hijack arrow keys while typing in form fields (e.g., the search).
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    // Aspirant-style classless build: arrow keys browse the kiosk visually
    // but don't change the (null) selected class.
    if (DATA.mode === 'aspiring') return;

    const key = e.key;
    if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
    e.preventDefault();

    const visible = Array.from(track.querySelectorAll('.wizard-kiosk-card'))
      .filter((el) => el.style.display !== 'none');
    if (visible.length === 0) return;

    const currentId = state.classId;
    let currentIdx = -1;
    for (let i = 0; i < visible.length; i++) {
      if (visible[i].getAttribute('data-id') === currentId) { currentIdx = i; break; }
    }
    if (currentIdx === -1) currentIdx = 0;

    let targetIdx = currentIdx;
    if (key === 'ArrowLeft') targetIdx = currentIdx - 1;
    else if (key === 'ArrowRight') targetIdx = currentIdx + 1;
    else if (key === 'Home') targetIdx = 0;
    else if (key === 'End') targetIdx = visible.length - 1;

    // Clamp to bounds. (Randomize-on-exhausted is a follow-up.)
    if (targetIdx < 0) targetIdx = 0;
    if (targetIdx >= visible.length) targetIdx = visible.length - 1;
    if (targetIdx === currentIdx) return;

    const targetEl = visible[targetIdx];
    const targetId = targetEl.getAttribute('data-id');
    setClassId(targetId);
    renderSelectedPanel();
    renderSummary();
    scrollToCard(targetId, false);
    positionRing();
    flashSelectedCard(targetId);
  };
  window.__wizardKeydownHandler = onKioskKeydown;
  document.addEventListener('keydown', onKioskKeydown);

  // ---------- Step 2: Personality & Stats ----------

  // Stats that the selected class puts points into, in insertion order.
  const getClassSpreadStats = () => {
    const c = selectedClass();
    if (!c || !c.stat_spread) return [];
    return Object.keys(c.stat_spread);
  };

  // Budget = the economy's creation grant, and in advent the per-success
  // bonus on top of it.
  //
  // The "Successful" input is a declared count, not mission rows: creating a
  // character writes none, and every downstream reader prices a V1
  // character's earned Merx off the rows it really has -- the save
  // (validateEconomyLimits), the stored leftover (deriveCharacterTotals) and
  // the character's own page alike. Adding the count here would show a
  // budget none of them agree with, so the V1 economies spend the grant
  // alone. Advent enforces no budget anywhere, and its bonus is the
  // arrangement its 327 characters were built under, so it keeps it.
  const getMerxBudget = () => {
    const economy = economyForState();
    if (economy !== 'advent') return ECONOMY.grants[economy];
    let successful = parseInt(state.successfulMissions, 10) || 0;
    if (successful < 0) successful = 0;
    return ECONOMY.grants[economy] + (successful * DATA.merxPerMissionSuccess);
  };

  // Map a trait name back to the stat it belongs to (via personalityMap).
  const getStatForTrait = (trait) => {
    if (!trait) return null;
    for (const stat in DATA.personalityMap) {
      if (DATA.personalityMap[stat].indexOf(trait) !== -1) return stat;
    }
    return null;
  };

  // The Stat to submit for a Trait slot: the player's explicit pick (the
  // split UI's stat dropdown) wins over a vocabulary match, and a vocabulary
  // match is the only fallback when nothing was explicitly picked. A
  // submitted Stat must win over a coincidental 48-word hit — pg. 3 makes
  // Aspirant Traits "fully customizable" — so this is the opposite priority
  // from getPersonalityPoints below, which resolves the recognized word
  // first because that function decides bonus placement, not what to submit.
  const getTraitStat = (idx) => {
    const picked = state.traitStats && state.traitStats[idx];
    if (picked) return picked;
    return state.traits[idx] ? getStatForTrait(state.traits[idx]) : null;
  };

  // { stat: points } contributed by the class's stat_spread.
  const getClassPoints = () => {
    const c = selectedClass();
    const pts = {};
    if (c && c.stat_spread) {
      Object.keys(c.stat_spread).forEach((stat) => {
        pts[stat] = c.stat_spread[stat] || 0;
      });
    }
    return pts;
  };

  // The 3rd personality trait gives +1 to the stat it represents.
// Trait 3 grants +1 to its stat. The stat is resolved in priority order:
//   1. The stat the typed trait name maps to via personalityMap (so a user
//      who picks a stat via the dropdown but types a recognized trait name
//      still gets the mapped stat's bonus).
//   2. The stat the user explicitly picked in the split-UI dropdown (so a
//      user who typed a custom flavor still gets +1 to the stat they chose
//      — the dropdown isn't just for filtering the datalist).
//   3. None — if neither is available, no bonus is awarded (the user gets
//      the full 6+2*(level-1) points to distribute instead).
  const getPersonalityPoints = () => {
    const statForSlot = (idx) => {
      let stat = state.traits[idx] ? getStatForTrait(state.traits[idx]) : null;
      if (!stat && state.traitStats && state.traitStats[idx]) {
        stat = state.traitStats[idx];
      }
      return stat;
    };
    const pts = {};
    if (DATA.mode === 'aspiring') {
      // pg. 90: aspiring's four creation pluses are 3 pinned one-per-Trait to
      // that Trait's Stat, plus a 4th free. This is ruling 8 in the design
      // spec's decided reading -- not three pluses freely arranged across
      // the three Stats -- so every resolved Trait gets exactly +1 here,
      // never more, regardless of the other two.
      for (let idx = 0; idx < 3; idx++) {
        const stat = statForSlot(idx);
        if (stat) pts[stat] = (pts[stat] || 0) + 1;
      }
      return pts;
    }
    // Advent pg. 16 / Aspirant pg. 3: only the third Trait grants a Value
    // bonus (the first two are already covered by the class's stat spread).
    const stat3 = statForSlot(2);
    if (stat3) pts[stat3] = 1;
    return pts;
  };

  // pg. 3, restated pg. 6: a Stat's Cap is STAT_FIGURES.baseStatCap plus one
  // for each Personality Trait affiliated with it. Read off getTraitStat, the
  // Stat each slot SUBMITS, because statCapFor (util/stat-caps.js) grants the
  // +1 against the stored trait.stat and never a name lookup — granting it
  // here against getPersonalityPoints' priority order instead would offer a
  // box the server then refuses. Cap purchases are not part of creation, so
  // they are absent.
  // advent is flatly STAT_FIGURES.baseStatCap: the +1 per Trait is an
  // Aspirant rule. Branches on economyForState(), not DATA.mode, so it makes
  // the same branch statCapMap (util/stat-caps.js) makes off the resolved
  // economy (economyFor).
  const getStatCap = (stat) => {
    if (economyForState() === 'advent') return STAT_FIGURES.baseStatCap;
    for (let idx = 0; idx < 3; idx++) {
      if (getTraitStat(idx) === stat) return STAT_FIGURES.baseStatCap + 1;
    }
    return STAT_FIGURES.baseStatCap;
  };

  // What one Stat may be raised to right now. At level 1 the +++ creation
  // ceiling binds below every Cap, and it counts EVERY source — the class
  // spread and the Trait's own grant included (Advent pg. 16 step 4c, carried
  // by Aspirant pg. 3) — which is why the Trait's extra box only opens above
  // level 1. The server enforces the same split: creationCeilingBreaches at
  // level 1, capBreaches always (util/stat-caps.js).
  const getMaxAssignable = (stat) => {
    return state.level > 1 ? getStatCap(stat) : STAT_FIGURES.creationStatCap;
  };

  // One box per point of that Stat's Cap. Boxes above getMaxAssignable render
  // "locked" (dashed), which at level 1 is every box above the third.
  const getBoxesPerStat = (stat) => getStatCap(stat);

  // Keyed on the resolved economy, which is how util/stat-caps.js keys the
  // served allotment table -- the mode in the URL does not decide it.
  const getTotalPoints = () => {
    const base = STAT_FIGURES.creationPluses[economyForState()]
      || STAT_FIGURES.creationPluses.aspirant;
    return base + Math.max(0, (state.level - 1) * STAT_FIGURES.levelPlusesPerLevel);
  };

  const sumPoints = (pts) => {
    return Object.keys(pts).reduce((s, k) => s + (pts[k] || 0), 0);
  };

  const getUserPointsTotal = () => {
    return sumPoints(state.userStats || {});
  };

  // Cap state.userStats so:
  //  - no stat exceeds (max-assignable - class - personality) for that stat, and
  //  - the total user-assigned points don't exceed what the level allows.
  // If the total still exceeds after per-stat caps, trim from the stat with
  // the most points so the user sees the fewest boxes change.
  const capUserStats = () => {
    const classPts = getClassPoints();
    const persPts = getPersonalityPoints();
    DATA.statList.forEach((stat) => {
      let cap = getMaxAssignable(stat) - (classPts[stat] || 0) - (persPts[stat] || 0);
      if (cap < 0) cap = 0;
      if ((state.userStats[stat] || 0) > cap) {
        state.userStats[stat] = cap;
      }
    });
    const allowed = Math.max(0, getTotalPoints() - sumPoints(classPts) - sumPoints(persPts));
    while (getUserPointsTotal() > allowed) {
      let biggest = null, biggestVal = 0;
      DATA.statList.forEach((stat) => {
        const v = state.userStats[stat] || 0;
        if (v > biggestVal) { biggestVal = v; biggest = stat; }
      });
      if (!biggest) break;
      state.userStats[biggest]--;
    }
    // Prune zero entries.
    Object.keys(state.userStats).forEach((k) => {
      if (!state.userStats[k]) delete state.userStats[k];
    });
  };

  // Combined { stat: total } = class + personality + user.
  const getCombinedStats = () => {
    const out = {};
    const classPts = getClassPoints();
    const persPts = getPersonalityPoints();
    const all = DATA.statList.concat(Object.keys(classPts), Object.keys(persPts), Object.keys(state.userStats || {}));
    all.forEach((stat) => {
      out[stat] = (classPts[stat] || 0) + (persPts[stat] || 0) + (state.userStats[stat] || 0);
    });
    return out;
  };

  // Populate the 3 personality selects based on the class's spread.
  // Per spec: traits 1 and 2 must come from 2 *different* stats in the
  // class's stat_spread. The user picks any two of the spread's stats for
  // traits 1 and 2 (not just the first two in insertion order). Trait 3
  // comes from any of the 12 stats not used for 1 or 2. If the class's
  // spread has fewer than 2 stats, the constraint can't be met — show a
  // message and lock the selects so the user can go back and pick a class
  // that satisfies the rule. Aspiring characters are class-less, so all
  // three of their Traits may come from any stat.
  //
  // Aspirant and aspiring modes bypass the unified <select>s in favor of a
  // split control: a <select> for the stat, paired with a free-form text
  // input whose suggestions come from a <datalist> populated dynamically
  // when the stat changes. The trait input still accepts anything (no
  // validation against the datalist), so the user can type a custom
  // flavor name and the existing personalityMap lookup still gives the
  // trait3 bonus if the typed value happens to match.
  const isSplitMode = () => DATA.mode === 'aspirant' || DATA.mode === 'aspiring';

  const statOptionsFor = (idx) => {
    // Slots 1 & 2 (idx 0, 1) are limited to the class's stat spread, except
    // for aspiring characters, whose three Traits are all free (Aspirant
    // pg. 90). Slot 3 (idx 2) always accepts any of the 12 stats.
    if (idx === 2) return DATA.statList.slice();
    const spreadStats = DATA.mode === 'aspiring'
      ? DATA.statList.slice()
      : getClassSpreadStats();
    // Also exclude the stat the user picked for the previous slot, so
    // "two different stats" stays enforceable.
    const prevIdx = idx - 1;
    if (prevIdx < 0) return spreadStats;
    const prevStat = state.traitStats && state.traitStats[prevIdx];
    return spreadStats.filter((s) => s !== prevStat);
  };

  const fillDatalist = (datalist, stat) => {
    if (!datalist) return;
    datalist.innerHTML = '';
    if (!stat) return;
    const traits = (DATA.personalityMap && DATA.personalityMap[stat]) || [];
    traits.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t;
      datalist.appendChild(opt);
    });
  };

  const fillStatSelect = (idx, options, placeholder) => {
    const sel = [trait1StatSelect, trait2StatSelect, trait3StatSelect][idx];
    const datalist = [trait1Datalist, trait2Datalist, trait3Datalist][idx];
    const input = [trait1Custom, trait2Custom, trait3Custom][idx];
    if (!sel) return;
    sel.innerHTML = '';
    const placeholderOpt = document.createElement('option');
    placeholderOpt.value = '';
    placeholderOpt.textContent = placeholder;
    sel.appendChild(placeholderOpt);
    options.forEach((stat) => {
      const opt = document.createElement('option');
      opt.value = stat;
      opt.textContent = capitalize(stat);
      sel.appendChild(opt);
    });
    sel.disabled = options.length === 0;
    // Prefer the user's explicitly-picked stat; fall back to whatever
    // stat the saved trait maps to so resume restores both controls.
    let picked = state.traitStats && state.traitStats[idx];
    if (!picked && state.traits[idx]) picked = getStatForTrait(state.traits[idx]);
    if (picked && options.indexOf(picked) !== -1) sel.value = picked;
    fillDatalist(datalist, sel.value);
    if (input) {
      input.disabled = !sel.value;
      if (state.traits[idx] != null && input.value !== state.traits[idx]) {
        input.value = state.traits[idx];
      }
    }
  };

  const updateAspirantStatHints = () => {
    // For split mode the stat dropdown IS the source of truth, so the
    // legacy "(stat)" labels stay empty. For advent the existing logic
    // below sets them.
    if (isSplitMode()) {
      if (trait1StatLabel) trait1StatLabel.textContent = '';
      if (trait2StatLabel) trait2StatLabel.textContent = '';
      return;
    }
    const trait1Stat = state.traits[0] ? getStatForTrait(state.traits[0]) : null;
    const trait2Stat = state.traits[1] ? getStatForTrait(state.traits[1]) : null;
    const hintFor = (stat) => stat ? '(' + capitalize(stat) + ')' : '';
    if (trait1StatLabel) trait1StatLabel.textContent = hintFor(trait1Stat);
    if (trait2StatLabel) {
      if (trait2Stat && trait1Stat && trait2Stat === trait1Stat) {
        trait2StatLabel.textContent = '(' + capitalize(trait2Stat) + ' — same as trait 1)';
      } else {
        trait2StatLabel.textContent = hintFor(trait2Stat);
      }
    }
  };
  const populatePersonalitySelects = () => {
    if (isSplitMode()) {
      fillStatSelect(0, statOptionsFor(0), '— Stat —');
      fillStatSelect(1, statOptionsFor(1), '— Stat —');
      fillStatSelect(2, statOptionsFor(2), '— Stat —');
      updateAspirantStatHints();
      return;
    }
    const spreadStats = getClassSpreadStats();
    const canPickFirstTwo = spreadStats.length >= 2;

    const lockFirstTwo = (reason) => {
      [trait1Select, trait2Select].forEach((sel) => {
        if (!sel) return;
        sel.innerHTML = '';
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = reason;
        sel.appendChild(opt);
        sel.disabled = true;
      });
      if (trait1StatLabel) trait1StatLabel.textContent = '';
      if (trait2StatLabel) trait2StatLabel.textContent = '';
    };

    if (!canPickFirstTwo) {
      const msg = spreadStats.length === 0
        ? '— Class has no stat spread —'
        : '— Class has only 1 stat in its spread; pick a class with 2+ —';
      lockFirstTwo(msg);
      if (trait3Select) {
        trait3Select.innerHTML = '';
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '— Pick traits 1 & 2 first —';
        trait3Select.appendChild(opt);
        trait3Select.disabled = true;
      }
      return;
    }

    // Determine the stat each currently selected trait belongs to. We use
    // these to prune the other selects' options.
    const trait1Stat = state.traits[0] ? getStatForTrait(state.traits[0]) : null;
    const trait2Stat = state.traits[1] ? getStatForTrait(state.traits[1]) : null;

    if (trait1StatLabel) trait1StatLabel.textContent = '(any class stat)';
    if (trait2StatLabel) trait2StatLabel.textContent = '(a different class stat)';

    // Fill a select with every trait from the given stats, labeled by stat
    // so the user can see which stat each trait belongs to.
    const fillFromStats = (sel, stats, emptyMsg) => {
      sel.innerHTML = '';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = stats.length ? '— Pick a trait —' : (emptyMsg || '— No options —');
      sel.appendChild(placeholder);
      if (stats.length === 0) { sel.disabled = true; return; }
      stats.forEach((stat) => {
        if (!DATA.personalityMap[stat]) return;
        DATA.personalityMap[stat].forEach((trait) => {
          const opt = document.createElement('option');
          opt.value = trait;
          opt.textContent = capitalize(trait) + ' (' + capitalize(stat) + ')';
          sel.appendChild(opt);
        });
      });
      sel.disabled = false;
    };

    // Trait 1: any of the class's spread stats.
    fillFromStats(trait1Select, spreadStats.slice(), '— Class has no stat spread —');

    // Trait 2: any spread stat except the one trait 1 already uses.
    const trait2Stats = spreadStats.filter((s) => s !== trait1Stat);
    fillFromStats(trait2Select, trait2Stats,
      trait1Stat ? '— Trait 1 already covers every class stat —' : '— Pick trait 1 first —');

    // Trait 3: any of the 12 stats not used by traits 1 or 2.
    const excluded = {};
    if (trait1Stat) excluded[trait1Stat] = true;
    if (trait2Stat) excluded[trait2Stat] = true;
    const trait3Stats = DATA.statList.filter((s) => !excluded[s]);
    fillFromStats(trait3Select, trait3Stats, '— Pick traits 1 & 2 first —');

    // Restore saved selections, clearing any that are now invalid (e.g.,
    // trait 2 ended up pointing at the same stat as trait 1 after a
    // re-population).
    if (state.traits[0] && trait1Select) trait1Select.value = state.traits[0];
    if (state.traits[1] && trait2Select) {
      if (trait2Stat && trait2Stat === trait1Stat) {
        state.traits[1] = null;
        trait2Select.value = '';
      } else {
        trait2Select.value = state.traits[1];
      }
    }
    if (state.traits[2] && trait3Select) {
      const t3Stat = getStatForTrait(state.traits[2]);
      if (t3Stat && (t3Stat === trait1Stat || t3Stat === trait2Stat)) {
        state.traits[2] = null;
        trait3Select.value = '';
      } else {
        trait3Select.value = state.traits[2];
      }
    }
  };

  // Render the 12-stat grid: name, one box per point of that Stat's Cap,
  // labels. Boxes above what the level allows render "locked" (dashed) — every
  // box above the third at level 1, and none above it once a Trait's +1 is
  // reachable.
  const renderStatGrid = () => {
    if (!statGrid) return;
    const classPts = getClassPoints();
    const persPts = getPersonalityPoints();
    const userPts = state.userStats || {};

    if (typeof App !== 'undefined') App.destroyTooltips(statGrid);
    statGrid.innerHTML = DATA.statList.map((stat) => {
      const assignable = getMaxAssignable(stat);
      const boxesPerStat = getBoxesPerStat(stat);
      const cp = classPts[stat] || 0;
      const pp = persPts[stat] || 0;
      const up = userPts[stat] || 0;
      const total = cp + pp + up;
      let boxes = '';
      for (let i = 0; i < boxesPerStat; i++) {
        let cls, clickable = false, title = '';
        if (i < cp + pp) {
          cls = 'is-class';
          title = cp && i < cp ? 'Assigned by class' : 'Assigned by personality';
        } else if (i < total) {
          cls = 'is-user';
          title = 'You assigned this point (click to remove)';
          clickable = true;
        } else if (i < assignable) {
          cls = 'is-assignable';
          title = 'Click to assign a point';
          clickable = true;
        } else {
          cls = 'is-locked';
          title = 'Above the per-stat maximum at this level';
        }
        const clickAttr = clickable ? ' data-clickable="1"' : '';
        boxes += '<div class="wizard-stat-box ' + cls + '" data-stat="' + stat + '" data-slot="' + i + '" title="' + title + '"' + clickAttr + '></div>';
      }
      let labels = '';
      if (cp || pp || up) {
        const bits = [];
        if (cp) bits.push('<span class="tag is-small is-dark" title="Class-assigned">C:' + cp + '</span>');
        if (pp) bits.push('<span class="tag is-small is-info" title="Personality-assigned">P:+1</span>');
        if (up) bits.push('<span class="tag is-small is-grey" title="You assigned">U:' + up + '</span>');
        labels = '<div class="wizard-stat-labels">' + bits.join(' ') + '</div>';
      }
      return ''
        + '<div class="wizard-stat-row" data-stat="' + stat + '">'
        +   '<div class="wizard-stat-name" tabindex="0" data-tooltip-markdown="#stat-scaling-row-' + stat + '">' + capitalize(stat) + '</div>'
        +   '<div class="wizard-stat-boxes">' + boxes + '</div>'
        +   labels
        + '</div>';
    }).join('');
    if (typeof App !== 'undefined') App.initTooltips(statGrid);
  };

  // Update the points summary line and enable/disable the stat section.
  const updateStatsDisplay = () => {
    const allPicked = state.traits[0] && state.traits[1] && state.traits[2];
    if (allPicked) {
      if (statsBox) {
        statsBox.removeAttribute('aria-disabled');
        // The locked-prompt paragraph sits inside #statsBox; hide it once
        // the user has picked all three traits so the active stat grid takes
        // over the box.
        const prompt = statsBox.querySelector('.wizard-stats-prompt');
        if (prompt) prompt.hidden = true;
      }
      if (statGrid) statGrid.hidden = false;
      if (statPointsLine) statPointsLine.hidden = false;
      const total = getTotalPoints();
      const assigned = sumPoints(getClassPoints()) + sumPoints(getPersonalityPoints()) + getUserPointsTotal();
      const remaining = Math.max(0, total - assigned);
      if (statPointsTotal) statPointsTotal.textContent = total;
      if (statPointsAssigned) statPointsAssigned.textContent = assigned;
      if (statPointsRemaining) statPointsRemaining.textContent = remaining;
      if (step2Next) step2Next.disabled = remaining > 0;
    } else {
      if (statsBox) {
        statsBox.setAttribute('aria-disabled', 'true');
        const prompt = statsBox.querySelector('.wizard-stats-prompt');
        if (prompt) prompt.hidden = false;
      }
      if (statGrid) statGrid.hidden = true;
      if (statPointsLine) statPointsLine.hidden = true;
      if (step2Next) step2Next.disabled = true;
    }
  };

  // Resolve what a click or hover on `slot` (0-based DOM index) should make
  // this stat's TOTAL. Shared by the click handler and the hover preview so
  // the preview cannot promise something the click won't deliver.
  //
  // This function only GATHERS state. The arithmetic -- the 0-based to
  // 1-based slot conversion, the class+personality floor, and the
  // cap-vs-budget ceiling -- lives in StatBlocks.resolveWizardTarget, which
  // has unit tests; this module has none and cannot be mounted under jsdom.
  // Rebuilding those arguments here would put the one place an off-by-one
  // can live back on the untested side of the line.
  const resolveWizardTotal = (stat, slot) => {
    const classPts = getClassPoints();
    const persPts = getPersonalityPoints();
    const remaining = Math.max(0, getTotalPoints()
      - sumPoints(classPts) - sumPoints(persPts) - getUserPointsTotal());
    return window.StatBlocks.resolveWizardTarget({
      slot: slot,
      cp: classPts[stat] || 0,
      pp: persPts[stat] || 0,
      up: state.userStats[stat] || 0,
      remaining: remaining,
      cap: getMaxAssignable(stat)
    });
  };

  // Click handler for stat boxes. Star-rating semantics, matching the
  // statBlocks component every other surface uses: clicking the Nth block
  // sets the stat to N, except that clicking the block you are already on
  // steps down by one.
  const onStatBoxClick = (e) => {
    const box = e.target.closest('.wizard-stat-box');
    if (!box || !box.hasAttribute('data-clickable')) return;
    const stat = box.getAttribute('data-stat');
    const slot = parseInt(box.getAttribute('data-slot'), 10);
    const classPts = getClassPoints();
    const persPts = getPersonalityPoints();
    const cp = classPts[stat] || 0;
    const pp = persPts[stat] || 0;

    const userTarget = Math.max(0, resolveWizardTotal(stat, slot) - cp - pp);
    if (userTarget === (state.userStats[stat] || 0)) return;

    if (userTarget <= 0) delete state.userStats[stat];
    else state.userStats[stat] = userTarget;

    renderStatGrid();
    updateStatsDisplay();
    renderSummary();
  };

  // Hover preview. Shows the total a click would produce -- in both
  // directions, so hovering below the current value previews the drop
  // rather than pretending nothing would change.
  const clearStatPreview = () => {
    if (!statGrid) return;
    Array.prototype.forEach.call(
      statGrid.querySelectorAll('.is-preview, .is-preview-off'),
      (el) => el.classList.remove('is-preview', 'is-preview-off')
    );
  };

  const onStatBoxHover = (e) => {
    const box = e.target.closest && e.target.closest('.wizard-stat-box');
    clearStatPreview();
    if (!box || !box.hasAttribute('data-clickable')) return;
    const stat = box.getAttribute('data-stat');
    const slot = parseInt(box.getAttribute('data-slot'), 10);
    const row = box.closest('.wizard-stat-row');
    if (!row) return;
    const classPts = getClassPoints();
    const persPts = getPersonalityPoints();
    const floor = (classPts[stat] || 0) + (persPts[stat] || 0);
    const total = resolveWizardTotal(stat, slot);

    Array.prototype.forEach.call(row.querySelectorAll('.wizard-stat-box'), (b, i) => {
      if (i < floor) return;                          // class/personality: never previewed
      if (i < total) b.classList.add('is-preview');    // would be filled
      else if (b.classList.contains('is-user')) b.classList.add('is-preview-off'); // would be given back
    });
  };

  const onTraitChange = (idx) => {
    return () => {
      // Aspirant/aspiring (split UI) read from the free-form text input;
      // advent reads from the unified <select>.
      if (isSplitMode()) {
        const inp = [trait1Custom, trait2Custom, trait3Custom][idx];
        state.traits[idx] = (inp && inp.value.trim()) || null;
      } else {
        const sel = [trait1Select, trait2Select, trait3Select][idx];
        state.traits[idx] = (sel && sel.value) || null;
      }
      // Re-populate so the other selects' option pools stay in sync with
      // the new pick (e.g., trait 2 drops traits from the stat trait 1
      // just claimed; trait 3 drops both). Repopulating also re-runs the
      // validity check that clears a saved pick that no longer satisfies
      // the "two different stats" rule.
      populatePersonalitySelects();
      capUserStats();
      renderStatGrid();
      updateStatsDisplay();
      renderSummary();
    };
  };

  // Stat-picker change handler for the split UI. Updates the datalist and
  // clears the trait input if the user had a typed value that doesn't
  // belong to the new stat (we don't want a stale trait to survive a stat
  // change silently).
  const onStatChange = (idx) => {
    return () => {
      const sel = [trait1StatSelect, trait2StatSelect, trait3StatSelect][idx];
      const datalist = [trait1Datalist, trait2Datalist, trait3Datalist][idx];
      const input = [trait1Custom, trait2Custom, trait3Custom][idx];
      if (!sel) return;
      const stat = sel.value;
      if (!Array.isArray(state.traitStats)) state.traitStats = [null, null, null];
      state.traitStats[idx] = stat || null;
      fillDatalist(datalist, stat);
      if (input) {
        input.disabled = !stat;
        // If the existing trait doesn't match any option in the new stat's
        // datalist, clear it. Free-form flavors are still allowed — the user
        // can re-type one in the freshly-enabled input.
        if (stat && input.value) {
          const opts = Array.from((datalist || { options: [] }).options).map((o) => o.value);
          if (opts.length > 0 && opts.indexOf(input.value) === -1) {
            // Keep the typed value if the user explicitly picked a stat but
            // typed a custom flavor — they may want to keep it. Only clear if
            // it used to belong to a previous stat.
            const oldStat = state.traits[idx] ? getStatForTrait(state.traits[idx]) : null;
            if (oldStat && oldStat !== stat) {
              input.value = '';
              state.traits[idx] = null;
            }
          }
        } else if (!stat) {
          input.value = '';
          state.traits[idx] = null;
        }
      }
      // Re-populate so dependent slots (slot 2's option pool, slot 3's)
      // re-prune the just-changed stat.
      populatePersonalitySelects();
      capUserStats();
      renderStatGrid();
      updateStatsDisplay();
      renderSummary();
    };
  };

  const onLevelChange = () => {
    let v = parseInt(levelInput.value, 10);
    if (isNaN(v) || v < 1) v = 1;
    if (v > STAT_FIGURES.LEVEL_CEILING) v = STAT_FIGURES.LEVEL_CEILING;
    if (levelInput.value !== String(v)) levelInput.value = String(v);
    state.level = v;
    capUserStats();
    renderStatGrid();
    updateStatsDisplay();
    renderSummary();
  };

  // Refresh step 2 (called when entering the step, and on init).
  // If the class changed since the last time step 2 was shown, clear the
  // personality and user-stat picks — they're keyed off the old class's
  // spread. The first time step 2 is shown (e.g., resuming a stored draft)
  // we trust the saved state and skip the reset.
  let _step2Visited = false;
  let _step2LastClassId = null;
  const refreshStep2 = () => {
    if (_step2Visited && state.classId !== _step2LastClassId) {
      state.traits = [null, null, null];
      state.userStats = {};
    }
    _step2Visited = true;
    _step2LastClassId = state.classId;
    populatePersonalitySelects();
    capUserStats();
    renderStatGrid();
    updateStatsDisplay();
    if (levelInput) levelInput.value = String(state.level || 1);
    // Keep state.stats in sync with the live picks so a page reload mid-step
    // resumes with the right totals (state.stats only gets persisted on
    // saveAndGoNext otherwise).
    state.stats = getCombinedStats();
  };

  // Wire up step 2 listeners.
  if (trait1Select) trait1Select.addEventListener('change', onTraitChange(0));
  if (trait2Select) trait2Select.addEventListener('change', onTraitChange(1));
  if (trait3Select) trait3Select.addEventListener('change', onTraitChange(2));
  // Aspirant/aspiring (split UI): free-form text inputs fire 'input' on
  // every keystroke, and the stat <select>s fire 'change' to filter the
  // datalist.
  if (trait1Custom) trait1Custom.addEventListener('input', onTraitChange(0));
  if (trait2Custom) trait2Custom.addEventListener('input', onTraitChange(1));
  if (trait3Custom) trait3Custom.addEventListener('input', onTraitChange(2));
  if (trait1StatSelect) trait1StatSelect.addEventListener('change', onStatChange(0));
  if (trait2StatSelect) trait2StatSelect.addEventListener('change', onStatChange(1));
  if (trait3StatSelect) trait3StatSelect.addEventListener('change', onStatChange(2));
  if (levelInput) levelInput.addEventListener('input', onLevelChange);
  if (statGrid) {
    statGrid.addEventListener('click', onStatBoxClick);
    // mouseover, not mouseenter: this is delegated to the grid and has to
    // fire as the pointer crosses between individual boxes, which mouseenter
    // on the container does not do. mouseleave on the container is still the
    // right clear signal -- it fires once, when the pointer leaves the grid.
    statGrid.addEventListener('mouseover', onStatBoxHover);
    statGrid.addEventListener('mouseleave', clearStatPreview);
  }
  // "Of which successful" input in the summary aside. Capped at the total
  // mission count for the current level (handled in renderSummaryMeta).
  if (summarySuccessfulInput) {
    summarySuccessfulInput.addEventListener('input', () => {
      state.successfulMissions = parseInt(summarySuccessfulInput.value, 10) || 0;
      renderSummaryMeta();
      // The advent budget moves with successfulMissions (getMerxBudget), so
      // re-render the gear step to keep the budget badge and the shop's
      // affordability gating in step with it. Safe to call when not on step
      // 4, and in an economy the count does not move (it just rewrites the
      // same DOM).
      if (typeof renderGearStep === 'function') renderGearStep();
    });
  }

  // ---------- Step 3: Ability Primer ----------
  // Renders the selected class's abilities as read-only cards. The list shown
  // depends on the wizard mode:
  //   - 'advent'    -> class.abilities_html (the printed Core roster)
  //   - 'aspirant'  -> class.abilities_html (the printed Core roster) — the
  //                    aspirant's single free-form perk attaches to one of
  //                    these, so the + buttons live on the Core cards: every
  //                    class prints a Core roster, but not every class has a
  //                    populated Advanced roster to attach to instead.
  //   - 'aspiring'  -> the class-build's three picks (pg. 90 steps 3a/4b), as
  //                    a purchase surface: each pick gets a Buy or Drop
  //                    button, disabled when unaffordable. pg. 90 step 3b
  //                    says the picks need not be acquired "immediately (or
  //                    at all)", so the grant is deliberately short of what
  //                    buying all three costs.
  const renderAbilityPrimer = () => {
    if (!abilityPrimerList) return;
    if (DATA.mode === 'aspiring') {
      const build = state.classBuild || {};
      const combos = [];
      (build.coreAbilities || []).forEach((s) => {
        if (s && s.classId && s.abilityName) {
          combos.push({ slot: s, cost: PERKS.prices.ability.own.core, type: 'core' });
        }
      });
      if (build.advancedAbility && build.advancedAbility.classId && build.advancedAbility.abilityName) {
        combos.push({ slot: build.advancedAbility, cost: PERKS.prices.ability.own.advanced, type: 'advanced' });
      }
      if (combos.length === 0) {
        abilityPrimerList.innerHTML = '<p class="has-text-grey">No abilities picked yet — go back to step 1 to choose your class&#39;s core and advanced abilities.</p>';
        return;
      }
      const perkHtml = (c, a) => {
        const htmlLog = c && c.abilityType === 'core' ? 'abilities_html' : 'advanced_abilities_html';
        const list = c && Array.isArray(c[htmlLog]) ? c[htmlLog] : [];
        const hit = list.find((x) => x.name === a.abilityName);
        return (hit && hit.description_html)
          || (a.abilityDescription ? '<p>' + esc(a.abilityDescription) + '</p>' : '<p class="has-text-grey">No description.</p>');
      };
      abilityPrimerList.innerHTML = combos.map((c) => {
        const cls = builderClassMap[c.slot.classId] || {};
        const pick = { classId: c.slot.classId, abilityName: c.slot.abilityName, type: c.type };
        const owned = (state.acquiredAbilities || []).some((a) => samePick(a, pick));
        const affordable = owned || canAcquire(state, pick);
        const actionBtn = owned
          ? ''
            + '<button type="button" class="button is-small is-light wizard-pick-drop"'
            +         ' data-pick-class="' + esc(c.slot.classId) + '" data-pick-name="' + esc(c.slot.abilityName) + '">'
            +   'Drop'
            + '</button>'
          : ''
            + '<button type="button" class="button is-small is-link wizard-pick-buy"'
            +         (affordable ? '' : ' disabled')
            +         ' data-pick-class="' + esc(c.slot.classId) + '" data-pick-name="' + esc(c.slot.abilityName) + '"'
            +         ' data-pick-type="' + c.type + '">'
            +   'Buy'
            + '</button>';
        return ''
          + '<div class="card mb-3">'
          +   '<div class="card-content">'
          +     '<div class="content">'
          +       '<div class="is-flex is-justify-content-space-between is-align-items-flex-start mb-2">'
          +         '<div>'
          +           '<h4 class="title is-5 mb-0">' + esc(c.slot.abilityName) + '</h4>'
          +           ' <span class="tag is-light ml-1">' + esc(cls.name || c.slot.className || '') + '</span>'
          +           (c.type === 'advanced' ? ' <span class="tag is-info is-light ml-1">advanced</span>' : '')
          +         '</div>'
          +         '<div class="is-flex is-align-items-center">'
          +           '<span class="tag is-warning is-light mr-2">' + c.cost + ' Perk' + (c.cost === PERKS.prices.ability.own.core ? '' : 's') + '</span>'
          +           actionBtn
          +         '</div>'
          +       '</div>'
          +       perkHtml(cls, c.slot)
          +     '</div>'
          +   '</div>'
          + '</div>';
      }).join('')
      + '<div class="box mt-4 has-background-light">'
      +   '<p class="mb-0"><strong>Perks spent ' + perksSpent(state) + ' / ' + perksGrant(state) + '</strong></p>'
      +   '<p class="help mb-0 mt-1">Buying is optional here — a pick may be acquired later instead.</p>'
      + '</div>';
      return;
    }
    const c = selectedClass();
    const list = c && Array.isArray(c.abilities_html) ? c.abilities_html : [];
    const showPerkButton = DATA.mode === 'aspirant';
    if (list.length === 0) {
      abilityPrimerList.innerHTML = '<p class="has-text-grey">No abilities to show for this class.</p>';
      return;
    }
    // Aspirant mode: the perk lives INSIDE the assigned ability's cartouche
    // as an inline textarea, not as a separate box below the cards. State:
    //   - unassigned (state.perkAbilityName === null): every card shows a
    //     "+ Add Perk" button. Click one to assign.
    //   - assigned (state.perkAbilityName === a.name): the chosen card
    //     renders the editor textarea + a "Remove perk" button. The other
    //     cards render no perk UI — there's only one perk to spend.
    // The "type in step 5 first, never click + on step 3" flow still works:
    // a perk with text but no assignment looks the same as an empty perk
    // (every card shows +), so the user picks where to put it on step 3.
    const assignedAbility = state.perkAbilityName || null;
    abilityPrimerList.innerHTML = list.map((a) => {
      let perkArea = '';
      if (showPerkButton) {
        if (assignedAbility === a.name) {
          // Inline editor for the assigned card. data-wizard-perk-editor is
          // the selector the delegated input listener binds to; the value
          // is initialised from state.perk so navigating away and back
          // restores whatever the user typed.
          perkArea = ''
            + '<div class="mt-3 wizard-perk-inline">'
            +   '<label class="label is-small">Perk</label>'
            +   '<input type="text" class="input is-small mb-2" maxlength="' + PERKS.perkNameMaxLength + '"'
            +          ' data-wizard-perk-name'
            +          ' placeholder="Perk name (optional)"'
            +          ' value="' + esc(state.perkName || '') + '">'
            +   '<textarea class="textarea is-small" rows="3" maxlength="500"'
            +             ' data-wizard-perk-editor'
            +             ' placeholder="One small advantage — a contact, a habit, an heirloom. Up to 500 characters.">'
            +     esc(state.perk || '')
            +   '</textarea>'
            +   '<div class="mt-2 is-flex is-justify-content-space-between is-align-items-center">'
            +     '<p class="help is-size-7 mb-0">Stored on this ability.</p>'
            +     '<button type="button" class="button is-small is-light wizard-perk-remove">Remove perk</button>'
            +   '</div>'
            + '</div>';
        } else if (!assignedAbility) {
          perkArea = ''
            + '<div class="mt-3">'
            +   '<button type="button" class="button is-small is-link is-light wizard-perk-btn"'
            +           ' data-ability-name="' + esc(a.name) + '">'
            +     '<span class="icon"><span class="fas fa-plus"></span></span>'
            +     '<span>Add Perk</span>'
            +   '</button>'
            + '</div>';
        }
      }
      return ''
        + '<div class="card mb-3">'
        +   '<div class="card-content">'
        +     '<div class="content">'
        +       '<h4 class="title is-5 mb-2">' + esc(a.name) + '</h4>'
        +       (a.description_html || '<p class="has-text-grey">No description.</p>')
        +       perkArea
        +     '</div>'
        +   '</div>'
        + '</div>';
    }).join('') + (DATA.mode === 'aspirant' ? renderAbilityShop(state) : '');
  };

  // ---------- Step 1 (aspiring): Class Builder ----------
  // Aspirant-style class-building harness. Six slots the user fills by
  // picking an origin class (dropdown of unlocked classes) and then an item
  // or ability within that class. Selection-only: this page just defines
  // WHAT the aspiring class owns. The budget is spent later — the picked
  // items are sold on step 4's gear page at the own-class Signature price
  // (ECONOMY.prices.signature.own), and the picked abilities are priced in
  // Perks on step 3 (PERKS.prices.ability.own.core / .advanced).
  //   - Class Gear slot (3x) -> step 4 shop item (own-class Signature price).
  //   - Core Ability slot (2x): PERKS.prices.ability.own.core each.
  //   - Advanced Ability slot (1x): PERKS.prices.ability.own.advanced.
  // The three picks are the aspiring character's Class (pg. 90 steps 3a/4b);
  // the grant it starts with is PERKS.grants.aspiring, which is less than
  // what buying all three would cost -- acquiring a pick is a separate,
  // optional spend (step 3b: "though you do not need to acquire them
  // immediately (or at all)"). Validation: every slot filled, classes unique
  // within the items list, the two Core Abilities from different classes (the
  // Advanced pick may repeat either -- pg. 90 step 4a).
  const builderList = document.getElementById('builderStep');

  // Cheap accessor: does this class have any items/abilities to offer?
  // Filters out classes with no class_gear / abilities / advanced_abilities.
  const buildableClasses = () => {
    if (!Array.isArray(DATA.classes)) return [];
    return DATA.classes.filter((c) => {
      if (!c || !c.id) return false;
      const hasItems = Array.isArray(c.class_gear) && c.class_gear.length > 0;
      const hasCore = Array.isArray(c.abilities) && c.abilities.length > 0;
      const hasAdvanced = Array.isArray(c.advanced_abilities) && c.advanced_abilities.length > 0;
      return hasItems || hasCore || hasAdvanced;
    });
  };

  // Compute the per-slot lookup maps once per render — cheap and avoids
  // re-iterating DATA.classes for every dropdown change.
  const builderClassMap = (() => {
    const map = {};
    if (Array.isArray(DATA.classes)) {
      DATA.classes.forEach((c) => { if (c && c.id) map[c.id] = c; });
    }
    return map;
  })();

  // Returns the items (class_gear) for a class, [] if none.
  const itemsForClass = (classId) => {
    if (!classId) return [];
    const c = builderClassMap[classId];
    return (c && Array.isArray(c.class_gear)) ? c.class_gear : [];
  };
  const coreForClass = (classId) => {
    if (!classId) return [];
    const c = builderClassMap[classId];
    return (c && Array.isArray(c.abilities)) ? c.abilities : [];
  };
  const advancedForClass = (classId) => {
    if (!classId) return [];
    const c = builderClassMap[classId];
    return (c && Array.isArray(c.advanced_abilities)) ? c.advanced_abilities : [];
  };

  // Set a classBuild slot. `opt` carries everything the card needs to
  // render without a follow-up lookup: classId, className, the item/ability
  // name, the description, and (for abilities) the type. `setBuildSlot`
  // also accepts the legacy 3-arg form (kind, idx, classId, name) for the
  // old cartouche/portable-picker change handlers — it just looks the rest
  // up from the wizard's class map / option pool.
  const setBuildSlot = (kind, idx, classId, name, extras) => {
    const build = state.classBuild || {};
    const classMeta = (extras && extras.className) || (builderClassMap[classId] || {}).name || '';
    if (kind === 'classGear') {
      build.classGear[idx] = {
        classId: classId || null,
        className: classMeta,
        itemName: name || null,
        itemDescription: (extras && extras.description) || ''
      };
    } else if (kind === 'coreAbilities') {
      build.coreAbilities[idx] = {
        classId: classId || null,
        className: classMeta,
        abilityName: name || null,
        abilityDescription: (extras && extras.description) || '',
        abilityType: (extras && extras.type) || 'core'
      };
    } else if (kind === 'advancedAbility') {
      build.advancedAbility = {
        classId: classId || null,
        className: classMeta,
        abilityName: name || null,
        abilityDescription: (extras && extras.description) || '',
        abilityType: (extras && extras.type) || 'advanced'
      };
    }
    state.classBuild = build;
  };

  // Add a pick to the first empty slot of the right kind. Returns true if
  // the pick was placed, false if there was no room. For abilities, the
  // kind is 'core' or 'advanced' and matches the option.type.
  const addPick = (section, opt) => {
    if (!opt || !opt.classId || !opt.name) return false;
    const build = state.classBuild || {};
    if (section === 'gear') {
      if (!Array.isArray(build.classGear)) build.classGear = [{}, {}, {}];
      const idx = build.classGear.findIndex((s) => !s || !s.classId || !s.itemName);
      if (idx < 0) return false;
      setBuildSlot('classGear', idx, opt.classId, opt.name, {
        className: opt.className,
        description: opt.description
      });
      return true;
    }
    if (section === 'abilities') {
      const isAdv = opt.type === 'advanced';
      if (isAdv) {
        if (build.advancedAbility && build.advancedAbility.classId && build.advancedAbility.abilityName) return false;
        setBuildSlot('advancedAbility', 0, opt.classId, opt.name, {
          className: opt.className,
          description: opt.description,
          type: 'advanced'
        });
        return true;
      }
      // core
      if (!Array.isArray(build.coreAbilities)) build.coreAbilities = [{}, {}];
      const idx = build.coreAbilities.findIndex((s) => !s || !s.classId || !s.abilityName);
      if (idx < 0) return false;
      setBuildSlot('coreAbilities', idx, opt.classId, opt.name, {
        className: opt.className,
        description: opt.description,
        type: 'core'
      });
      return true;
    }
    return false;
  };

  // Remove a pick by section + index. After removal, all subsequent
  // slots in the same list keep their indices (no compaction) so the
  // cards stay bound to the same DOM node across re-renders.
  const removePick = (section, idx) => {
    const build = state.classBuild || {};
    if (section === 'gear') {
      if (Array.isArray(build.classGear) && idx >= 0 && idx < build.classGear.length) {
        build.classGear[idx] = { classId: null, className: '', itemName: null, itemDescription: '' };
        state.classBuild = build;
      }
    } else if (section === 'abilities') {
      // Abilities: index 0 maps to the advanced slot, indices 1+ to cores.
      if (idx === 0) {
        if (build.advancedAbility) {
          build.advancedAbility = { classId: null, className: '', abilityName: null, abilityDescription: '', abilityType: 'advanced' };
          state.classBuild = build;
        }
      } else {
        const coreIdx = idx - 1;
        if (Array.isArray(build.coreAbilities) && coreIdx >= 0 && coreIdx < build.coreAbilities.length) {
          build.coreAbilities[coreIdx] = { classId: null, className: '', abilityName: null, abilityDescription: '', abilityType: 'core' };
          state.classBuild = build;
        }
      }
    }
  };

  // Find the rendered index (0..N-1) of a pick matching (classId, name)
  // within a section. Used so dismiss can target the right card.
  const findPickIndex = (section, classId, name) => {
    const build = state.classBuild || {};
    if (section === 'gear') {
      return (build.classGear || []).findIndex((s) => s && s.classId === classId && s.itemName === name);
    }
    if (section === 'abilities') {
      const a = build.advancedAbility;
      if (a && a.classId === classId && a.abilityName === name) return 0;
      const coreIdx = (build.coreAbilities || []).findIndex((s) => s && s.classId === classId && s.abilityName === name);
      return coreIdx < 0 ? -1 : coreIdx + 1;
    }
    return -1;
  };

  // pg. 90 step 3b: the picks are the character's Class, and it pays for them
  // "though you do not need to acquire them immediately (or at all)". So
  // PERKS.grants.aspiring deliberately falls short of the two Core picks'
  // PERKS.prices.ability.own.core plus the Advanced pick's
  // PERKS.prices.ability.own.advanced summed together, and a player choosing
  // two of the three is the expected outcome, not an under-spend to warn
  // about.
  //
  // `crossClass` picks the tier (pg. 7: Cross-Classing costs more than
  // buying from your own roster); an aspiring pick carries no `crossClass`
  // field at all, which falls to the `own` tier exactly as it always has.
  const priceOfPick = (pick) => {
    const tier = pick && pick.crossClass ? 'cross' : 'own';
    const rank = pick && pick.type === 'advanced' ? 'advanced' : 'core';
    return PERKS.prices.ability[tier][rank];
  };

  const samePick = (a, b) => !!(a && b && a.classId === b.classId && a.abilityName === b.abilityName);

  // The Abilities this state will submit as ordinary rows: the selected
  // class's printed Core roster plus everything acquired here. Aspiring has no
  // selected class -- its roster IS its acquired picks (buildSubmitPayload's
  // aspiring branch sends `abilities: acquiredRows`), so the printed half is
  // empty there. Counted from the roster rather than from
  // PERKS.freeCoreAbilities, because nothing limits how many Core Abilities a
  // class prints (util/class-abilities.js#normalizeAbilities applies no count
  // limit) and the server prices and caps what is actually submitted.
  const printedCoreRoster = (s) => {
    if (economyOf(s) === 'aspiring') return [];
    const cls = (s && s.classId) ? classesById[s.classId] : null;
    const printed = cls && Array.isArray(cls.abilities) ? cls.abilities : [];
    return printed.filter((a) => a && a.name);
  };

  // Step 3's Perk, once attached to one of the class's Abilities, ships as an
  // Ability Perk row (buildSubmitPayload), and util/perk-economy.js#perkSpend
  // charges ABILITY_PERK_COST for it -- so one condition decides both.
  const attachesAbilityPerk = (s) => DATA.mode === 'aspirant'
    && !!(s && s.perkAbilityName) && !!((s && s.perk) || '').trim();

  // util/perk-economy.js#unlockSpend over what buildSubmitPayload sends: the
  // printed Core roster, then every acquired pick. The first
  // PERKS.freeCoreAbilities own-class Core rows are free, wherever they come
  // from.
  const unlockSpend = (s) => {
    const free = (PERKS.freeCoreAbilities && PERKS.freeCoreAbilities[economyOf(s)]) || 0;
    const rows = printedCoreRoster(s).map(() => ({ type: 'core', crossClass: false }))
      .concat(s.acquiredAbilities || []);
    let waived = 0;
    return rows.reduce((total, row) => {
      if (!row.crossClass && row.type !== 'advanced' && waived < free) {
        waived += 1;
        return total;
      }
      return total + priceOfPick(row);
    }, 0);
  };

  const perksSpent = (s) => unlockSpend(s) + (attachesAbilityPerk(s) ? PERKS.abilityPerkCost : 0);

  // grant + perLevel * (level - 1), the same shape util/perk-economy.js's
  // perkAllotment uses server-side, so a character created above level 1
  // starts this surface with the Perks it would already have earned. At
  // level 1 this is exactly the base grant, so nothing changes for the
  // aspiring primer above, which has only ever been rendered at level 1.
  const perksGrant = (s) => {
    const base = PERKS.grants[economyOf(s)] || 0;
    const level = Math.max(1, (s && s.level) || 1);
    return base + PERKS.perksPerLevel * (level - 1);
  };

  const perksRemaining = (s) => Math.max(0, perksGrant(s) - perksSpent(s));

  // pg. 7's cap counts a character's whole Ability roster, not just what was
  // bought, and util/perk-economy.js#buildBreaches's ABILITY_CAP_RULE counts
  // the submitted array's length with no waiver of its own. So this counts
  // exactly what buildSubmitPayload will carry -- the printed Core roster plus
  // the acquired rows -- and refuses only what the server would refuse.
  const abilitiesUsed = (s) => printedCoreRoster(s).length + (s.acquiredAbilities || []).length;

  // services/character/input.js refuses a save that holds one Ability name
  // twice, whatever the class.
  const holdsAbilityName = (s, name) => {
    const key = nameKey(name);
    return printedCoreRoster(s).some((a) => nameKey(a.name) === key)
      || (s.acquiredAbilities || []).some((a) => nameKey(a.abilityName) === key);
  };

  const canAcquire = (s, pick) => {
    if (holdsAbilityName(s, pick.abilityName)) return false;
    const cap = PERKS.abilityCap[economyOf(s)];
    if (cap != null && abilitiesUsed(s) + 1 > cap) return false;
    return perksSpent(Object.assign({}, s, { acquiredAbilities: (s.acquiredAbilities || []).concat([pick]) })) <= perksGrant(s);
  };

  const acquireAbility = (s, pick) => {
    if (!canAcquire(s, pick)) return false;
    s.acquiredAbilities = (s.acquiredAbilities || []).concat([pick]);
    return true;
  };

  const dropAbility = (s, pick) => {
    s.acquiredAbilities = (s.acquiredAbilities || []).filter((a) => !samePick(a, pick));
  };

  // ---------- Step 3 (aspirant): Ability Shop ----------
  // pg. 7's unlock path: an Advanced Ability from the character's own Class,
  // or any Core or Advanced Ability Cross-Classed from another. Advent has no
  // such path (pg. 3 lists it among Aspirant's additions) and aspiring buys
  // its Class's own three picks through the primer above instead of shopping
  // a roster, so this only ever has anything to sell in the aspirant economy
  // -- economyOf(s) gates both siblings out to an empty roster and an empty
  // render below.
  //
  // The selected class sells its own Advanced Abilities; every other class
  // sells from shopClassesFor. A class inside the selected class's own-class
  // set (its Advent origin, for an Aspirant version) prices as own class, so
  // its Core rows are own Core and may fall inside the free allowance.
  const abilityShopEntries = (s) => {
    const own = s && s.classId ? classesById[s.classId] : null;
    const ownIds = ownClassIdsOf(s && s.classId);
    const isOwnClass = (id) => !!own && (id === own.id || ownIds.indexOf(id) !== -1);
    const entries = [];
    const push = (cls, a, type) => {
      if (!a || !a.name) return;
      const htmlRows = type === 'advanced' ? cls.advanced_abilities_html : cls.abilities_html;
      const html = (htmlRows || []).find(row => row.name === a.name);
      entries.push({ classId: cls.id, className: cls.name || '', abilityName: a.name, description_html: a.description_html || (html && html.description_html) || '', type: type, crossClass: !isOwnClass(cls.id) });
    };
    if (own) (own.advanced_abilities || []).forEach((a) => push(own, a, 'advanced'));
    shopClassesFor(s).forEach((cls) => {
      (cls.abilities || []).forEach((a) => push(cls, a, 'core'));
      (cls.advanced_abilities || []).forEach((a) => push(cls, a, 'advanced'));
    });
    return entries;
  };

  // pg. 3: an aspirant character's starting grant (PERKS.grants.aspirant)
  // falls short of even the cheapest unlock, so no aspirant character can
  // buy anything the moment it is created. Showing an empty-looking shop
  // would read as broken, so this always renders the roster, the balance
  // and a line explaining the accrual rather than hiding the roster until
  // something is affordable.
  const renderAbilityShop = (s) => {
    if (economyOf(s) !== 'aspirant') return '';
    const grant = perksGrant(s);
    const spent = perksSpent(s);
    const remaining = Math.max(0, grant - spent);
    const entries = abilityShopEntries(s);
    const filterId = s.abilityClassFilter || s.classId;
    const classOptions = new Map(entries.map((entry) => [entry.classId, entry.className]));
    const filter = '<div class="field"><label class="label" for="abilityClassFilter">Browse abilities by class</label>'
      + '<div class="control"><div class="select"><select id="abilityClassFilter">'
      + '<option value="' + esc(s.classId) + '"' + (filterId === s.classId ? ' selected' : '') + '>Current class — Advanced Abilities</option>'
      + Array.from(classOptions).filter(([id]) => id !== s.classId)
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([id, name]) => '<option value="' + esc(id) + '"' + (filterId === id ? ' selected' : '') + '>' + esc(name) + '</option>').join('')
      + '</select></div></div></div>';
    const rows = entries.filter((entry) => entry.classId === filterId).map((entry) => {
      const pick = { classId: entry.classId, abilityName: entry.abilityName, type: entry.type, crossClass: entry.crossClass };
      const owned = (s.acquiredAbilities || []).some((a) => samePick(a, pick));
      const price = priceOfPick(pick);
      const affordable = owned || canAcquire(s, pick);
      const actionBtn = owned
        ? ''
          + '<button type="button" class="button is-small is-light wizard-pick-drop"'
          +         ' data-pick-class="' + esc(entry.classId) + '" data-pick-name="' + esc(entry.abilityName) + '">'
          +   'Drop'
          + '</button>'
        : ''
          + '<button type="button" class="button is-small is-link wizard-pick-buy"'
          +         (affordable ? '' : ' disabled')
          +         ' data-pick-class="' + esc(entry.classId) + '" data-pick-name="' + esc(entry.abilityName) + '"'
          +         ' data-pick-type="' + entry.type + '"'
          +         ' data-pick-cross="' + (entry.crossClass ? '1' : '') + '">'
          +   'Buy'
          + '</button>';
      return ''
        + '<div class="card mb-3 shop-preview" tabindex="0">'
        +   '<div class="shop-preview-tooltip content" role="tooltip">' + (entry.description_html || 'No description available.') + '</div>'
        +   '<div class="card-content">'
        +     '<div class="content">'
        +       '<div class="is-flex is-justify-content-space-between is-align-items-flex-start mb-2">'
        +         '<div>'
        +           '<h4 class="title is-5 mb-0">' + esc(entry.abilityName) + '</h4>'
        +           ' <span class="tag is-light ml-1">' + esc(entry.className) + '</span>'
        +           ' <span class="tag is-info is-light ml-1">' + (entry.crossClass ? 'cross-class' : entry.type) + '</span>'
        +         '</div>'
        +         '<div class="is-flex is-align-items-center">'
        +           '<span class="tag is-warning is-light mr-2">' + price + ' Perk' + (price === PERKS.prices.ability.own.core ? '' : 's') + '</span>'
        +           actionBtn
        +         '</div>'
        +       '</div>'
        +     '</div>'
        +   '</div>'
        + '</div>';
    }).join('');
    const perLevelWord = PERKS.perksPerLevel === 1 ? 'one' : String(PERKS.perksPerLevel);
    return ''
      + '<div class="wizard-ability-shop">'
      +   filter
      +   (rows || '<p class="has-text-grey">No abilities available for this class.</p>')
      +   '<div class="box mt-4 has-background-light">'
      +     '<p class="mb-0"><strong>Perks spent ' + spent + ' / ' + grant + '</strong> (' + remaining + ' remaining)</p>'
      +     '<p class="help mb-0 mt-1">Perks accrue ' + perLevelWord + ' Perk per level — spend one here once you can afford an unlock.</p>'
      +   '</div>'
      + '</div>';
  };

  // Validate the builder: every slot filled, classes unique within items,
  // the two Core Abilities from different classes. Returns { ok: bool,
  // errors: [] } so the UI can surface per-problem messages. Budgets are NOT
  // checked here — the picks are spent on steps 3 (abilities) and 4 (gear),
  // not gate-tested on the selection page.
  const validateBuilder = () => {
    const errors = [];
    const build = state.classBuild || {};
    const filled = (s) => !!(s && s.classId && (s.itemName || s.abilityName));
    const gearFilled = (build.classGear || []).filter(filled);
    const coreFilled = (build.coreAbilities || []).filter(filled);
    const advFilled = build.advancedAbility && filled(build.advancedAbility) ? [build.advancedAbility] : [];

    if (gearFilled.length < 3) errors.push('Pick all 3 Class Gear items.');
    if (coreFilled.length < 2) errors.push('Pick both Core Abilities.');
    if (advFilled.length < 1) errors.push('Pick the Advanced Ability.');

    // Class uniqueness within items list.
    const gearClasses = gearFilled.map((s) => s.classId);
    if (gearClasses.length === new Set(gearClasses).size) {/* ok */}
    else errors.push('Each Class Gear item must come from a different class.');

    // pg. 90 step 4a: "You may repeat Classes from those your Signature
    // Items and/or Core Abilities were sourced from" -- so only the two Core
    // picks are checked against each other; the Advanced pick may repeat
    // either. Matches validateAspiringBuild's corePicks-only check
    // (services/character/input.js).
    const coreClasses = coreFilled.map((s) => s.classId);
    if (coreClasses.length === new Set(coreClasses).size) {/* ok */}
    else errors.push('Core Abilities must come from different classes.');

    return { ok: errors.length === 0, errors };
  };

  // Render the builder. Renders even when the slots are empty (so the user
  // can see the form); gates the Next button via validateBuilder().
  const renderBuilderStep = () => {
    if (!builderList) return;
    // Make sure the state shape exists (drafts persisted before this
    // feature shipped won't have classBuild; treat that as empty slots).
    if (!state.classBuild) state.classBuild = {
      classGear: [{classId:null,itemName:null},{classId:null,itemName:null},{classId:null,itemName:null}],
      coreAbilities: [{classId:null,abilityName:null,abilityDescription:null,abilityType:null},{classId:null,abilityName:null,abilityDescription:null,abilityType:null}],
      advancedAbility: {classId:null,abilityName:null,abilityDescription:null,abilityType:null}
    };
    // A drafted build is never filled into these slots. The player made
    // their picks on the draft page; those picks go straight into the submit
    // payload, and this class-builder step is not part of that flow.
    const classes = buildableClasses();

    // Native <select> for the ability pickers inside each ability toggler
    // option. (Gear uses the portable picker, so no <select> there.)
    const renderAbilitySelect = (selectedName, abilities) => '<option value="">— Ability —</option>'
      + abilities.map((a) => '<option value="' + esc(a.name) + '"' + (a.name === selectedName ? ' selected' : '') + '>' + esc(a.name) + '</option>').join('');

    // Build the option arrays once per render so the togglers can show
    // them. For gear: one entry per (class × first 6 class_gear items).
    // For abilities: every core and advanced ability across all classes.
    // The route already gives us description_html for each; pass it
    // through so the cards can show their tooltip / under-title text.
    const gearOptions = [];
    classes.forEach((c) => {
      if (!c || !c.id) return;
      const items = itemsForClass(c.id);
      items.forEach((g) => {
        if (g && g.name) {
          gearOptions.push({
            classId: c.id,
            className: c.name,
            name: g.name,
            description: g.description_html || ''
          });
        }
      });
    });
    gearOptions.sort((a, b) => a.className.localeCompare(b.className) || a.name.localeCompare(b.name));

    const abilityOptions = [];
    classes.forEach((c) => {
      if (!c || !c.id) return;
      if (Array.isArray(c.abilities)) {
        c.abilities.forEach((a) => {
          if (!a || !a.name) return;
          const html = (c.abilities_html || []).find((x) => x.name === a.name);
          abilityOptions.push({
            classId: c.id,
            className: c.name,
            name: a.name,
            description: (html && html.description_html) || '',
            type: 'core'
          });
        });
      }
      if (Array.isArray(c.advanced_abilities)) {
        c.advanced_abilities.forEach((a) => {
          if (!a || !a.name) return;
          const html = (c.advanced_abilities_html || []).find((x) => x.name === a.name);
          abilityOptions.push({
            classId: c.id,
            className: c.name,
            name: a.name,
            description: (html && html.description_html) || '',
            type: 'advanced'
          });
        });
      }
    });
    abilityOptions.sort((a, b) => a.className.localeCompare(b.className) || a.name.localeCompare(b.name));

    const build = state.classBuild || (state.classBuild = {
      classGear: [{classId:null,itemName:null},{classId:null,itemName:null},{classId:null,itemName:null}],
      coreAbilities: [{classId:null,abilityName:null},{classId:null,abilityName:null}],
      advancedAbility: {classId:null,abilityName:null}
    });

    // Filterable class picker. Replaces the bulky native <select> dropdown
    // for class selection: a search-as-you-type input that filters the
    // option list, with classes that would violate the "unique within
    // items / unique within abilities" constraint hidden entirely. A
    // class CAN appear in both items and abilities (but at most once in
    // each), so the exclusion set is per slot-type, not global.
    const renderClassPicker = (slotType, slotIdx, currentClassId, excludedClassIds) => {
      const current = builderClassMap[currentClassId];
      const currentName = current ? current.name : '';
      const excluded = new Set((excludedClassIds || []).filter((id) => id && id !== currentClassId));
      const visibleClasses = classes.filter((c) => !excluded.has(c.id));
      const optionLis = visibleClasses.map((c) => {
        const isCurrent = c.id === currentClassId;
        return '<li role="option" data-class-id="' + esc(c.id) + '"' + (isCurrent ? ' class="is-current"' : '') + '>'
          + esc(c.name) + (isCurrent ? ' <span class="tag is-success is-light is-small ml-1">current</span>' : '')
          + '</li>';
      }).join('');
      const excludedCount = classes.length - visibleClasses.length;
      return ''
        + '<div class="class-picker" data-class-picker="' + slotType + '" data-builder-idx="' + slotIdx + '">'
        +   '<input class="input is-small class-picker-input" type="search"'
        +          ' placeholder="Search classes…" autocomplete="off"'
        +          ' value="' + esc(currentName) + '"'
        +          (currentClassId ? '' : ' data-placeholder-default="1"')
        +          ' data-current-class-id="' + esc(currentClassId || '') + '">'
        +   '<button type="button" class="class-picker-clear button is-small" tabindex="-1" hidden>×</button>'
        +   '<ul class="class-picker-options" role="listbox" hidden>'
        +     (optionLis || '<li class="class-picker-empty">No classes match</li>')
        +     (excludedCount > 0 ? '<li class="class-picker-note">'
        +         + excludedCount + ' class' + (excludedCount === 1 ? '' : 'es') + ' hidden (already picked in another ' + (slotType === 'classGear' ? 'gear' : 'ability') + ' slot)'
        +       + '</li>' : '')
        +   '</ul>'
        + '</div>';
    };

    // PORTABLE PICKER — a single search-driven dropdown that picks a
    // (classId, name) pair at once. Reusable for gear (and later for
    // abilities). Options are a flat list of {classId, className, name}
    // entries — for gear, that's one entry per (class × class_gear) pair.
    //
    // The list filters itself in two layers:
    //   1. excludedClassIds — every class already picked in another slot
    //      of the same type is gone entirely (cross-slot uniqueness).
    //   2. Within the current slot, the picked class's OTHER items are
    //      hidden once an item is selected — so the slot is "committed"
    //      and you don't accidentally switch to a same-class item
    //      without first clearing the pick.
    //
    // Live search input filters by class name OR item name (case-insensitive
    // substring). A tiny status note reports the excluded-class count.
    const renderPortablePicker = ({ pickerType, slotIdx, currentValue, options, excludedClassIds, searchPlaceholder }) => {
      const excluded = new Set(excludedClassIds || []);
      const currentClassId = currentValue && currentValue.classId;
      const currentName = currentValue && currentValue.name;
      const currentClassName = currentValue && currentValue.className;
      const visibleOptions = options.filter((o) => {
        if (!o || !o.classId || !o.name) return false;
        if (excluded.has(o.classId)) return false;
        // Commit the slot: only the picked item from the picked class stays.
        if (currentClassId && o.classId === currentClassId && o.name !== currentName) return false;
        return true;
      });
      const optionLis = visibleOptions.map((o) => {
        const isCurrent = currentClassId && o.classId === currentClassId && o.name === currentName;
        return '<li role="option" data-class-id="' + esc(o.classId) + '" data-item-name="' + esc(o.name) + '"' + (isCurrent ? ' class="is-current"' : '') + '>'
          + '<span class="portable-picker-class">' + esc(o.className) + '</span>'
          + '<span class="portable-picker-sep"> · </span>'
          + '<span class="portable-picker-item">' + esc(o.name) + '</span>'
          + (isCurrent ? ' <span class="tag is-success is-light is-small ml-2">current</span>' : '')
          + '</li>';
      }).join('');
      const inputValue = currentName
        ? (currentClassName ? currentClassName + ' · ' + currentName : currentName)
        : '';
      const excludedCount = options.reduce((n, o) => n + (o && excluded.has(o.classId) ? 1 : 0), 0);
      const dataClassId = currentClassId || '';
      const dataName = currentName || '';
      return ''
        + '<div class="portable-picker" data-portable-picker="' + pickerType + '" data-builder-idx="' + slotIdx + '">'
        +   '<input class="input is-small portable-picker-input" type="search"'
        +          ' placeholder="' + esc(searchPlaceholder) + '" autocomplete="off"'
        +          ' value="' + esc(inputValue) + '"'
        +          ' data-current-class-id="' + esc(dataClassId) + '"'
        +          ' data-current-name="' + esc(dataName) + '">'
        +   '<button type="button" class="portable-picker-clear button is-small" tabindex="-1" hidden>×</button>'
        +   '<ul class="portable-picker-options" role="listbox" hidden>'
        +     (optionLis || '<li class="portable-picker-empty">No items match</li>')
        +     (excludedCount > 0
              ? '<li class="portable-picker-note">' + excludedCount + ' item' + (excludedCount === 1 ? '' : 's') + ' hidden (other class' + (excludedCount === 1 ? '' : 'es') + ' already picked in a slot)</li>'
              : '')
        +   '</ul>'
        + '</div>';
    };

    // Compute which class IDs are "used" within the same slot-type as the
    // slot being rendered. The current slot's own class is included in the
    // returned array (so the picker can show it as "current" even though
    // it's logically used by the same slot), and the renderClassPicker
    // helper filters that one back out.
    const usedGearClassIds = () => build.classGear
      .map((s) => s && s.classId)
      .filter((id) => !!id);
    const usedAbilityClassIds = () => [
      ...build.coreAbilities.map((s) => s && s.classId),
      build.advancedAbility && build.advancedAbility.classId
    ].filter((id) => !!id);

    // Render a single toggler section: a clickable button that opens a
    // search-driven dropdown, with picked items shown as cards below. One
    // section per side of the budget (gear vs. abilities). Each card has
    // a small × dismiss button.
    const renderToggler = ({ section, title, picks, options, pickLimit }) => {
      const picksCount = picks.length;
      const full = picksCount >= pickLimit;
      // Abilities are not "any 3": exactly 2 core + 1 advanced. Show the
      // split so the section reads as a rule, not a free count.
      const coresCount = picks.filter((p) => p.abilityType !== 'advanced').length;
      const advCount = picks.filter((p) => p.abilityType === 'advanced').length;
      const countLabel = section === 'abilities'
        ? 'Cores ' + coresCount + '/2 · Adv ' + advCount + '/1'
        : picksCount + '/' + pickLimit;
      // Find the first empty slot kind. For gear, all slots are gear. For
      // abilities, the option's `type` ('core' | 'advanced') decides which
      // slot kind to fill.
      const togglerBtnLabel = picksCount === 0
        ? 'Add ' + title.toLowerCase()
        : 'Add another ' + title.toLowerCase();
      // Exclusion set: classes already picked in this section, for hiding
      // already-picked classes from the dropdown. For abilities this is
      // Core classes only -- the Advanced pick may repeat either Core's
      // class (pg. 90 step 4a), so an Advanced option is never excluded by
      // class, only once the single Advanced slot is already filled.
      const usedClassIds = section === 'abilities'
        ? new Set(picks.filter((p) => p.abilityType !== 'advanced').map((p) => p.classId))
        : new Set(picks.map((p) => p.classId));
      const visibleOptions = options.filter((o) => {
        if (!o || !o.classId || !o.name) return false;
        if (section === 'abilities' && o.type === 'advanced') {
          const adv = build.advancedAbility;
          return !(adv && adv.classId && adv.abilityName);
        }
        return !usedClassIds.has(o.classId);
      });
      const optionLis = visibleOptions.map((o) => {
        return '<li role="option" data-class-id="' + esc(o.classId) + '" data-item-name="' + esc(o.name) + '" data-type="' + esc(o.type || 'gear') + '" data-description="' + esc(o.description || '') + '" class="shop-preview" tabindex="0">'
          + '<div class="shop-preview-tooltip content" role="tooltip">' + (o.description || 'No description available.') + '</div>'
          + '<span class="toggler-option-class">' + esc(o.className) + '</span>'
          + '<span class="toggler-option-sep"> · </span>'
          + '<span class="toggler-option-item">' + esc(o.name) + '</span>'
          + (o.type && o.type !== 'gear' ? ' <span class="tag is-light is-small ml-2">' + esc(o.type) + '</span>' : '')
          + '</li>';
      }).join('');
      const pickerId = 'toggler-' + section;
      // Toggler button — looks like a button, not a disabled input.
      const togglerBtn = '<button type="button" class="button is-fullwidth is-light toggler-button"'
        + ' data-toggler-button="' + section + '"'
        + (full ? ' disabled' : '')
        + '>'
        + '<span class="icon"><i class="fas fa-plus"></i></span>'
        + '<span>' + esc(togglerBtnLabel) + ' <span class="has-text-grey">(' + countLabel + ')</span></span>'
        + '</button>';
      // Picked cards below.
      const cardsHtml = picks.map((p, i) => {
        const desc = p.description || p.abilityDescription || '';
        const isAdv = p.abilityType === 'advanced';
        const typeTag = isAdv
          ? ' <span class="tag is-info is-light ml-1">advanced</span>'
          : (p.abilityType === 'core' ? ' <span class="tag is-light ml-1">core</span>' : '');
        return ''
          + '<div class="card pick-card" data-toggler-card="' + section + '" data-pick-idx="' + i + '">'
          +   '<div class="card-content p-3">'
          +     '<div class="is-flex is-justify-content-space-between is-align-items-flex-start mb-2">'
          +       '<div>'
          +         '<strong class="pick-card-name">' + esc(p.itemName || p.abilityName) + '</strong>'
          +         ' <span class="tag is-light ml-1">' + esc(p.className || (builderClassMap[p.classId] || {}).name || '') + '</span>'
+ (typeTag)
          +       '</div>'
          +       '<div class="is-flex is-align-items-center" style="gap: 0.5rem;">'
          +         '<button type="button" class="delete pick-card-remove" aria-label="Remove" data-toggler-remove="' + section + '" data-pick-class-id="' + esc(p.classId) + '" data-pick-name="' + esc(p.itemName || p.abilityName) + '"></button>'
          +       '</div>'
          +     '</div>'
          +     (desc ? '<div class="content is-size-7 mb-0">' + desc + '</div>' : '')
          +   '</div>'
          + '</div>';
      }).join('');
      return ''
        + '<div class="toggler-section is-' + section + '">'
        +   '<div class="toggler-header">'
        +     '<h4 class="title is-6 has-text-grey mb-0">' + esc(title) + '</h4>'
        +     '<span class="tag is-light">' + countLabel + '</span>'
        +   '</div>'
        +   '<div class="toggler-trigger" data-toggler-trigger="' + section + '">'
        +     togglerBtn
        +   '</div>'
        +   '<div class="portable-picker toggler-dropdown" data-toggler-picker="' + section + '">'
        +     '<input class="input is-small portable-picker-input" type="search"'
        +            ' placeholder="Search ' + (section === 'gear' ? 'classes or items' : 'classes or abilities') + '…"'
        +            ' autocomplete="off"'
        +            ' data-current-class-id="" data-current-name="">'
        +     '<button type="button" class="portable-picker-clear button is-small" tabindex="-1" hidden>×</button>'
        +     '<ul class="portable-picker-options" role="listbox" hidden>'
        +       (optionLis || '<li class="portable-picker-empty">No matches</li>')
        +     '</ul>'
        +   '</div>'
        +   '<div class="toggler-picks-list">'
        +     (cardsHtml || '<p class="has-text-grey is-size-7 mb-0">No picks yet.</p>')
        +   '</div>'
        + '</div>';
    };

    // Pick helpers — render the gear and ability sections.
    const gearPicks = (build.classGear || [])
      .filter((s) => s && s.classId && s.itemName)
      .map((s) => ({
        classId: s.classId,
        className: s.className || (builderClassMap[s.classId] || {}).name || '',
        itemName: s.itemName,
        description: s.itemDescription || ''
      }));
    const abilityPicks = [];
    (build.coreAbilities || []).forEach((s) => {
      if (!s || !s.classId || !s.abilityName) return;
      abilityPicks.push({
        classId: s.classId,
        className: s.className || (builderClassMap[s.classId] || {}).name || '',
        abilityName: s.abilityName,
        description: s.abilityDescription || '',
        abilityType: 'core'
      });
    });
    if (build.advancedAbility && build.advancedAbility.classId && build.advancedAbility.abilityName) {
      const a = build.advancedAbility;
      abilityPicks.push({
        classId: a.classId,
        className: a.className || (builderClassMap[a.classId] || {}).name || '',
        abilityName: a.abilityName,
        description: a.abilityDescription || '',
        abilityType: 'advanced'
      });
    }

    const validation = validateBuilder();

    // Live-update the "Aspiring <Name>" header in the form section above.
    // (We don't re-render the whole form on every keystroke — the input
    // itself is the source of truth, the header is just a live preview.)
    const nameDisplay = document.getElementById('pseudoClassNameDisplay');
    if (nameDisplay) {
      const pcName = (state.pseudoClass && state.pseudoClass.name || '').trim();
      nameDisplay.textContent = pcName || 'Unnamed';
      nameDisplay.classList.toggle('is-set', !!pcName);
    }

    // Two columns, side by side. Each side is a single toggler section
    // (button + dropdown + picks list), not 3 cartouches — the user
    // picks from the toggler until the section is full.
    builderList.innerHTML =
      '<div class="columns is-variable is-3">'
      + '<div class="column is-half">'
      +   renderToggler({
            section: 'gear',
            title: 'Class Gear',
            picks: gearPicks,
            options: gearOptions,
            pickLimit: 3
          })
      + '</div>'
      + '<div class="column is-half">'
      +   renderToggler({
            section: 'abilities',
            title: 'Abilities',
            picks: abilityPicks,
            options: abilityOptions,
            pickLimit: 3
          })
      + '</div>'
      + '</div>'
      + '<div class="box mt-4 has-background-light">'
      +   '<p class="has-text-grey is-size-7 mb-2">Your budget is spent later: the items you pick show up on the gear page at <strong>' + ECONOMY.prices.signature.own + ' Merx</strong> each, and the abilities are the <strong>Perk</strong> cost on the abilities primer (core = ' + PERKS.prices.ability.own.core + ', advanced = ' + PERKS.prices.ability.own.advanced + ').</p>'
      + (validation.errors.length
            ? '<p class="help is-danger">' + esc(validation.errors.join(' · ')) + '</p>'
            : '')
      + '</div>';
    // Update the Next-button gate on every render so a completed (or
    // freshly emptied) builder re-enables/disabled the gate correctly.
    updateBuilderGate();
  };

  // Delegated handlers on the builder container.
  if (builderList) {
    // Ability dropdowns are still native <select>s (gear uses the new
    // portable picker, handled below).
    builderList.addEventListener('change', (e) => {
      const t = e.target;
      if (!(t instanceof HTMLSelectElement)) return;
      if (t.matches('[data-builder-ability]')) {
        const idx = parseInt(t.getAttribute('data-builder-idx'), 10) || 0;
        const build = state.classBuild || {};
        const slot = (t.getAttribute('data-builder-ability') === 'advancedAbility')
          ? (build.advancedAbility || {})
          : (build.coreAbilities[idx] || {});
        const kind = t.getAttribute('data-builder-ability');
        setBuildSlot(kind, idx, slot.classId, t.value || null);
        renderBuilderStep();
        renderSummary();
      }
    });

    // Custom class-picker events: open/filter/select/clear. Delegated on
    // the builder container so re-renders don't lose the listeners.
    builderList.addEventListener('click', (e) => {
      // TOGGLER FIRST — its dropdown is ALSO a .portable-picker, so it
      // must win the match before the legacy class/portable branches.
      const insideToggler = e.target.closest('.toggler-section');
      const insideClass = e.target.closest('.class-picker');
      const insidePortable = e.target.closest('.portable-picker');
      if (insideToggler) {
        const section = insideToggler.querySelector('.toggler-trigger').getAttribute('data-toggler-trigger');
        // Click the + button (or the trigger area) to open the dropdown.
        if (e.target.closest('.toggler-button') || e.target.closest('.portable-picker-input')) {
          const trigger = insideToggler.querySelector('.toggler-trigger');
          const btn = trigger && trigger.querySelector('.toggler-button');
          if (btn && btn.disabled) return;
          const dropdown = insideToggler.querySelector('.portable-picker');
          if (!dropdown) return;
          // Close other dropdowns, then toggle this one.
          builderList.querySelectorAll('.portable-picker.is-open').forEach((p) => {
            if (p !== dropdown) {
              p.classList.remove('is-open');
              const ul = p.querySelector('ul');
              if (ul) ul.hidden = true;
            }
          });
          const wasOpen = dropdown.classList.contains('is-open');
          if (wasOpen) {
            dropdown.classList.remove('is-open');
            const ul = dropdown.querySelector('ul');
            if (ul) ul.hidden = true;
          } else {
            dropdown.classList.add('is-open');
            const ul = dropdown.querySelector('ul');
            if (ul) ul.hidden = false;
            const input = dropdown.querySelector('.portable-picker-input');
            if (input) input.focus();
          }
          return;
        }
        // Click an option in the dropdown to add the pick.
        if (e.target.closest('.portable-picker-options li[data-class-id]')) {
          const li = e.target.closest('.portable-picker-options li[data-class-id]');
          const opt = {
            classId: li.getAttribute('data-class-id'),
            className: (li.querySelector('.toggler-option-class') || {}).textContent || '',
            name: li.getAttribute('data-item-name'),
            type: li.getAttribute('data-type') || 'gear',
            description: (li.querySelector('.toggler-option-item') || {}).dataset.desc || ''
          };
          // Reconstruct description from the option's stored data — we
          // embed it as a data-attribute on the option so it survives the
          // innerHTML round-trip without a re-lookup. Fall back to empty
          // string for legacy renderings.
          opt.description = li.dataset.description || opt.description;
          addPick(section, opt);
          // Close the dropdown before re-rendering.
          const dropdown = insideToggler.querySelector('.portable-picker');
          if (dropdown) {
            dropdown.classList.remove('is-open');
            const ul = dropdown.querySelector('ul');
            if (ul) ul.hidden = true;
          }
          renderBuilderStep();
          renderSummary();
          return;
        }
        // Click the × on a pick card to remove it.
        if (e.target.closest('.pick-card-remove')) {
          const btn = e.target.closest('.pick-card-remove');
          const pickSection = btn.getAttribute('data-toggler-remove');
          const classId = btn.getAttribute('data-pick-class-id');
          const name = btn.getAttribute('data-pick-name');
          // Resolve the slot by identity (id + name), not by rendered
          // position — cards drop out of the filtered list once a middle
          // slot is emptied, so list indexes no longer map to slot indexes.
          const pickIdx = findPickIndex(pickSection, classId, name);
          if (pickIdx < 0) return;
          removePick(pickSection, pickIdx);
          renderBuilderStep();
          renderSummary();
          return;
        }
        // Clear the dropdown's search text (and re-filter the list).
        if (e.target.closest('.portable-picker-clear')) {
          const input = insideToggler.querySelector('.portable-picker-input');
          if (input) {
            input.value = '';
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }
          return;
        }
      }
      // Click outside any picker closes all dropdowns (class + portable).
      if (!insideClass && !insidePortable) {
        builderList.querySelectorAll('.class-picker.is-open, .portable-picker.is-open').forEach((p) => {
          p.classList.remove('is-open');
          const ul = p.querySelector('ul');
          if (ul) ul.hidden = true;
        });
        return;
      }
      // ---- CLASS PICKER ----
      if (insideClass && !insideToggler) {
        const picker = insideClass;
        if (e.target.matches('.class-picker-input')) {
          if (!picker.classList.contains('is-open')) {
            builderList.querySelectorAll('.class-picker.is-open, .portable-picker.is-open').forEach((p) => {
              if (p !== picker) {
                p.classList.remove('is-open');
                const ul = p.querySelector('ul');
                if (ul) ul.hidden = true;
              }
            });
            picker.classList.add('is-open');
            const ul = picker.querySelector('.class-picker-options');
            if (ul) ul.hidden = false;
          }
          return;
        }
        if (e.target.matches('.class-picker-clear')) {
          const kind = picker.getAttribute('data-class-picker');
          const idx = parseInt(picker.getAttribute('data-builder-idx'), 10) || 0;
          setBuildSlot(kind, idx, null, null);
          renderBuilderStep();
          renderSummary();
          return;
        }
        if (e.target.matches('.class-picker-options li[data-class-id]')) {
          const kind = picker.getAttribute('data-class-picker');
          const idx = parseInt(picker.getAttribute('data-builder-idx'), 10) || 0;
          const newClassId = e.target.getAttribute('data-class-id');
          setBuildSlot(kind, idx, newClassId, null);
          picker.classList.remove('is-open');
          const ul = picker.querySelector('.class-picker-options');
          if (ul) ul.hidden = true;
          renderBuilderStep();
          renderSummary();
        }
        return;
      }
      // ---- PORTABLE PICKER (legacy, gear) ----
      if (insidePortable && !insideToggler) {
        const picker = insidePortable;
        if (e.target.matches('.portable-picker-input')) {
          if (!picker.classList.contains('is-open')) {
            builderList.querySelectorAll('.class-picker.is-open, .portable-picker.is-open').forEach((p) => {
              if (p !== picker) {
                p.classList.remove('is-open');
                const ul = p.querySelector('ul');
                if (ul) ul.hidden = true;
              }
            });
            picker.classList.add('is-open');
            const ul = picker.querySelector('.portable-picker-options');
            if (ul) ul.hidden = false;
          }
          return;
        }
        if (e.target.matches('.portable-picker-clear')) {
          const kind = picker.getAttribute('data-portable-picker');
          const idx = parseInt(picker.getAttribute('data-builder-idx'), 10) || 0;
          setBuildSlot(kind, idx, null, null);
          renderBuilderStep();
          renderSummary();
          return;
        }
        if (e.target.matches('.portable-picker-options li[data-class-id]')) {
          const kind = picker.getAttribute('data-portable-picker');
          const idx = parseInt(picker.getAttribute('data-builder-idx'), 10) || 0;
          const newClassId = e.target.getAttribute('data-class-id');
          const newName = e.target.getAttribute('data-item-name');
          setBuildSlot(kind, idx, newClassId, newName);
          picker.classList.remove('is-open');
          const ul = picker.querySelector('.portable-picker-options');
          if (ul) ul.hidden = true;
          renderBuilderStep();
          renderSummary();
        }
      }
    });

    // Live filter for both the class picker (filter by class name) and the
    // portable picker (filter by class name OR item name).
    builderList.addEventListener('input', (e) => {
      // ---- class picker (search by class name) ----
      if (e.target.matches('.class-picker-input')) {
        const picker = e.target.closest('.class-picker');
        if (!picker) return;
        const q = e.target.value.toLowerCase().trim();
        const ul = picker.querySelector('.class-picker-options');
        if (!ul) return;
        let visible = 0;
        Array.from(ul.querySelectorAll('li[data-class-id]')).forEach((li) => {
          const match = !q || (li.textContent || '').toLowerCase().indexOf(q) !== -1;
          li.hidden = !match;
          if (match) visible++;
        });
        let empty = ul.querySelector('.class-picker-empty');
        if (visible === 0 && q) {
          if (!empty) {
            empty = document.createElement('li');
            empty.className = 'class-picker-empty';
            empty.textContent = 'No classes match';
            ul.appendChild(empty);
          }
          empty.hidden = false;
        } else if (empty) {
          empty.hidden = true;
        }
        picker.classList.add('is-open');
        ul.hidden = false;
        const clearBtn = picker.querySelector('.class-picker-clear');
        if (clearBtn) clearBtn.hidden = !e.target.value;
        return;
      }
      // ---- portable picker (search by class name OR item name) ----
      if (e.target.matches('.portable-picker-input')) {
        const picker = e.target.closest('.portable-picker');
        if (!picker) return;
        const q = e.target.value.toLowerCase().trim();
        const ul = picker.querySelector('.portable-picker-options');
        if (!ul) return;
        let visible = 0;
        Array.from(ul.querySelectorAll('li[data-class-id]')).forEach((li) => {
          // Match against the class name (rendered as .portable-picker-class)
          // OR the item name (.portable-picker-item). Either is enough.
          const text = (li.textContent || '').toLowerCase();
          const match = !q || text.indexOf(q) !== -1;
          li.hidden = !match;
          if (match) visible++;
        });
        let empty = ul.querySelector('.portable-picker-empty');
        if (visible === 0 && q) {
          if (!empty) {
            empty = document.createElement('li');
            empty.className = 'portable-picker-empty';
            empty.textContent = 'No items match';
            ul.appendChild(empty);
          }
          empty.hidden = false;
        } else if (empty) {
          empty.hidden = true;
        }
        picker.classList.add('is-open');
        ul.hidden = false;
        const clearBtn = picker.querySelector('.portable-picker-clear');
        if (clearBtn) clearBtn.hidden = !e.target.value;
      }
    });
  }

  // Gate the step-1 Next button (aspiring mode only). Aspiring's pseudo-class
  // form and 6-slot builder both live on step 1, so the gate combines:
  //   - pseudo-class name must be non-empty
  //   - builder picks must satisfy validateBuilder() (all 6 slots filled,
//     classes unique within items, classes unique within abilities)
  const updateBuilderGate = () => {
    if (DATA.mode !== 'aspiring') return;
    const pc = state.pseudoClass || {};
    const nameOk = (pc.name || '').trim().length > 0;
    const builderOk = validateBuilder().ok;
    if (step1Next) step1Next.disabled = !(nameOk && builderOk);
  };
  // (no further action — the change handler already calls renderBuilderStep,
  // and updateBuilderGate runs after each via the wrapping above.)

  // ---------- Step 4: Gear Selection ----------
  // Two surfaces. The printed grid (ENCLAVE: Aspirant, pg. 11) lists the
  // character's own Class's Signatures in printed order; opening a cell
  // reveals that Signature's entry -- description, meters, its Default
  // Enchantment -- with the purchase controls beneath. The shop beside it
  // sells what the grid does not: other Classes' Signatures at the
  // Cross-Class tier, and common items. The advent economy prints no such
  // entry (it has neither Enchantments nor Mods), so there its own Class
  // stays a shop card and its free Defaults are auto-loaded by syncBaseGear.
  //
  // State shape:
  //   state.gear          = [ { name, kind: 'class', subtype, class_id,
  //                             class_name, owned, enchantment, mods, cost? } ]
  //   state.commonItems   = [ { name, custom? } ]
  //   state.openSignature = { name, classId } | null   -- the open grid cell
  // A gear entry is the purchase shape SignatureEntry prices, so it carries
  // no copy of a price: `cost` appears only as the 0 syncBaseGear stamps to
  // mark a granted Default, which freeBaseCount() counts.
  const SignatureEntry = window.SignatureEntry;

  // The step-1 builder's three filled slots, in the shape the server stores.
  // Declared here, beside signaturePriceFor, rather than down by the submit
  // code that also uses it: every pricing helper in this closure calls it,
  // and a `const` used before its declaration executes is a TDZ
  // ReferenceError, not a hoist.
  const aspiringPool = () => ((state.classBuild && state.classBuild.classGear) || [])
    .filter((slot) => slot && slot.classId && slot.itemName)
    .map((slot) => ({ class_id: slot.classId, name: slot.itemName }));

  // Which Signature price tier a Class's items buy at, decided by the rule
  // the component and util/merx-economy.js share -- pg. 90's aspiring
  // exemption included -- so a shop card and the total can never disagree.
  const signaturePriceFor = (classId, name) => ECONOMY.prices.signature[
    SignatureEntry.isCrossClass({ class_id: classId, name: name }, {
      economy: economyForState(),
      characterClassId: state.classId,
      ownClassIds: ownClassIdsOf(state.classId),
      aspiringSignatures: aspiringPool()
    }) ? 'cross' : 'own'
  ];

  // The printed grid is how the V1 economies sell a character's own Class.
  const usesSignatureGrid = () => economyForState() !== 'advent';

  const signatureIn = (classId, name) => {
    const found = itemsForClass(classId).find((g) => g && g.name === name);
    return found || null;
  };

  // The Signatures the grid offers, in printed order, each with the Class it
  // is printed by. Aspirant reads the selected Class's roster; aspiring has
  // no Class row of its own, so its grid is the three items picked in the
  // step-1 builder, which pg. 90 treats as the character's own (hence
  // signaturePriceFor's own-class answer for them).
  const signatureEntries = () => {
    if (!usesSignatureGrid()) return [];
    if (DATA.mode === 'aspiring') {
      const picks = (state.classBuild && state.classBuild.classGear) || [];
      return picks.map((s) => {
        if (!s || !s.classId || !s.itemName) return null;
        const entry = signatureIn(s.classId, s.itemName);
        return entry ? { entry: entry, classId: s.classId } : null;
      }).filter(Boolean);
    }
    const c = selectedClass();
    if (!c) return [];
    return itemsForClass(c.id).map((entry) => ({ entry: entry, classId: c.id }));
  };

  // Every Signature the character bought, own-class and cross-class, in
  // purchase order. The grid only prints the own Class, so this is where a
  // cross-class one opens its drawer.
  const ownedSignatures = () => {
    if (!usesSignatureGrid()) return [];
    return gearList().slice(freeBaseCount())
      .filter((g) => g && g.kind === 'class')
      .map((g) => ({ entry: signatureIn(g.class_id, g.name), classId: g.class_id }))
      .filter((cell) => cell.entry);
  };

  // Build a flat spend-pool for the shop = common items + the class gear the
  // grid does not sell. Each entry is a "shop item" with
  // { key, name, description_html, cost, kind, subtype }.
  //   - common items: every economy, ECONOMY.prices.commonItem each.
  //   - aspirant mode: shopClassesFor's classes, priced by signaturePriceFor
  //     (own class for the selected class's own-class set).
  //   - advent economy: the selected Class's own gear, own-class priced. The
  //     first freeBaseCount() picks are already free in state.gear
  //     (syncBaseGear stamps cost: 0 on what it auto-loads); a duplicate
  //     bought here is paid for like any other pick, which is how Advent V2
  //     pg. 16 lets the Elective double up on a Default.
  const getShopPool = () => {
    const pool = [];
    if (Array.isArray(DATA.commonItems)) {
      DATA.commonItems.forEach((it) => {
        pool.push({
          key: 'common:' + (it.name || ''),
          name: it.name || '',
          description_html: it.description_html || '',
          cost: ECONOMY.prices.commonItem,
          kind: 'common'
        });
      });
    }
    const pushClassItem = (cls, g) => {
      pool.push({
        key: 'class:' + cls.id + ':' + g.name,
        name: g.name,
        description_html: g.description_html || '',
        cost: signaturePriceFor(cls.id, g.name),
        kind: 'class',
        origin_class_id: cls.id,
        origin_class_name: cls.name || '',
        subtype: g.subtype || 'elective'
      });
    };
    // The grid sells the selected Class; the shop sells shopClassesFor's
    // classes. For aspiring, whose Class is three named items, it is every
    // Signature outside the pool. Branching on the resolved economy rather
    // than DATA.mode is what keeps this agreeing with usesSignatureGrid, so
    // ?mode=advent on an aspirant-content class still produces a shop with
    // class items in it.
    if (usesSignatureGrid()) {
      shopClassesFor(state).forEach((cls) => {
        if (!Array.isArray(cls.class_gear)) return;
        cls.class_gear.forEach((g) => {
          if (!g || !g.name) return;
          if (economyForState() === 'aspiring' && !crossClassFor(cls.id, g.name)) return;
          pushClassItem(cls, g);
        });
      });
    } else {
      const c = selectedClass();
      if (c && Array.isArray(c.class_gear)) {
        c.class_gear.forEach((g) => { if (g && g.name) pushClassItem(c, g); });
      }
    }
    return pool;
  };

  const gearList = () => (Array.isArray(state.gear) ? state.gear : []);

  // The Signature a Class's entry was bought as, or null. The granted
  // Defaults at the front of state.gear are skipped: they were never bought,
  // and only the advent economy has any -- the one economy with no grid and
  // no Enchantment to hang off a purchase.
  const findPurchase = (name, classId) => {
    const gear = gearList();
    for (let i = freeBaseCount(); i < gear.length; i++) {
      const g = gear[i];
      if (g && g.name === name && (classId == null || g.class_id === classId)) return g;
    }
    return null;
  };

  const purchaseFor = (entry, classId) => ({
    name: entry.name,
    kind: 'class',
    subtype: entry.subtype || 'elective',
    class_id: classId,
    class_name: (classesById[classId] || {}).name || shopClassNames[classId] || '',
    owned: true,
    enchantment: null,
    mods: []
  });

  const crossClassFor = (classId, name) => SignatureEntry.isCrossClass({ class_id: classId, name: name }, {
    economy: economyForState(),
    characterClassId: state.classId,
    ownClassIds: ownClassIdsOf(state.classId),
    aspiringSignatures: aspiringPool()
  });

  const priceOfPurchase = (purchase) => SignatureEntry.priceOf(purchase, {
    figures: ECONOMY, crossClass: crossClassFor(purchase.class_id, purchase.name)
  });

  // Same figures and tier as priceOfPurchase, so what a removal warning
  // reports can never disagree with what removing the purchase actually
  // refunds.
  const describePurchaseFor = (purchase) => SignatureEntry.describePurchase(purchase, {
    figures: ECONOMY, crossClass: crossClassFor(purchase.class_id, purchase.name)
  });

  // Granted Defaults are not handed to the pricer: they were never bought,
  // and SignatureEntry.priceOf charges every owned purchase it is given.
  const pricedGear = () => gearList().slice(freeBaseCount());

  // Priced by the shared component, which test/signature-entry.test.js pins to
  // util/merx-economy.js equipmentSpend for every shape this can produce.
  const getMerxSpent = () => SignatureEntry.totalOf(pricedGear(), {
    figures: ECONOMY,
    economy: economyForState(),
    characterClassId: state.classId,
    ownClassIds: ownClassIdsOf(state.classId),
    aspiringSignatures: aspiringPool()
  }) + (Array.isArray(state.commonItems) ? state.commonItems.length : 0) * ECONOMY.prices.commonItem;

  // A purchase the character cannot pay for is refused. Merx is the only
  // limit on what a character owns: the Signature Cap limits what it brings
  // on a mission.
  const affordsChange = (merxDelta) => getMerxSpent() + merxDelta <= getMerxBudget();

  const addSignature = (purchase) => {
    if (!affordsChange(priceOfPurchase(purchase))) return false;
    if (!Array.isArray(state.gear)) state.gear = [];
    state.gear.push(purchase);
    return true;
  };

  const refreshGearViews = () => {
    renderGearStep();
    renderSummary();
  };

  // Buy `name` as printed by `classId` (the character's own Class when the
  // caller names none). A printed Signature is owned or not, so a second buy
  // of an entry already owned is a no-op -- its Enchantment and Mods hang off
  // the one purchase.
  const buySignature = (name, classId) => {
    const cid = classId || state.classId;
    const entry = signatureIn(cid, name);
    if (!entry) return;
    if (findPurchase(name, cid)) return;
    if (!addSignature(purchaseFor(entry, cid))) return;
    refreshGearViews();
  };

  const sellSignature = (name, classId) => {
    const gear = gearList();
    for (let i = gear.length - 1; i >= freeBaseCount(); i--) {
      const g = gear[i];
      if (g && g.name === name && (classId == null || g.class_id === classId)) {
        state.gear.splice(i, 1);
        break;
      }
    }
    refreshGearViews();
  };

  // Ruling 5: a rename is a delete plus an insert, so dropping a Signature
  // that carries a paid Enchantment or Mods destroys them outright. Every
  // path that can drop a Signature from state.gear (the grid drawer's
  // Remove button and the shop card's own Remove control) calls this
  // instead of sellSignature directly, so neither can bypass the warning.
  // A bare Signature -- describePurchase answers `total: 0` -- has nothing
  // to lose and is removed at once.
  const removeSignature = (name, classId) => {
    const purchase = findPurchase(name, classId);
    if (!purchase) return;
    const described = describePurchaseFor(purchase);
    if (described.total > 0) {
      state.pendingRemoval = {
        name: name, classId: classId, lines: described.lines, total: described.total
      };
      renderPendingRemoval();
      return;
    }
    sellSignature(name, classId);
  };

  const getPendingConfirmation = () => state.pendingRemoval || null;

  // Applies a removal `removeSignature` held back. sellSignature's own
  // refreshGearViews re-renders the (now hidden) dialog, so nothing further
  // is needed here beyond clearing the state it read from.
  const confirmPending = () => {
    const pending = state.pendingRemoval;
    if (!pending) return;
    state.pendingRemoval = null;
    sellSignature(pending.name, pending.classId);
  };

  // Discards the pending removal without touching state.gear -- the
  // Signature, its Enchantment (Custom name and description included) and
  // its Mods were never removed, so there is nothing to restore.
  const cancelPending = () => {
    if (!state.pendingRemoval) return;
    state.pendingRemoval = null;
    renderPendingRemoval();
  };

  // A Default stores its source and nothing else: the text belongs to the
  // Class, which serves it with the entry. A Signature that prints no Default
  // cannot take one.
  const normalizeEnchantment = (enchantment, entry) => {
    if (!enchantment || !enchantment.source) return null;
    if (enchantment.source === 'default') {
      return (entry && entry.default_enchantment && entry.default_enchantment.name)
        ? { source: 'default' }
        : null;
    }
    return {
      source: 'custom',
      name: enchantment.name || '',
      description: enchantment.description || ''
    };
  };

  // An Enchantment is bought onto a Signature the character owns, at its price.
  const setEnchantment = (name, enchantment, classId) => {
    const purchase = findPurchase(name, classId);
    if (!purchase) return false;
    const next = normalizeEnchantment(enchantment, signatureIn(purchase.class_id, name));
    const after = Object.assign({}, purchase, { enchantment: next });
    if (!affordsChange(priceOfPurchase(after) - priceOfPurchase(purchase))) return false;
    purchase.enchantment = next;
    return true;
  };

  // pg. 87: a Mod is a purchase, so an unnamed row is not one -- otherwise an
  // empty row between two named ones would charge the second at the dearer
  // rate the table gives the Signature's second Mod.
  const setMods = (name, classId, mods) => {
    const purchase = findPurchase(name, classId);
    if (!purchase) return false;
    const next = (Array.isArray(mods) ? mods : [])
      .map((m) => ({
        name: ((m && m.name) || '').trim(),
        description: ((m && m.description) || '').trim()
      }))
      .filter((m) => m.name.length > 0);
    const after = Object.assign({}, purchase, { mods: next });
    if (!affordsChange(priceOfPurchase(after) - priceOfPurchase(purchase))) return false;
    purchase.mods = next;
    return true;
  };

  // How many times has the user already picked `key` (across common + class)?
  // Class keys name the origin Class as well as the item, so two Classes that
  // print the same Signature name are counted apart.
  const shopKeyParts = (key) => {
    const rest = key.slice('class:'.length);
    const colonAt = rest.indexOf(':');
    if (colonAt < 0) return null;
    return { classId: rest.slice(0, colonAt), name: rest.slice(colonAt + 1) };
  };

  const countPicks = (key) => {
    let n = 0;
    if (key.indexOf('common:') === 0) {
      const cname = key.slice('common:'.length);
      if (Array.isArray(state.commonItems)) {
        state.commonItems.forEach((it) => { if (it && it.name === cname) n++; });
      }
    } else if (key.indexOf('class:') === 0) {
      const parts = shopKeyParts(key);
      if (parts) {
        gearList().forEach((g) => {
          if (g && g.kind === 'class' && g.name === parts.name && g.class_id === parts.classId) n++;
        });
      }
    }
    return n;
  };

  const pickShopItem = (key) => {
    const pool = getShopPool();
    let shop = null;
    for (let i = 0; i < pool.length; i++) {
      if (pool[i].key === key) { shop = pool[i]; break; }
    }
    if (!shop) return;
    if (shop.kind === 'common') {
      if (getMerxSpent() + shop.cost > getMerxBudget()) return;
      if (!Array.isArray(state.commonItems)) state.commonItems = [];
      state.commonItems.push({ name: shop.name });
    } else if (!addSignature(purchaseFor(shop, shop.origin_class_id || state.classId))) {
      return;
    }
    refreshGearViews();
  };

  // How many picks of `key` can the user remove? For common items this is
  // every seeded pick (custom items are removed via removeCustomCommonItem).
  // For class gear it EXCLUDES the auto-loaded free base slots (the first
  // freeBaseCount() entries of state.gear) — those are free and
  // class-defining, so they aren't deselectable from the shop.
  const removablePicks = (key) => {
    if (key.indexOf('common:') === 0) {
      const cname = key.slice('common:'.length);
      let n = 0;
      if (Array.isArray(state.commonItems)) {
        state.commonItems.forEach((it) => { if (it && it.name === cname && !it.custom) n++; });
      }
      return n;
    }
    if (key.indexOf('class:') === 0) {
      const parts = shopKeyParts(key);
      if (!parts) return 0;
      let n = 0;
      const gear = gearList();
      for (let i = freeBaseCount(); i < gear.length; i++) {
        const g = gear[i];
        if (g && g.kind === 'class' && g.name === parts.name && g.class_id === parts.classId) n++;
      }
      return n;
    }
    return 0;
  };

  // Remove one pick of `key` (the most recent removable one), freeing its
  // Merx. No-op if nothing removable — in particular, free base gear is never
  // dropped here. Mirrors pickShopItem so the budget/Next gating recomputes.
  const unpickShopItem = (key) => {
    if (key.indexOf('common:') === 0) {
      const cname = key.slice('common:'.length);
      if (!Array.isArray(state.commonItems)) return;
      for (let i = state.commonItems.length - 1; i >= 0; i--) {
        const it = state.commonItems[i];
        if (it && it.name === cname && !it.custom) { state.commonItems.splice(i, 1); break; }
      }
      refreshGearViews();
    } else if (key.indexOf('class:') === 0) {
      const parts = shopKeyParts(key);
      if (parts) removeSignature(parts.name, parts.classId);
    }
  };

  // Remove a user-typed custom common item by its index in state.commonItems.
  const removeCustomCommonItem = (idx) => {
    if (!Array.isArray(state.commonItems)) return;
    if (!(idx >= 0) || idx >= state.commonItems.length) return;
    const it = state.commonItems[idx];
    if (!it || !it.custom) return;
    state.commonItems.splice(idx, 1);
    refreshGearViews();
  };

  // Add a user-typed "make your own" common item. Trims input, rejects
  // empty/overlong names, and gates on the merx budget just like the
  // pre-seeded common items.
  const addCustomCommonItem = (rawName) => {
    if (!customCommonItemInput) return;
    let name = (rawName == null ? customCommonItemInput.value : rawName).trim();
    if (!name) return;
    if (name.length > 80) name = name.slice(0, 80);
    if (getMerxSpent() + ECONOMY.prices.commonItem > getMerxBudget()) return; // over budget
    if (!Array.isArray(state.commonItems)) state.commonItems = [];
    state.commonItems.push({ name: name, custom: true });
    if (rawName == null) customCommonItemInput.value = '';
    refreshGearViews();
  };

  // Active tab in the shop ('class' | 'common'). Persisted on state so a
  // re-render (e.g., after a class change) keeps the user's tab choice.
  // Class Gear is the default tab when the user hasn't picked one yet.
  const activeShopTab = () => {
    return state.shopTab === 'common' ? 'common' : 'class';
  };

  const isOpenSignature = (cell) => !!state.openSignature
    && state.openSignature.name === cell.entry.name
    && state.openSignature.classId === cell.classId;

  const renderSignatureCell = (cell, fitted) => {
    const owned = !!findPurchase(cell.entry.name, cell.classId);
    const tag = owned
      ? '<span class="tag is-success is-light ml-2">Owned</span>'
      : '<span class="tag is-warning is-light ml-2">' + signaturePriceFor(cell.classId, cell.entry.name) + ' Merx</span>';
    return ''
      + '<button type="button" class="button is-small is-fullwidth is-justify-content-space-between '
      +   (fitted.after ? 'mb-1' : 'mb-2')
      +   (isOpenSignature(cell) ? ' is-active' : '') + '"'
      +   ' data-signature-name="' + esc(cell.entry.name) + '"'
      +   ' data-signature-class="' + esc(cell.classId) + '"' + fitted.buttonAttrs + '>'
      +   '<span>' + esc(cell.entry.name) + '</span>' + tag
      + '</button>' + fitted.after;
  };
  const renderGridSignatureCell = (cell) => renderSignatureCell(cell, SignatureEntry.cell(cell.entry, null));
  const renderOwnedSignatureCell = (cell) => renderSignatureCell(cell,
    SignatureEntry.cell(cell.entry, findPurchase(cell.entry.name, cell.classId)));

  // The purchase controls the entry sits above: buy it, or give it back.
  // Neither names the Signature -- the drawer only ever shows the open one,
  // and only the cells carry data-signature-name.
  const renderPurchaseControls = (cell, purchase) => {
    if (purchase) {
      return '<p class="control mt-3"><button type="button"'
        + ' class="button is-small is-danger is-light" data-signature-sell'
        + '>Remove</button></p>';
    }
    const price = signaturePriceFor(cell.classId, cell.entry.name);
    const affordable = affordsChange(price);
    return '<p class="control mt-3"><button type="button" class="button is-small is-primary"'
      + (affordable ? '' : ' disabled') + ' data-signature-buy'
      + '>Buy for ' + price + ' Merx</button></p>';
  };

  const renderSignatureDrawer = (cells) => {
    if (!signatureDrawer) return;
    const open = state.openSignature;
    const cell = open
      ? cells.find((x) => x.entry.name === open.name && x.classId === open.classId)
      : null;
    if (!cell) {
      signatureDrawer.hidden = true;
      signatureDrawer.innerHTML = '';
      return;
    }
    const purchase = findPurchase(cell.entry.name, cell.classId);
    signatureDrawer.hidden = false;
    signatureDrawer.innerHTML = SignatureEntry.render(cell.entry, purchase, {
      figures: ECONOMY,
      crossClass: crossClassFor(cell.classId, cell.entry.name),
      economy: economyForState(),
      readOnly: false
    }) + renderPurchaseControls(cell, purchase);
  };

  const renderYourSignatures = (owned) => {
    if (!yourSignatures) return;
    if (typeof App !== 'undefined') App.destroyTooltips(yourSignatures);
    yourSignatures.innerHTML = owned.length
      ? '<h5 class="title is-6 mb-2">Your Signatures</h5>'
        + '<p class="is-size-7 has-text-grey mb-3">Selected purchases. Open an item to customize it or remove it.</p>'
        + owned.map(renderOwnedSignatureCell).join('')
      : '';
    if (typeof App !== 'undefined') App.initTooltips(yourSignatures);
  };

  // The book prints a Class's Signatures down four columns; `column` and
  // `position` carry that layout, so the grid groups the cells by column and
  // keeps each column's printed order. A roster with no column recorded
  // prints as the single column it arrives as.
  const renderSignatureGrid = () => {
    const cells = signatureEntries();
    const owned = ownedSignatures();
    if (signaturePanel) signaturePanel.hidden = cells.length === 0 && owned.length === 0;
    renderYourSignatures(owned);
    if (!signatureGrid) return;
    const columns = [];
    cells.filter((cell) => !findPurchase(cell.entry.name, cell.classId)).forEach((cell) => {
      const key = cell.entry.column || 1;
      let column = columns.find((x) => x.key === key);
      if (!column) { column = { key: key, cells: [] }; columns.push(column); }
      column.cells.push(cell);
    });
    columns.sort((a, b) => a.key - b.key);
    signatureGrid.innerHTML = columns.length
      ? '<div class="columns is-multiline">' + columns.map((column) => '<div class="column">'
          + column.cells.map(renderGridSignatureCell).join('') + '</div>').join('') + '</div>'
      : '<p class="has-text-grey is-size-7">No unpurchased Signatures available from your class.</p>';
    renderSignatureDrawer(cells.concat(owned));
  };

  // ----- Left column: base gear (auto-loaded) -----
  // Only the advent economy grants any. The view renders the column
  // unconditionally, because the mode the URL carries does not decide the
  // economy -- so the column is hidden here whenever the resolved economy
  // grants nothing, rather than offering as free what the grid sells.
  const renderBaseGearList = () => {
    if (!baseGearList) return;
    const granted = economyForState() === 'advent';
    if (baseGearColumn) baseGearColumn.hidden = !granted;
    // The shop takes the whole row when nothing free sits beside it.
    if (spendColumn) spendColumn.className = 'column ' + (granted ? 'is-half' : 'is-full');
    if (!granted) {
      baseGearList.innerHTML = '';
      return;
    }
    const c = selectedClass();
    if (!c) {
      baseGearList.innerHTML = '<p class="has-text-grey">No class selected.</p>';
    } else if (!Array.isArray(c.base_gear) || c.base_gear.length === 0) {
      baseGearList.innerHTML = '<p class="has-text-grey">This class has no base gear.</p>';
    } else {
      baseGearList.innerHTML = c.base_gear.map((g) => {
        return ''
          + '<div class="card mb-2">'
          +   '<div class="card-content p-3">'
          +     '<div class="content mb-0">'
          +       '<h5 class="title is-6 mb-1">' + esc(g.name) + '</h5>'
          +       (g.description_html || '')
          +     '</div>'
          +   '</div>'
          + '</div>';
      }).join('');
    }
  };

  const renderShop = () => {
    if (!spendList) return;
    const c = selectedClass();
    const pool = getShopPool();

    // ----- Step 4 gear filter controls -----
    // Two layered filters, both keyed off state.gearSearch /
    // state.gearClassFilter. The text search matches against the item
    // name (case-insensitive substring). The class filter narrows class
    // items to one origin class — only enabled when the pool actually
    // spans multiple classes (otherwise it'd be a no-op dropdown).
    const searchText = (state.gearSearch || '').toLowerCase().trim();
    const classFilterId = state.gearClassFilter || '';
    const matchesSearch = (it) => !searchText
      || (it.name || '').toLowerCase().includes(searchText);
    const matchesClass = (it) => it.kind !== 'class'
      || (!classFilterId && economyForState() !== 'aspirant')
      || it.origin_class_id === classFilterId;

    // Refresh the class filter's options on every render — cheap, and it
    // keeps the choices in sync when the user picks a different class.
    if (gearClassFilterEl && gearClassFilterWrap) {
      const classNames = [];
      const seen = new Set();
      for (const it of pool) {
        if (it.kind !== 'class' || !it.origin_class_id || !it.origin_class_name) continue;
        if (seen.has(it.origin_class_id)) continue;
        seen.add(it.origin_class_id);
        classNames.push({ id: it.origin_class_id, name: it.origin_class_name });
      }
      // Only show the dropdown if the pool has items from >1 class — the
      // filter is a no-op otherwise and just clutters the UI.
      const showFilter = classNames.length > 1 || (economyForState() === 'aspirant' && classNames.length > 0);
      gearClassFilterWrap.hidden = !showFilter;
      if (showFilter) {
        classNames.sort((a, b) => a.name.localeCompare(b.name));
        gearClassFilterEl.innerHTML = '<option value="">' + (economyForState() === 'aspirant' ? 'Current class signatures' : 'All classes') + '</option>'
          + classNames.map((cn) => '<option value="' + esc(cn.id) + '">' + esc(cn.name) + '</option>').join('');
        gearClassFilterEl.value = classFilterId;
      } else {
        gearClassFilterEl.value = '';
      }
    }

    const tab = activeShopTab();
    // Pre-filter: kind matches active tab, plus the two search filters.
    const filtered = pool.filter((it) => it.kind === tab && matchesSearch(it) && matchesClass(it));
    const renderCard = (it) => {
        const picked = countPicks(it.key);
        // The same Merx gate pickShopItem enforces decides whether this card
        // can still be clicked.
        const canAfford = affordsChange(it.cost);
        const cardCls = 'card mb-2 gear-shop-item shop-preview' + (picked ? ' is-picked' : '') + (canAfford ? '' : ' is-disabled');
        const removable = removablePicks(it.key);
        const removeCtl = removable
          ? ' <a class="gear-remove has-text-danger ml-2" data-shop-remove="' + esc(it.key) + '">Remove</a>'
          : '';
        const status = (picked
          ? '<span class="tag is-success is-light">Picked ×' + picked + '</span>'
          : (canAfford
              ? '<span class="has-text-grey">Click to add</span>'
              : '<span class="has-text-grey">Not enough Merx</span>'))
          + removeCtl;
        // On class-gear cards, badge the subtype (Base / Elective) so the
        // user knows which items are free on the left and which are paid.
        let subtypeTag = '';
        if (it.kind === 'class' && it.subtype) {
          const subtypeLabel = it.subtype === 'base' ? 'Base' : 'Elective';
          const subtypeCls = it.subtype === 'base' ? 'is-success is-light' : 'is-info is-light';
          subtypeTag = '<span class="tag ' + subtypeCls + ' mr-1">' + subtypeLabel + '</span>';
        }
        // Class items also get a small "from <Class>" tag so the user
        // knows which class a signature item originates from — important
        // in aspirant mode where many classes share the pool.
        let originTag = '';
        if (it.kind === 'class' && it.origin_class_name) {
          originTag = '<span class="tag is-light mr-1">' + esc(it.origin_class_name) + '</span>';
        }
        return ''
          + '<div class="' + cardCls + '" tabindex="0" data-shop-key="' + esc(it.key) + '">'
          +   '<div class="shop-preview-tooltip content" role="tooltip">' + (it.description_html || 'No description available.') + '</div>'
          +   '<div class="card-content p-3">'
          +     '<div class="is-flex is-justify-content-space-between is-align-items-flex-start mb-1">'
          +       '<h5 class="title is-6 mb-0">' + esc(it.name) + '</h5>'
          +       '<span class="tag is-warning is-light">' + it.cost + ' Merx</span>'
          +     '</div>'
          +     '<div class="mb-1">' + subtypeTag + originTag + '</div>'
          +     '<div class="content mb-1 is-size-7">' + (it.description_html || '') + '</div>'
          +     '<div class="is-size-7">' + status + '</div>'
          +   '</div>'
          + '</div>';
    };
    let cardsHtml = '';
    if (tab === 'class' && c && c.id) {
      // Own-class cards come first where there are any — the advent economy
      // is the one that sells them here; the grid has them otherwise.
      const yours = filtered.filter((it) => it.origin_class_id === c.id);
      const others = filtered.filter((it) => it.origin_class_id !== c.id);
      if (yours.length > 0) {
        cardsHtml += '<h5 class="title is-6 mt-2 mb-2">Your class — ' + esc(c.name) + '</h5>';
        cardsHtml += yours.map(renderCard).join('');
      }
      if (others.length > 0) {
        cardsHtml += '<h5 class="title is-6 mt-4 mb-2">Other classes</h5>';
        cardsHtml += others.map(renderCard).join('');
      }
    } else {
      cardsHtml = filtered.map(renderCard).join('');
    }
    // Custom "make your own" common items aren't in the shop pool, so render
    // them here (Common Items tab only) as already-picked, removable cards.
    if (tab === 'common' && Array.isArray(state.commonItems)) {
      cardsHtml += state.commonItems.map((it, idx) => {
        if (!it || !it.custom) return '';
        return ''
          + '<div class="card mb-2 gear-shop-item is-picked">'
          +   '<div class="shop-preview-tooltip content" role="tooltip">' + (it.description_html || 'No description available.') + '</div>'
          +   '<div class="card-content p-3">'
          +     '<div class="is-flex is-justify-content-space-between is-align-items-flex-start mb-1">'
          +       '<h5 class="title is-6 mb-0">' + esc(it.name) + '</h5>'
          +       '<span class="tag is-warning is-light">' + ECONOMY.prices.commonItem + ' Merx</span>'
          +     '</div>'
          +     '<div class="mb-1"><span class="tag is-link is-light mr-1">Custom</span></div>'
          +     '<div class="is-size-7"><span class="tag is-success is-light">Picked</span>'
          +       ' <a class="gear-remove has-text-danger ml-2" data-custom-remove="' + idx + '">Remove</a></div>'
          +   '</div>'
          + '</div>';
      }).join('');
    }
    if (!cardsHtml) {
      cardsHtml = searchText
        ? '<p class="has-text-grey">No items match your search.</p>'
        : (tab === 'class'
            ? '<p class="has-text-grey">Your class\'s Signatures are in the grid above. Select another class to browse its Signatures.</p>'
            : '<p class="has-text-grey">Nothing available to spend Merx on.</p>');
    }
    spendList.innerHTML = cardsHtml;

    // ----- Shop tab state + counts -----
    shopTabs.forEach((li) => {
      const t = li.getAttribute('data-shop-tab');
      li.classList.toggle('is-active', t === activeShopTab());
    });
    let commonCount = 0;
    if (Array.isArray(state.commonItems)) commonCount = state.commonItems.length;
    // The class badge shows the Signatures the player bought — everything in
    // state.gear past the granted Defaults, wherever it was bought.
    const classCount = Math.max(0, gearList().length - freeBaseCount());
    if (commonCountBadge) commonCountBadge.textContent = commonCount;
    if (classCountBadge) classCountBadge.textContent = classCount;
  };

  // ----- Merx readouts, and what they gate -----
  // Step 4's opening sentence. Written here rather than in the view because
  // only the client knows which economy the SELECTED CLASS resolves to, and
  // every figure in it is the one the readouts below print -- the live budget
  // and the served price table -- so the prose cannot contradict them.
  const gearStepIntroText = (budget) => {
    const economy = economyForState();
    const prices = ECONOMY.prices;
    if (economy === 'aspiring') {
      return 'The items you picked are your class\u2019s own Signatures: '
        + prices.signature.own + ' Merx each, and each may take its printed '
        + 'Enchantment for ' + prices.defaultEnchantment.own + ' more. Spend your '
        + budget + ' Merx across them and common items ('
        + prices.commonItem + ' Merx).';
    }
    if (economy === 'advent') {
      return 'Your class\u2019s base gear is included for free on the left. You have '
        + budget + ' Merx to spend on the right \u2014 pick any combination of common '
        + 'items (' + prices.commonItem + ' Merx) or elective signature items ('
        + prices.signature.own + ' Merx). Duplicates are allowed.';
    }
    return 'No starting gear. You have ' + budget + ' Merx. Your class\u2019s '
      + 'Signatures are printed below at ' + prices.signature.own
      + ' Merx each; another class\u2019s cost ' + prices.signature.cross
      + ' Merx, and common items ' + prices.commonItem
      + ' Merx. Open a Signature to enchant it or fit it with Mods.';
  };

  const renderGearReadouts = () => {
    const budget = getMerxBudget();
    const spent = getMerxSpent();
    if (merxSpentEl) merxSpentEl.textContent = String(spent);
    if (merxBudgetEl) merxBudgetEl.textContent = String(budget);
    if (gearStepIntro) gearStepIntro.textContent = gearStepIntroText(budget);

    // pg. 3: the 12 Merx "may be spent however they like or save for later" --
    // an unspent remainder is not left behind, it becomes commissary_reward on
    // the created character. The figure is the budget/spent this render
    // already computed, never a literal.
    if (merxRemainderNote) {
      const remainder = budget - spent;
      merxRemainderNote.hidden = remainder <= 0;
      merxRemainderNote.textContent = remainder > 0
        ? remainder + ' Merx will be saved for later.'
        : '';
    }

    // ----- Custom common item form gating -----
    // Disable the input + add button once the user is out of merx so they
    // can't add a freebie by typing their own. The actual check lives in
    // addCustomCommonItem (defense in depth).
    if (customCommonItemInput || customCommonItemAdd) {
      const canAffordAny = (budget - spent) >= ECONOMY.prices.commonItem;
      if (customCommonItemInput) customCommonItemInput.disabled = !canAffordAny;
      if (customCommonItemAdd) customCommonItemAdd.disabled = !canAffordAny;
    }

    // pg. 3: 12 Merx "may be spent however they like or save for later", so
    // Next is never gated on the budget being fully spent, in any economy.
    // Over-budget purchases are refused where a purchase is made
    // (affordsChange), not here.
    if (step4Next) step4Next.disabled = false;
  };

  // Created on first use rather than in the view: the confirmation only
  // ever needs to exist once a removal is pending, and views/character-
  // wizard.handlebars carries no economy figures for it to print.
  let pendingRemovalDialog = null;
  const ensurePendingRemovalDialog = () => {
    if (pendingRemovalDialog) return pendingRemovalDialog;
    const host = step4Panel || document.body;
    pendingRemovalDialog = document.createElement('div');
    pendingRemovalDialog.id = 'pendingRemovalDialog';
    pendingRemovalDialog.className = 'notification is-warning wizard-pending-removal';
    pendingRemovalDialog.hidden = true;
    pendingRemovalDialog.innerHTML = ''
      + '<p class="wizard-pending-removal-message"></p>'
      + '<ul class="wizard-pending-removal-lines"></ul>'
      + '<div class="buttons">'
      +   '<button type="button" class="button is-small is-danger" data-confirm-removal>Remove anyway</button>'
      +   '<button type="button" class="button is-small" data-cancel-removal>Keep it</button>'
      + '</div>';
    pendingRemovalDialog.addEventListener('click', (e) => {
      if (e.target.closest('[data-confirm-removal]')) {
        e.preventDefault();
        confirmPending();
      } else if (e.target.closest('[data-cancel-removal]')) {
        e.preventDefault();
        cancelPending();
      }
    });
    host.appendChild(pendingRemovalDialog);
    return pendingRemovalDialog;
  };

  // The warning's prices are the `lines' describePurchase already priced
  // from ECONOMY -- nothing here writes down a figure of its own.
  const renderPendingRemoval = () => {
    const dialog = ensurePendingRemovalDialog();
    const pending = state.pendingRemoval;
    dialog.hidden = !pending;
    if (!pending) return;
    dialog.querySelector('.wizard-pending-removal-message').textContent =
      'Removing "' + pending.name + '" also removes what you paid for it:';
    dialog.querySelector('.wizard-pending-removal-lines').innerHTML =
      pending.lines.map((line) => '<li>' + esc(line) + '</li>').join('');
  };

  const renderGearStep = () => {
    renderBaseGearList();
    renderSignatureGrid();
    renderShop();
    renderGearReadouts();
    renderPendingRemoval();
  };

  // Load the selected class's base gear into state.gear, once per class.
  // Idempotent: a second call for the same class does nothing, so stepping
  // back through the wizard and returning to step 4 neither reloads the
  // granted Defaults nor disturbs what has been bought. Picking a different
  // class in step 1 is what clears the gear and loads the new class's.
  const syncBaseGear = () => {
    const c = selectedClass();
    if (!c) return;
    // Only a change of class drops anything. Walking back through the wizard
    // and returning to step 4 is not one, and a purchase carries writing a
    // re-pick cannot restore: the name and text of a Custom Enchantment, and
    // of every Mod. state.gearClassId records which class the current picks
    // were made against, so the two cases are told apart even before
    // anything has been picked -- the gear itself cannot say, because an
    // empty list belongs to no class.
    if (state.gearClassId === c.id) return;
    state.gearClassId = c.id;
    state.openSignature = null;
    // What a change of class drops is what the new class's step 4 can no
    // longer account for, judged by the economy that class resolves to.
    //
    // Always: the leading run of granted Defaults. syncBaseGear is the only
    // thing that stamps cost: 0, they belong to the class that granted them,
    // and the new class's are loaded below.
    //
    // Paid picks survive a V1 change of class. A Signature bought against the
    // old class prices there as an ordinary Cross-Class one and sits well
    // inside those grants, so the change costs the player nothing they have
    // to be saved from -- while binning the pick would cost them the name and
    // text of a Custom Enchantment and of every Mod, which no re-pick brings
    // back.
    //
    // Advent is the exception, and drops the paid picks and the common items
    // with them. A Cross-Class Signature is on its own dearer than the whole
    // advent grant, and advent's shop offers the selected class's gear alone,
    // so the card that would sell the pick back is gone too: keeping it would
    // strand the player over budget with no way down.
    if (economyForState() !== 'advent') {
      state.gear = gearList().slice(freeBaseCount());
      return;
    }
    state.gear = [];
    state.commonItems = [];
    const base = Array.isArray(c.base_gear) ? c.base_gear : [];
    // Push the current class's base items onto the front of state.gear.
    // All gear picks share kind 'class' — the cost: 0 stamp below is what
    // freeBaseCount() counts to tell free base slots apart from paid picks.
    // Stamp cost: 0 on the auto-loaded base so getMerxSpent treats them as
    // free even if a user picks a duplicate of one of them later (the
    // duplicate is priced like any other purchase; the original free slot
    // stays free).
    const additions = base.map((g) => {
      return {
        name: g.name,
        kind: 'class',
        subtype: 'base',
        cost: 0,
        owned: true,
        enchantment: null,
        mods: [],
        class_id: c.id,
        class_name: c.name || ''
      };
    });
    state.gear = additions.concat(state.gear);
  };

  const refreshStep4 = () => {
    syncBaseGear();
    renderGearStep();
  };

  // ---------- Step 5: Finishing Touches ----------
  // Name + appearance + backstory textareas + visibility toggles. The
  // textareas are part of the static HTML (rendered by handlebars with the
  // initial state), so refreshStep5 only needs to sync state -> textarea
  // on resume. Updates flow the other direction via input listeners.

  const refreshStep5 = () => {
    // Defensive: only set .value if it differs, so the user's caret position
    // isn't yanked around on every re-render (e.g., if we ever re-render
    // this step from elsewhere).
    if (appearanceEl && appearanceEl.value !== (state.appearance || '')) {
      appearanceEl.value = state.appearance || '';
    }
    if (backgroundEl && backgroundEl.value !== (state.background || '')) {
      backgroundEl.value = state.background || '';
    }
    if (nameEl && nameEl.value !== (state.name || '')) {
      nameEl.value = state.name || '';
    }
    if (isPublicEl) isPublicEl.checked = state.isPublic !== false;
    if (hideFromSearchEl) hideFromSearchEl.checked = !!state.hideFromSearch;
    updateSubmitButton();
  };

  // Submit is enabled only when the wizard has the minimum required data:
// a non-empty name and a selected class. Appearance / backstory / visiblity
// have safe defaults, so they don't gate the button. Aspiring is class-less
// (the pseudo-class name is already gated on step 1), so only the character
// name gates submit there.
  const isStep5Valid = () => {
    const progression = progressionForState();
    if (!progression || !Number.isInteger(Number(state.level)) || state.level < 1 || state.level > progression.maxLevel) return false;
    if (DATA.mode === 'aspiring') {
      return (state.name || '').trim().length > 0;
    }
    return !!(state.classId && (state.name || '').trim().length > 0);
  };

  const updateSubmitButton = () => {
    if (!submitEl) return;
    submitEl.disabled = !isStep5Valid();
  };

  // ---------- Step navigation ----------
  const showStep = (n) => {
    // `state.step` is the panel number, not an ordinal: a draft flow's two
    // steps are panels 2 and 5. A stray value must never hide every panel.
    if (!FLOW_STEPS.includes(n)) n = FLOW_STEPS[0];
    state.step = n;
    steps.forEach((el) => {
      const s = Number(el.getAttribute('data-step-panel'));
      el.hidden = s !== n;
    });
    const here = FLOW_STEPS.indexOf(n);
    stepIndicators.forEach((li) => {
      const idx = FLOW_STEPS.indexOf(Number(li.getAttribute('data-step')));
      li.classList.toggle('is-active', idx === here);
      li.classList.toggle('is-done', idx >= 0 && idx < here);
    });
    if (n === 2) refreshStep2();
    if (n === 3) renderAbilityPrimer();
    if (n === 4) refreshStep4();
    if (n === 5) refreshStep5();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const adjacentStep = (from, delta) => {
    const idx = FLOW_STEPS.indexOf(from);
    return idx < 0 ? null : FLOW_STEPS[idx + delta] || null;
  };

  const saveAndGoNext = () => {
    // Always persist the combined stats (class + personality + user) so
    // downstream steps see a single source of truth.
    state.stats = getCombinedStats();
    writeStorage(state);
    const next = adjacentStep(state.step, 1);
    if (next) showStep(next);
  };
  const goBack = () => {
    const prev = adjacentStep(state.step, -1);
    if (prev) showStep(prev);
  };

  if (step1Next) step1Next.addEventListener('click', saveAndGoNext);
  document.querySelectorAll('[data-wizard-next]').forEach((b) => {
    b.addEventListener('click', saveAndGoNext);
  });
  document.querySelectorAll('[data-wizard-prev]').forEach((b) => {
    b.addEventListener('click', goBack);
  });

  // Step 4 listeners: shop-item clicks and tab switching. Delegated to the
  // container so re-renders don't need to re-bind.
  if (spendList) {
    spendList.addEventListener('click', (e) => {
      // Remove controls are handled first and intentionally bypass the
      // is-disabled guard below: deselecting is how the user frees Merx when
      // they're at budget and want to pick something else instead.
      const removeBtn = e.target.closest('[data-shop-remove]');
      if (removeBtn) {
        e.preventDefault();
        unpickShopItem(removeBtn.getAttribute('data-shop-remove'));
        return;
      }
      const customRemoveBtn = e.target.closest('[data-custom-remove]');
      if (customRemoveBtn) {
        e.preventDefault();
        removeCustomCommonItem(parseInt(customRemoveBtn.getAttribute('data-custom-remove'), 10));
        return;
      }
      const card = e.target.closest('[data-shop-key]');
      if (!card || card.classList.contains('is-disabled')) return;
      pickShopItem(card.getAttribute('data-shop-key'));
    });
  }
  // Grid and Your Signatures clicks open and close the entry drawer;
  // nothing is bought by opening one.
  const toggleSignatureDrawer = (e) => {
    const cell = e.target.closest('[data-signature-name]');
    if (!cell) return;
    e.preventDefault();
    const name = cell.getAttribute('data-signature-name');
    const classId = cell.getAttribute('data-signature-class');
    const open = state.openSignature;
    state.openSignature = (open && open.name === name && open.classId === classId)
      ? null
      : { name: name, classId: classId };
    renderGearStep();
  };
  if (signatureGrid) signatureGrid.addEventListener('click', toggleSignatureDrawer);
  if (yourSignatures) yourSignatures.addEventListener('click', toggleSignatureDrawer);

  // Reads the drawer's text fields into the open purchase. The Enchantment
  // name and description are only read when a Custom is the one chosen; the
  // Mod rows are read whenever the entry offers them.
  const readDrawerFields = () => {
    const open = state.openSignature;
    if (!open || !signatureDrawer) return;
    const purchase = findPurchase(open.name, open.classId);
    if (!purchase) return;
    if (purchase.enchantment && purchase.enchantment.source === 'custom') {
      const nameEl = signatureDrawer.querySelector('[data-custom-name]');
      const descEl = signatureDrawer.querySelector('[data-custom-description]');
      setEnchantment(open.name, {
        source: 'custom',
        name: nameEl ? nameEl.value : '',
        description: descEl ? descEl.value : ''
      }, open.classId);
    }
    const rows = Array.from(signatureDrawer.querySelectorAll('[data-mod-index]'));
    if (rows.length) {
      setMods(open.name, open.classId, rows.map((row) => {
        const nameEl = row.querySelector('[data-mod-name]');
        const descEl = row.querySelector('[data-mod-description]');
        return {
          name: nameEl ? nameEl.value : '',
          description: descEl ? descEl.value : ''
        };
      }));
    }
  };

  // What the Enchantment radios mean. Picking Custom keeps whatever text is
  // already typed, so switching away and back does not wipe it.
  const enchantmentChoice = (value, purchase) => {
    if (value === 'default') return { source: 'default' };
    if (value !== 'custom') return null;
    const current = (purchase && purchase.enchantment) || {};
    return {
      source: 'custom',
      name: current.source === 'custom' ? current.name : '',
      description: current.source === 'custom' ? current.description : ''
    };
  };

  const isDrawerTextField = (el) => !!el && !!el.closest(
    '[data-custom-name],[data-custom-description],[data-mod-name],[data-mod-description]'
  );

  if (signatureDrawer) {
    signatureDrawer.addEventListener('click', (e) => {
      const open = state.openSignature;
      if (!open) return;
      if (e.target.closest('[data-signature-buy]')) {
        e.preventDefault();
        buySignature(open.name, open.classId);
        return;
      }
      if (e.target.closest('[data-signature-sell]')) {
        e.preventDefault();
        removeSignature(open.name, open.classId);
      }
    });
    signatureDrawer.addEventListener('change', (e) => {
      const open = state.openSignature;
      if (!open) return;
      const radio = e.target.closest('input[name="enchantment"]');
      if (radio) {
        setEnchantment(open.name, enchantmentChoice(radio.value,
          findPurchase(open.name, open.classId)), open.classId);
        refreshGearViews();
        return;
      }
      // A committed text field: re-render, which both settles the word count
      // and puts back what a refused change (an unaffordable Mod) left typed.
      if (isDrawerTextField(e.target)) {
        readDrawerFields();
        refreshGearViews();
      }
    });
    signatureDrawer.addEventListener('input', (e) => {
      // Typed text lands on the purchase as it is typed, but the drawer is
      // not re-rendered: replacing the field mid-word would take the focus
      // out of it. Only the readouts a Mod's price moves are refreshed.
      if (!isDrawerTextField(e.target)) return;
      readDrawerFields();
      renderGearReadouts();
    });
  }

  shopTabs.forEach((li) => {
    li.addEventListener('click', () => {
      const t = li.getAttribute('data-shop-tab');
      if (t) {
        state.shopTab = t;
        renderGearStep();
      }
    });
  });
  // Step 4 gear filters: live re-render on input/change. No submit gate;
  // these are pure UI state.
  if (gearSearchEl) {
    gearSearchEl.addEventListener('input', () => {
      state.gearSearch = gearSearchEl.value || '';
      renderGearStep();
    });
  }
  if (gearClassFilterEl) {
    gearClassFilterEl.addEventListener('change', () => {
      state.gearClassFilter = gearClassFilterEl.value || '';
      renderGearStep();
    });
  }
  // Custom common item: button click or Enter in the input. addCustomCommonItem
  // gates on the merx budget, so it's safe to wire up regardless of state.
  if (customCommonItemAdd) {
    customCommonItemAdd.addEventListener('click', () => {
      addCustomCommonItem();
      if (customCommonItemInput) customCommonItemInput.focus();
    });
  }
  if (customCommonItemInput) {
    customCommonItemInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCustomCommonItem();
      }
    });
  }
  // Step 5: appearance / background / name / visibility flow from inputs ->
  // state on every change. saveAndGoNext already persists state on Next, so
  // navigating forward and back keeps the inputs in sync (handlebars renders
  // the initial value from state, refreshStep5 catches resume cases).
  if (appearanceEl) {
    appearanceEl.addEventListener('input', () => {
      state.appearance = appearanceEl.value;
    });
  }
  if (backgroundEl) {
    backgroundEl.addEventListener('input', () => {
      state.background = backgroundEl.value;
    });
  }
  if (nameEl) {
    nameEl.addEventListener('input', () => {
      state.name = nameEl.value;
      updateSubmitButton();
    });
  }
  // Aspiring pseudo-class form (step 1) — the user types the SUFFIX of
  // the class name; the system prepends "Aspiring " so the full identity
  // is always "Aspiring <suffix>". Avoids the user having to retype the
  // prefix and keeps the input compact. tagline/description are free-form.
  const ASPIRING_NAME_PREFIX = 'Aspiring ';
  if (pseudoClassNameEl) {
    pseudoClassNameEl.addEventListener('input', () => {
      if (!state.pseudoClass) state.pseudoClass = { name: '', tagline: '', description: '' };
      const suffix = pseudoClassNameEl.value;
      // Full class identity: "Aspiring <suffix>". Empty suffix -> empty
      // name (the gate rejects it).
      state.pseudoClass.name = suffix.trim()
        ? ASPIRING_NAME_PREFIX + suffix.trim()
        : '';
      // Live-update the "Aspiring <Name>" preview header so it tracks
      // the input. The header isn't part of the builder container, so
      // we update it here rather than re-rendering the whole builder.
      const nameDisplay = document.getElementById('pseudoClassNameDisplay');
      if (nameDisplay) {
        nameDisplay.textContent = state.pseudoClass.name || 'Unnamed';
        nameDisplay.classList.toggle('is-set', !!state.pseudoClass.name);
      }
      updateBuilderGate();
      renderSummary();
    });
  }
  if (pseudoClassTaglineEl) {
    pseudoClassTaglineEl.addEventListener('input', () => {
      if (!state.pseudoClass) state.pseudoClass = { name: '', tagline: '', description: '' };
      state.pseudoClass.tagline = pseudoClassTaglineEl.value;
      renderSummary();
    });
  }
  if (pseudoClassDescriptionEl) {
    pseudoClassDescriptionEl.addEventListener('input', () => {
      if (!state.pseudoClass) state.pseudoClass = { name: '', tagline: '', description: '' };
      state.pseudoClass.description = pseudoClassDescriptionEl.value;
    });
  }
  // Step 3 interactions live on abilityPrimerList. Aspirant's perk editor and
  // aspiring's Buy/Drop buttons render on mutually exclusive branches of
  // renderAbilityPrimer, so their delegated handlers share this one listener
  // without colliding.
  //   .wizard-perk-btn   — aspirant: "+ Add Perk" on an unassigned card.
  //                        Click assigns the perk to that card and re-renders
  //                        so the editor appears inline on the chosen card.
  //   .wizard-perk-remove — aspirant: "Remove perk" on the assigned card.
  //                        Clears the name, text and assignment, and
  //                        re-renders so the + buttons come back everywhere.
  //   [data-wizard-perk-name] / [data-wizard-perk-editor] — aspirant: the
  //                        inline name input and textarea. Update
  //                        state.perkName / state.perk without re-rendering
  //                        (re-rendering would yank the caret mid-keystroke).
  //   .wizard-pick-buy / .wizard-pick-drop — aspiring's picks and the
  //                        aspirant shop's rows alike: acquires or drops the
  //                        pick named on the button's data-pick-* attributes.
  //                        data-pick-cross is only ever "1" on a shop row --
  //                        aspiring's own picks render without it, which
  //                        priceOfPick's crossClass check reads as `own`.
  if (abilityPrimerList) {
    abilityPrimerList.addEventListener('change', (e) => {
      if (e.target.id !== 'abilityClassFilter') return;
      state.abilityClassFilter = e.target.value;
      renderAbilityPrimer();
    });
    abilityPrimerList.addEventListener('click', (e) => {
      const dropBtn = e.target.closest && e.target.closest('.wizard-pick-drop');
      if (dropBtn) {
        dropAbility(state, {
          classId: dropBtn.getAttribute('data-pick-class'),
          abilityName: dropBtn.getAttribute('data-pick-name')
        });
        renderAbilityPrimer();
        return;
      }
      const buyBtn = e.target.closest && e.target.closest('.wizard-pick-buy');
      if (buyBtn) {
        acquireAbility(state, {
          classId: buyBtn.getAttribute('data-pick-class'),
          abilityName: buyBtn.getAttribute('data-pick-name'),
          type: buyBtn.getAttribute('data-pick-type'),
          crossClass: buyBtn.getAttribute('data-pick-cross') === '1'
        });
        renderAbilityPrimer();
        return;
      }
      const removeBtn = e.target.closest && e.target.closest('.wizard-perk-remove');
      if (removeBtn) {
        state.perk = '';
        state.perkName = '';
        state.perkAbilityName = null;
        renderAbilityPrimer();
        return;
      }
      const btn = e.target.closest && e.target.closest('.wizard-perk-btn');
      if (!btn) return;
      state.perkAbilityName = btn.getAttribute('data-ability-name') || null;
      renderAbilityPrimer();
      // Focus the freshly-rendered inline editor so the user can start
      // typing immediately.
      const editor = abilityPrimerList.querySelector('[data-wizard-perk-editor]');
      if (editor) editor.focus();
    });
    abilityPrimerList.addEventListener('input', (e) => {
      if (!e.target.closest) return;
      const nameInput = e.target.closest('[data-wizard-perk-name]');
      if (nameInput) state.perkName = nameInput.value;
      const ta = e.target.closest('[data-wizard-perk-editor]');
      if (ta) state.perk = ta.value;
    });
  }
  if (isPublicEl) {
    isPublicEl.addEventListener('change', () => {
      state.isPublic = !!isPublicEl.checked;
    });
  }
  if (hideFromSearchEl) {
    hideFromSearchEl.addEventListener('change', () => {
      state.hideFromSearch = !!hideFromSearchEl.checked;
    });
  }

  // ---------- Submit ----------

  // A drafted character is built from the cards sorted on the draft page,
  // not from this wizard's class-builder/gear state (those steps are hidden).
  // The route has already checked these cards against the re-derived draft.
  const draftRows = (kind) => (draftFlow && Array.isArray(DATA.draft.picks[kind]))
    ? DATA.draft.picks[kind].map((p) => ({
        name: p.name,
        class_id: p.classId || null,
        // An ability pick the board left unbought. undefined means acquired,
        // which is what a pick from an older link (with no flag) reads as.
        acquired: p.acquired
      }))
    : [];
  // A drafted Signature as a gear row, carrying the Enchantment and Mods
  // bought on the draft board. `enchantment: null` is explicit for the same
  // reason the ordinary gear rows below send it.
  const draftGearRows = (kind) => (draftFlow && Array.isArray(DATA.draft.picks[kind]))
    ? DATA.draft.picks[kind].map((p) => ({
        name: p.name,
        class_id: p.classId || null,
        enchantment: p.enchantment || null,
        mods: Array.isArray(p.mods) ? p.mods : []
      }))
    : [];

  // Reshape the wizard's localStorage-shaped state into the payload that
  // createCharacter (in models/character.js) expects. Mirrors the field
  // names on the expert form at views/character-form.handlebars so the
  // server-side handler is a thin shim.
  const serializePayload = () => {
    missionsForLevel(state.level || 1, progressionForState());
    const combined = (typeof getCombinedStats === 'function') ? getCombinedStats() : (state.stats || {});
    const payload = {
      name: (state.name || '').trim(),
      class_id: state.classId,
      // Aspiring invents a one-off class rather than picking one, so there is
      // no classes row to point at: class_id stays null and the name lands in
      // characters.class, with the prose in the pseudo_class_* columns.
      pseudo_class: DATA.mode === 'aspiring' ? {
        name: (state.pseudoClass && state.pseudoClass.name || '').trim(),
        tagline: (state.pseudoClass && state.pseudoClass.tagline || '').trim(),
        description: (state.pseudoClass && state.pseudoClass.description || '').trim()
      } : null,
      // The three Signatures this invented Class is made of (pg. 90). The
      // draft flow takes them straight from the drafted picks; the ordinary
      // wizard reads its step-1 builder. Derived from neither state.gear nor
      // a fourth Signature bought in the shop: the server prices that one at
      // the cross-class tier precisely because it is not part of the Class.
      aspiring_signatures: DATA.mode === 'aspiring'
        ? (draftFlow ? draftRows('signature') : aspiringPool())
        : undefined,
      // The Random Draft this build was made from; the server checks every
      // card against it. Absent for an ordinary build.
      draft_seed: (DATA.draft && DATA.draft.seed) || undefined,
      level: state.level || 1,
      completed_missions: state.successfulMissions || 0,
      appearance: state.appearance || '',
      background: state.background || '',
      // The free-form Perk for a v1 class. services/character/input.js keeps
      // `perks` only on v1 characters, so it is safe to send unconditionally.
      perks: state.perk || '',
      is_public: state.isPublic !== false, // default true on the wizard
      hide_from_search: !!state.hideFromSearch,
      creator_mode: state.mode || null,
      // What the character did not spend. The server recomputes this for V1
      // economies in CharacterService.createCharacter, so this is the client's
      // agreeing figure rather than the authority -- but it must agree, or the
      // player is shown one number and stored another.
      commissary_reward: Math.max(0, getMerxBudget() - getMerxSpent()),
      // 3 trait rows. Use trait0/trait1/trait2 keys — the model pulls these
      // out before insert and writes them to the traits table.
      trait0: state.traits[0] || null,
      trait1: state.traits[1] || null,
      trait2: state.traits[2] || null,
      // Each Trait's Stat, sent alongside its name in every economy (even
      // advent, which has no stat picker but still needs a self-made word
      // resolved) -- shapeTrait falls back to the 48-word vocabulary when
      // this is absent, but a submitted Stat wins when present.
      trait0_stat: getTraitStat(0),
      trait1_stat: getTraitStat(1),
      trait2_stat: getTraitStat(2)
    };
    // Combined stats: the model's createCharacter passes unknown fields
    // through to the insert; the characters table has 12 stat int columns.
    DATA.statList.forEach((stat) => {
      payload[stat] = combined[stat] || 0;
    });
    // The attached Perk as an Ability Perk row. class_ability_id is the
    // ability NAME: remapPerkAbilityIdsByName rewrites it to the freshly
    // inserted row id.
    if (attachesAbilityPerk(state)) {
      payload.ability_perks = [{
        class_ability_id: state.perkAbilityName,
        name: (state.perkName || '').trim() || null,
        text: state.perk.trim(),
        position: 0
      }];
    }
    // Class gear: each entry becomes a class_gear row via setCharacterGear.
    // The shape matches the model's normalizeGearItems ({name, class_id?}).
    // For aspirant and aspiring modes a pick may originate from another
    // class — every purchase records the class that prints it, so the
    // attribution is the entry's own class_id wherever it was bought.
    if (draftFlow) {
      // The drafted Signatures, class items and Aspiring extras alike, are
      // what the character walks out with: the board paid for all of them.
      const rows = [
        ...draftGearRows('signature'),
        ...draftGearRows('extraSignature')
      ];
      if (rows.length) payload.gear = rows;
    } else if (Array.isArray(state.gear) && state.gear.length) {
      payload.gear = state.gear.map((g) => {
        if (!g || !g.name) return null;
        // Each Signature carries what was bought on it. `enchantment: null` is
        // explicit rather than omitted: absence means "keep what is stored" to
        // save_character_atomic, and a character being created has nothing
        // stored to keep, so saying null states the intent rather than relying
        // on an empty row. A Default submits only its source -- the name and
        // description live on the class and mergeClassItems attaches them at
        // read time (services/character/repository.js:31-36), so copying them
        // here would store a second copy that a class edit could not reach.
        return {
          name: g.name,
          class_id: g.class_id || state.classId,
          enchantment: g.enchantment || null,
          mods: Array.isArray(g.mods) ? g.mods : []
        };
      }).filter(Boolean);
    }
    // Common items: array of strings, normalized server-side.
    if (draftFlow) {
      const commons = draftRows('common').map((r) => r.name).filter(Boolean);
      if (commons.length) payload.common_items = commons;
    } else if (Array.isArray(state.commonItems) && state.commonItems.length) {
      payload.common_items = state.commonItems
        .map((i) => i && i.name ? i.name : null)
        .filter(Boolean);
    }
    // Class abilities: the Core roster the chosen class prints is what a
    // character starts with, waived up to PERKS.freeCoreAbilities and charged
    // the own-Core price for every row past it (see perksSpent). Anything
    // beyond that -- an own-class Advanced Ability, or a Cross-Class Core or
    // Advanced from another unlocked class -- is what state.acquiredAbilities
    // holds: the aspirant ability shop's purchases (renderAbilityShop) for a
    // classed character, or this economy's three class-builder picks for an
    // aspiring one. We send abilities as {name, class_id, type} so the
    // server's normalizeAbilityItems + setCharacterAbilities writes rows into
    // public.class_abilities. `type` must be explicit on every row: an absent
    // one means "keep whatever is stored" to the reconcile path, not 'core'.
    // Aspiring is class-less: its Class is the three picks from
    // state.classBuild.coreAbilities + .advancedAbility, each potentially
    // from a different unlocked class. Those picks and what the character
    // actually owns are different things (pg. 90 step 3b: the picks need not
    // be acquired "immediately (or at all)"), so they go into separate keys.
    const c = (typeof selectedClass === 'function') ? selectedClass() : null;
    // Shared by both branches: whatever has been bought beyond the free Core
    // roster, each row already carrying its own class_id and tier. Aspiring
    // is the only economy this concats onto its own picks rather than a free
    // roster -- aspiring's roster IS its three picks, and PERKS.freeCoreAbilities
    // grants aspiring no free allowance to waive their price against; advent
    // never populates state.acquiredAbilities, since renderAbilityShop offers
    // it no shop to buy from, so this is a no-op there.
    const acquiredRows = (state.acquiredAbilities || []).map((a) => (a && a.classId && a.abilityName
      ? { class_id: a.classId, name: a.abilityName, type: a.type === 'advanced' ? 'advanced' : 'core' }
      : null)).filter(Boolean);
    if (DATA.mode === 'aspiring') {
      if (draftFlow) {
        // The drafted ability picks always define the invented Class. Which of
        // them the character ACQUIRES is a separate question, and the draft
        // board answers it per pick: a pick the player left unticked still
        // defines the class but is not bought (pg. 90 step 3b, "not
        // immediately (or at all)").
        //
        // The server REFUSES a character that spends more Perks than it
        // earned, and the Aspiring grant (3) is deliberately short of buying
        // all three picks (1 + 1 + 2 = 4), so the unbought picks must not be
        // sent as acquired.
        const picks = [
          ...draftRows('core').map((r) => ({ ...r, type: 'core' })),
          ...draftRows('advanced').map((r) => ({ ...r, type: 'advanced' }))
        ];
        // `acquired` is the board's per-pick toggle; it is not a column, so
        // it is stripped from what is sent. A pick with no flag (an older
        // link) counts as acquired.
        const row = ({ acquired, ...rest }) => rest;
        payload.aspiring_abilities = picks.map(row);
        payload.abilities = picks.filter((p) => p.acquired !== false).map(row);
      } else {
        const build = state.classBuild || {};
        const picks = [];
        (build.coreAbilities || []).forEach((slot) => {
          if (slot && slot.classId && slot.abilityName) {
            picks.push({ class_id: slot.classId, name: slot.abilityName, type: 'core' });
          }
        });
        if (build.advancedAbility && build.advancedAbility.classId && build.advancedAbility.abilityName) {
          picks.push({
            class_id: build.advancedAbility.classId,
            name: build.advancedAbility.abilityName,
            type: 'advanced'
          });
        }
        payload.aspiring_abilities = picks;
        payload.abilities = acquiredRows;
      }
    } else {
      const abilityList = c && c.abilities;
      const coreRows = (c && Array.isArray(abilityList))
        ? abilityList.map((a) => (a && a.name
            ? { name: a.name, class_id: state.classId, type: 'core' }
            : null)).filter(Boolean)
        : [];
      // An Aspirant's Core abilities come with its class; its one Perk does
      // not buy an Advanced ability, so no drafted Advanced is added here.
      const abilities = coreRows.concat(acquiredRows);
      if (abilities.length) payload.abilities = abilities;
    }
    return payload;
  };

  // The Submit button carries hx-post="/characters/wizard" (see
  // views/character-wizard.handlebars), so the request rides the app's global
  // htmx:configRequest pipeline in public/js/app.js — which attaches the
  // Authorization *and* Refresh-Token headers, so an expired-but-refreshable
  // session is renewed instead of bounced. Server-side validation/save errors
  // render into #alerts via sendError's HX-Retarget, and on success the server
  // replies with an HX-Location header that htmx follows to the new character
  // — identical to the expert create form. The button is disabled until the
  // wizard is valid (updateSubmitButton), which gates the request client-side.
  //
  // The Submit button's hx-vals calls CharacterWizard.buildSubmitPayload() at
  // request time to serialize the wizard's localStorage-shaped state into the
  // payload createCharacter expects (mirrors the field names on
  // views/character-form.handlebars). It also flushes the latest field edits
  // into state and persists the draft first, so the server sees values the
  // user may have typed without blurring.
  const buildSubmitPayload = () => {
    state.stats = getCombinedStats();
    if (appearanceEl) state.appearance = appearanceEl.value;
    if (backgroundEl) state.background = backgroundEl.value;
    if (nameEl) state.name = (nameEl.value || '').trim();
    writeStorage(state);
    return serializePayload();
  };

  // Fired from the Submit button's hx-on::after-request on success: drop the
  // saved draft now that the character exists server-side, so returning to the
  // creator doesn't offer to restore a character that's already been saved.
  const onSubmitSuccess = () => {
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) { /* non-fatal */ }
  };

  // ---------- Init ----------
  // Aspiring hides the kiosk — skip kiosk/selected-panel renders there.
  if (DATA.mode !== 'aspiring') {
    renderKiosk();
    renderSelectedPanel();
  }
  renderSummary();
  // Refresh step 2 first if we're resuming a draft past step 1, so the
  // personality selects and stat grid reflect stored picks before showStep
  // reveals the panel. Same trick for the step 3 primer, step 4 gear, and
  // step 5 textareas.
  // A drafted build starts on its first step (Personality & Stats); the
  // ordinary wizard starts on class selection. A resumed draft in the same
  // flow keeps whatever step it had.
  if (!FLOW_STEPS.includes(state.step)) state.step = FLOW_STEPS[0];
  if (DATA.mode === 'aspiring' && !draftFlow) {
    // Aspiring's step 1 owns the pseudo-class form + 6-slot builder.
    // The stored name is the FULL "Aspiring <suffix>" — strip the prefix
    // back off before seeding the input, since the user types only the suffix.
    if (pseudoClassNameEl) {
      const stored = (state.pseudoClass && state.pseudoClass.name) || '';
      pseudoClassNameEl.value = stored.startsWith('Aspiring ')
        ? stored.slice('Aspiring '.length)
        : stored;
    }
    if (pseudoClassTaglineEl) pseudoClassTaglineEl.value = (state.pseudoClass && state.pseudoClass.tagline) || '';
    if (pseudoClassDescriptionEl) pseudoClassDescriptionEl.value = (state.pseudoClass && state.pseudoClass.description) || '';
    renderBuilderStep();
    updateBuilderGate();
  }
  if (state.step === 2) refreshStep2();
  if (state.step === 3) renderAbilityPrimer();
  if (state.step === 4) refreshStep4();
  if (state.step === 5) refreshStep5();
  showStep(state.step);
  // Submit gate depends on class + name; both can be in flux during init.
  updateSubmitButton();

  // Center the initial (or random) class synchronously, then snap the ring
  // onto it. Scrolling no longer mutates state.classId, so the ring tracks
  // the card we set here (and any later arrow-key step) instead of the
  // whichever card happens to be under the kiosk's center line.
  // On a fresh page load, pick a random class so the kiosk pre-scrolls to
  // something interesting. Order of preference:
  //   1. state.classId from a stored draft (so refreshes don't re-roll a
  //      class the user already picked).
  //   2. ?class=... on the URL (preselected class).
  //   3. Random pick from the class list.
  // Aspiring is class-less — skip the class pick so selectedClass() stays
  // null and the gear/ability pulls come from the builder on step 3.
  let initialId = null;
  if (DATA.mode !== 'aspiring') {
    const startingId = (state.classId && classesById[state.classId])
      ? state.classId
      : (DATA.preselectedClassId && classesById[DATA.preselectedClassId] ? DATA.preselectedClassId : null);
    // The active tab follows a draft/preselected class into its section;
    // with neither, it starts on the first non-empty section in order, and
    // the random pick is drawn from that section alone.
    if (startingId) {
      activeSection = sectionOf(classesById[startingId]);
      initialId = startingId;
    } else {
      activeSection = nonEmptySections()[0];
      const sectionClasses = DATA.classes.filter((c) => sectionOf(c) === activeSection);
      initialId = sectionClasses[Math.floor(Math.random() * sectionClasses.length)].id;
    }
    renderKioskTabs();
    setClassId(initialId);
    applySearch();
    renderSelectedPanel();
    renderSummary();
  }
  // Defer the initial scroll to the next frame so the kiosk and its
  // children have their final layout dimensions. Without this, the first
  // call to getBoundingClientRect on the kiosk can return a 0-width rect
  // and the random card ends up off-screen. A single delayed retry guards
  // against cards' art images still loading and shifting the track width
  // a beat after the first scroll. Skip entirely for aspiring — there's
  // no selected class to scroll to, and the kiosk is read-only.
  if (initialId) {
    requestAnimationFrame(() => {
      scrollToCard(initialId, false);
      positionRing();
    });
    setTimeout(() => {
      scrollToCard(initialId, false);
      positionRing();
      flashSelectedCard(initialId);
    }, 200);
  }

  // buildSubmitPayload / onSubmitSuccess are invoked from the Submit button in
  // views/character-wizard.handlebars; getState is a console debug handle.
  // getMerxBudget / getTotalPoints / getFreeBaseCount / validateBuilder are
  // exposed for the same reason -- pure reads the test harness needs to
  // reach. syncBaseGear touches only state (no DOM), so it's exposed too --
  // the test harness never visits step 4's DOM, and this is the only way to
  // exercise what it actually loads into state.gear.
  return {
    buildSubmitPayload,
    serializePayload,
    onSubmitSuccess,
    getState: () => state,
    // Step navigation is exposed so tests can walk the flow without needing
    // a fixture that mirrors every panel of the real template.
    showStep,
    saveAndGoNext,
    goBack,
    getMerxBudget,
    getMerxSpent,
    getTotalPoints,
    getFreeBaseCount: freeBaseCount,
    validateBuilder,
    syncBaseGear,
    renderGearStep,
    buySignature,
    setEnchantment,
    removeSignature,
    getPendingConfirmation,
    confirmPending,
    cancelPending,
    getShopPool,
    pickShopItem,
    perksSpent,
    perksRemaining,
    canAcquire,
    acquireAbility,
    dropAbility,
    renderAbilityPrimer,
    renderAbilityShop,
    abilityShopEntries
  };
})();
