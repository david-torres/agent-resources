// The theme registry.
//
// Built-in themes ship as CSS in public/css/themes.css, scoped by
// `:root[data-theme="<id>"]`. This module owns the list and the metadata the
// Appearance page renders; it does NOT own the colors, so there is exactly one
// copy of each palette (the stylesheet). Custom themes are built in the
// browser and stored in localStorage (public/js/theme.js) -- they never reach
// the server, so nothing here describes them.
const THEMES = Object.freeze([
  Object.freeze({
    id: 'lux',
    name: 'Lux',
    description: 'The classic Agent Resources light theme: cool greys and a bright blue accent.',
    scheme: 'light'
  }),
  Object.freeze({
    id: 'parchment',
    name: 'Parchment',
    description: 'Warm paper tones and ink-brown text, easy on the eyes at the table.',
    scheme: 'light'
  }),
  Object.freeze({
    id: 'midnight',
    name: 'Midnight',
    description: 'A dark navy interface with a cool blue accent for late-night prep.',
    scheme: 'dark'
  }),
  Object.freeze({
    id: 'contrast',
    name: 'High Contrast',
    description: 'Black-on-white with heavy borders and an unmistakable focus ring.',
    scheme: 'light'
  }),
  Object.freeze({
    id: 'enclave',
    name: 'Enclave',
    description: 'The Advent look: EB Garamond text, Optimus Princeps titles, and the ink-blue and gold of the quickstart book.',
    scheme: 'light'
  })
]);

const DEFAULT_THEME_ID = 'lux';

// The pseudo-id used on <html data-theme> when a locally built theme is
// active. Its actual colors live in inline custom properties, not in CSS.
const CUSTOM_THEME_ID = 'custom';

const THEME_IDS = Object.freeze(THEMES.map(theme => theme.id));

const listThemes = () => THEMES;

const getTheme = (id) => THEMES.find(theme => theme.id === id) || null;

const isBuiltInTheme = (id) => THEME_IDS.includes(id);

// Theme keys stored in localStorage are either a built-in id or
// `custom:<generated id>`. Anything else is stale and treated as the default.
const isThemeKey = (key) => {
  if (typeof key !== 'string') return false;
  if (isBuiltInTheme(key)) return true;
  return /^custom:[a-z0-9-]{1,40}$/.test(key);
};

const defaultTheme = () => getTheme(DEFAULT_THEME_ID);

module.exports = {
  THEMES,
  THEME_IDS,
  DEFAULT_THEME_ID,
  CUSTOM_THEME_ID,
  listThemes,
  getTheme,
  isBuiltInTheme,
  isThemeKey,
  defaultTheme
};
