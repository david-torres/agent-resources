// public/js/theme.js: the browser-local theme manager.
//
// The rules that matter are (1) a chosen theme is on <html> before paint,
// (2) a custom theme never leaves localStorage and only validated hex colors
// reach CSS, and (3) a missing or full localStorage degrades to a working
// page rather than a broken one.
const { test, expect, describe, beforeEach } = require('bun:test');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { THEME_IDS: REGISTRY_IDS } = require('../util/themes');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'theme.js'), 'utf8');
const THEME_IDS = 'lux,parchment,midnight,contrast';

const boot = ({ stored, custom } = {}) => {
  const dom = new JSDOM(
    '<!doctype html><html><head><meta name="theme-ids" content="' + THEME_IDS + '"></head><body></body></html>',
    { url: 'http://localhost/settings/appearance' }
  );
  const { window } = dom;
  if (stored !== undefined) window.localStorage.setItem('agentResources.theme', stored);
  if (custom !== undefined) {
    window.localStorage.setItem('agentResources.customThemes', JSON.stringify(custom));
  }
  const Theme = new Function('window', 'document', `${SOURCE}\nreturn window.Theme;`)(window, window.document);
  return { dom, window, document: window.document, Theme };
};

const html = (document) => document.documentElement;
const style = (document) => document.documentElement.style;

const palette = (overrides = {}) => ({ ...boot().Theme.DEFAULT_PALETTE, ...overrides });

describe('built-in themes', () => {
  test('applies the default theme on load without writing a preference', () => {
    const { document, window } = boot();
    expect(html(document).getAttribute('data-theme')).toBe('lux');
    expect(window.localStorage.getItem('agentResources.theme')).toBeNull();
  });

  test('restores a stored theme before anything renders', () => {
    const { document } = boot({ stored: 'midnight' });
    expect(html(document).getAttribute('data-theme')).toBe('midnight');
  });

  test('apply() sets the attribute, persists the key, and clears custom overrides', () => {
    const { document, window, Theme } = boot({ stored: 'midnight' });
    const saved = Theme.saveCustom({ name: 'Mine', colors: palette({ primary: '#112233' }) });
    Theme.apply(`custom:${saved.id}`);
    expect(style(document).getPropertyValue('--app-primary')).toBe('#112233');

    Theme.apply('parchment');
    expect(html(document).getAttribute('data-theme')).toBe('parchment');
    expect(window.localStorage.getItem('agentResources.theme')).toBe('parchment');
    expect(style(document).getPropertyValue('--app-primary')).toBe('');
  });

  test('an unknown stored theme falls back to the default and rewrites the preference', () => {
    const { document, window, Theme } = boot({ stored: 'not-a-theme' });
    expect(html(document).getAttribute('data-theme')).toBe('lux');
    expect(Theme.apply('not-a-theme')).toBe('lux');
    expect(window.localStorage.getItem('agentResources.theme')).toBe('lux');
  });

  test('the no-meta fallback list agrees with the server registry', () => {
    const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
    const Theme = new Function(
      'window', 'document', `${SOURCE}\nreturn window.Theme;`
    )(dom.window, dom.window.document);
    for (const id of REGISTRY_IDS) {
      expect(Theme.apply(id)).toBe(id);
    }
  });
});

describe('custom themes', () => {
  test('saves, lists, applies, and persists a custom theme across a reload', () => {
    const first = boot();
    const saved = first.Theme.saveCustom({ name: 'Table night', colors: palette({ primary: '#112233' }) });

    expect(saved.id).toMatch(/^[a-z0-9-]+$/);
    expect(first.Theme.listCustom()).toHaveLength(1);
    expect(first.Theme.apply(`custom:${saved.id}`)).toBe(`custom:${saved.id}`);
    expect(html(first.document).getAttribute('data-theme')).toBe('custom');
    expect(style(first.document).getPropertyValue('--app-primary')).toBe('#112233');

    const storedKey = first.window.localStorage.getItem('agentResources.theme');
    const storedThemes = first.window.localStorage.getItem('agentResources.customThemes');
    const second = boot({ stored: storedKey, custom: JSON.parse(storedThemes) });
    expect(html(second.document).getAttribute('data-theme')).toBe('custom');
    expect(style(second.document).getPropertyValue('--app-primary')).toBe('#112233');
    expect(second.Theme.active()).toBe(`custom:${saved.id}`);
  });

  test('updates an existing custom theme in place instead of duplicating it', () => {
    const { Theme } = boot();
    const saved = Theme.saveCustom({ name: 'One', colors: palette() });
    const updated = Theme.saveCustom({ id: saved.id, name: 'One renamed', colors: palette({ primary: '#000000' }) });
    expect(updated.id).toBe(saved.id);
    const themes = Theme.listCustom();
    expect(themes).toHaveLength(1);
    expect(themes[0].name).toBe('One renamed');
  });

  test('rejects invalid names and colors without touching storage', () => {
    const { Theme, window } = boot();
    expect(() => Theme.saveCustom({ name: '   ', colors: palette() })).toThrow();
    expect(() => Theme.saveCustom({ name: 'ok', colors: palette({ text: 'red' }) })).toThrow();
    expect(() => Theme.saveCustom({ name: 'ok', colors: palette({ background: 'red; } body { display:none }' }) })).toThrow();
    expect(() => Theme.saveCustom({ name: '<script>alert(1)</script>', colors: palette() })).not.toThrow();
    expect(Theme.listCustom()).toHaveLength(1);
    expect(Theme.listCustom()[0].name).toBe('scriptalert(1)/script');
    expect(window.localStorage.getItem('agentResources.customThemes')).not.toContain('<');
  });

  test('preview changes the page but does not persist the selection', () => {
    const { document, window, Theme } = boot();
    Theme.preview(palette({ background: '#101010', text: '#eeeeee' }));
    expect(html(document).getAttribute('data-theme')).toBe('custom');
    expect(style(document).getPropertyValue('--app-bg')).toBe('#101010');
    expect(window.localStorage.getItem('agentResources.theme')).toBeNull();
  });

  test('currentPalette reads back the colors currently painted', () => {
    const { Theme } = boot();
    Theme.preview(palette({ background: '#101010', primary: '#112233' }));
    const current = Theme.currentPalette();
    expect(current.background).toBe('#101010');
    expect(current.primary).toBe('#112233');
    // Keys not overridden still come back as a complete palette.
    expect(Object.keys(current).sort()).toEqual(Object.keys(Theme.DEFAULT_PALETTE).sort());
  });

  test('removing a custom theme drops it from the list', () => {
    const { Theme } = boot();
    const saved = Theme.saveCustom({ name: 'Gone', colors: palette() });
    Theme.removeCustom(saved.id);
    expect(Theme.listCustom()).toHaveLength(0);
  });

  test('caps how many custom themes can be stored', () => {
    const { Theme } = boot();
    for (let i = 0; i < Theme.MAX_CUSTOM_THEMES; i += 1) {
      Theme.saveCustom({ name: `Theme ${i}`, colors: palette() });
    }
    expect(() => Theme.saveCustom({ name: 'One too many', colors: palette() })).toThrow();
  });

  test('skips malformed entries in storage instead of throwing', () => {
    const { Theme } = boot({ custom: [{ name: 'no id' }, { id: 'ok', name: 'Fine', colors: palette() }] });
    expect(Theme.listCustom()).toHaveLength(1);
    expect(Theme.listCustom()[0].name).toBe('Fine');
  });
});

describe('storage failures', () => {
  let dom;
  beforeEach(() => {
    dom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
  });

  test('a browser that refuses storage still applies a theme', () => {
    Object.defineProperty(dom.window, 'localStorage', {
      configurable: true,
      get() { throw new Error('denied'); }
    });
    const Theme = new Function(
      'window', 'document', `${SOURCE}\nreturn window.Theme;`
    )(dom.window, dom.window.document);

    expect(dom.window.document.documentElement.getAttribute('data-theme')).toBe('lux');
    expect(Theme.apply('midnight')).toBe('midnight');
    expect(dom.window.document.documentElement.getAttribute('data-theme')).toBe('midnight');
    expect(() => Theme.saveCustom({ name: 'Mine', colors: palette() })).toThrow();
  });
});
