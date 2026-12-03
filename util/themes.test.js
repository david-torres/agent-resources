const { test, expect, describe } = require('bun:test');
const {
  THEMES,
  THEME_IDS,
  DEFAULT_THEME_ID,
  CUSTOM_THEME_ID,
  listThemes,
  getTheme,
  isBuiltInTheme,
  isThemeKey,
  defaultTheme
} = require('./themes');

describe('theme registry', () => {
  test('exposes a non-empty, frozen list with unique kebab-case ids', () => {
    expect(THEMES.length).toBeGreaterThan(1);
    expect(Object.isFrozen(THEMES)).toBe(true);
    expect(new Set(THEME_IDS).size).toBe(THEME_IDS.length);
    for (const theme of THEMES) {
      expect(theme.id).toMatch(/^[a-z0-9-]+$/);
      expect(theme.name.length).toBeGreaterThan(0);
      expect(theme.description.length).toBeGreaterThan(0);
      expect(['light', 'dark']).toContain(theme.scheme);
    }
  });

  test('the default id resolves to a real theme', () => {
    expect(THEME_IDS).toContain(DEFAULT_THEME_ID);
    expect(defaultTheme().id).toBe(DEFAULT_THEME_ID);
  });

  test('listThemes returns the registry and getTheme finds by id', () => {
    expect(listThemes()).toBe(THEMES);
    expect(getTheme('midnight').name).toBe('Midnight');
    expect(getTheme('does-not-exist')).toBeNull();
  });

  test('isBuiltInTheme only accepts registered ids', () => {
    expect(isBuiltInTheme('parchment')).toBe(true);
    expect(isBuiltInTheme('custom')).toBe(false);
    expect(isBuiltInTheme(null)).toBe(false);
  });

  test('isThemeKey accepts built-ins and generated custom keys', () => {
    expect(isThemeKey('lux')).toBe(true);
    expect(isThemeKey(`${CUSTOM_THEME_ID}:abc123`)).toBe(true);
    expect(isThemeKey(`${CUSTOM_THEME_ID}:`)).toBe(false);
    expect(isThemeKey('custom:has spaces')).toBe(false);
    expect(isThemeKey('../../etc/passwd')).toBe(false);
    expect(isThemeKey('')).toBe(false);
    expect(isThemeKey(undefined)).toBe(false);
  });
});

describe('the Enclave theme', () => {
  const fs = require('fs');
  const path = require('path');
  const themesCss = () => fs.readFileSync(
    path.join(__dirname, '..', 'public', 'css', 'themes.css'), 'utf8'
  );

  test('is registered as a built-in light theme', () => {
    const enclave = getTheme('enclave');
    expect(enclave).not.toBeNull();
    expect(enclave.name).toBe('Enclave');
    expect(enclave.scheme).toBe('light');
    expect(isBuiltInTheme('enclave')).toBe(true);
  });

  test('the stylesheet defines a palette block for it', () => {
    const css = themesCss();
    expect(css).toContain(':root[data-theme="enclave"] {');
  });

  test('every colour the theme layer uses is declared in the palette block', () => {
    // The Enclave-specific rules reference these tokens; a missing one falls
    // back to an inherited (wrong) value rather than failing loudly.
    const css = themesCss();
    const block = css.slice(
      css.indexOf(':root[data-theme="enclave"] {'),
      css.indexOf(':root[data-theme="contrast"] {')
    );
    for (const token of [
      '--app-accent-gold',
      '--app-panel-dark',
      '--app-panel-text',
      '--app-band-text',
      '--app-page-texture',
      '--app-box-texture',
      '--app-band-texture',
      '--app-font-body',
      '--app-font-display'
    ]) {
      expect(block, `${token} must be declared in the Enclave palette`).toContain(`${token}:`);
    }
  });

  test('the fonts and images it references are actually shipped', () => {
    const root = path.join(__dirname, '..', 'public');
    for (const file of [
      'fonts/enclave/ebgaramond-regular.ttf',
      'fonts/enclave/ebgaramond-bold.ttf',
      'fonts/enclave/optimusprinceps.ttf',
      'fonts/enclave/optimusprincepssemibold.ttf',
      'img/enclave/1-page-layout-b.webp',
      'img/enclave/class-box-bg-1.webp',
      'img/enclave/3-section-title.webp'
    ]) {
      expect(fs.existsSync(path.join(root, file)), `${file} must exist`).toBe(true);
    }
  });

  test('the font licence travels with the font files', () => {
    expect(fs.existsSync(
      path.join(__dirname, '..', 'public', 'fonts', 'enclave', 'OFL-EBGaramond.txt')
    )).toBe(true);
  });
});
