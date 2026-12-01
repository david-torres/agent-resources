// Alpine.data() registrations.
//
// This file MUST load before the Alpine CDN tag in head.handlebars.
// Alpine's CDN build calls Alpine.start() inside a queueMicrotask that
// fires immediately after its own script tag — before the next deferred
// script — so an alpine:init listener registered later never runs.
//
// Unlike the character-* modules this is loaded from <head>, outside the
// hx-boost swap region, so it executes exactly once and can use const.

// Matches the slug rule the page editor's deleted inline script used,
// character-for-character: lowercase, trim, strip anything that is not a
// word character/space/dash, collapse whitespace runs to a dash, collapse
// dash runs to a dash, trim leading/trailing dashes. Word characters
// include underscore, and nothing here targets underscores separately, so
// underscores pass through untouched (e.g. "foo_bar" stays "foo_bar") --
// that is intentional, not an oversight; a version that folds underscores
// into dashes changes real slugs and silently flips the on-load "was this
// auto-generated" derivation below for any existing page whose title has
// an underscore.
//
// The `(value || '')` guard is new: the inline script always read from
// title.value (always a string), but this helper's callers include the
// pageSlug() seed values below, which come from {{json page.title}} and
// can be `null` for a brand-new page.
// statBudget's precomputed allotment for a level, with a blank or
// out-of-range level clamped onto the table rather than blanking the counter.
const allotmentAt = (allotmentByLevel, level) => {
  const clamped = Math.min(allotmentByLevel.length, Math.max(1, Math.floor(Number(level)) || 1));
  return allotmentByLevel[clamped - 1];
};

const slugify = (value) => (value || '')
  .toLowerCase()
  .trim()
  .replace(/[^\w\s-]/g, '')
  .replace(/\s+/g, '-')
  .replace(/-+/g, '-')
  .replace(/^-+|-+$/g, '');

// The one rule every stat block control obeys: clicking the block at
// 1-based position `slot` sets the stat to `slot`, EXCEPT that clicking the
// block you are already on steps DOWN by one -- that is how a stat reaches
// zero, and it matches what the wizard's grid already did when you clicked
// a point you had assigned.
//
// `floor` is the number of points the click may not take the stat below
// (class + personality points in the wizard; 0 everywhere else). `ceiling`
// is the highest total the click may produce (the per-stat cap, or the
// remaining point budget, whichever binds first).
//
// Exported on `window` rather than closed over because
// public/js/character-wizard.js renders its own imperative grid and has to
// apply the identical rule. Two copies of this arithmetic is exactly how
// the wizard and the editor would drift apart. alpine-components.js is a
// deferred <head> script and character-wizard.js a deferred body script, so
// deferred-script document order guarantees this is defined first.
const resolveStatTarget = ({ slot, current, floor = 0, ceiling }) => {
  const target = slot === current ? slot - 1 : slot;
  return Math.max(floor, Math.min(target, ceiling));
};

// The wizard's half of the same rule. Its grid is imperative and its boxes
// carry a 0-BASED `data-slot`, and its floor and ceiling are functions of
// class points, personality points, the per-stat cap, and what is left of
// the point budget. Building those four arguments is exactly where an
// off-by-one can hide -- `slot + 1` in particular -- so the construction
// lives here, next to the rule and inside the tested unit, rather than in
// public/js/character-wizard.js, which has no unit tests and cannot be
// mounted under jsdom. character-wizard.js gathers the state; this decides
// what a click means.
//
// Takes the raw 0-based data-slot; returns the stat's new TOTAL (class +
// personality + user points), which is what the caller subtracts its class
// and personality points from to get the user portion.
const resolveWizardTarget = ({ slot, cp = 0, pp = 0, up = 0, remaining = 0, cap }) =>
  resolveStatTarget({
    // data-slot is 0-based; resolveStatTarget speaks 1-based positions.
    slot: slot + 1,
    current: cp + pp + up,
    // Class- and personality-assigned points are the floor: no click can
    // take the stat below them.
    floor: cp + pp,
    // Whichever binds first -- the per-stat cap for this level, or what the
    // remaining budget can actually pay for.
    ceiling: Math.min(cap, cp + pp + up + remaining)
  });

window.StatBlocks = { resolveStatTarget, resolveWizardTarget };

// Field naming for the class form's repeatable ability editor.
//
// The index in a field name IS the print order -- routes/classes.js reads
// `abilities[0][notes][0][children][0][text]` back into a jsonb array in
// exactly that order -- so after any add or remove every name is rebuilt from
// the row's current DOM position rather than patched. A gap or a duplicate
// index silently reorders or overwrites an ability on save.
//
// The rows themselves are server-rendered and stay that way; see the comment
// in views/class-form.handlebars for why this is not an x-for.
const renumberAbilityFields = (root) => {
  root.querySelectorAll('[data-ability-row]').forEach((abilityRow, ai) => {
    const heading = abilityRow.querySelector('[data-ability-heading]');
    if (heading) heading.textContent = `Ability ${ai + 1}`;

    // The id moves with the name. A cloned row arrives carrying the
    // prototype's ids, and two controls sharing an id point every duplicated
    // <label for> at whichever one the browser finds first -- so clicking
    // "Name" on the fourth ability would focus the first ability's field.
    // The hidden pronunciation field has no id and no label; it is skipped.
    abilityRow.querySelectorAll('[data-field]').forEach((field) => {
      const key = field.dataset.field;
      field.name = `abilities[${ai}][${key}]`;
      if (!field.id) return;
      field.id = `ability-${key.replace(/_/g, '-')}-${ai}`;
      const label = abilityRow.querySelector(`[data-label-for="${key}"]`);
      if (label) label.htmlFor = field.id;
    });

    abilityRow.querySelectorAll('[data-meter-row]').forEach((meterRow, mi) => {
      meterRow.querySelectorAll('[data-meter-field]').forEach((field) => {
        field.name = `abilities[${ai}][meters][${mi}][${field.dataset.meterField}]`;
      });
    });

    abilityRow.querySelectorAll('[data-note-row]').forEach((noteRow, ni) => {
      noteRow.querySelectorAll('[data-note-field]').forEach((field) => {
        field.name = `abilities[${ai}][notes][${ni}][${field.dataset.noteField}]`;
      });
      noteRow.querySelectorAll('[data-child-row]').forEach((childRow, ci) => {
        childRow.querySelectorAll('[data-child-field]').forEach((field) => {
          field.name = `abilities[${ai}][notes][${ni}][children][${ci}][${field.dataset.childField}]`;
        });
      });
    });

    abilityRow.querySelectorAll('[data-perk-row]').forEach((perkRow, pi) => {
      perkRow.querySelectorAll('[data-perk-field]').forEach((field) => {
        field.name = `abilities[${ai}][sample_perks][${pi}][${field.dataset.perkField}]`;
      });
    });
  });
};

// Field naming for the advanced-ability editor -- renumberAbilityFields over
// `advanced_abilities[...]` names and `[data-advanced-row]` rows.
//
// Each editor on the form is its own x-data root, so the inner attribute names
// they share (data-meter-row, data-note-row, data-child-row, data-perk-row) can
// never be reached across a boundary: every query below starts from the
// advanced editor's own root. The ids are the exception -- those are unique per
// document, not per root, so they carry their own `advanced-ability-` prefix.
const renumberAdvancedAbilityFields = (root) => {
  root.querySelectorAll('[data-advanced-row]').forEach((abilityRow, ai) => {
    const heading = abilityRow.querySelector('[data-ability-heading]');
    if (heading) heading.textContent = `Advanced Ability ${ai + 1}`;

    abilityRow.querySelectorAll('[data-field]').forEach((field) => {
      const key = field.dataset.field;
      field.name = `advanced_abilities[${ai}][${key}]`;
      if (!field.id) return;
      field.id = `advanced-ability-${key.replace(/_/g, '-')}-${ai}`;
      const label = abilityRow.querySelector(`[data-label-for="${key}"]`);
      if (label) label.htmlFor = field.id;
    });

    abilityRow.querySelectorAll('[data-meter-row]').forEach((meterRow, mi) => {
      meterRow.querySelectorAll('[data-meter-field]').forEach((field) => {
        field.name = `advanced_abilities[${ai}][meters][${mi}][${field.dataset.meterField}]`;
      });
    });

    abilityRow.querySelectorAll('[data-note-row]').forEach((noteRow, ni) => {
      noteRow.querySelectorAll('[data-note-field]').forEach((field) => {
        field.name = `advanced_abilities[${ai}][notes][${ni}][${field.dataset.noteField}]`;
      });
      noteRow.querySelectorAll('[data-child-row]').forEach((childRow, ci) => {
        childRow.querySelectorAll('[data-child-field]').forEach((field) => {
          field.name = `advanced_abilities[${ai}][notes][${ni}][children][${ci}][${field.dataset.childField}]`;
        });
      });
    });

    abilityRow.querySelectorAll('[data-perk-row]').forEach((perkRow, pi) => {
      perkRow.querySelectorAll('[data-perk-field]').forEach((field) => {
        field.name = `advanced_abilities[${ai}][sample_perks][${pi}][${field.dataset.perkField}]`;
      });
    });
  });
};

// Field naming for the class form's repeatable gear editor -- the same
// contract renumberAbilityFields implements, over `gear[...]` names and with a
// category <select> among the row's [data-field] controls.
//
// Each editor on the form is its own x-data root, so the shared inner attribute
// names (data-meter-row, data-note-row, data-child-row) can never be reached
// across a boundary: every query below starts from the gear editor's own
// root.
const renumberGearFields = (root) => {
  root.querySelectorAll('[data-gear-row]').forEach((gearRow, gi) => {
    const heading = gearRow.querySelector('[data-gear-heading]');
    if (heading) heading.textContent = `Gear ${gi + 1}`;

    // The id moves with the name. A cloned row arrives carrying the
    // prototype's ids, and two controls sharing an id point every duplicated
    // <label for> at whichever one the browser finds first -- so clicking
    // "Name" on the fourth item would focus the first item's field.
    gearRow.querySelectorAll('[data-field]').forEach((field) => {
      const key = field.dataset.field;
      field.name = `gear[${gi}][${key}]`;
      if (!field.id) return;
      field.id = `gear-${key}-${gi}`;
      const label = gearRow.querySelector(`[data-label-for="${key}"]`);
      if (label) label.htmlFor = field.id;
    });

    gearRow.querySelectorAll('[data-meter-row]').forEach((meterRow, mi) => {
      meterRow.querySelectorAll('[data-meter-field]').forEach((field) => {
        field.name = `gear[${gi}][meters][${mi}][${field.dataset.meterField}]`;
      });
    });

    gearRow.querySelectorAll('[data-note-row]').forEach((noteRow, ni) => {
      noteRow.querySelectorAll('[data-note-field]').forEach((field) => {
        field.name = `gear[${gi}][notes][${ni}][${field.dataset.noteField}]`;
      });
      noteRow.querySelectorAll('[data-child-row]').forEach((childRow, ci) => {
        childRow.querySelectorAll('[data-child-field]').forEach((field) => {
          field.name = `gear[${gi}][notes][${ni}][children][${ci}][${field.dataset.childField}]`;
        });
      });
    });

    // The enchantment is one object, not a list, so there is no index to
    // renumber -- only the item's own. It is kept out of the [data-field] loop
    // above because that loop emits flat `gear[gi][key]` names, which would
    // collapse the nesting.
    gearRow.querySelectorAll('[data-enchantment-field]').forEach((field) => {
      field.name = `gear[${gi}][default_enchantment][${field.dataset.enchantmentField}]`;
    });
  });
};

// Field naming for the class form's repeatable Expanded Tips editor -- two
// note-shaped lists, `player` and `conduit`, sharing one x-data root and one
// `expanded_tips[...]` column. Renumbering is scoped to the ONE audience's
// list (`[data-tip-list="${audience}"]`) rather than the whole root: the two
// lists share `[data-tip-row]`/`[data-child-row]` markers, so renumbering
// unscoped would renumber the audience that did not change right along with
// the one that did.
const renumberExpandedTipsFields = (root, audience) => {
  const list = root.querySelector(`[data-tip-list="${audience}"]`);
  if (!list) return;

  list.querySelectorAll('[data-tip-row]').forEach((tipRow, ti) => {
    tipRow.querySelectorAll('[data-tip-field]').forEach((field) => {
      field.name = `expanded_tips[${audience}][${ti}][${field.dataset.tipField}]`;
    });
    tipRow.querySelectorAll('[data-child-row]').forEach((childRow, ci) => {
      childRow.querySelectorAll('[data-child-field]').forEach((field) => {
        field.name = `expanded_tips[${audience}][${ti}][children][${ci}][${field.dataset.childField}]`;
      });
    });
  });
};

document.addEventListener('alpine:init', () => {
  // Title -> slug sync for the page editor. Stops as soon as the slug is
  // edited by hand. On load, a slug that still matches its title is
  // treated as auto-generated so it keeps following; one that differs is
  // treated as hand-written and left alone. Replaces a 43-line inline
  // script that tracked the same "was this auto-generated" flag in a
  // data-autoGenerated attribute.
  //
  // onTitle() re-arms auto-fill whenever the slug is empty, not just
  // while `auto` is already true -- the deleted script's condition was
  // `!slugInput.value || slugInput.dataset.autoGenerated === 'true'`.
  // Clearing a hand-edited slug back to '' and resuming typing in the
  // title must start it following again (the help text right below the
  // slug field promises exactly this: "Leave empty to auto-generate from
  // title"). Setting `auto = true` here matters as much as the fill
  // itself: without it, the very next keystroke sees `auto` still false
  // and `slug` no longer empty (just filled), so it would stop following
  // after a single refill instead of continuing to track the title.
  Alpine.data('pageSlug', (initialTitle, initialSlug) => ({
    title: initialTitle || '',
    slug: initialSlug || '',
    auto: !initialSlug || initialSlug === slugify(initialTitle),

    onTitle() {
      if (this.auto || !this.slug) {
        this.slug = slugify(this.title);
        this.auto = true;
      }
    }
  }));
  // Inline stats editor on the character show page. Replaces the old
  // vanilla-JS stats-editor module (now deleted).
  //
  // The save stays a fetch rather than becoming hx-patch: the endpoint
  // responds with JSON, so htmx would try to swap a JSON body into the
  // DOM. Changing the route is out of scope.
  Alpine.data('characterStats', (characterId, initialStats, budget, level) => ({
    editing: false,
    saving: false,
    error: '',
    stats: Object.assign({}, initialStats),
    root: null,

    init() {
      // Capture the x-data root here, not inside edit(). $el is bound to
      // whichever element invoked the current method — inside edit() that
      // is the Edit <button> itself (called via @click="edit()"), which has
      // no .stat-blocks descendants, so querySelector off $el there always
      // returns null and focus silently never moves. init() runs with $el
      // bound to the x-data root, which does contain the blocks.
      this.root = this.$el;
    },

    get total() {
      return Object.values(this.stats)
        .reduce((sum, value) => sum + (parseInt(value, 10) || 0), 0);
    },

    get spent() {
      return this.total + budget.capPlusesSpent;
    },

    get available() {
      return allotmentAt(budget.allotmentByLevel, level);
    },

    get remaining() {
      return this.available - this.spent;
    },

    edit() {
      this.error = '';
      this.editing = true;
      this.$nextTick(() => {
        // The blocks use a roving tabindex, so the one tabbable block per
        // stat is the right landing spot; the fallback covers the tick
        // before Alpine has evaluated :tabindex on a freshly-revealed
        // editor. Still scoped to this.root, not $el, for the reason in
        // init() above: $el inside edit() is the Edit button, which
        // contains no blocks at all.
        const first = this.root.querySelector('.stat-blocks [role="radio"][tabindex="0"]')
          || this.root.querySelector('.stat-blocks [role="radio"]');
        if (first) first.focus();
      });
    },

    cancel() {
      this.error = '';
      this.editing = false;
      this.stats = Object.assign({}, initialStats);
    },

    save() {
      this.error = '';
      this.saving = true;

      // Coerce to integers and clamp to [0, 20], matching the range the
      // old module enforced before PATCHing.
      const payload = {};
      Object.keys(this.stats).forEach((stat) => {
        let n = parseInt(this.stats[stat], 10);
        if (isNaN(n) || n < 0) n = 0;
        if (n > 20) n = 20;
        payload[stat] = n;
      });

      return fetch('/characters/' + encodeURIComponent(characterId) + '/stats', {
        method: 'PATCH',
        headers: Object.assign(CharacterCommon.getAuthHeader(), {
          'Accept': 'application/json',
          'Content-Type': 'application/json'
        }),
        body: JSON.stringify(payload)
      }).then((res) => {
        if (!res.ok) {
          return res.text().then((text) => {
            throw new Error(text || ('HTTP ' + res.status));
          });
        }
        window.location.reload();
      }).catch((err) => {
        this.error = 'Save failed: ' + ((err && err.message) || 'Unknown error');
      }).finally(() => {
        this.saving = false;
      });
    }
  }));

  // Star-rating stat selector. Backs every stat-editing surface: the inline
  // stats editor, the level-up modal, the character form, and the class
  // form. Replaces the number inputs all four used to render.
  //
  // `value` is the committed points, `preview` the block the pointer is
  // currently over (or null). `previewValue` deliberately runs the hovered
  // block through the same resolveStatTarget the click uses, so the preview
  // shows what will HAPPEN, not merely what is under the cursor -- hovering
  // the block you are already on previews one lower, because that is what
  // clicking it does.
  //
  // Keyboard commits immediately rather than previewing: arrowing IS the
  // preview, and a focus-driven preview would fight the click preview for
  // the same `preview` slot every time focusBlock() moved focus after a
  // click.
  Alpine.data('statBlocks', (initial, max, stat, expandable = false) => ({
    value: parseInt(initial, 10) || 0,
    preview: null,
    max: expandable ? Math.min(max, Math.max(5, parseInt(initial, 10) || 0)) : max,
    limit: max,
    stat: stat,

    addBlock() {
      if (this.max < this.limit) this.max += 1;
    },

    // A stat already above `max` (the editor historically allowed 0-20) can
    // step DOWN through the blocks but must never be raised by them, so the
    // ceiling floats up to the current value and ratchets back down as the
    // value falls.
    get ceiling() {
      return Math.max(this.max, this.value);
    },

    get previewValue() {
      if (this.preview === null) return null;
      return resolveStatTarget({
        slot: this.preview, current: this.value, floor: 0, ceiling: this.ceiling
      });
    },

    // Returns an OBJECT, not a class string, because the partial's blocks
    // are server-rendered and already carry `is-set`/`is-empty` in the
    // markup Alpine finds. Alpine's string form only tracks the classes it
    // added itself and can remove only those, so a served `is-set` could
    // never be taken off again -- a block restored from an hx-boost history
    // snapshot would be stuck filled. The object form adds and removes by
    // truthiness regardless of who put the class there.
    boxClass(i) {
      const shown = this.previewValue;
      const previewing = shown !== null;
      return {
        'is-preview': previewing && i <= shown,
        'is-set': !previewing && i <= this.value,
        'is-empty': previewing ? i > shown : i > this.value
      };
    },

    tabIndex(i) {
      // Roving tabindex: the grid costs one tab stop per stat, exactly what
      // the 12 number inputs it replaces cost.
      return i === Math.max(1, Math.min(this.value, this.max)) ? 0 : -1;
    },

    set(i) {
      this.commit(resolveStatTarget({
        slot: i, current: this.value, floor: 0, ceiling: this.ceiling
      }));
      this.focusBlock(this.value);
    },

    commit(next) {
      const clamped = Math.max(0, Math.min(next, this.ceiling));
      this.preview = null;
      if (clamped === this.value) return;
      this.value = clamped;
      // Surfaces without Alpine state (the level-up modal) read the hidden
      // input, which fires no native `input` event when set programmatically.
      // Deferred to $nextTick: Alpine's own :value effect on that hidden
      // input hasn't flushed to the DOM yet at the point `value` is
      // assigned, so a listener that (like the level-up modal's) re-reads
      // every hidden input synchronously would sum the stale value for
      // whichever stat just changed -- one interaction behind -- if the
      // event went out before the DOM write it's reporting.
      this.$nextTick(() => {
        this.$dispatch('stat-change', { stat: this.stat, value: this.value });
      });
    },

    focusBlock(n) {
      const idx = Math.max(1, Math.min(n, this.max));
      this.$nextTick(() => {
        const el = this.$root.querySelectorAll('[role="radio"]')[idx - 1];
        if (el) el.focus();
      });
    },

    key(e) {
      if (e.target.closest('button')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        const all = Array.prototype.slice.call(this.$root.querySelectorAll('[role="radio"]'));
        const idx = all.indexOf(e.target);
        if (idx === -1) return;
        e.preventDefault();
        this.set(idx + 1);
        return;
      }
      let next;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = this.value - 1;
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = this.value + 1;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = this.max;
      else return;
      // Otherwise arrows scroll the page out from under the control.
      e.preventDefault();
      this.commit(next);
      this.focusBlock(this.value);
    }
  }));

  // Bulma modal shell. Replaces App.openModal / App.closeModal.
  //
  // Listens on the window so code outside Alpine can drive it:
  //   window.dispatchEvent(new CustomEvent('open-modal', { detail: 'levelUp' }))
  // That is how public/js/character-level-up.js opens its modal without
  // being rewritten.
  //
  // Factored out (not registered directly) so `clearingModal` below can
  // build on the exact same open/close guards instead of reimplementing
  // them -- the name-scoping check and the "already closed, don't double
  // -unlock the body" guard would otherwise have to be kept in sync by hand
  // in two places.
  //
  // `body.modal-open` is a DOCUMENT-level class owned by a COMPONENT-level
  // lifetime, and a page can hold several modals at once (class-view ships
  // two, my-classes renders one per row). A bare add/remove pair gets both
  // ends of that wrong: an hx-boost swap tears an open modal out of the DOM
  // without ever calling close(), so the class outlives the modal and rides
  // along to a page that has none -- while a teardown that dropped the class
  // unconditionally would unlock the body out from under a sibling modal that
  // is still open. So the class is DERIVED from one shared count of modals
  // that are currently open, and every transition (open, close, teardown)
  // goes through that count.
  //
  // This is about not leaking stale state, not about restoring a scroll lock:
  // `body.modal-open { overflow: hidden }` never reaches the viewport, because
  // Bulma's minireset leaves <html> computing to `overflow: hidden scroll` and
  // overflow only falls through to <body> when <html>'s own is `visible`. The
  // lock has never worked in this app; fixing that is a separate decision.
  let openModals = 0;

  const syncBodyLock = () => {
    document.body.classList.toggle('modal-open', openModals > 0);
  };

  const modalBase = (name) => ({
    show: false,

    open(which) {
      if (which !== name) return;
      // Already open: re-opening must not count a second time, or the body
      // would stay locked after the one close() that follows.
      if (this.show) return;
      this.show = true;
      openModals += 1;
      syncBodyLock();
    },

    // which mirrors open()'s parameter but stays optional: every in-modal
    // @click="close()" call omits it and means "close me". The window
    // listener passes $event.detail explicitly so a close-modal broadcast
    // for a DIFFERENT modal's name doesn't close (or clear the body lock
    // for) this one.
    close(which) {
      if (which !== undefined && which !== name) return;
      if (!this.show) return;
      this.show = false;
      openModals -= 1;
      syncBodyLock();
    },

    // Alpine calls destroy() when the component's element leaves the DOM --
    // which is exactly what an hx-boost swap does to every modal on the page.
    // Delegating to close() (rather than stripping the class outright) gives
    // back only THIS modal's share of the count, so a sibling modal that is
    // still open keeps the body locked, and the guards above make a teardown
    // of an already-closed modal a no-op.
    destroy() {
      this.close();
    }
  });

  // Live Stat-plus counter on the edit form, seeded by statBudget
  // (util/stat-caps.js). The Level input sits outside this component and the
  // auto-calculate toggle swaps it via htmx without firing `input`, so the
  // level is re-read from #char-level after every swap as well.
  Alpine.data('statBudget', (budget) => ({
    stats: { ...budget.stats },
    level: 1,

    init() {
      this.readLevel();
      this.onAfterSwap = () => this.readLevel();
      document.addEventListener('htmx:afterSwap', this.onAfterSwap);
    },

    destroy() {
      document.removeEventListener('htmx:afterSwap', this.onAfterSwap);
    },

    readLevel() {
      const input = document.getElementById('char-level');
      if (input) this.level = input.value;
    },

    onStatChange(event) {
      this.stats[event.detail.stat] = Number(event.detail.value) || 0;
    },

    onLevelInput(event) {
      if (event.target.id === 'char-level') this.level = event.target.value;
    },

    get spent() {
      return Object.values(this.stats).reduce((total, value) => total + value, 0) + budget.capPlusesSpent;
    },

    get available() {
      return allotmentAt(budget.allotmentByLevel, this.level);
    },

    get remaining() {
      return this.available - this.spent;
    }
  }));

  // Repeatable ability editor on the admin class form. It owns no state: the
  // rows are server-rendered with their real values and names, and this only
  // clones a blank row in or takes one out, then renumbers. That split is what
  // keeps the form correct before Alpine boots, if the Alpine CDN is blocked,
  // and across an hx-boost history restore.
  Alpine.data('abilityEditor', () => ({
    addAbility() {
      this.appendRow(this.$root, 'ability', '[data-ability-list]');
    },

    removeAbility($el) {
      this.removeRow($el, '[data-ability-row]');
    },

    addMeter($el) {
      this.appendRow($el.closest('[data-ability-row]'), 'meter', '[data-meter-list]');
    },

    removeMeter($el) {
      this.removeRow($el, '[data-meter-row]');
    },

    addNote($el) {
      this.appendRow($el.closest('[data-ability-row]'), 'note', '[data-note-list]');
    },

    removeNote($el) {
      this.removeRow($el, '[data-note-row]');
    },

    addChildNote($el) {
      this.appendRow($el.closest('[data-note-row]'), 'child', '[data-child-list]');
    },

    removeChildNote($el) {
      this.removeRow($el, '[data-child-row]');
    },

    addPerk($el) {
      this.appendRow($el.closest('[data-ability-row]'), 'perk', '[data-perk-list]');
    },

    removePerk($el) {
      this.removeRow($el, '[data-perk-row]');
    },

    // The prototypes live once at the editor root. Their contents are only
    // reachable through .content, so an inner list selector can never match
    // inside one by accident.
    appendRow(scope, prototype, listSelector) {
      const template = this.$root.querySelector(`template[data-prototype="${prototype}"]`);
      scope.querySelector(listSelector)
        .appendChild(template.content.firstElementChild.cloneNode(true));
      renumberAbilityFields(this.$root);
    },

    // The root is read BEFORE the removal: `$root` resolves by walking up from
    // `$el` to the nearest x-data, so once the row holding the button has left
    // the document it walks a detached tree and answers undefined.
    removeRow($el, rowSelector) {
      const root = this.$root;
      $el.closest(rowSelector).remove();
      renumberAbilityFields(root);
    }
  }));

  // The three Advanced Abilities on the admin class form -- abilityEditor over
  // `advanced_abilities[...]` names. It is a second component rather than a
  // parameterised one because the row markup it clones lives in its own
  // prototypes under its own x-data root, which is also what keeps the two
  // editors' shared inner attribute names from colliding.
  Alpine.data('advancedAbilityEditor', () => ({
    addAdvanced() {
      this.appendRow(this.$root, 'ability', '[data-advanced-list]');
    },

    removeAdvanced($el) {
      this.removeRow($el, '[data-advanced-row]');
    },

    addMeter($el) {
      this.appendRow($el.closest('[data-advanced-row]'), 'meter', '[data-meter-list]');
    },

    removeMeter($el) {
      this.removeRow($el, '[data-meter-row]');
    },

    addNote($el) {
      this.appendRow($el.closest('[data-advanced-row]'), 'note', '[data-note-list]');
    },

    removeNote($el) {
      this.removeRow($el, '[data-note-row]');
    },

    addChildNote($el) {
      this.appendRow($el.closest('[data-note-row]'), 'child', '[data-child-list]');
    },

    removeChildNote($el) {
      this.removeRow($el, '[data-child-row]');
    },

    addPerk($el) {
      this.appendRow($el.closest('[data-advanced-row]'), 'perk', '[data-perk-list]');
    },

    removePerk($el) {
      this.removeRow($el, '[data-perk-row]');
    },

    // The prototypes live once at the editor root -- this editor's own, not the
    // ability editor's, since $root scopes the lookup. Their contents are only
    // reachable through .content, so an inner list selector can never match
    // inside one by accident.
    appendRow(scope, prototype, listSelector) {
      const template = this.$root.querySelector(`template[data-prototype="${prototype}"]`);
      scope.querySelector(listSelector)
        .appendChild(template.content.firstElementChild.cloneNode(true));
      renumberAdvancedAbilityFields(this.$root);
    },

    // The root is read BEFORE the removal, for the reason abilityEditor records.
    removeRow($el, rowSelector) {
      const root = this.$root;
      $el.closest(rowSelector).remove();
      renumberAdvancedAbilityFields(root);
    }
  }));

  // Repeatable gear editor on the admin class form -- abilityEditor's twin over
  // `gear[...]` names. It owns no state either: the rows are server-rendered
  // with their real values, names and selected category, and this only clones a
  // blank row in or takes one out, then renumbers.
  Alpine.data('gearEditor', () => ({
    addGear() {
      this.appendRow(this.$root, 'gear', '[data-gear-list]');
    },

    removeGear($el) {
      this.removeRow($el, '[data-gear-row]');
    },

    addMeter($el) {
      this.appendRow($el.closest('[data-gear-row]'), 'meter', '[data-meter-list]');
    },

    removeMeter($el) {
      this.removeRow($el, '[data-meter-row]');
    },

    addNote($el) {
      this.appendRow($el.closest('[data-gear-row]'), 'note', '[data-note-list]');
    },

    removeNote($el) {
      this.removeRow($el, '[data-note-row]');
    },

    addChildNote($el) {
      this.appendRow($el.closest('[data-note-row]'), 'child', '[data-child-list]');
    },

    removeChildNote($el) {
      this.removeRow($el, '[data-child-row]');
    },

    // The prototypes live once at the editor root -- this editor's own, not the
    // ability editor's, since $root scopes the lookup. Their contents are only
    // reachable through .content, so an inner list selector can never match
    // inside one by accident.
    appendRow(scope, prototype, listSelector) {
      const template = this.$root.querySelector(`template[data-prototype="${prototype}"]`);
      scope.querySelector(listSelector)
        .appendChild(template.content.firstElementChild.cloneNode(true));
      renumberGearFields(this.$root);
    },

    // The root is read BEFORE the removal, for the reason abilityEditor records.
    removeRow($el, rowSelector) {
      const root = this.$root;
      $el.closest(rowSelector).remove();
      renumberGearFields(root);
    }
  }));

  // The OAuth consent page (views/oauth-consent.handlebars). Loads the
  // pending authorization's details, then approves or denies it and follows
  // the redirect Supabase hands back. Everything that talks to Supabase's
  // oauth endpoints lives behind App.oauth (public/js/app.js), which owns
  // the supabase-js client; this component only drives the UI states.
  const OAUTH_SCOPE_LABELS = {
    openid: 'Confirm who you are',
    email: 'See your email address',
    profile: 'See your name and basic profile',
    offline_access: 'Stay connected when you are not using it'
  };
  const EXPIRED_AUTHORIZATION = 'This authorization request has expired or is invalid. Start the connection again from the app.';
  const UNEXPECTED_ERROR = 'An unexpected error occurred. Please try again.';

  // The host a redirect_uri points at, for display only. Returns '' when
  // there is nothing to show rather than throwing, since the value comes
  // from an OAuth client's own (attacker-controllable) registration.
  const _redirectHost = (uri) => {
    try {
      return new URL(uri).host;
    } catch {
      return '';
    }
  };

  Alpine.data('oauthConsent', (authorizationId) => ({
    state: 'loading',
    error: '',
    clientName: '',
    email: '',
    scopes: [],
    redirectHost: '',
    busy: false,

    async load() {
      if (!authorizationId) return this.fail('This link is missing its authorization request. Start the connection again from the app.');
      try {
        const { data, error } = await App.oauth.getAuthorizationDetails(authorizationId);
        if (error || !data) return this.fail(EXPIRED_AUTHORIZATION);
        if (data.redirect_url) return this.leave(data.redirect_url);
        this.clientName = data.client?.name || 'An application';
        this.email = data.user?.email || '';
        this.scopes = String(data.scope || '').split(/\s+/).filter(Boolean).map((scope) => OAUTH_SCOPE_LABELS[scope] || scope);
        this.redirectHost = _redirectHost(data.redirect_uri);
        this.state = 'ready';
      } catch (err) {
        this.reportUnexpected(err);
      }
    },

    async decide(action) {
      this.busy = true;
      try {
        const call = action === 'approve' ? App.oauth.approveAuthorization : App.oauth.denyAuthorization;
        const { data, error } = await call(authorizationId);
        if (error || !data?.redirect_url) return this.fail(EXPIRED_AUTHORIZATION);
        this.leave(data.redirect_url);
      } catch (err) {
        this.reportUnexpected(err);
      }
    },

    // Clients register their own redirect_uri through open dynamic client
    // registration, so it is attacker-controlled. Only ever navigate to an
    // http(s) target -- never javascript:, data:, or anything else a
    // malicious client could hand back for us to execute or render as this
    // signed-in user.
    leave(url) {
      let target;
      try {
        target = new URL(url, window.location.href);
      } catch {
        return this.fail(EXPIRED_AUTHORIZATION);
      }
      if (target.protocol !== 'http:' && target.protocol !== 'https:') return this.fail(EXPIRED_AUTHORIZATION);
      this.state = 'redirecting';
      window.location.assign(url);
    },

    // err.userFacing marks messages that are already safe to show verbatim
    // (see App's _oauthApi in app.js); anything else might be a raw
    // network/library error, so show a generic message and log the real one.
    reportUnexpected(err) {
      console.error(err);
      this.fail(err && err.userFacing ? err.message : UNEXPECTED_ERROR);
    },

    fail(message) {
      this.busy = false;
      this.state = 'error';
      this.error = message;
    }
  }));

  // Repeatable Expanded Tips editor on the admin class form -- two note-shaped
  // lists, `player` and `conduit`, under one x-data root. Owns no state: the
  // rows are server-rendered with their real values and names, and this only
  // clones a blank row in or takes one out, then renumbers the audience that
  // changed.
  Alpine.data('expandedTipsEditor', () => ({
    addTip(audience) {
      this.appendRow(this.$root, `tip-${audience}`, `[data-tip-list="${audience}"]`, audience);
    },

    removeTip($el, audience) {
      this.removeRow($el, '[data-tip-row]', audience);
    },

    addChildTip($el, audience) {
      this.appendRow($el.closest('[data-tip-row]'), `child-${audience}`, '[data-child-list]', audience);
    },

    removeChildTip($el, audience) {
      this.removeRow($el, '[data-child-row]', audience);
    },

    // The prototypes live once at the editor root, one pair per audience since
    // the audience is baked into the row's names rather than passed at clone
    // time. Their contents are only reachable through .content, so an inner
    // list selector can never match inside one by accident.
    appendRow(scope, prototype, listSelector, audience) {
      const template = this.$root.querySelector(`template[data-prototype="${prototype}"]`);
      scope.querySelector(listSelector)
        .appendChild(template.content.firstElementChild.cloneNode(true));
      renumberExpandedTipsFields(this.$root, audience);
    },

    // The root is read BEFORE the removal, for the reason abilityEditor records.
    removeRow($el, rowSelector, audience) {
      const root = this.$root;
      $el.closest(rowSelector).remove();
      renumberExpandedTipsFields(root, audience);
    }
  }));

  Alpine.data('modal', modalBase);

  // A modal that also blanks a result target when it actually closes --
  // e.g. the class-view unlock-code modal, which must not show a
  // previously-generated code on reopen. Replaces the
  // data-clear-on-close/data-clear-target attribute contract that only
  // App.closeModal used to honour.
  //
  // Built on modalBase so name-scoping and the double-close guard aren't
  // reimplemented here. closeAndClear() captures `wasOpen` before
  // delegating to close(which) so the clear only fires when THIS call
  // actually transitioned the modal from open to closed:
  //   - a real close (background/delete/footer/Escape) -> clears
  //   - Escape while a DIFFERENT modal is open (this one already closed)
  //     -> wasOpen is false -> no spurious clear
  //   - a close-modal broadcast for a different name while this one is
  //     open -> close(which) returns early on the name mismatch, show
  //     stays true -> skips the clear along with the close
  Alpine.data('clearingModal', (name) => ({
    ...modalBase(name),

    closeAndClear(which) {
      const wasOpen = this.show;
      this.close(which);
      if (wasOpen && !this.show && this.$refs.result) this.$refs.result.innerHTML = '';
    }
  }));

  // The in-app bug reporter (views/partials/feedback-widget.handlebars).
  //
  // Built on modalBase so its open/close goes through the same shared
  // body-lock count every other modal uses. Everything that touches the
  // browser's own state -- console buffer, environment, screenshot, the
  // authenticated POST -- lives in App (public/js/app.js), which owns the
  // auth token; this component only decides WHEN to ask for it.
  Alpine.data('feedbackWidget', () => ({
    ...modalBase('feedback'),

    kind: 'bug',
    title: '',
    description: '',
    // Diagnostics are opt-in and default to off. Nothing about the user's
    // browser leaves the page unless they tick the box for it.
    withScreenshot: false,
    withBrowserInfo: false,
    withConsoleLog: false,

    screenshotDataUrl: '',
    screenshotBlob: null,
    // Snapshots taken when the box is ticked, so what the preview shows is
    // exactly what gets sent -- not whatever the page logged in between.
    browserInfo: null,
    consoleEntries: [],
    capturing: false,
    submitting: false,
    error: '',
    issueUrl: '',

    get isBug() {
      return this.kind === 'bug';
    },

    reset() {
      this.kind = 'bug';
      this.title = '';
      this.description = '';
      this.withScreenshot = false;
      this.withBrowserInfo = false;
      this.withConsoleLog = false;
      this.discardScreenshot();
      this.browserInfo = null;
      this.consoleEntries = [];
      this.capturing = false;
      this.submitting = false;
      this.error = '';
      this.issueUrl = '';
    },

    // A submitted report leaves its issue link on screen; reopening the
    // widget is a NEW report, so the form starts clean every time.
    openReporter() {
      this.reset();
      this.open('feedback');
    },

    discardScreenshot() {
      this.screenshotDataUrl = '';
      this.screenshotBlob = null;
    },

    // Every diagnostic is previewed before it can be sent: a reporter should
    // never have to guess what a checkbox is about to publish.
    toggleBrowserInfo() {
      this.browserInfo = this.withBrowserInfo ? App.getBrowserInfo() : null;
    },

    toggleConsoleLog() {
      this.consoleEntries = this.withConsoleLog ? App.getConsoleLog() : [];
    },

    // Toggling the box is what captures -- and the capture is shown back as a
    // preview before anything is sent, so the user can see exactly what the
    // report would include and untick it if it holds something private.
    async toggleScreenshot() {
      if (!this.withScreenshot) {
        this.discardScreenshot();
        return;
      }
      this.capturing = true;
      this.error = '';
      try {
        const { dataUrl, blob } = await App.captureScreenshot();
        this.screenshotDataUrl = dataUrl;
        this.screenshotBlob = blob;
      } catch (err) {
        // Failing to capture must not silently ship a report with no image:
        // the box goes back off so the checkbox never claims more than is true.
        this.withScreenshot = false;
        this.discardScreenshot();
        this.error = (err && err.message) || 'The screenshot could not be captured.';
      } finally {
        this.capturing = false;
      }
    },

    async submit() {
      if (this.submitting) return;
      this.error = '';

      if (this.title.trim().length < 5) {
        this.error = 'Give the report a title of at least 5 characters.';
        return;
      }
      if (this.description.trim().length < 10) {
        this.error = 'Describe the problem or request in at least 10 characters.';
        return;
      }

      this.submitting = true;
      try {
        const result = await App.submitFeedback({
          kind: this.kind,
          title: this.title.trim(),
          description: this.description.trim(),
          screenshotBlob: this.isBug && this.withScreenshot ? this.screenshotBlob : null,
          browserInfo: this.isBug && this.withBrowserInfo ? this.browserInfo : null,
          consoleLog: this.isBug && this.withConsoleLog && this.consoleEntries.length ? this.consoleEntries : null
        });
        this.issueUrl = result.url;
      } catch (err) {
        this.error = (err && err.message) || 'Could not file the report. Please try again.';
      } finally {
        this.submitting = false;
      }
    }
  }));

  // Click-to-sort table. Replaces the inline script in
  // views/character-list.handlebars.
  Alpine.data('sortableTable', () => ({
    key: null,
    dir: 1,

    // `$el` inside a method binds to the element that INVOKED it — here the
    // clicked <th>, not the table. Querying 'thead th' from a <th> returns
    // nothing, colIndex resolves to -1, and sorting silently does nothing.
    // Capture the root in init(), where `$el` IS the x-data element.
    root: null,

    init() {
      this.root = this.$el;
    },

    indicator(key) {
      if (this.key !== key) return '⇅';
      return this.dir === 1 ? '▲' : '▼';
    },

    // Dims inactive indicators so the active column's ▲/▼ stands out --
    // the old inline script did this by toggling has-text-grey-light via
    // classList on click. Kept next to indicator() since both derive from
    // the same key/dir state.
    indicatorClass(key) {
      return this.key === key ? '' : 'has-text-grey-light';
    },

    sortBy(key, type) {
      this.dir = this.key === key ? -this.dir : 1;
      this.key = key;

      // Each sortable <th> carries data-sort-key; its position in the
      // header row is the cell index to read in every body row.
      const columns = Array.from(this.root.querySelectorAll('thead th'));
      const colIndex = columns.findIndex((th) => th.dataset.sortKey === key);
      if (colIndex === -1) return;

      const body = this.root.querySelector('tbody');
      const rows = Array.from(body.querySelectorAll('tr'));

      const valueOf = (row) => {
        const cell = row.children[colIndex];
        if (!cell) return '';
        return cell.dataset.sortValue !== undefined
          ? cell.dataset.sortValue
          : cell.textContent.trim();
      };

      rows.sort((a, b) => {
        const av = valueOf(a);
        const bv = valueOf(b);
        if (type === 'number') {
          return ((parseFloat(av) || 0) - (parseFloat(bv) || 0)) * this.dir;
        }
        return av.localeCompare(bv) * this.dir;
      });

      rows.forEach((row) => body.appendChild(row));
    }
  }));

  // The export dropdown on the character and class pages. Owns the same
  // `open` state the inline `x-data="{ open: false }"` used to hold, plus the
  // download itself.
  //
  // WHY THE DOWNLOAD CANNOT JUST BE AN <a href> -- do not "simplify" this
  // component back into attributes; both attribute-only shapes were measured
  // and both are worse:
  //
  //   * Left boosted (hx-boost="true" sits on <body>), the click becomes an
  //     htmx AJAX GET. That request DOES carry the auth header, so the server
  //     returns the real file -- and then htmx ignores Content-Disposition:
  //     attachment and swaps the raw markdown/JSON into <body>. Nothing
  //     downloads; the page is destroyed instead. That is how this feature
  //     shipped, and it has never worked.
  //   * hx-boost="false", with or without a `download` attribute, makes it a
  //     real navigation. This app authenticates with an
  //     `Authorization: Bearer` header that JavaScript writes from
  //     localStorage (public/js/app.js's htmx:configRequest hook, ~:730) --
  //     the browser never sends it on a navigation. So the request bounces
  //     through /auth/check and what lands on disk is the ~6.6KB SIGN-IN
  //     PAGE, saved as the user's export. A download fires, so it looks
  //     fixed; it is not.
  //
  // The only shape that works is to make the request ourselves with the
  // header, then hand the browser a Blob it is willing to save.
  // `hx-boost="false"` on the anchors keeps htmx out of it, `@click.prevent`
  // keeps the browser's own navigation out of it, and a synthetic
  // `<a download>` over an object URL does the save.
  Alpine.data('exportDropdown', () => ({
    open: false,
    error: '',
    busy: false,

    // The server already names the file (routes/characters.js:801,
    // routes/classes.js:379); read that name back rather than reinventing it.
    // The RFC 5987 `filename*` form is preferred over plain `filename=`
    // because the latter has non-ASCII stripped out of it on the class route.
    filenameFrom(disposition, url) {
      const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition || '');
      if (encoded) {
        try {
          return decodeURIComponent(encoded[1]);
        } catch (e) {
          // Malformed percent-encoding: fall through to the plain form.
        }
      }
      const plain = /filename="([^"]+)"/i.exec(disposition || '');
      if (plain) return plain[1];
      const format = new URL(url, window.location.origin).searchParams.get('format');
      return 'export.' + (format === 'markdown' ? 'md' : 'json');
    },

    download(url) {
      // Double-clicking a menu item must not start two downloads.
      if (this.busy) return Promise.resolve();
      this.busy = true;
      this.error = '';

      let objectUrl = null;
      return fetch(url, { headers: CharacterCommon.getAuthHeader() }).then((response) => {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        // `ok` is NOT enough, and this check is the whole difference between a
        // working export and the bug this component exists to kill. An expired
        // or missing token does not produce a 401: util/auth.js redirects to
        // /auth/check, fetch follows that redirect transparently, and the
        // response is a perfectly `ok` 200 carrying ~6.6KB of sign-in page.
        // Saving that as the user's export is the exact false-green the
        // hx-boost="false" download shortcut produces. Every export route sets
        // Content-Disposition: attachment (routes/characters.js:800,
        // routes/classes.js:379); the sign-in page never does.
        const disposition = response.headers.get('Content-Disposition') || '';
        if (!/attachment/i.test(disposition)) {
          throw new Error('the server did not return a file (your session may have expired -- try reloading)');
        }
        return response.blob().then((blob) => {
          objectUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = objectUrl;
          link.download = this.filenameFrom(response.headers.get('Content-Disposition'), url);
          // Must be in the document for the synthetic click to count as a
          // user-initiated download in every browser.
          document.body.appendChild(link);
          link.click();
          link.remove();
          this.open = false;
        });
      }).catch((err) => {
        // A failed export must not look like a successful one: the menu stays
        // open with the reason in it rather than closing on nothing at all.
        this.error = 'Export failed: ' + ((err && err.message) || 'Unknown error');
      }).finally(() => {
        // Revoked on a delay, not synchronously after click(): the browser
        // reads the blob out of the object URL asynchronously, and revoking
        // straight away can cancel the download it just started. Nothing else
        // holds a reference, so this is what keeps it from leaking.
        if (objectUrl) setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        this.busy = false;
      });
    }
  }));

  // Appearance page. Theme (public/js/theme.js) owns storage and CSS; this
  // component owns the editable draft and the live preview. It never sends
  // anything to the server: custom themes are a browser-local preference.
  Alpine.data('themeStudio', () => ({
    selected: 'lux',
    themes: [],
    draft: null,
    error: '',
    colorFields: [],

    init() {
      this.colorFields = window.Theme ? window.Theme.COLOR_FIELDS : [];
      this.selected = window.Theme ? window.Theme.active() : 'lux';
      this.refresh();
    },

    refresh() {
      this.themes = window.Theme ? window.Theme.listCustom() : [];
    },

    apply(key) {
      if (!window.Theme) return;
      // Choosing a theme ends any edit in progress; the preview it was
      // showing would otherwise be replaced on the next keystroke.
      this.draft = null;
      this.selected = window.Theme.apply(key);
      this.error = '';
    },

    startNew() {
      this.error = '';
      this.draft = { name: '', colors: window.Theme.currentPalette() };
      this.preview();
    },

    edit(theme) {
      this.error = '';
      this.draft = { id: theme.id, name: theme.name, colors: { ...theme.colors } };
      this.preview();
    },

    preview() {
      if (!this.draft) return;
      try {
        window.Theme.preview(this.draft.colors);
        this.error = '';
      } catch (err) {
        this.error = err.message;
      }
    },

    resetColors() {
      if (!this.draft) return;
      this.draft.colors = window.Theme.defaultPalette();
      this.preview();
    },

    save() {
      if (!this.draft) return;
      try {
        const saved = window.Theme.saveCustom(this.draft);
        this.draft = null;
        this.refresh();
        this.apply('custom:' + saved.id);
      } catch (err) {
        this.error = err.message;
      }
    },

    remove(id) {
      const wasActive = this.selected === 'custom:' + id;
      window.Theme.removeCustom(id);
      if (wasActive) this.apply('lux');
      this.refresh();
    },

    // Cancelling an edit must undo the preview and restore the applied theme.
    cancel() {
      this.draft = null;
      this.error = '';
      this.apply(this.selected);
    }
  }));
});
