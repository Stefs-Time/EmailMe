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
    licence: Object.freeze(loadLicence(env, isProd)),
    shellVersion: SHELL_VERSION,
    appVersion: APP_VERSION,
    commit: (env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 12) || null,
  });
}

module.exports = { loadConfig, parseBool, ROLES, SHELL_VERSION };
