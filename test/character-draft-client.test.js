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
  const bootAspiring = () => {
    const card = (kind, id, name) => `<article class="draft-card is-${kind}" data-card-kind="${kind}" data-card-id="${id}" data-card-name="${name}"></article>`;
    const dom = new JSDOM(`<!doctype html><html><body>
      <div class="draft-table" id="draftTable" data-draft-mode="aspiring" data-draft-seed="7">
        <div data-draft-pack="0">
          ${card('signature', 'a', 'Sig A')}${card('signature', 'b', 'Sig B')}${card('signature', 'c', 'Sig C')}${card('signature', 'd', 'Sig D')}
          ${card('core', 'a', 'Core A')}${card('core', 'b', 'Core B')}${card('core', 'c', 'Core C')}
          ${card('advanced', 'a', 'Adv A')}${card('advanced', 'b', 'Adv B')}
        </div>
      </div>
      <section data-draft-slots>
        <div data-draft-budget data-merx-grant="20" data-perk-grant="3">
          <span data-merx-remaining>20</span><span data-perk-remaining>3</span><span data-draft-hint></span>
        </div>
        <div data-draft-slot="signatures" data-slot-kind="signature" data-slot-capacity="3" data-slot-accepts="signature:3" data-slot-fixed>
          <p><span data-slot-count>0 / 3</span></p><div data-slot-drop><span class="draft-slot-empty">Empty</span></div>
        </div>
        <div data-draft-slot="abilities" data-slot-kind="ability" data-slot-capacity="3" data-slot-accepts="core:2,advanced:1" data-slot-fixed>
          <p><span data-slot-count>0 / 3</span></p><p data-slot-tally></p><div data-slot-drop><span class="draft-slot-empty">Empty</span></div>
        </div>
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
});
