const { test, expect, describe } = require('bun:test');
const fs = require('fs');
const path = require('path');
const Handlebars = require('handlebars');
const { listThemes } = require('../util/themes');

const read = (file) => fs.readFileSync(path.join(__dirname, file), 'utf8');

const render = (context = {}) => {
  const hb = Handlebars.create();
  hb.registerPartial('breadcrumbs', read('partials/breadcrumbs.handlebars'));
  return hb.compile(read('settings-appearance.handlebars'))({
    themes: listThemes(),
    breadcrumbs: [{ label: 'Settings' }, { label: 'Appearance' }],
    ...context
  });
};

describe('Appearance page', () => {
  test('renders one built-in card per registered theme', () => {
    const html = render();
    for (const theme of listThemes()) {
      expect(html).toContain(`data-theme-swatch="${theme.id}"`);
      expect(html).toContain(theme.name);
      expect(html).toContain(theme.description);
    }
    // Custom cards live in an x-for template, so count the built-in swatches.
    expect(html.match(/data-theme-swatch="/g)).toHaveLength(listThemes().length);
  });

  test('each built-in card applies its own theme id', () => {
    const html = render();
    for (const theme of listThemes()) {
      expect(html).toContain(`apply('${theme.id}')`);
    }
  });

  test('the custom theme studio is mounted and clearly local-only', () => {
    const html = render();
    expect(html).toContain('x-data="themeStudio()"');
    expect(html).toContain('Build a theme');
    expect(html).toContain('there is no upload');
    expect(html).toContain('id="theme-name"');
    expect(html).toContain('x-for="field in colorFields"');
  });

  test('the page never renders user-supplied theme data on the server', () => {
    const html = render();
    // Custom themes live in localStorage; there is no server-side list.
    expect(html).not.toContain('customThemes');
    expect(html).not.toContain('agentResources.customThemes');
  });

  test('breadcrumbs point at Settings > Appearance', () => {
    const html = render();
    expect(html).toContain('aria-label="breadcrumbs"');
    expect(html).toContain('Settings');
    expect(html).toContain('aria-current="page"');
  });
});
