// GET /settings/appearance renders for signed-out visitors: themes are a
// browser-local preference, not an account feature. This mounts the real
// router and the real Handlebars engine (view + layout + partials) so a
// missing template, helper, or nav reference fails the way it would in
// production.
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://test.invalid';
process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'test-publishable-key';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-secret-key';

const { test, expect, beforeAll, afterAll } = require('bun:test');
const express = require('express');
const exphbs = require('express-handlebars');
const path = require('path');
const helpers = require('handlebars-helpers')();
const customHelpers = require('../util/handlebars');
const { startHttpServer, stopHttpServer } = require('../test/helpers/http-server');
const { THEME_IDS } = require('../util/themes');

let server;
let baseUrl;

beforeAll(async () => {
  const app = express();
  app.engine('handlebars', exphbs.engine({
    layoutsDir: path.join(__dirname, '..', 'views/layouts'),
    partialsDir: path.join(__dirname, '..', 'views/partials'),
    defaultLayout: 'main',
    helpers: { ...helpers, ...customHelpers }
  }));
  app.set('view engine', 'handlebars');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.use((req, res, next) => {
    res.locals.themeIds = THEME_IDS.join(',');
    next();
  });
  app.use('/settings', require('./settings'));
  ({ server, baseUrl } = await startHttpServer(app));
});

afterAll(async () => {
  await stopHttpServer(server);
});

test('signed-out visitors get the Appearance page', async () => {
  const res = await fetch(`${baseUrl}/settings/appearance`);
  expect(res.status).toBe(200);
  const html = await res.text();

  expect(html).toContain('<h2 class="title is-2">Appearance</h2>');
  expect(html).toContain('x-data="themeStudio()"');
  for (const id of THEME_IDS) {
    expect(html).toContain(`data-theme-swatch="${id}"`);
  }
  expect(html).toContain('name="theme-ids" content="' + THEME_IDS.join(',') + '"');
  expect(html).toContain('/css/themes.css');
  expect(html).toContain('/js/theme.js');
});

test('the Appearance page is marked noindex', async () => {
  const res = await fetch(`${baseUrl}/settings/appearance`);
  const html = await res.text();
  expect(html).toContain('<meta name="robots" content="noindex">');
});
