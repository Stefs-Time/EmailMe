'use strict';
// Licensing under the Axiom Licence Validation Spec v1 (docs/LICENSING.md; the spec itself is in licensing/).
//
// The rules of the spec (the check, verifying the signed answer against the pinned keys, running on the saved answer
// while offline, background re-checks with backoff, the clock check, refusing development licences) are all done by
// the unmodified reference client in licensing/axiom-website/clients/node/axiom-licence.js. This service only fits
// that client to a hosted app:
//
//   * The client keeps its state in a file. A hosted app has no disk that survives a deploy, so the state lives in
//     the licence_installation table: it is written to a private temporary file before the client starts, and
//     copied back to the table whenever the client has saved a newer answer.
//   * It turns the client's answer into the mode the rest of the app reads:
//       off      licensing is not configured (LICENCE_KEY empty): nothing is restricted.
//       active   the answer says run.
//       notice   the answer says run, and the account is in its notice period: a banner tells administrators.
//       locking  the answer changed to "do not run" while the app was running: people get LICENCE_LOCK_MINUTES to
//                finish and save, with a banner saying when the app locks (spec §6.3).
//       blocked  the answer says do not run, or there is no answer that can be trusted: every page shows the
//                licence screen (spec §7).
//
// Requests never wait for the back office: the middleware reads the state held in memory.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLicenceClient, screenFor, CONTACT } = require('../../licensing/axiom-website/clients/node/axiom-licence');

const MIRROR_EVERY_MS = 60_000;
const OFF = Object.freeze({ mode: 'off', run: true, status: null, reason: null, modules: Object.freeze([]), screen: null });
const NOT_CHECKED = Object.freeze({ run: false, status: 'unverified', message: 'The licence has not been checked yet. Try again in a moment.', offline: true });

/**
 * Turns the reference client's state into what the app shows and acts on. Pure, so it is easy to test.
 * `lockAt` is when a running app locks after its licence was withdrawn (milliseconds), or null.
 */
function describe(clientState, { instanceId = null, lockAt = null, now = Date.now() } = {}) {
  const s = clientState || NOT_CHECKED;
  const lic = s.licence || {};
  const locking = !s.run && lockAt !== null && now < lockAt;
  return {
    mode: s.run ? (s.status === 'notice' ? 'notice' : 'active') : (locking ? 'locking' : 'blocked'),
    run: s.run === true,
    status: s.status,
    reason: s.message || null,
    offline: Boolean(s.offline),
    environment: s.environment || null,
    licenceId: lic.id || null,
    customer: lic.customer || null,
    modules: Array.isArray(lic.modules) ? lic.modules.filter((m) => typeof m === 'string') : [],
    seats: Number.isInteger(lic.seats) ? lic.seats : null,
    expiresAt: lic.expiresAt || null,
    noticeEndsAt: lic.noticeEndsAt || null,
    checkedAt: s.checkedAt || null,
    // How long the app keeps running if the back office can't be reached from now on.
    offlineUntil: s.run ? s.expiresAt || null : null,
    lockAt: locking ? new Date(lockAt).toISOString() : null,
    instanceId,
    contactEmail: CONTACT.email,
    // The text for the licence screen or banner (spec §7), or null when there is nothing to show.
    screen: screenFor(s),
  };
}

function createLicenceService({ pool, config, logger, audit, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
  const settings = config.licence;
  // One manual check ("Try again") at most every ten seconds, however many people press the button.
  const minManualGapMs = config.isTest ? 0 : 10_000;
  let client = null;
  let starting = null;
  let instanceId = null;
  let stateDir = null;
  let stateFile = null;
  let mirroredToken = null;
  let mirrorTimer = null;
  let lockAt = null;
  let lastMode = null;
  let lastManualAt = -Infinity;
  let inFlight = null;

  const state = () => (settings.enabled ? describe(client ? client.state : null, { instanceId, lockAt, now: now() }) : OFF);

  /** The installation's row, created on first use. ON CONFLICT makes two replicas starting together agree on one ID. */
  async function loadInstallation() {
    await pool.query('INSERT INTO licence_installation (id, instance_id) VALUES (1, $1) ON CONFLICT (id) DO NOTHING', [crypto.randomUUID()]);
    const { rows } = await pool.query('SELECT instance_id, token, last_seen FROM licence_installation WHERE id = 1');
    return rows[0];
  }

  /** Copies a newer answer saved by the client into the database, so it survives the next deploy. */
  async function mirror() {
    if (!stateFile) return;
    try {
      const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (saved.instanceId !== instanceId || typeof saved.token !== 'string' || saved.token === mirroredToken) return;
      await pool.query(
        'UPDATE licence_installation SET token = $1, last_seen = GREATEST(last_seen, $2), updated_at = now() WHERE id = 1 AND instance_id = $3',
        [saved.token, Math.max(0, Math.floor(Number(saved.lastSeen) || 0)), instanceId]
      );
      mirroredToken = saved.token;
    } catch (err) {
      logger.warn('licence state could not be saved', { error: String(err.message || err).slice(0, 300) });
    }
  }

  /** Writes a change of mode to the log and the audit trail. */
  async function noteMode() {
    const s = state();
    if (s.mode === lastMode) return;
    const from = lastMode;
    lastMode = s.mode;
    logger.info('licence mode changed', { from, to: s.mode, status: s.status });
    await audit.record({ action: 'licence.mode_changed', targetType: 'licence', targetId: s.licenceId, details: { from, to: s.mode, status: s.status, reason: s.reason, lockAt: s.lockAt } });
  }

  function onChange(next, prev) {
    // Withdrawn while running: people may finish and save, then the app locks (spec §6.3).
    if (prev.run && !next.run) lockAt = now() + settings.lockMinutes * 60_000;
    if (next.run) lockAt = null;
    noteMode().catch((err) => logger.error('licence audit failed', { err }));
  }

  // The reference client logs with console's signature; pass its lines to the app's logger.
  const clientLogger = {
    error: (message, err) => logger.error('licence client', { detail: String(message), ...(err instanceof Error ? { err } : {}) }),
    warn: (message) => logger.warn('licence client', { detail: String(message) }),
  };

  /**
   * Checks the licence (spec §5: on every launch, before the app accepts work) and starts the background re-checks.
   * Never throws because the back office can't be reached; it does throw when the database can't be.
   */
  function start() {
    if (!settings.enabled) return Promise.resolve(state());
    if (client) return Promise.resolve(state());
    if (starting) return starting;
    starting = (async () => {
      const saved = await loadInstallation();
      instanceId = saved.instance_id;
      mirroredToken = saved.token;
      stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axiom-licence-'));
      stateFile = path.join(stateDir, 'licence.json');
      fs.writeFileSync(stateFile, JSON.stringify({ instanceId, token: saved.token, lastSeen: Number(saved.last_seen) || 0 }), { mode: 0o600 });
      const c = createLicenceClient({
        appCode: settings.appCode,
        licenceKey: settings.key,
        publicKeys: settings.publicKeys,
        issuer: settings.issuer,
        checkUrl: settings.checkUrl,
        stateFile,
        appVersion: config.appVersion,
        platform: 'server',
        allowDevelopment: settings.allowDevelopment,
        fetch: fetchImpl,
        now,
        logger: clientLogger,
        onChange,
      });
      await c.start();
      client = c;
      await mirror();
      // A normal start is not news; a start that leaves the app locked is.
      lastMode = state().mode;
      if (lastMode === 'blocked') {
        lastMode = null;
        await noteMode();
      }
      mirrorTimer = setInterval(() => { mirror(); }, MIRROR_EVERY_MS);
      mirrorTimer.unref();
      return state();
    })().finally(() => { starting = null; });
    return starting;
  }

  /** Asks the back office now ("Try again" on the licence screen, "Check now" on the admin page). Never throws. */
  function check() {
    if (!settings.enabled) return Promise.resolve(state());
    if (!client) return start().catch((err) => { logger.error('licence start failed', { err }); return state(); });
    if (inFlight) return inFlight;
    if (now() - lastManualAt < minManualGapMs) return Promise.resolve(state());
    lastManualAt = now();
    inFlight = (async () => {
      await client.retry();
      await mirror();
      await noteMode().catch((err) => logger.error('licence audit failed', { err }));
      return state();
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  function stop() {
    if (client) client.stop();
    if (mirrorTimer) clearInterval(mirrorTimer);
    mirrorTimer = null;
    if (stateDir) fs.rmSync(stateDir, { recursive: true, force: true });
    stateDir = null;
    stateFile = null;
  }

  /** Whether the licence includes a module. With licensing off (the framework, local work) every module is on. */
  const hasModule = (name) => {
    const s = state();
    return s.mode === 'off' || (s.run && s.modules.includes(name));
  };

  return { start, check, stop, state, hasModule };
}

module.exports = { createLicenceService, describe };
