// Theme manager.
//
// Loaded synchronously from <head> (NOT deferred) so the saved theme is on
// <html data-theme> before the first paint -- a deferred script would let the
// default theme flash first.
//
// Built-in themes live in public/css/themes.css. A theme the user builds on
// the Appearance page is kept in localStorage only: this module validates its
// palette and writes the resulting CSS custom properties inline on
// <html style="...">. Nothing is uploaded, and no user string is ever
// interpolated into CSS -- only colors that pass the hex check are.
(function (root, document) {
  const STORAGE_KEY = 'agentResources.theme';
  const CUSTOM_STORAGE_KEY = 'agentResources.customThemes';
  const CUSTOM_PREFIX = 'custom:';
  const FALLBACK_IDS = ['lux', 'parchment', 'midnight', 'contrast', 'enclave'];
  const DEFAULT_KEY = 'lux';
  const MAX_CUSTOM_THEMES = 20;
  const MAX_NAME_LENGTH = 40;

  // `key` is the palette key; `property` is the CSS custom property it sets.
  const COLOR_FIELDS = [
    { key: 'background', property: '--app-bg', label: 'Page background' },
    { key: 'surface', property: '--app-surface', label: 'Panels and cards' },
    { key: 'surfaceAlt', property: '--app-surface-alt', label: 'Secondary surfaces' },
    { key: 'border', property: '--app-border', label: 'Borders' },
    { key: 'text', property: '--app-text', label: 'Body text' },
    { key: 'heading', property: '--app-heading', label: 'Headings' },
    { key: 'link', property: '--app-link', label: 'Links' },
    { key: 'primary', property: '--app-primary', label: 'Primary buttons' },
    { key: 'navbar', property: '--app-navbar-bg', label: 'Navigation bar' }
  ];

  const COLOR_KEYS = COLOR_FIELDS.map(field => field.key);

  const DEFAULT_PALETTE = Object.freeze({
    background: '#ffffff',
    surface: '#ffffff',
    surfaceAlt: '#fafafa',
    border: '#dbdbdb',
    text: '#4a4a4a',
    heading: '#363636',
    link: '#7f888f',
    primary: '#3298dc',
    navbar: '#363636'
  });

  const storage = () => {
    try {
      return root.localStorage || null;
    } catch (_) {
      // Access itself throws when storage is disabled (some private modes).
      return null;
    }
  };

  const readItem = (key) => {
    const store = storage();
    if (!store) return null;
    try {
      return store.getItem(key);
    } catch (_) {
      return null;
    }
  };

  const writeItem = (key, value) => {
    const store = storage();
    if (!store) return false;
    try {
      store.setItem(key, value);
      return true;
    } catch (_) {
      // Quota or disabled storage: the theme still applies for this page.
      return false;
    }
  };

  const removeItem = (key) => {
    const store = storage();
    if (!store) return;
    try {
      store.removeItem(key);
    } catch (_) { /* ignore */ }
  };

  // The server renders the authoritative built-in list into a meta tag so the
  // registry in util/themes.js stays the single source of truth. The fallback
  // covers pages rendered without the shared head (tests, error shells).
  const builtInIds = () => {
    const meta = document.querySelector('meta[name="theme-ids"]');
    const ids = meta && meta.getAttribute('content');
    if (!ids) return FALLBACK_IDS;
    const parsed = ids.split(',').map(id => id.trim()).filter(Boolean);
    return parsed.length ? parsed : FALLBACK_IDS;
  };

  const isBuiltIn = (key) => builtInIds().includes(key);

  const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

  const isHex = (value) => typeof value === 'string' && HEX.test(value.trim());

  const normalizeHex = (value) => {
    const hex = value.trim().toLowerCase();
    if (hex.length === 4) {
      return `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
    }
    return hex;
  };

  const hexToRgb = (hex) => {
    const value = normalizeHex(hex).slice(1);
    return {
      r: parseInt(value.slice(0, 2), 16),
      g: parseInt(value.slice(2, 4), 16),
      b: parseInt(value.slice(4, 6), 16)
    };
  };

  const hexToHsl = (hex) => {
    const { r, g, b } = hexToRgb(hex);
    const red = r / 255;
    const green = g / 255;
    const blue = b / 255;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;
    let hue = 0;
    if (delta !== 0) {
      if (max === red) hue = ((green - blue) / delta) % 6;
      else if (max === green) hue = (blue - red) / delta + 2;
      else hue = (red - green) / delta + 4;
      hue *= 60;
      if (hue < 0) hue += 360;
    }
    const lightness = (max + min) / 2;
    const saturation = delta === 0
      ? 0
      : delta / (1 - Math.abs(2 * lightness - 1));
    return {
      h: Math.round(hue),
      s: Math.round(saturation * 100),
      l: Math.round(lightness * 100)
    };
  };

  const relativeLuminance = (hex) => {
    const { r, g, b } = hexToRgb(hex);
    const channel = (value) => {
      const c = value / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return (0.2126 * channel(r)) + (0.7152 * channel(g)) + (0.0722 * channel(b));
  };

  const isDark = (hex) => relativeLuminance(hex) < 0.42;

  const contrastText = (hex) => (isDark(hex) ? '#ffffff' : '#111111');

  const rgbToHex = (value) => {
    const match = String(value).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
    if (!match) return null;
    return `#${match.slice(1, 4)
      .map(channel => Number(channel).toString(16).padStart(2, '0'))
      .join('')}`;
  };

  // Move `hex` toward `toward` by `amount` of its HSL lightness. Used to
  // derive the weak text, weak border, and muted surfaces that Bulma expects
  // as separate lightness variables.
  const mixLightness = (hex, toward, amount) => {
    const a = hexToHsl(hex);
    const b = hexToHsl(toward);
    const l = Math.round(a.l + (b.l - a.l) * amount);
    return `${Math.min(100, Math.max(0, l))}%`;
  };

  const percent = (value) => `${Math.min(100, Math.max(0, Math.round(value)))}%`;

  const appliedKeys = new Set();

  const clearApplied = () => {
    const style = document.documentElement.style;
    appliedKeys.forEach((property) => style.removeProperty(property));
    appliedKeys.clear();
  };

  const setVars = (vars) => {
    const style = document.documentElement.style;
    Object.keys(vars).forEach((property) => {
      style.setProperty(property, vars[property]);
      appliedKeys.add(property);
    });
  };

  const schemeVars = (colors) => {
    const bg = hexToHsl(colors.background);
    const surface = hexToHsl(colors.surface);
    const alt = hexToHsl(colors.surfaceAlt);
    const border = hexToHsl(colors.border);
    const text = hexToHsl(colors.text);
    const heading = hexToHsl(colors.heading);
    const primary = hexToHsl(colors.primary);
    const link = hexToHsl(colors.link);
    const dark = isDark(colors.background);
    const rgb = hexToRgb(colors.primary);

    const vars = {
      // App-level tokens consumed by the theme layer in themes.css.
      '--app-bg': colors.background,
      '--app-surface': colors.surface,
      '--app-surface-alt': colors.surfaceAlt,
      '--app-hover': colors.surfaceAlt,
      '--app-border': colors.border,
      '--app-text': colors.text,
      '--app-text-weak': `hsl(${text.h}deg ${text.s}% ${mixLightness(colors.text, colors.background, 0.4)})`,
      '--app-heading': colors.heading,
      '--app-link': colors.link,
      '--app-primary': colors.primary,
      '--app-primary-text': contrastText(colors.primary),
      '--app-navbar-bg': colors.navbar,
      '--app-navbar-text': contrastText(colors.navbar),
      '--app-code-bg': colors.surfaceAlt,
      '--app-code-text': colors.text,

      // Wizard surfaces that styles.css otherwise leaves on Lux defaults.
      '--wizard-card': colors.surface,
      '--wizard-muted': `hsl(${text.h}deg ${text.s}% ${mixLightness(colors.text, colors.background, 0.4)})`,
      '--wizard-accent': colors.primary,
      '--wizard-accent-rgb': `${rgb.r}, ${rgb.g}, ${rgb.b}`,
      '--wizard-stat-class': colors.heading,
      '--wizard-stat-user': colors.text,
      '--wizard-stat-user-edge': `hsl(${text.h}deg ${text.s}% ${mixLightness(colors.text, colors.background, 0.2)})`,
      '--wizard-stat-empty': colors.surfaceAlt,
      '--wizard-stat-empty-hover': colors.border,
      '--wizard-stat-preview': colors.border,

      // Bulma scheme. Bulma derives most component colors from these h/s/l
      // triplets, so a custom theme reaches Bulma internals without touching
      // every component selector.
      '--bulma-scheme-h': `${bg.h}deg`,
      '--bulma-scheme-s': percent(bg.s),
      '--bulma-scheme-main-l': percent(bg.l),
      '--bulma-scheme-main-bis-l': percent(surface.l),
      '--bulma-scheme-main-ter-l': percent(alt.l),
      '--bulma-background-l': percent(alt.l),
      '--bulma-border-l': percent(border.l),
      '--bulma-border-weak-l': mixLightness(colors.border, colors.background, 0.4),
      '--bulma-text-l': percent(text.l),
      '--bulma-text-strong-l': percent(heading.l),
      '--bulma-text-title-l': percent(heading.l),
      '--bulma-text-weak-l': mixLightness(colors.text, colors.background, 0.4),
      '--bulma-scheme-invert-l': dark ? '96%' : '4%',
      '--bulma-scheme-invert-bis-l': dark ? '98%' : '7%',
      '--bulma-scheme-invert-ter-l': dark ? '92%' : '14%',
      '--bulma-hover-background-l-delta': dark ? '5%' : '-5%',
      '--bulma-active-background-l-delta': dark ? '10%' : '-10%',
      '--bulma-hover-border-l-delta': dark ? '8%' : '-10%',
      '--bulma-active-border-l-delta': dark ? '16%' : '-20%',
      '--bulma-hover-color-l-delta': dark ? '5%' : '-5%',
      '--bulma-active-color-l-delta': dark ? '10%' : '-10%',
      '--bulma-primary-h': `${primary.h}deg`,
      '--bulma-primary-s': percent(primary.s),
      '--bulma-primary-l': percent(primary.l),
      '--bulma-link-h': `${link.h}deg`,
      '--bulma-link-s': percent(link.s),
      '--bulma-link-l': percent(link.l),
      '--bulma-primary-on-scheme-l': dark ? '73%' : percent(Math.min(primary.l, 42)),
      '--bulma-link-on-scheme-l': dark ? '73%' : percent(Math.min(link.l, 45)),
      '--bulma-info-on-scheme-l': dark ? '70%' : '25%',
      '--bulma-success-on-scheme-l': dark ? '70%' : '23%',
      '--bulma-warning-on-scheme-l': dark ? '70%' : '23%',
      '--bulma-danger-on-scheme-l': dark ? '70%' : '40%'
    };
    return vars;
  };

  const applyColors = (colors) => {
    clearApplied();
    document.documentElement.setAttribute('data-theme', 'custom');
    setVars(schemeVars(colors));
  };

  const sanitizeName = (name) => {
    if (typeof name !== 'string') return null;
    const trimmed = name.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
    if (!trimmed) return null;
    return trimmed.slice(0, MAX_NAME_LENGTH);
  };

  const sanitizeColors = (colors) => {
    if (!colors || typeof colors !== 'object') return null;
    const clean = {};
    for (const key of COLOR_KEYS) {
      if (!isHex(colors[key])) return null;
      clean[key] = normalizeHex(colors[key]);
    }
    return clean;
  };

  const sanitizeTheme = (theme) => {
    if (!theme || typeof theme !== 'object') return null;
    const id = typeof theme.id === 'string' && /^[a-z0-9-]{1,40}$/.test(theme.id)
      ? theme.id
      : null;
    if (!id) return null;
    const name = sanitizeName(theme.name);
    const colors = sanitizeColors(theme.colors);
    if (!name || !colors) return null;
    return { id, name, colors, createdAt: typeof theme.createdAt === 'string' ? theme.createdAt : '' };
  };

  const listCustom = () => {
    const raw = readItem(CUSTOM_STORAGE_KEY);
    if (!raw) return [];
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (_) {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizeTheme).filter(Boolean).slice(0, MAX_CUSTOM_THEMES);
  };

  const writeCustom = (themes) => writeItem(CUSTOM_STORAGE_KEY, JSON.stringify(themes));

  const newId = () => {
    const stamp = Date.now().toString(36);
    const random = Math.random().toString(36).slice(2, 6);
    return `${stamp}-${random}`.replace(/[^a-z0-9-]/g, '').slice(0, 36);
  };

  const saveCustom = (theme) => {
    const name = sanitizeName(theme && theme.name);
    if (!name) throw new Error('Give the theme a name.');
    const colors = sanitizeColors(theme && theme.colors);
    if (!colors) throw new Error('Every color needs a valid hex value.');

    const themes = listCustom();
    const existingId = theme && typeof theme.id === 'string' ? theme.id : null;
    const index = existingId ? themes.findIndex(item => item.id === existingId) : -1;
    const saved = {
      id: index >= 0 ? themes[index].id : newId(),
      name,
      colors,
      createdAt: index >= 0 ? themes[index].createdAt : new Date().toISOString()
    };
    if (index >= 0) themes[index] = saved;
    else {
      if (themes.length >= MAX_CUSTOM_THEMES) {
        throw new Error(`You can keep up to ${MAX_CUSTOM_THEMES} custom themes.`);
      }
      themes.push(saved);
    }
    if (!writeCustom(themes)) {
      throw new Error('This browser would not store the theme.');
    }
    return saved;
  };

  const removeCustom = (id) => {
    if (typeof id !== 'string') return;
    writeCustom(listCustom().filter(theme => theme.id !== id));
  };

  const customKey = (id) => `${CUSTOM_PREFIX}${id}`;

  const findCustom = (key) => {
    if (typeof key !== 'string' || !key.startsWith(CUSTOM_PREFIX)) return null;
    const id = key.slice(CUSTOM_PREFIX.length);
    return listCustom().find(theme => theme.id === id) || null;
  };

  const applyKey = (key, options = {}) => {
    const { persist = true } = options;
    const custom = findCustom(key);
    if (custom) {
      applyColors(custom.colors);
    } else if (isBuiltIn(key)) {
      clearApplied();
      document.documentElement.setAttribute('data-theme', key);
    } else {
      clearApplied();
      document.documentElement.setAttribute('data-theme', DEFAULT_KEY);
    }
    const resolved = custom ? customKey(custom.id) : (isBuiltIn(key) ? key : DEFAULT_KEY);
    if (persist) writeItem(STORAGE_KEY, resolved);
    document.dispatchEvent(new root.CustomEvent('themechange', { detail: { theme: resolved } }));
    return resolved;
  };

  const active = () => {
    const key = readItem(STORAGE_KEY);
    return key && (isBuiltIn(key) || findCustom(key)) ? key : DEFAULT_KEY;
  };

  const apply = (key) => applyKey(key);

  const preview = (colors) => {
    const clean = sanitizeColors(colors);
    if (!clean) throw new Error('Every color needs a valid hex value.');
    applyColors(clean);
  };

  const defaultPalette = () => ({ ...DEFAULT_PALETTE });

  // The colors currently painted, read back from the cascade. A new custom
  // theme starts from these so "Build a theme" extends the active look
  // instead of always starting from Lux.
  const currentPalette = () => {
    const computed = root.getComputedStyle
      ? root.getComputedStyle(document.documentElement)
      : null;
    const palette = defaultPalette();
    if (!computed) return palette;
    for (const field of COLOR_FIELDS) {
      const value = (computed.getPropertyValue(field.property) || '').trim();
      if (isHex(value)) palette[field.key] = normalizeHex(value);
      else {
        const hex = rgbToHex(value);
        if (hex) palette[field.key] = hex;
      }
    }
    return palette;
  };

  // On load: restore the saved choice before the first paint. Preview state
  // must never be what a reload restores, so only the stored key is used.
  const stored = readItem(STORAGE_KEY);
  if (stored) applyKey(stored, { persist: false });
  else applyKey(DEFAULT_KEY, { persist: false });

  root.Theme = {
    STORAGE_KEY,
    CUSTOM_STORAGE_KEY,
    CUSTOM_PREFIX,
    DEFAULT_KEY,
    MAX_CUSTOM_THEMES,
    COLOR_FIELDS,
    DEFAULT_PALETTE,
    active,
    apply,
    preview,
    customKey,
    listCustom,
    saveCustom,
    removeCustom,
    defaultPalette,
    currentPalette,
    isHex,
    // Exposed for tests and for the Appearance page's swatch previews.
    _internal: { hexToHsl, relativeLuminance, contrastText, sanitizeColors, sanitizeName }
  };
})(typeof window !== 'undefined' ? window : this, typeof document !== 'undefined' ? document : null);
