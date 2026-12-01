const express = require('express');
const router = express.Router();
const { authOptional } = require('../util/auth');
const { listThemes } = require('../util/themes');

// Appearance is a browser-local preference, so it works signed out too. The
// page itself is a thin shell: the active theme, custom themes, and the live
// preview are all owned by public/js/theme.js + the themeStudio component.
router.get('/appearance', authOptional, (req, res) => {
  res.render('settings-appearance', {
    title: 'Appearance',
    noindex: true,
    activeNav: 'appearance',
    themes: listThemes(),
    breadcrumbs: [
      { label: 'Settings' },
      { label: 'Appearance' }
    ]
  });
});

module.exports = router;
