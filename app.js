const express = require('express');
const exphbs = require('express-handlebars');
const helpers = require('handlebars-helpers')();
const customHelpers = require('./util/handlebars');
const { renderMarkdown, renderPowerRatings } = require('./util/markdown');
const { sendError } = require('./util/http-error');
const range = require('handlebars-helper-range');
const path = require('path');

const homeRoutes = require('./routes/home');
const authRoutes = require('./routes/auth');
const charactersRoutes = require('./routes/characters');
const lfgRoutes = require('./routes/lfg');
const tableRoutes = require('./routes/tables');
const profileRoutes = require('./routes/profile');
const missionsRoutes = require('./routes/missions');
const classesRoutes = require('./routes/classes');
const libraryRoutes = require('./routes/library');
const badgesRoutes = require('./routes/badges');
const pagesRoutes = require('./routes/pages');
const navRoutes = require('./routes/nav');
const agentRoutes = require('./routes/agent');
const mcpRoutes = require('./routes/mcp');
const sitemapRoutes = require('./routes/sitemap');
const { router: oauthMetadataRoutes } = require('./routes/oauth-metadata');
const botLinkRoutes = require('./routes/bot-link');
const oauthRoutes = require('./routes/oauth');
const feedbackRoutes = require('./routes/feedback');
const settingsRoutes = require('./routes/settings');
const { loadNavItems } = require('./util/nav-loader');
const { openGraphDefaults } = require('./util/open-graph');
const { THEME_IDS } = require('./util/themes');
const { internalOnly } = require('./util/internal-only');
const { isGithubConfigured } = require('./services/feedback/github');

// Spread wholesale so a helper added to util/handlebars cannot silently go
// unregistered. Custom helpers come after handlebars-helpers so they keep
// winning the one name both define (`times`).
const engineHelpers = {
  ...helpers,
  ...customHelpers,
  range,
  markdown: renderMarkdown,
  powerRatings: renderPowerRatings
};

const createApp = () => {
  const app = express();

  // Demo/preview deployments can share the public gateway while refusing
  // requests that did not originate on a private network. Off by default so
  // production and local development are unchanged.
  if (process.env.INTERNAL_ONLY === '1') {
    app.use(internalOnly);
  }

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(express.static(path.join(__dirname, 'public')));

  app.engine('handlebars', exphbs.engine({
    layoutsDir: path.join(__dirname, 'views/layouts'),
    partialsDir: path.join(__dirname, 'views/partials'),
    defaultLayout: 'main',
    helpers: engineHelpers
  }));
  app.set('view engine', 'handlebars');
  app.set('views', path.join(__dirname, 'views'));

  app.use((req, res, next) => {
    res.locals.supabaseUrl = process.env.SUPABASE_URL;
    res.locals.supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY;
    res.locals.mockData = process.env.MOCK_DATA === '1';
    // Read by public/js/theme.js to validate a stored built-in theme id.
    res.locals.themeIds = THEME_IDS.join(',');
    // The reporter widget is only rendered when a report could actually be
    // filed, so an unconfigured deploy shows no button rather than one that
    // fails on submit.
    res.locals.feedbackEnabled = isGithubConfigured();
    next();
  });

  // Before loadNavItems: these routes render no layout, so they have no use
  // for nav items and no reason to pay for the query.
  app.use('/', sitemapRoutes);
  app.use('/', oauthMetadataRoutes);

  app.use(openGraphDefaults);
  app.use(loadNavItems);
  app.use('/', homeRoutes);
  app.use('/auth', authRoutes);
  app.use('/profile', profileRoutes);
  app.use('/characters', charactersRoutes);
  app.use('/lfg', lfgRoutes);
  app.get('/party', tableRoutes.partyRedirect);
  app.use('/tables', tableRoutes);
  app.use('/missions', missionsRoutes);
  app.use('/classes', classesRoutes);
  app.use('/library', libraryRoutes);
  app.use('/badges', badgesRoutes);
  app.use('/pages', pagesRoutes);
  app.use('/nav', navRoutes);
  app.use('/link/bot', botLinkRoutes);
  app.use('/oauth', oauthRoutes);
  app.use('/feedback', feedbackRoutes);
  app.use('/settings', settingsRoutes);
  app.use('/api/agent', agentRoutes);
  app.use('/api/mcp', mcpRoutes);

  app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    if (res.headersSent) return next(err);
    return sendError(req, res, err);
  });

  return app;
};

module.exports = { createApp, engineHelpers };
