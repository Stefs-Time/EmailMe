'use strict';
// Central configuration. Every environment variable is read here once, checked, and frozen.
// The app refuses to start with a clear message when a value is missing or wrong (fail fast).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SHELL_VERSION = fs.readFileSync(path.join(ROOT, 'SHELL_VERSION'), 'utf8').trim();
const APP_VERSION = require('../package.json').version;

const ROLES = Object.freeze(['support', 'admin', 'staff', 'viewer']);

function parseBool(env, name, fallback) {
  const value = env[name];
  if (value === undefined || value === '') return fallback;
  const v = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(v)) return true;
  if (['false', '0', 'no', 'off'].includes(v)) return false;
  throw new Error(`${name} must be true or false`);
}

function intVar(env, name, fallback, min, max) {
  if (env[name] === undefined || env[name] === '') return fallback;
  const n = Number(env[name]);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return n;
}

function httpsUrl(env, name, isProd) {
  const raw = (env[name] || '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  let u;
  try { u = new URL(raw); } catch { throw new Error(`${name} must be a URL such as https://example.com`); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error(`${name} must be an http(s) URL`);
  if (isProd && u.protocol !== 'https:') throw new Error(`${name} must use https in production`);
  if (u.username || u.password) throw new Error(`${name} must not contain a user name or password`);
  return raw;
}

const LEGACY_LICENCE_VARS = ['AXIOM_LICENCE_API_URL', 'AXIOM_LICENCE_API_KEY', 'PRODUCT_CODE', 'LICENCE_CHECK_MINUTES', 'LICENCE_GRACE_DAYS', 'LICENCE_TIMEOUT_MS'];

/** The pinned public keys as key objects. Each must be an ECDSA P-256 key (the spec signs with ES256). */
function pinnedKeys(publicKeys, isProd) {
  const keys = {};
  for (const [kid, pem] of Object.entries(publicKeys || {})) {
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(kid)) throw new Error(`src/content/licensing.js: "${kid}" is not a valid key ID`);
    if (isProd && /^test/i.test(kid)) throw new Error(`src/content/licensing.js: the test key "${kid}" must not be pinned in production`);
    let key;
    try { key = crypto.createPublicKey(pem); } catch { throw new Error(`src/content/licensing.js: public key "${kid}" is not a PEM public key`); }
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error(`src/content/licensing.js: public key "${kid}" must be an ECDSA P-256 key`);
    }
    keys[kid] = key;
  }
  return Object.freeze(keys);
}

/**
 * Licensing under the Axiom Licence Validation Spec v1 (docs/LICENSING.md). The app code, issuer and pinned public
 * keys are built in (src/content/licensing.js); the licence key is the only credential and comes from LICENCE_KEY.
 * Off when LICENCE_KEY is empty. LICENCE_REQUIRED=true (set it for every customer deployment) makes a missing
 * key a startup error in production, so a customer app can't be deployed without its licence by accident.
 */
function loadLicence(env, isProd, builtIn = require('./content/licensing')) {
  const key = (env.LICENCE_KEY || '').trim();
  const required = parseBool(env, 'LICENCE_REQUIRED', false);
  // Minutes people get to finish their work when a licence is withdrawn while the app is running (spec §6.3: at most 15).
  const lockMinutes = intVar(env, 'LICENCE_LOCK_MINUTES', 10, 0, 15);
  // Variables of the older, unsigned check. They are ignored; server.js asks for them to be removed.
  const legacyVars = LEGACY_LICENCE_VARS.filter((name) => (env[name] || '').trim());
  const appCode = String(builtIn.appCode || '').trim();
  if (!key) {
    if (required && isProd) throw new Error('LICENCE_REQUIRED is true but LICENCE_KEY is not set');
    return { enabled: false, required, appCode: appCode || null, lockMinutes, legacyVars };
  }
  if (!/^axl_[A-Za-z0-9_-]{43}$/.test(key)) throw new Error('LICENCE_KEY must be an Axiom licence key (axl_ followed by 43 characters)');
  if (!/^[a-z0-9-]{2,40}$/.test(appCode)) {
    throw new Error('LICENCE_KEY is set but this app has no app code: set appCode in src/content/licensing.js to the code from Admin → Licensing (2 to 40 lowercase letters, digits and hyphens)');
  }
  const issuer = String(builtIn.issuer || '').trim().replace(/\/+$/, '');
  let issuerUrl;
  try { issuerUrl = new URL(issuer); } catch { throw new Error('src/content/licensing.js: issuer must be a URL such as https://web.axiom-it.co.za'); }
  if (issuerUrl.protocol !== 'https:' || issuerUrl.username || issuerUrl.password || issuerUrl.pathname !== '/' || issuerUrl.search) {
    throw new Error('src/content/licensing.js: issuer must be an https address without a path, user name or password');
  }
  const publicKeys = pinnedKeys(builtIn.publicKeys, isProd);
  if (!Object.keys(publicKeys).length) {
    throw new Error('LICENCE_KEY is set but no public key is pinned: add the key from Admin → Licensing to publicKeys in src/content/licensing.js');
  }
  return {
    enabled: true, required, key, appCode, issuer, checkUrl: `${issuer}/api/licensing/v1/check`, publicKeys,
    // Release builds refuse development licences (spec §2.2). For a hosted app, "release" is NODE_ENV=production.
    allowDevelopment: !isProd, lockMinutes, legacyVars,
  };
}

/**
 * Outgoing email through SMTP. Off (null) while SMTP_HOST is empty. Port 465 means TLS from the start; any other port
 * must upgrade with STARTTLS unless SMTP_REQUIRE_TLS=false. Certificates are always verified.
 */
function loadSmtp(env, { isProd, baseUrlSet }) {
  const host = (env.SMTP_HOST || '').trim();
  if (!host) {
    for (const name of ['SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_SECURE', 'SMTP_REQUIRE_TLS', 'MAIL_FROM', 'MAIL_REPLY_TO']) {
      if ((env[name] || '').trim()) throw new Error(`${name} is set but SMTP_HOST is not: set SMTP_HOST to turn email on, or remove ${name}`);
    }
    return null;
  }
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(host) || host.length > 253) {
    throw new Error('SMTP_HOST must be a host name such as smtp.example.com, without a scheme or port');
  }
  const port = intVar(env, 'SMTP_PORT', 587, 1, 65535);
  const secure = parseBool(env, 'SMTP_SECURE', port === 465);
  const requireTls = parseBool(env, 'SMTP_REQUIRE_TLS', !secure);
  const user = (env.SMTP_USER || '').trim();
  const password = env.SMTP_PASSWORD || '';
  if (Boolean(user) !== Boolean(password)) throw new Error('Set both SMTP_USER and SMTP_PASSWORD, or neither (for a relay that needs no sign-in)');
  if (isProd && !secure && !requireTls) throw new Error('SMTP_REQUIRE_TLS=false is not allowed in production: email would travel unencrypted');
  if (isProd && !baseUrlSet) throw new Error('BASE_URL must be set in production when email is on: emails link to the app and show its emblem');
  const from = mailAddress(env, 'MAIL_FROM', true);
  const replyTo = mailAddress(env, 'MAIL_REPLY_TO', false);
  return Object.freeze({ host, port, secure, requireTls, user: user || null, password: password || null, from, replyTo });
}

/** "Name <address@example.com>" or a bare address. No line breaks, so it can't add mail headers. */
function mailAddress(env, name, required) {
  const raw = (env[name] || '').trim();
  if (!raw) {
    if (required) throw new Error(`${name} is required when SMTP_HOST is set, e.g. Gate Access <no-reply@customer.co.za>`);
    return null;
  }
  const m = /^(?:"?([^"<>\r\n]{1,100})"?\s*<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>|([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+))$/.exec(raw);
  if (!m || raw.length > 320) throw new Error(`${name} must be an email address, optionally with a name: Gate Access <no-reply@customer.co.za>`);
  return m[3] ? { address: m[3] } : { name: m[1].trim(), address: m[2] };
}

/** A log-safe summary of the email settings: never the password. */
function describeSmtp(smtp) {
  if (!smtp) return 'off';
  const tls = smtp.secure ? 'TLS' : smtp.requireTls ? 'STARTTLS required' : 'STARTTLS if offered';
  return `${smtp.host}:${smtp.port} (${tls}, ${smtp.user ? `user ${smtp.user}` : 'no sign-in'})`;
}

/**
 * Settings of the email product itself (campaign sending, imports, mailboxes). Everything a customer may change
 * (organisation, sender, mail server, bounce and replies mailboxes, sending speed) is in the app under Settings and
 * stored in PostgreSQL; only what belongs to the hosting is a variable.
 */
function loadMail(env, isProd) {
  const railwayDomain = (env.RAILWAY_PUBLIC_DOMAIN || '').trim();
  return Object.freeze({
    // The sending, scheduling and mailbox loops. Turn off for a second service that only serves pages, or in tests.
    workers: parseBool(env, 'WORKERS', true),
    // Connections kept open to the mail server while a campaign sends.
    smtpPoolMax: intVar(env, 'SMTP_POOL_MAX', 3, 1, 20),
    importMaxRows: intVar(env, 'IMPORT_MAX_ROWS', 100_000, 1, 500_000),
    importMaxMb: intVar(env, 'IMPORT_MAX_MB', 25, 1, 100),
    // Mail servers and mailboxes entered in Settings may not be private or internal addresses (SSRF protection).
    // Allowed outside production for local test servers; never set it to true in production.
    allowPrivateHosts: parseBool(env, 'MAIL_ALLOW_PRIVATE_HOSTS', !isProd),
    // Links in emails (unsubscribe, tracking, hosted images) use BASE_URL when it is set, and it then can't be
    // changed in Settings. Without it they use the address in Settings, then Railway's own domain.
    envPublicUrl: (httpsUrl(env, 'BASE_URL', false) || null),
    platformPublicUrl: /^[a-z0-9.-]+$/i.test(railwayDomain) ? `https://${railwayDomain}` : null,
  });
}

function loadConfig(env = process.env, { licensing } = {}) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProd = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';

  const databaseUrl = (env.DATABASE_URL || '').trim();
  if (!databaseUrl) throw new Error('Missing required environment variable: DATABASE_URL');

  const sessionSecret = env.SESSION_SECRET || (isProd ? '' : 'dev-only-insecure-secret-change-me-please');
  if (!sessionSecret) throw new Error('Missing required environment variable: SESSION_SECRET');
  if (isProd && sessionSecret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters in production (openssl rand -hex 32)');

  const port = intVar(env, 'PORT', 3000, 1, 65535);
  const statusToken = env.STATUS_TOKEN || null;
  if (statusToken && statusToken.length < 24) throw new Error('STATUS_TOKEN must be at least 24 characters');

  return Object.freeze({
    nodeEnv,
    isProd,
    isTest,
    port,
    databaseUrl,
    dbPoolMax: intVar(env, 'DB_POOL_MAX', 10, 1, 100),
    dbSsl: parseBool(env, 'DATABASE_SSL', false),
    // Reports and exports read a lot of rows, so statements get longer than the framework's 15 seconds.
    dbStatementTimeoutMs: intVar(env, 'DB_STATEMENT_TIMEOUT_MS', 60_000, 1000, 600_000),
    sessionSecret,
    sessionHours: intVar(env, 'SESSION_HOURS', 8, 1, 72),
    baseUrl: (httpsUrl(env, 'BASE_URL', false) || `http://localhost:${port}`),
    // Run migrations when the server starts (Railway's pre-deploy step also runs them). Safe to run twice.
    autoMigrate: parseBool(env, 'AUTO_MIGRATE', true),
    // When set, /version needs "Authorization: Bearer <STATUS_TOKEN>". Recommended in production.
    statusToken,
    pwaEnabled: parseBool(env, 'PWA_ENABLED', false),
    // Per-account sign-in limit: more than LOGIN_MAX_ATTEMPTS tries for one email within LOGIN_LOCK_MINUTES locks that
    // email for LOGIN_LOCK_MINUTES. Separate from the per-address limit.
    loginMaxAttempts: intVar(env, 'LOGIN_MAX_ATTEMPTS', 5, 3, 50),
    loginLockMinutes: intVar(env, 'LOGIN_LOCK_MINUTES', 15, 1, 1440),
    smtp: loadSmtp(env, { isProd, baseUrlSet: Boolean((env.BASE_URL || '').trim()) }),
    licence: Object.freeze(loadLicence(env, isProd, licensing)),
    mail: loadMail(env, isProd),
    shellVersion: SHELL_VERSION,
    appVersion: APP_VERSION,
    commit: (env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 12) || null,
  });
}

module.exports = { loadConfig, parseBool, describeSmtp, ROLES, SHELL_VERSION };
