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
