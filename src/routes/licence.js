'use strict';
// The licence screen (spec §7) and its "Try again" button. Both are public: when the app is locked nobody can sign
// in to anything else, and the page shows nothing but Axiom's contact details and the installation's short ID.
const express = require('express');
const appInfo = require('../content/app');

function licenceRoutes({ licence, limiters }) {
  const router = express.Router();

  router.get('/licence', (req, res) => {
    const state = licence.state();
    if (state.mode !== 'blocked') return res.redirect(appInfo.homePath);
    res.set('Cache-Control', 'no-store');
    return res.render('licence/blocked', { title: state.screen.title });
  });

  // Rate limited per address here; the service also allows only one check every ten seconds in total.
  router.post('/licence/retry', limiters.licenceRetry, async (req, res) => {
    const state = await licence.check();
    res.redirect(303, state.mode === 'blocked' ? '/licence' : appInfo.homePath);
  });

  return router;
}

module.exports = { licenceRoutes };
