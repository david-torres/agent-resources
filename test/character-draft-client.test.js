// test/character-draft-client.test.js
//
// The Aspirant draft board's three boxes: a class, one ability box the chosen
// class fills by itself, and one Signatures box limited by Merx rather than a
// card count. The Aspiring board's Abilities box caps each kind it holds. Abilities and gear both appear as stacked cards with titles.
const { test, expect, describe } = require('bun:test');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const SOURCE = fs.readFileSync(path.join(__dirname, '../public/js/character-draft.js'), 'utf8');

const boot = (classAbilities = { c1: ['Core A', 'Core B', 'Core C'] }, {
  sigs = [{ id: 'c1', name: 'Sig One' }],
  grant = 12
} = {}) => {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="draft-table" id="draftTable" data-draft-mode="aspirant" data-draft-seed="42">
      <div data-draft-pack="0">
        <article class="draft-card is-class" data-draft-card="class" data-card-kind="class" data-card-id="c1" data-card-name="Class One"></article>
        ${sigs.map((s) => `<article class="draft-card is-signature" data-draft-card="signature" data-card-kind="signature" data-card-id="${s.id}" data-card-name="${s.name}"></article>`).join('\n        ')}
      </div>
    </div>
    <script type="application/json" id="draftClassAbilities">${JSON.stringify(classAbilities)}</script>
    <section data-draft-slots>
      <div data-draft-budget data-merx-grant="${grant}" data-perk-grant="1">
        <span data-merx-remaining>${grant}</span><span data-perk-remaining>1</span>
        <span data-draft-hint></span>
      </div>
      <div data-draft-slot="class" data-slot-kind="class" data-slot-capacity="1"><div data-slot-drop><span class="draft-slot-empty">Empty</span></div></div>
      <div data-draft-slot="core" data-slot-kind="core" data-slot-capacity="3" class="is-static"><div data-slot-drop><span class="draft-slot-empty">Filled from your class.</span></div></div>
      <div data-draft-slot="items" data-slot-kind="signature" data-slot-capacity="12"><p><span data-slot-count>0</span></p><div data-slot-drop><span class="draft-slot-empty">Empty · 1 dealt</span></div></div>
    </section>
    <a href="/characters/wizard?mode=aspirant&draft=42&fresh=1" data-draft-build>Build character</a>
  </body></html>`, { url: 'http://localhost/characters/draft?mode=aspirant' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  new Function(SOURCE)();
  return dom.window;
};

const chips = (win, slot) => Array.from(win.document.querySelectorAll(`[data-draft-slot="${slot}"] .draft-auto-ability .draft-card-name`))
  .map((el) => el.textContent);

describe('the Aspirant draft board', () => {
  test('picking a class auto-loads all its Core abilities into the one ability box', () => {
    const win = boot();
    win.document.querySelector('[data-card-kind="class"]').click();
    expect(chips(win, 'core')).toEqual(['Core A', 'Core B', 'Core C']);
  });

  test('returning the class restores the ability placeholders', () => {
    const win = boot();
    const cls = win.document.querySelector('[data-card-kind="class"]');
    cls.click();
    cls.click();
    expect(chips(win, 'core')).toEqual([]);
    expect(win.document.querySelector('[data-draft-slot="core"]').textContent).toContain('Filled from your class.');
  });

  test('items append to the one slot and spend Merx', () => {
    const win = boot();
    const sig = win.document.querySelector('[data-card-kind="signature"]');
    sig.click();
    const items = win.document.querySelector('[data-draft-slot="items"] [data-slot-drop]');
    expect(items.querySelector('.draft-card')).toBe(sig);
    expect(win.document.querySelector('[data-merx-remaining]').textContent).toBe('10');
    expect(win.document.querySelector('[data-draft-slot="items"] [data-slot-count]').textContent).toBe('1');
  });

  test('the build link below the board carries the picks', () => {
    const win = boot();
    win.document.querySelector('[data-card-kind="signature"]').click();
    const href = win.document.querySelector('[data-draft-build]').getAttribute('href');
    expect(href).toContain('/characters/wizard?mode=aspirant&draft=42&fresh=1&picks=');
    expect(decodeURIComponent(href)).toContain('signature:');
  });

  test('auto-loaded abilities render as stacked cards with visible titles', () => {
    const win = boot();
    win.document.querySelector('[data-card-kind="class"]').click();
    const cards = Array.from(win.document.querySelectorAll('[data-draft-slot="core"] .draft-auto-ability'));
    expect(cards).toHaveLength(3);
    expect(cards[0].classList.contains('draft-card')).toBe(true);
    expect(cards[0].querySelector('.draft-card-kind').textContent).toBe('Core ability');
    expect(cards[0].querySelector('.draft-card-name').textContent).toBe('Core A');
    // Display-only: no data-card-kind means the sort handlers ignore them.
    for (const card of cards) expect(card.hasAttribute('data-card-kind')).toBe(false);
  });

  test('3-Merx cross-class cards grey out when the grant cannot cover them', () => {
    const sigs = [
      ...Array.from({ length: 6 }, (_, i) => ({ id: 'c1', name: `Own ${i + 1}` })),
      { id: 'c2', name: 'Cross 1' }, { id: 'c2', name: 'Cross 2' }
    ];
    const win = boot(undefined, { sigs });
    win.document.querySelector('[data-card-kind="class"]').click();
    const own = Array.from(win.document.querySelectorAll('[data-card-id="c1"][data-card-kind="signature"]'));
    const cross = Array.from(win.document.querySelectorAll('[data-card-id="c2"][data-card-kind="signature"]'));
    expect(cross.some((c) => c.classList.contains('is-unaffordable'))).toBe(false);

    for (const card of own.slice(0, 5)) card.click();
    expect(win.document.querySelector('[data-merx-remaining]').textContent).toBe('2');
    expect(cross.every((c) => c.classList.contains('is-unaffordable'))).toBe(true);
    // The remaining own-class card still costs 2, so it stays available.
    expect(own[5].classList.contains('is-unaffordable')).toBe(false);

    own[0].click();
    expect(win.document.querySelector('[data-merx-remaining]').textContent).toBe('4');
    expect(cross.every((c) => !c.classList.contains('is-unaffordable'))).toBe(true);
  });
});

describe('the Aspiring draft board', () => {
  const bootAspiring = ({ extras = false, grant = 20 } = {}) => {
    const card = (kind, id, name, attrs = '') => `<article class="draft-card is-${kind}" data-card-kind="${kind}" data-card-id="${id}" data-card-name="${name}"${attrs}></article>`;
    const dom = new JSDOM(`<!doctype html><html><body>
      <div class="draft-table" id="draftTable" data-draft-mode="aspiring" data-draft-seed="7">
        <div data-draft-pack="0">
          ${card('signature', 'a', 'Sig A', ' data-default-enchantment="Glow"')}${card('signature', 'b', 'Sig B')}${card('signature', 'c', 'Sig C')}${card('signature', 'd', 'Sig D')}
          ${card('core', 'a', 'Core A')}${card('core', 'b', 'Core B')}${card('core', 'c', 'Core C')}
          ${card('advanced', 'a', 'Adv A')}${card('advanced', 'b', 'Adv B')}
        </div>
      </div>
      <section data-draft-slots>
        <div data-draft-budget data-merx-grant="${grant}" data-perk-grant="3">
          <span data-merx-remaining>${grant}</span><span data-perk-remaining>3</span><span data-draft-hint></span>
        </div>
        <div data-draft-slot="signatures" data-slot-kind="signature" data-slot-capacity="3" data-slot-accepts="signature:3" data-slot-fixed>
          <p><span data-slot-count>0 / 3</span></p><div data-slot-drop><span class="draft-slot-empty">Empty</span></div>
        </div>
        <div data-draft-slot="abilities" data-slot-kind="ability" data-slot-capacity="3" data-slot-accepts="core:2,advanced:1" data-slot-fixed>
          <p><span data-slot-count>0 / 3</span></p><p data-slot-tally></p><div data-slot-drop><span class="draft-slot-empty">Empty</span></div>
        </div>
        ${extras ? `<div data-draft-slot="extras" data-slot-kind="signature" data-slot-capacity="4" data-slot-accepts="signature:4" data-slot-extra>
          <p><span data-slot-count>0</span></p><div data-slot-drop><span class="draft-slot-empty">Uncheck</span></div>
        </div>` : ''}
      </section>
      <a href="/characters/wizard?mode=aspiring&draft=7&fresh=1" data-draft-build>Build character</a>
    </body></html>`, { url: 'http://localhost/characters/draft?mode=aspiring' });
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    new Function(SOURCE)();
    return dom.window;
  };
  const named = (win, name) => win.document.querySelector(`[data-card-name="${name}"]`);
  const held = (win, slot) => Array.from(win.document.querySelectorAll(`[data-draft-slot="${slot}"] .draft-card`))
    .map((el) => el.dataset.cardName);

  test('Signatures grow in one box up to three', () => {
    const win = bootAspiring();
    ['Sig A', 'Sig B', 'Sig C', 'Sig D'].forEach((n) => named(win, n).click());
    expect(held(win, 'signatures')).toEqual(['Sig A', 'Sig B', 'Sig C']);
    const box = win.document.querySelector('[data-draft-slot="signatures"]');
    expect(box.querySelector('[data-slot-count]').textContent).toBe('3 / 3');
    expect(box.classList.contains('is-complete')).toBe(true);
  });

  test('the Abilities box holds two Core and one Advanced, and tallies each', () => {
    const win = bootAspiring();
    ['Core A', 'Adv A', 'Core B', 'Core C', 'Adv B'].forEach((n) => named(win, n).click());
    expect(held(win, 'abilities')).toEqual(['Core A', 'Adv A', 'Core B']);
    const box = win.document.querySelector('[data-draft-slot="abilities"]');
    expect(box.querySelector('[data-slot-tally]').textContent).toBe('Core 2/2 · Advanced 1/1');
    expect(box.querySelector('[data-slot-count]').textContent).toBe('3 / 3');

    named(win, 'Core A').click();
    expect(held(win, 'abilities')).toEqual(['Adv A', 'Core B']);
    expect(box.querySelector('[data-slot-tally]').textContent).toBe('Core 1/2 · Advanced 1/1');
    expect(box.classList.contains('is-complete')).toBe(false);
  });

  const remaining = (win) => win.document.querySelector('[data-merx-remaining]').textContent;
  const classBox = (win, name) => named(win, name).querySelector('[data-class-item]');
  const fire = (win, el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
  const addMod = (win, name, mod) => {
    const input = named(win, name).querySelector('[data-mod-input]');
    input.value = mod;
    input.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  };

  test('once three class Signatures are in, the next one is an extra item at the cross price', () => {
    const win = bootAspiring({ extras: true });
    ['Sig A', 'Sig B', 'Sig C'].forEach((n) => named(win, n).click());
    expect(remaining(win)).toBe('14');
    named(win, 'Sig D').click();
    expect(held(win, 'signatures')).toEqual(['Sig A', 'Sig B', 'Sig C']);
    expect(held(win, 'extras')).toEqual(['Sig D']);
    expect(remaining(win)).toBe('11');
    expect(classBox(win, 'Sig A').checked).toBe(true);
    expect(classBox(win, 'Sig D').checked).toBe(false);
  });

  test('"Counts as class item" moves a Signature between the class and Extra items', () => {
    const win = bootAspiring({ extras: true });
    ['Sig A', 'Sig B', 'Sig C', 'Sig D'].forEach((n) => named(win, n).click());

    // Class box full: Sig D cannot join it.
    const d = classBox(win, 'Sig D');
    d.checked = true;
    fire(win, d, 'change');
    expect(d.checked).toBe(false);
    expect(held(win, 'extras')).toEqual(['Sig D']);

    // Unchecking Sig A frees a class place and charges Sig A the cross price.
    const a = classBox(win, 'Sig A');
    a.checked = false;
    fire(win, a, 'change');
    expect(held(win, 'signatures')).toEqual(['Sig B', 'Sig C']);
    expect(held(win, 'extras')).toEqual(['Sig D', 'Sig A']);
    // 2+2+2 for the class, 3 for Sig D, and now 3 rather than 2 for Sig A.
    expect(remaining(win)).toBe('10');

    d.checked = true;
    fire(win, d, 'change');
    expect(held(win, 'signatures')).toEqual(['Sig B', 'Sig C', 'Sig D']);
    expect(remaining(win)).toBe('11');
    // Clicking the checkbox's own control never sends the card back.
    a.click();
    expect(held(win, 'extras')).toContain('Sig A');
  });

  test('moving to Extra items is refused when the cross price cannot be paid', () => {
    const win = bootAspiring({ extras: true, grant: 6 });
    ['Sig A', 'Sig B', 'Sig C'].forEach((n) => named(win, n).click());
    expect(remaining(win)).toBe('0');
    const a = classBox(win, 'Sig A');
    a.checked = false;
    fire(win, a, 'change');
    expect(a.checked).toBe(true);
    expect(held(win, 'signatures')).toEqual(['Sig A', 'Sig B', 'Sig C']);
  });

  test('Mods are a tag list: priced by order, at most two, removable', () => {
    const win = bootAspiring({ extras: true });
    named(win, 'Sig A').click();
    expect(remaining(win)).toBe('18');
    addMod(win, 'Sig A', 'Long Haft');
    expect(remaining(win)).toBe('17');
    addMod(win, 'Sig A', 'Weighted');
    expect(remaining(win)).toBe('15');
    const tags = () => Array.from(named(win, 'Sig A').querySelectorAll('.draft-mod-tag')).map((t) => t.textContent);
    expect(tags()).toEqual(['Long Haft', 'Weighted']);
    addMod(win, 'Sig A', 'Third');
    expect(tags()).toHaveLength(2);
    expect(remaining(win)).toBe('15');
    named(win, 'Sig A').querySelector('[data-mod-remove="0"]').click();
    expect(tags()).toEqual(['Weighted']);
    expect(remaining(win)).toBe('17');
    // Still sorted: the delete button did not return the card.
    expect(held(win, 'signatures')).toEqual(['Sig A']);
  });

  test('an Enchantment is chosen per Signature and priced by its tier', () => {
    const win = bootAspiring({ extras: true });
    named(win, 'Sig A').click();
    const select = named(win, 'Sig A').querySelector('[data-enchantment]');
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['None', 'Default: Glow (2 Merx)', 'Custom (3 Merx)']);
    select.value = 'default';
    fire(win, select, 'change');
    expect(remaining(win)).toBe('16');
    select.value = 'custom';
    fire(win, select, 'change');
    expect(remaining(win)).toBe('15');
    // A Signature without a Default prints only Custom.
    named(win, 'Sig B').click();
    const other = named(win, 'Sig B').querySelector('[data-enchantment]');
    expect(Array.from(other.options).map((o) => o.value)).toEqual(['', 'custom']);
  });

  test('returning a Signature refunds what was bought on it', () => {
    const win = bootAspiring({ extras: true });
    named(win, 'Sig A').click();
    addMod(win, 'Sig A', 'Long Haft');
    expect(remaining(win)).toBe('17');
    named(win, 'Sig A').click();
    expect(remaining(win)).toBe('20');
    expect(named(win, 'Sig A').querySelector('[data-card-controls]')).toBeNull();
  });

  test('the build link carries extras, Enchantments and Mods', () => {
    const { decodePicks } = require('../util/random-draft');
    const win = bootAspiring({ extras: true });
    ['Sig A', 'Sig B', 'Sig C', 'Sig D'].forEach((n) => named(win, n).click());
    addMod(win, 'Sig D', 'Spiked');
    const select = named(win, 'Sig A').querySelector('[data-enchantment]');
    select.value = 'default';
    fire(win, select, 'change');
    const href = win.document.querySelector('[data-draft-build]').getAttribute('href');
    const picks = decodePicks(decodeURIComponent(href.split('picks=')[1].split('&')[0]));
    const byName = Object.fromEntries(picks.map((p) => [p.name, p]));
    expect(byName['Sig D']).toMatchObject({ extra: true, mods: [{ name: 'Spiked', description: '' }] });
    expect(byName['Sig A']).toMatchObject({ enchantment: { source: 'default' } });
    expect(byName['Sig A'].extra).toBeUndefined();
  });

  // --- Two currencies: Merx buys gear, Perks buy abilities -----------------
  //
  // The board used to charge ability picks against the MERX budget, at 1 and
  // 2 -- the same numbers the Perk prices happen to be, which is why it went
  // unnoticed. Abilities cost PERKS (util/perk-economy.js: pg. 7, and pg. 90
  // step 3b for the aspiring figures), and Merx buys equipment.
  //
  // The grant makes this more than a labelling fix: an Aspiring character is
  // granted 3 Perks (pg. 90 step 5) and its three picks cost 1 + 1 + 2 = 4 to
  // buy. The server REFUSES a character that spends more Perks than it
  // earned ("4 Perks spent of 3 earned"), so the board must leave the pick
  // the grant cannot cover unbought -- it still defines the class, which is
  // the whole point of pg. 90's "not immediately (or at all)".
  describe('abilities are bought with Perks', () => {
    const perksLeft = (win) => win.document.querySelector('[data-perk-remaining]').textContent;
    const acquireBox = (win, name) => named(win, name).querySelector('[data-acquire]');

    test('an ability pick spends Perks, not Merx', () => {
      const win = bootAspiring();
      named(win, 'Core A').click();
      expect(perksLeft(win)).toBe('2');
      // Merx is untouched: an ability is not bought with Merx at all.
      expect(remaining(win)).toBe('20');
    });

    test('an Advanced pick costs 2 Perks', () => {
      const win = bootAspiring();
      named(win, 'Adv A').click();
      expect(perksLeft(win)).toBe('1');
      expect(remaining(win)).toBe('20');
    });

    test('a pick the grant cannot cover is not acquired by default', () => {
      const win = bootAspiring();
      // Two Cores at 1 Perk each leave 1; the Advanced costs 2, so it cannot
      // be bought and must not be.
      named(win, 'Core A').click();
      named(win, 'Core B').click();
      named(win, 'Adv A').click();
      expect(perksLeft(win)).toBe('1');
      expect(acquireBox(win, 'Core A').checked).toBe(true);
      expect(acquireBox(win, 'Adv A').checked).toBe(false);
    });

    test('acquiring a pick the grant cannot cover is refused', () => {
      const win = bootAspiring();
      named(win, 'Core A').click();
      named(win, 'Core B').click();
      named(win, 'Adv A').click();
      const box = acquireBox(win, 'Adv A');
      box.checked = true;
      fire(win, box, 'change');
      expect(box.checked).toBe(false);
      expect(perksLeft(win)).toBe('1');
      expect(win.document.querySelector('[data-draft-hint]').textContent).toMatch(/Not enough Perks/);
    });

    test('unticking a pick refunds its Perks', () => {
      const win = bootAspiring();
      named(win, 'Core A').click();
      expect(perksLeft(win)).toBe('2');
      const box = acquireBox(win, 'Core A');
      box.checked = false;
      fire(win, box, 'change');
      expect(perksLeft(win)).toBe('3');
      expect(box.checked).toBe(false);
    });

    test('a Signature still spends Merx, and an ability still spends Perks', () => {
      const win = bootAspiring();
      named(win, 'Sig A').click();
      named(win, 'Core A').click();
      expect(remaining(win)).toBe('18');
      expect(perksLeft(win)).toBe('2');
    });

    test('the build link carries which ability picks are acquired', () => {
      const { decodePicks } = require('../util/random-draft');
      const win = bootAspiring();
      named(win, 'Core A').click();
      named(win, 'Core B').click();
      named(win, 'Adv A').click();
      const href = win.document.querySelector('[data-draft-build]').getAttribute('href');
      const picks = decodePicks(decodeURIComponent(href.split('picks=')[1].split('&')[0]));
      const byName = Object.fromEntries(picks.map((p) => [p.name, p]));
      expect(byName['Core A'].acquired).toBeUndefined();
      expect(byName['Adv A'].acquired).toBe(false);
    });

    test('the price badge names the currency the card is bought with', () => {
      const win = bootAspiring();
      named(win, 'Sig A').click();
      named(win, 'Core A').click();
      expect(named(win, 'Sig A').dataset.currency).toBe('Merx');
      // Acquired: the badge reads "1 Perk".
      expect(named(win, 'Core A').dataset.price).toBe('1');
      expect(named(win, 'Core A').dataset.currency).toBe('Perk');
      named(win, 'Adv A').click();
      expect(named(win, 'Adv A').dataset.price).toBe('2');
      expect(named(win, 'Adv A').dataset.currency).toBe('Perks');
      // Unticked: "not acquired" rather than "0 Perks".
      const box = acquireBox(win, 'Core A');
      box.checked = false;
      fire(win, box, 'change');
      expect(named(win, 'Core A').dataset.price).toBe('not');
      expect(named(win, 'Core A').dataset.currency).toBe('acquired');
    });

    test('a returned ability is no longer bought, so re-sorting it checks the Perks again', () => {
      const win = bootAspiring();
      named(win, 'Core A').click();
      named(win, 'Core B').click();
      // Return Core A, then buy the Advanced with the Perk it freed.
      named(win, 'Core A').click();
      named(win, 'Adv A').click();
      expect(acquireBox(win, 'Adv A').checked).toBe(true);
      expect(perksLeft(win)).toBe('0');
      // Back on the board, Core A cannot be paid for, so it is not bought.
      named(win, 'Core A').click();
      expect(acquireBox(win, 'Core A').checked).toBe(false);
      expect(perksLeft(win)).toBe('0');
    });
  });
});
