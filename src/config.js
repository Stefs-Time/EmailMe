'use strict';
// Central configuration. Every environment variable is read here once, checked, and frozen.
// The app refuses to start with a clear message when a value is missing or wrong (fail fast).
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

/**
 * Licensing against the Axiom website (POST {AXIOM_LICENCE_API_URL}/licences/validate).
 * Off when LICENCE_KEY is empty. LICENCE_REQUIRED=true (set it for every customer deployment) makes a missing
 * key a startup error in production, so a customer app can't be deployed without its licence by accident.
 */
function loadLicence(env, isProd) {
  const key = (env.LICENCE_KEY || '').trim();
  const apiUrl = httpsUrl(env, 'AXIOM_LICENCE_API_URL', isProd);
  const apiKey = (env.AXIOM_LICENCE_API_KEY || '').trim();
  const productCode = (env.PRODUCT_CODE || '').trim() || null;
  const required = parseBool(env, 'LICENCE_REQUIRED', false);
  const settings = {
    checkMinutes: intVar(env, 'LICENCE_CHECK_MINUTES', 60, 5, 1440),
    graceDays: intVar(env, 'LICENCE_GRACE_DAYS', 7, 0, 30),
    timeoutMs: intVar(env, 'LICENCE_TIMEOUT_MS', 10000, 1000, 60000),
  };
  if (!key) {
    if (required && isProd) throw new Error('LICENCE_REQUIRED is true but LICENCE_KEY is not set');
    return { enabled: false, required, productCode, ...settings };
  }
  if (!apiUrl || !apiKey) throw new Error('LICENCE_KEY needs AXIOM_LICENCE_API_URL and AXIOM_LICENCE_API_KEY');
  if (!/^axl_[A-Za-z0-9_-]{43}$/.test(key)) throw new Error('LICENCE_KEY must be an Axiom licence key (axl_ followed by 43 characters)');
  if (!/^ax_live_[a-z0-9]{8}_[A-Za-z0-9_-]{43}$/.test(apiKey)) throw new Error('AXIOM_LICENCE_API_KEY must be an Axiom API key (ax_live_...) with the licences:validate scope');
  if (productCode && productCode.length > 40) throw new Error('PRODUCT_CODE must be 40 characters or fewer');
  return { enabled: true, required, key, apiUrl, apiKey, productCode, ...settings };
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

function loadConfig(env = process.env) {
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
    licence: Object.freeze(loadLicence(env, isProd)),
    shellVersion: SHELL_VERSION,
    appVersion: APP_VERSION,
    commit: (env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 12) || null,
  });
}

module.exports = { loadConfig, parseBool, describeSmtp, ROLES, SHELL_VERSION };
