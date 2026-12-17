'use strict';
/*
 * Axiom licence client for Node.js and Electron apps: reference implementation of the Licence Validation Spec v1
 * (docs/LICENSING_SPEC.md). One file, no dependencies, Node 18+. Copy it into the app as is; do not edit it per app.
 *
 *   const { createLicenceClient, screenFor } = require('./axiom-licence');
 *   const licence = createLicenceClient({
 *     appCode: 'pos-liquor',
 *     licenceKey: settings.licenceKey,                       // entered by the installer, stored in app settings
 *     publicKeys: { 'axl-2026-12': PINNED_PEM },             // pinned in the build; never downloaded
 *     stateFile: path.join(app.getPath('userData'), 'licence.json'),
 *     appVersion: '1.4.2',
 *     onChange: (state) => { if (!state.run) showLicenceScreen(screenFor(state)); },
 *   });
 *   const state = await licence.start();                    // checks now, then keeps re-checking in the background
 *   if (!state.run) return showLicenceScreen(screenFor(state));   // refuse to start
 *
 * The same rules in C# are in clients/dotnet/AxiomLicence.cs. Both pass docs/licensing/test-vectors.json.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SPEC_VERSION = 1;
const TOKEN_TYPE = 'axl+jwt';
const CLOCK_SKEW_SECONDS = 300;
const DEFAULT_ISSUER = 'https://web.axiom-it.co.za';
const DEFAULT_CHECK_URL = `${DEFAULT_ISSUER}/api/licensing/v1/check`;
const CONTACT = Object.freeze({ company: 'Axiom IT Solution', email: 'info@axiom-it.co.za' });
const RUNNABLE = new Set(['active', 'notice']);

const keyFingerprint = (licenceKey) => crypto.createHash('sha256').update(String(licenceKey)).digest('base64url').slice(0, 22);

function decodePart(part) {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new Error('not base64url');
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/**
 * Verifies a licence token (spec §4.3). Pure: no I/O, no clock unless `now` is left out.
 * @param {string} token
 * @param {{publicKeys: Object<string,string|crypto.KeyObject>, issuer?: string, appCode: string, instanceId: string,
 *          licenceKey: string, now?: number, allowDevelopment?: boolean}} o  `now` is in Unix seconds.
 * @returns {{ok: true, claims: object} | {ok: false, error: string}}
 */
function verifyToken(token, o) {
  const now = o.now ?? Math.floor(Date.now() / 1000);
  if (typeof token !== 'string' || token.length > 8192) return { ok: false, error: 'malformed' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, error: 'malformed' };
  let header;
  let claims;
  try {
    header = decodePart(parts[0]);
    claims = decodePart(parts[1]);
  } catch {
    return { ok: false, error: 'malformed' };
  }
  if (header.alg !== 'ES256' || header.typ !== TOKEN_TYPE) return { ok: false, error: 'unsupported_algorithm' };
  const pinned = Object.hasOwn(o.publicKeys, header.kid) ? o.publicKeys[header.kid] : null;
  if (!pinned) return { ok: false, error: 'unknown_key' };
  let sig;
  try {
    sig = Buffer.from(parts[2], 'base64url');
  } catch {
    return { ok: false, error: 'malformed' };
  }
  if (sig.length !== 64 || !/^[A-Za-z0-9_-]+$/.test(parts[2])) return { ok: false, error: 'bad_signature' };
  const valid = crypto.verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key: pinned, dsaEncoding: 'ieee-p1363' }, sig);
  if (!valid) return { ok: false, error: 'bad_signature' };
  // Signature is good: now the claims.
  if (claims.ver !== SPEC_VERSION) return { ok: false, error: 'unsupported_version' };
  if (claims.iss !== (o.issuer ?? DEFAULT_ISSUER)) return { ok: false, error: 'wrong_issuer' };
  if (claims.aud !== o.appCode) return { ok: false, error: 'wrong_app' };
  if (String(claims.inst).toLowerCase() !== String(o.instanceId).toLowerCase()) return { ok: false, error: 'wrong_instance' };
  if (claims.kfp !== keyFingerprint(o.licenceKey)) return { ok: false, error: 'wrong_key' };
  if (![claims.iat, claims.nbf, claims.exp].every(Number.isInteger)) return { ok: false, error: 'malformed' };
  if (now + CLOCK_SKEW_SECONDS < claims.nbf) return { ok: false, error: 'not_yet_valid' };
  if (now - CLOCK_SKEW_SECONDS >= claims.exp) return { ok: false, error: 'expired' };
  if (typeof claims.run !== 'boolean' || typeof claims.st !== 'string') return { ok: false, error: 'malformed' };
  if (claims.run && !RUNNABLE.has(claims.st)) return { ok: false, error: 'malformed' };
  if (claims.env === 'development' && !o.allowDevelopment) return { ok: false, error: 'development_not_allowed' };
  return { ok: true, claims };
}

/** Text for the licence screens (spec §7). Always names Axiom IT Solution and info@axiom-it.co.za. */
function screenFor(state) {
  const contact = `Contact ${CONTACT.company}: ${CONTACT.email}`;
  if (state.run && state.status === 'notice') {
    return { kind: 'banner', title: 'Account notice', body: state.message || 'This account has an overdue invoice.', contact };
  }
  if (state.run && state.offline && state.expiresAt) {
    const hoursLeft = (Date.parse(state.expiresAt) - Date.now()) / 3_600_000;
    if (hoursLeft < 48) return { kind: 'banner', title: 'Licence check needed', body: `This computer has not reached ${CONTACT.company} for a while. Connect to the internet within ${Math.max(1, Math.floor(hoursLeft))} hours to keep working.`, contact };
  }
  if (state.run) return null;
  if (state.status === 'unverified') {
    return { kind: 'retry', title: 'Licence could not be checked', body: state.message || 'Connect to the internet and try again.', contact };
  }
  if (state.status === 'not_configured') {
    return { kind: 'setup', title: 'Licence key needed', body: 'Enter the licence key you received from Axiom IT Solution.', contact };
  }
  return { kind: 'blocked', title: 'Contact Axiom IT Solution', body: state.message || 'This licence is not valid.', contact };
}

/**
 * The licence client: checks on start, keeps re-checking in the background, runs on the last good token when the
 * service can't be reached, and calls onChange when the answer changes.
 */
function createLicenceClient(opts) {
  const o = {
    issuer: DEFAULT_ISSUER, checkUrl: DEFAULT_CHECK_URL, allowDevelopment: false, appVersion: undefined,
    platform: { win32: 'windows', darwin: 'macos', linux: 'linux' }[process.platform] || 'other',
    fetch: globalThis.fetch, now: () => Date.now(), onChange: () => {}, logger: console,
    launchTimeoutMs: 5000, firstRunTimeoutMs: 15000, backgroundTimeoutMs: 15000, ...opts,
  };
  for (const k of ['appCode', 'publicKeys', 'stateFile']) if (!o[k]) throw new Error(`axiom-licence: ${k} is required`);
  if (!Object.keys(o.publicKeys).length) throw new Error('axiom-licence: pin at least one public key');
  if (new URL(o.checkUrl).protocol !== 'https:' && !o.allowInsecureForTests) throw new Error('axiom-licence: checkUrl must be https');
  const keys = Object.fromEntries(Object.entries(o.publicKeys).map(([kid, pem]) => [kid, typeof pem === 'string' ? crypto.createPublicKey(pem) : pem]));

  let stored = readState();
  let current = null;
  let timer = null;
  let failures = 0;
  let stopped = false;

  function readState() {
    try {
      const s = JSON.parse(fs.readFileSync(o.stateFile, 'utf8'));
      if (typeof s.instanceId === 'string' && /^[0-9a-f-]{36}$/i.test(s.instanceId)) return { instanceId: s.instanceId, token: typeof s.token === 'string' ? s.token : null, lastSeen: Number(s.lastSeen) || 0 };
    } catch { /* first run or unreadable: start fresh */ }
    return { instanceId: crypto.randomUUID(), token: null, lastSeen: 0 };
  }

  function writeState() {
    // Atomic: write a temporary file, then rename over the old one. Owner-only permissions.
    fs.mkdirSync(path.dirname(o.stateFile), { recursive: true });
    const tmp = `${o.stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(stored), { mode: 0o600 });
    fs.renameSync(tmp, o.stateFile);
  }

  const nowSec = () => Math.floor(o.now() / 1000);
  const verify = (token) => verifyToken(token, { publicKeys: keys, issuer: o.issuer, appCode: o.appCode, instanceId: stored.instanceId, licenceKey: o.licenceKey, now: nowSec(), allowDevelopment: o.allowDevelopment });

  function stateFrom(claims, offline) {
    return {
      run: claims.run, status: claims.st, message: claims.msg || null, offline, environment: claims.env,
      licence: claims.lic || null, expiresAt: new Date(claims.exp * 1000).toISOString(), checkedAt: new Date(claims.iat * 1000).toISOString(),
      refreshSeconds: Number.isInteger(claims.rfs) && claims.rfs >= 300 ? claims.rfs : 6 * 3600, contact: CONTACT,
    };
  }

  // A genuine development licence in a release build: a definite refusal, not a connection problem (spec §2.2).
  const developmentRefusal = (offline) => ({ run: false, status: 'development_not_allowed', message: 'This is a development licence. It does not work in a release build: enter the customer\'s licence key.', offline, contact: CONTACT });

  /** The decision from the cached token alone (spec §6). */
  function offlineState(why) {
    if (!o.licenceKey) return { run: false, status: 'not_configured', message: null, offline: true, contact: CONTACT };
    // A clock set back before the last token we saw would let an old token live forever: don't trust it.
    if (stored.lastSeen && nowSec() + CLOCK_SKEW_SECONDS < stored.lastSeen) {
      return { run: false, status: 'unverified', message: 'The computer\'s date and time look wrong. Correct them and connect to the internet.', offline: true, contact: CONTACT };
    }
    const v = stored.token ? verify(stored.token) : { ok: false, error: 'none' };
    if (v.ok) return stateFrom(v.claims, true);
    if (v.error === 'development_not_allowed') return developmentRefusal(true);
    return { run: false, status: 'unverified', message: `Couldn't reach ${CONTACT.company} to check the licence (${why}). Connect to the internet and try again.`, offline: true, contact: CONTACT };
  }

  /** One online check. Returns the new state, or null if the service could not give a trustworthy answer. */
  async function checkOnline(timeoutMs) {
    if (!o.licenceKey) return null;
    const nonce = crypto.randomBytes(18).toString('base64url');
    let res;
    try {
      res = await o.fetch(o.checkUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': `axiom-licence-node/1 ${o.appCode}` },
        body: JSON.stringify({ licenceKey: o.licenceKey, appCode: o.appCode, instanceId: stored.instanceId, nonce, appVersion: o.appVersion, platform: o.platform }),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      });
    } catch (err) {
      return { failed: `network: ${err.name === 'TimeoutError' ? 'timed out' : err.message}` };
    }
    if (res.status === 429) return { failed: 'rate limited', retryAfter: Number(res.headers.get('retry-after')) || null };
    if (res.status !== 200) {
      if (res.status === 400) o.logger.error('[axiom-licence] the service rejected the request (400): check appCode and the client version');
      return { failed: `HTTP ${res.status}` };
    }
    let token;
    try {
      token = (await res.json())?.data?.token;
    } catch {
      return { failed: 'unreadable answer' };
    }
    const v = verify(token);
    if (!v.ok && v.error === 'development_not_allowed') return { state: developmentRefusal(false) };
    if (!v.ok) {
      o.logger.error(`[axiom-licence] answer failed verification: ${v.error}`);
      return { failed: `answer not trusted (${v.error})` };
    }
    if (v.claims.nonce !== nonce) return { failed: 'answer not trusted (nonce)' };
    stored = { ...stored, token, lastSeen: Math.max(stored.lastSeen, v.claims.iat) };
    try { writeState(); } catch (err) { o.logger.warn(`[axiom-licence] could not save the licence state: ${err.message}`); }
    return { state: stateFrom(v.claims, false) };
  }

  function publish(next) {
    const prev = current;
    current = next;
    if (prev && (prev.run !== next.run || prev.status !== next.status || prev.offline !== next.offline)) {
      try { o.onChange(next, prev); } catch (err) { o.logger.error('[axiom-licence] onChange failed', err); }
    }
    return next;
  }

  function schedule(ms) {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(backgroundCheck, ms);
    timer.unref?.();
  }

  const jitter = (ms, spread) => Math.round(ms * (1 - spread + Math.random() * 2 * spread));

  async function backgroundCheck() {
    const r = await checkOnline(o.backgroundTimeoutMs);
    if (r?.state) {
      failures = 0;
      publish(r.state);
      schedule(jitter(r.state.refreshSeconds * 1000, 0.1));
      return;
    }
    failures += 1;
    publish(offlineState(r?.failed || 'no licence key'));
    // Exponential backoff with jitter: 1, 2, 4 ... minutes, at most 60 (spec §6.3). Honour Retry-After.
    const backoff = Math.min(60 * 60_000, 60_000 * 2 ** Math.min(failures - 1, 6));
    schedule(Math.max(jitter(backoff, 0.2), (r?.retryAfter || 0) * 1000));
  }

  return {
    /** Checks now (spec §5: every launch) and starts background re-checks. Resolves to the state. */
    async start() {
      stopped = false;
      if (!fs.existsSync(o.stateFile)) {
        try { writeState(); } catch (err) { o.logger.warn(`[axiom-licence] could not save the licence state: ${err.message}`); }
      }
      const r = await checkOnline(stored.token ? o.launchTimeoutMs : o.firstRunTimeoutMs);
      if (r?.state) {
        current = r.state;
        schedule(jitter(r.state.refreshSeconds * 1000, 0.1));
      } else {
        current = offlineState(r?.failed || 'no licence key');
        failures = 1;
        schedule(jitter(60_000, 0.2));
      }
      return current;
    },
    /** Re-check now (e.g. from a "Try again" button on the licence screen). */
    async retry() {
      await backgroundCheck();
      return current;
    },
    /** The latest state. */
    get state() { return current; },
    /** The installation's random ID (shown on the licence screen so support can find it). */
    get instanceId() { return stored.instanceId; },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

module.exports = { createLicenceClient, verifyToken, screenFor, keyFingerprint, CONTACT, CLOCK_SKEW_SECONDS, SPEC_VERSION };
