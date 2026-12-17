'use strict';
// Health and version endpoints. Mounted before sessions, so probes never create session rows.
const crypto = require('node:crypto');
const express = require('express');
const { pendingMigrations } = require('../../scripts/migrate');

const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref());

function systemRoutes({ config, pool, licence }) {
  const router = express.Router();
  const noStore = (res) => res.set('Cache-Control', 'no-store');

  // Liveness: the process is up and answering. No database call, so a database blip never restarts the app.
  router.get('/healthz', (req, res) => {
    noStore(res);
    res.json({ success: true, data: { status: 'ok', uptimeSeconds: Math.round(process.uptime()) } });
  });

  // Readiness (Railway's health check): the database answers in time and every migration is applied.
  router.get('/readyz', async (req, res) => {
    noStore(res);
    const started = process.hrtime.bigint();
    try {
      await Promise.race([pool.query('SELECT 1'), timeout(3000)]);
      const pending = await Promise.race([pendingMigrations(pool), timeout(3000)]);
      if (pending.length) {
        return res.status(503).json({ success: false, error: { code: 'MIGRATIONS_PENDING', message: 'Database migrations are not applied', details: [], requestId: req.id } });
      }
      const dbMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
      return res.json({ success: true, data: { status: 'ready', dbMs, licence: licence.state().mode } });
    } catch {
      return res.status(503).json({ success: false, error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable', details: [], requestId: req.id } });
    }
  });

  // Versions for Axiom's fleet view. With STATUS_TOKEN set, callers must send it as a bearer token.
  router.get('/version', (req, res) => {
    noStore(res);
    if (config.statusToken) {
      const given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
      const a = crypto.createHash('sha256').update(given).digest();
      const b = crypto.createHash('sha256').update(config.statusToken).digest();
      if (!given || !crypto.timingSafeEqual(a, b)) {
        res.set('WWW-Authenticate', 'Bearer');
        return res.status(401).json({ success: false, error: { code: 'UNAUTHORISED', message: 'A valid status token is required', details: [], requestId: req.id } });
      }
    }
    return res.json({
      success: true,
      data: { app: require('../content/app').name, appVersion: config.appVersion, shellVersion: config.shellVersion, commit: config.commit, node: process.version },
    });
  });

  return router;
}

module.exports = { systemRoutes };
