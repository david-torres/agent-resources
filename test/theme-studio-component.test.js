// Behavior of the `themeStudio` Alpine component
// (public/js/alpine-components.js), driven through a real Alpine mount the
// way views/partials/modal.test.js drives the shared modal.
//
// Theme (public/js/theme.js) is loaded for real -- storage and CSS are the
// subject here, not mocks. The component's job is only to keep the draft,
// the preview, and the saved list in sync.
const { test, expect, beforeAll, beforeEach, afterEach } = require('bun:test');
const fs = require('fs');
const path = require('path');
const { setupAlpine, render } = require('./helpers/alpine-dom');

const THEME_SOURCE = fs.readFileSync(
  path.join(__dirname, '..', 'public', 'js', 'theme.js'),
  'utf8'
);

let Theme;

beforeAll(async () => {
  await setupAlpine();
  Theme = new Function('window', 'document', `${THEME_SOURCE}\nreturn window.Theme;`)(
    window, document
  );
  globalThis.Theme = Theme;
  require('../public/js/alpine-components.js');
  document.dispatchEvent(new window.CustomEvent('alpine:init'));
});

beforeEach(() => {
  window.localStorage.clear();
  Theme.apply('lux');
});

afterEach(() => {
  window.localStorage.clear();
});

const STUDIO = `
  <div id="studio" x-data="themeStudio()">
    <span id="selected" x-text="selected"></span>
    <span id="error" x-text="error"></span>
    <template x-if="draft">
      <div id="draft">
        <span id="draft-name" x-text="draft.name"></span>
      </div>
    </template>
    <template x-for="theme in themes" :key="theme.id">
      <span class="saved-theme" x-text="theme.name"></span>
    </template>
  </div>
`;

const mount = async () => {
  await render(STUDIO);
  return Alpine.$data(document.getElementById('studio'));
};

const colors = (overrides = {}) => ({ ...Theme.defaultPalette(), ...overrides });

test('initializes from the applied theme and the stored custom list', async () => {
  const saved = Theme.saveCustom({ name: 'Stored', colors: colors() });
  Theme.apply(`custom:${saved.id}`);

  const studio = await mount();
  expect(studio.selected).toBe(`custom:${saved.id}`);
  expect(studio.themes).toHaveLength(1);
  expect(document.body.textContent).toContain('Stored');
});

test('startNew opens a draft and previews it immediately', async () => {
  const studio = await mount();
  studio.startNew();

  expect(studio.draft.name).toBe('');
  expect(studio.draft.colors.background).toBe(Theme.defaultPalette().background);
  expect(document.documentElement.getAttribute('data-theme')).toBe('custom');
});

test('previewing an invalid draft surfaces the error and saves nothing', async () => {
  const studio = await mount();
  studio.startNew();
  studio.draft.name = 'Broken';
  studio.draft.colors.text = 'not-a-color';
  studio.preview();

  expect(studio.error).toContain('hex');
  expect(studio.themes).toHaveLength(0);
  expect(Theme.listCustom()).toHaveLength(0);
});

test('save persists, applies, and refreshes the custom list', async () => {
  const studio = await mount();
  studio.startNew();
  studio.draft.name = 'Night table';
  studio.draft.colors.background = '#101418';
  studio.draft.colors.text = '#e8eef4';
  studio.save();

  expect(studio.error).toBe('');
  expect(studio.draft).toBeNull();
  expect(studio.themes).toHaveLength(1);
  expect(studio.themes[0].name).toBe('Night table');
  expect(studio.selected).toBe(`custom:${studio.themes[0].id}`);
  expect(Theme.listCustom()).toHaveLength(1);
  expect(document.documentElement.getAttribute('data-theme')).toBe('custom');
});

test('editing and cancelling restores the applied theme', async () => {
  const saved = Theme.saveCustom({ name: 'Saved', colors: colors({ primary: '#112233' }) });
  Theme.apply(`custom:${saved.id}`);
  const studio = await mount();

  studio.edit(studio.themes[0]);
  studio.draft.colors.primary = '#ff0000';
  studio.preview();
  expect(document.documentElement.style.getPropertyValue('--app-primary')).toBe('#ff0000');

  studio.cancel();
  expect(studio.draft).toBeNull();
  expect(document.documentElement.style.getPropertyValue('--app-primary')).toBe('#112233');
});

test('deleting the applied theme falls back to Lux', async () => {
  const studio = await mount();
  studio.startNew();
  studio.draft.name = 'Temporary';
  studio.save();
  const id = studio.themes[0].id;
  expect(studio.selected).toBe(`custom:${id}`);

  studio.remove(id);
  expect(studio.themes).toHaveLength(0);
  expect(studio.selected).toBe('lux');
  expect(document.documentElement.getAttribute('data-theme')).toBe('lux');
  expect(Theme.listCustom()).toHaveLength(0);
});
