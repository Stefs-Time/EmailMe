'use strict';
// Licence checks against the Axiom website: POST {AXIOM_LICENCE_API_URL}/licences/validate (see docs/LICENSING.md).
//
// The app works in one of four modes:
//   off     licensing is not configured (LICENCE_KEY empty): nothing is restricted.
//   active  the licence is valid.
//   notice  the licence is valid but the account is in its notice period: a banner tells admins.
//   blocked the licence is suspended, revoked, expired or unknown, or the website could not be reached for longer
//           than the grace period. The app is read-only: people can sign in, look and export, but not change data.
//
// The last answer is stored in licence_state, so a restart or a short outage of the website changes nothing.
// Requests never wait for the website: the middleware reads the state held in memory.

const VALID_STATUSES = new Set(['active', 'notice']);
const KNOWN_STATUSES = new Set(['active', 'notice', 'suspended', 'revoked', 'expired', 'unknown']);
const DAY_MS = 24 * 60 * 60 * 1000;

function toIso(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Turns the stored row (or nothing) into the mode the app runs in. Pure, so it is easy to test. */
function evaluate(row, { graceDays, productCode = null }, now = new Date()) {
  if (!row) {
    return { mode: 'blocked', reason: 'The licence has not been checked yet. The app will keep trying.', graceEndsAt: null };
  }
  const graceEndsAt = new Date(new Date(row.last_success_at).getTime() + graceDays * DAY_MS);
  const base = {
    status: row.status,
    licenceId: row.licence_id,
    productCode: row.product_code,
    modules: row.modules || [],
    expiresAt: toIso(row.expires_at),
    noticeEndsAt: toIso(row.notice_ends_at),
    lastSuccessAt: toIso(row.last_success_at),
    lastAttemptAt: toIso(row.last_attempt_at),
    lastError: row.last_error || null,
    graceEndsAt: row.last_error ? graceEndsAt.toISOString() : null,
  };
  if (!row.valid || !VALID_STATUSES.has(row.status)) {
    return { ...base, mode: 'blocked', reason: row.reason || `The licence is ${row.status}.` };
  }
  if (productCode && row.product_code && row.product_code !== productCode) {
    return { ...base, mode: 'blocked', reason: 'This licence is for a different product.' };
  }
  if (row.expires_at && new Date(row.expires_at) <= now) {
    return { ...base, mode: 'blocked', reason: 'The licence has expired.' };
  }
  if (row.last_error && now > graceEndsAt) {
    return { ...base, mode: 'blocked', reason: `The licence could not be confirmed for more than ${graceDays} days.` };
  }
  return { ...base, mode: row.status === 'notice' ? 'notice' : 'active', reason: row.reason || null };
}

function createLicenceService({ pool, config, logger, audit, fetchImpl = globalThis.fetch, now = () => new Date() }) {
  const settings = config.licence;
  let current = settings.enabled ? evaluate(null, settings, now()) : { mode: 'off', reason: null };
  let timer = null;
  let inFlight = null;

  async function load() {
    if (!settings.enabled) return current;
    const { rows } = await pool.query('SELECT * FROM licence_state WHERE id = 1');
    current = evaluate(rows[0] || null, settings, now());
    return current;
  }

  /** Asks the website once. Never throws: a failure is stored as last_error and the grace period applies. */
  async function check() {
    if (!settings.enabled) return current;
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const before = current.mode;
      const at = now();
      try {
        const answer = await callWebsite();
        await pool.query(
          `INSERT INTO licence_state (id, status, valid, reason, licence_id, product_code, modules, expires_at, notice_ends_at,
                                      checked_at, last_success_at, last_attempt_at, last_error)
           VALUES (1, $1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $10, NULL)
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, valid = EXCLUDED.valid, reason = EXCLUDED.reason,
             licence_id = EXCLUDED.licence_id, product_code = EXCLUDED.product_code, modules = EXCLUDED.modules,
             expires_at = EXCLUDED.expires_at, notice_ends_at = EXCLUDED.notice_ends_at, checked_at = EXCLUDED.checked_at,
             last_success_at = EXCLUDED.last_success_at, last_attempt_at = EXCLUDED.last_attempt_at, last_error = NULL`,
          [answer.status, answer.valid, answer.reason, answer.licenceId, answer.productCode, JSON.stringify(answer.modules),
            answer.expiresAt, answer.noticeEndsAt, answer.checkedAt, at]
        );
      } catch (err) {
        const message = String(err.message || err).slice(0, 300);
        logger.warn('licence check failed', { error: message });
        await pool.query('UPDATE licence_state SET last_attempt_at = $1, last_error = $2 WHERE id = 1', [at, message])
          .catch((dbErr) => logger.error('licence state update failed', { err: dbErr }));
      }
      await load();
      if (current.mode !== before) {
        logger.info('licence mode changed', { from: before, to: current.mode });
        await audit.record({ action: 'licence.mode_changed', targetType: 'licence', targetId: current.licenceId || null, details: { from: before, to: current.mode, status: current.status || null, reason: current.reason } });
      }
      return current;
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  async function callWebsite() {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), settings.timeoutMs);
    try {
      const res = await fetchImpl(`${settings.apiUrl}/licences/validate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${settings.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ licenceKey: settings.key, ...(settings.productCode ? { productCode: settings.productCode } : {}) }),
        signal: controller.signal,
        redirect: 'error',
      });
      if (!res.ok) throw new Error(`licence server answered HTTP ${res.status}`);
      const body = await res.json();
      const d = body?.data;
      if (body?.success !== true || !d || typeof d.valid !== 'boolean' || !KNOWN_STATUSES.has(d.status)) {
        throw new Error('licence server answer was not in the expected shape');
      }
      return {
        valid: d.valid && VALID_STATUSES.has(d.status),
        status: d.status,
        reason: typeof d.reason === 'string' ? d.reason.slice(0, 300) : null,
        licenceId: d.licenceId == null ? null : String(d.licenceId).slice(0, 100),
        productCode: typeof d.productCode === 'string' ? d.productCode.slice(0, 40) : null,
        modules: Array.isArray(d.modules) ? d.modules.filter((m) => typeof m === 'string').slice(0, 100) : [],
        expiresAt: toIso(d.expiresAt),
        noticeEndsAt: toIso(d.noticeEndsAt),
        checkedAt: toIso(d.checkedAt) || now().toISOString(),
      };
    } finally {
      clearTimeout(t);
    }
  }

  function start() {
    if (!settings.enabled || timer) return;
    const schedule = () => {
      // Until the first success, try every minute; after that, every LICENCE_CHECK_MINUTES.
      const minutes = current.lastSuccessAt ? settings.checkMinutes : 1;
      timer = setTimeout(async () => { await check(); schedule(); }, minutes * 60_000);
      timer.unref();
    };
    check().finally(schedule);
  }

  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  return { load, check, start, stop, state: () => current, hasModule: (m) => current.mode === 'off' || (current.modules || []).includes(m) };
}

module.exports = { createLicenceService, evaluate };
