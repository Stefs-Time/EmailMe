'use strict';
// The email product's routes, in two groups:
//
//   recipientRoutes  pages and links that the people who receive the emails use, with no sign-in: unsubscribe, view in
//                    browser, open and click tracking, opt-in confirmation, sign-up forms, hosted images and the
//                    bounce webhook. Mounted before sessions and before the licence gate (see src/app.js for why).
//   mailRoutes       the working screens (/app) and their JSON API under /api/v1, for signed-in people.
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const appInfo = require('../../content/app');
const { requireAuth } = require('../../middleware/auth');
const { allowWhenBlocked } = require('../../middleware/licence');
const { apiErrors } = require('../../services/mail/errors');
const { requireApiUser, permissionsFor, can } = require('../../services/mail/permissions');
const { contactRoutes } = require('./contacts');
const { listRoutes } = require('./lists');
const { importRoutes } = require('./imports');
const { exportRoutes } = require('./exports');
const { suppressionRoutes } = require('./suppression');
const { reportRoutes } = require('./reports');
const { systemRoutes } = require('./system');
const { campaignRoutes } = require('./campaigns');
const { automationRoutes } = require('./automations');
const { settingsRoutes } = require('./settings');
const { inboxRoutes } = require('./inbox');
const { publicRoutes } = require('./recipient');
const { imageRoutes, publicImageRoute } = require('./images');
const { segmentRoutes } = require('./segments');
const { formRoutes, publicFormRoutes } = require('./forms');

const API = '/api/v1';

// A customer can always take their own records with them, also while the licence is blocked (docs/LICENSING.md).
allowWhenBlocked(...['contacts', 'suppressions', 'consent', 'events', 'bounces'].map((name) => `${API}/exports/${name}.csv`));

/** What the email code is handed: the framework's services plus the email runtime (src/services/mail/runtime.js). */
function mailDeps({ pool, config, mailRuntime }) {
  const { settings, transport, worker, track, log } = mailRuntime;
  return { pool, config, logger: log, settings, transport, worker, track, sessionSecret: config.sessionSecret };
}

function recipientRoutes(deps) {
  const d = mailDeps(deps);
  const router = express.Router();
  router.use(publicRoutes(d));
  router.use(publicImageRoute(d));
  router.use(publicFormRoutes(d));
  return router;
}

function mailRoutes(deps) {
  const { config, logger } = deps;
  const d = mailDeps(deps);
  const router = express.Router();

  // The working screens are one page: its menu comes from the server (by role), its content from public/js/mail.
  router.get('/app', requireAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.render('mail/app', { title: 'Dashboard', charts: true, mailApp: true, canDo: (permission) => can(req.user.role, permission) });
  });

  const api = express.Router();
  api.use(rateLimit({
    windowMs: 60_000,
    limit: config.isTest ? 100_000 : 600,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment and try again.', details: [], requestId: req.id } }),
  }));
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(requireApiUser);

  // What the screens need to start: who is signed in, what they may do, and the token to send with every change.
  api.get('/session', async (req, res) => {
    const s = await d.settings.all();
    const u = req.user;
    res.json({ success: true, data: {
      user: { id: u.id, email: u.email, name: u.full_name, role: u.role, permissions: permissionsFor(u.role) },
      csrfToken: res.locals.csrfToken(),
      orgName: s.org_name,
      app: appInfo.name,
      version: config.appVersion,
      supportEmail: appInfo.supportEmail,
    } });
  });

  api.use('/contacts', contactRoutes(d));
  api.use('/lists', listRoutes(d));
  api.use('/imports', importRoutes(d));
  api.use('/exports', exportRoutes(d));
  api.use('/suppressions', suppressionRoutes(d));
  api.use('/reports', reportRoutes(d));
  api.use('/system', systemRoutes(d));
  api.use('/campaigns', campaignRoutes(d));
  api.use('/automations', automationRoutes(d));
  api.use('/images', imageRoutes(d));
  api.use('/segments', segmentRoutes(d));
  api.use('/forms', formRoutes(d));
  api.use('/settings', settingsRoutes(d));
  api.use('/inbox', inboxRoutes(d));
  api.use(apiErrors(logger));

  router.use(API, api);
  return router;
}

module.exports = { recipientRoutes, mailRoutes, API };
