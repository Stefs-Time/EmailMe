'use strict';
// JSON API under /api/v1. Same sessions and CSRF as the pages (send the token in X-CSRF-Token on changes).
// Envelope: { success: true, data, meta } or { success: false, error: { code, message, details, requestId } }.
const express = require('express');
const { requireAuth } = require('../middleware/auth');

function apiRoutes({ licence }) {
  const router = express.Router();
  const ok = (res, data, meta) => res.json({ success: true, data, ...(meta ? { meta } : {}) });

  router.get('/api/v1/me', requireAuth, (req, res) => {
    const u = req.user;
    ok(res, { id: u.id, email: u.email, fullName: u.full_name, role: u.role, mustChangePassword: u.must_change_password });
  });

  router.get('/api/v1/licence', requireAuth, (req, res) => {
    const s = licence.state();
    ok(res, { mode: s.mode, status: s.status || null, reason: s.reason || null, modules: s.modules, offline: Boolean(s.offline), expiresAt: s.expiresAt || null, noticeEndsAt: s.noticeEndsAt || null, lockAt: s.lockAt || null });
  });

  return router;
}

module.exports = { apiRoutes };
