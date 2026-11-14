const { test, expect } = require('bun:test');
const { JSDOM } = require('jsdom');
const fs = require('fs');

const perkRow = ({ position, name = '', text = '', options = '' }) => `
  <div class="column is-full perk-row" data-ability-id="ability-1" data-position="${position}">
    <input type="hidden" name="ability_perk_class_ability_id[]" value="ability-1">
    <input type="hidden" name="ability_perk_position[]" value="${position}">
    <div class="field has-addons">
      <div class="control is-expanded">
        <input class="input perk-name mb-2" type="text" name="ability_perk_name[]" value="${name}">
        <textarea class="textarea perk-text" name="ability_perk_text[]">${text}</textarea>
      </div>
      <div class="control ml-2">
        <div class="select">
          <select name="ability_perk_compounds_with[]">
            <option value="">(no compound)</option>
            ${options}
          </select>
        </div>
      </div>
      <div class="control ml-2 mt-2">
        <button type="button" class="delete"></button>
      </div>
    </div>
  </div>`;

const perkGroup = rows => `
  <div class="box perk-group" data-ability-id="ability-1">
    <div class="columns is-multiline" id="perks-list-ability-1">${rows}</div>
  </div>`;

const boot = body => {
  const dom = new JSDOM(`<form>${body}</form>`, { url: 'http://localhost' });
  const { window } = dom;
  new Function('window', 'document', 'CustomEvent', fs.readFileSync('public/js/character-perk-compounds.js', 'utf8'))(
    window, window.document, window.CustomEvent);
  const document = window.document;
  const list = document.getElementById('perks-list-ability-1');
  const addRow = html => {
    list.insertAdjacentHTML('beforeend', html);
    list.dispatchEvent(new window.CustomEvent('htmx:afterSettle', { bubbles: true }));
  };
  const rows = () => Array.from(list.querySelectorAll('.perk-row'));
  const optionsOf = row => Array.from(row.querySelectorAll('select option'))
    .map(option => [option.value, option.textContent.trim()]);
  return { window, document, list, addRow, rows, optionsOf };
};
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

test('a perk added via Add Perk and the existing perk each offer the other as a compound target', () => {
  const page = boot(perkGroup(perkRow({ position: 0, name: 'Dead Eye', text: 'Crits on a 19' })));
  page.addRow(perkRow({ position: 1, text: 'Reload as a free action' }));

  const [existing, added] = page.rows();
  expect(page.optionsOf(existing)).toEqual([
    ['', '(no compound)'],
    ['position-1', 'Compounds with #2: Reload as a free action'],
  ]);
  expect(page.optionsOf(added)).toEqual([
    ['', '(no compound)'],
    ['position-0', 'Compounds with #1: Dead Eye'],
  ]);
  page.window.close();
});

test('rows added with the same stale position are renumbered so positions stay unique', () => {
  const page = boot(perkGroup(perkRow({ position: 0, name: 'Dead Eye', text: 'Crits on a 19' })));
  page.addRow(perkRow({ position: 1, text: 'First added' }));
  page.addRow(perkRow({ position: 1, text: 'Second added' }));

  const rows = page.rows();
  expect(rows.map(row => row.dataset.position)).toEqual(['0', '1', '2']);
  expect(rows.map(row => row.querySelector('input[name="ability_perk_position[]"]').value)).toEqual(['0', '1', '2']);
  expect(page.optionsOf(rows[0])).toEqual([
    ['', '(no compound)'],
    ['position-1', 'Compounds with #2: First added'],
    ['position-2', 'Compounds with #3: Second added'],
  ]);
  expect(page.optionsOf(rows[2]).map(([value]) => value)).toEqual(['', 'position-0', 'position-1']);
  page.window.close();
});

test('a compound choice survives refreshes and is cleared when its target perk is deleted', async () => {
  const page = boot(perkGroup(
    perkRow({ position: 0, name: 'Dead Eye', text: 'Crits on a 19', options: '<option value="position-1" selected>Compounds with #2: Quickdraw</option>' }) +
    perkRow({ position: 1, name: 'Quickdraw', text: 'Draw as a free action', options: '<option value="position-0">Compounds with #1: Dead Eye</option>' })));
  page.addRow(perkRow({ position: 2, text: 'Steady aim' }));

  const [deadEye, quickdraw] = page.rows();
  expect(deadEye.querySelector('select').value).toBe('position-1');

  const deleteButton = quickdraw.querySelector('.delete');
  deleteButton.addEventListener('click', () => quickdraw.remove());
  deleteButton.click();
  await settled();

  expect(deadEye.querySelector('select').value).toBe('');
  expect(page.optionsOf(deadEye).map(([value]) => value)).toEqual(['', 'position-2']);
  page.window.close();
});

test('renaming a perk updates its label in sibling compound selects', () => {
  const page = boot(perkGroup(perkRow({ position: 0, name: 'Dead Eye', text: 'Crits on a 19' })));
  page.addRow(perkRow({ position: 1, text: 'Reload as a free action' }));
  const [existing, added] = page.rows();

  const nameInput = added.querySelector('.perk-name');
  nameInput.value = 'Speed Loader';
  nameInput.dispatchEvent(new page.window.Event('change', { bubbles: true }));

  expect(page.optionsOf(existing)[1]).toEqual(['position-1', 'Compounds with #2: Speed Loader']);
  page.window.close();
});
