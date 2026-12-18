'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { checkLockfile } = require('../scripts/check-lockfile');

const base = { DATABASE_URL: 'postgres://u:p@localhost/db' };
const prod = { ...base, NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32) };
const LICENCE_KEY = `axl_${'k'.repeat(43)}`;
const vectors = require('../licensing/axiom-website/docs/licensing/test-vectors.json');
// The app's built-in licensing settings (src/content/licensing.js), here with the spec's published test key.
const licensing = { appCode: 'demo-app', issuer: 'https://web.axiom-it.co.za', publicKeys: { 'test-only-1': vectors.testKey.publicKeyPem } };

test('development starts with only a database URL', () => {
  const c = loadConfig(base);
  assert.equal(c.isProd, false);
  assert.equal(c.port, 3000);
  assert.equal(c.licence.enabled, false);
  assert.equal(c.pwaEnabled, false);
});

test('production refuses to start without a strong session secret', () => {
  assert.throws(() => loadConfig({ ...base, NODE_ENV: 'production' }), /SESSION_SECRET/);
  assert.throws(() => loadConfig({ ...base, NODE_ENV: 'production', SESSION_SECRET: 'short' }), /at least 32/);
  assert.doesNotThrow(() => loadConfig(prod));
});

test('a missing database URL is a clear error', () => {
  assert.throws(() => loadConfig({}), /DATABASE_URL/);
});

test('licensing needs a licence key in the right format, an app code and a pinned public key', () => {
  const c = loadConfig({ ...base, LICENCE_KEY }, { licensing }).licence;
  assert.equal(c.enabled, true);
  assert.equal(c.checkUrl, 'https://web.axiom-it.co.za/api/licensing/v1/check');
  assert.equal(c.allowDevelopment, true);
  assert.throws(() => loadConfig({ ...base, LICENCE_KEY: 'abc' }, { licensing }), /axl_/);
  assert.throws(() => loadConfig({ ...base, LICENCE_KEY }, { licensing: { ...licensing, appCode: '' } }), /app code/);
  assert.throws(() => loadConfig({ ...base, LICENCE_KEY }, { licensing: { ...licensing, appCode: 'Demo App' } }), /app code/);
  assert.throws(() => loadConfig({ ...base, LICENCE_KEY }, { licensing: { ...licensing, publicKeys: {} } }), /no public key is pinned/);
  assert.throws(() => loadConfig({ ...base, LICENCE_KEY }, { licensing: { ...licensing, publicKeys: { k1: 'not a key' } } }), /not a PEM public key/);
  assert.throws(() => loadConfig({ ...base, LICENCE_KEY }, { licensing: { ...licensing, issuer: 'http://web.axiom-it.co.za' } }), /https/);
});

test('Axiom Mail carries its app code; licensing stays off until a deployment is given a licence key', () => {
  const builtIn = require('../src/content/licensing');
  assert.equal(builtIn.appCode, 'axiom-mail');
  assert.equal(builtIn.issuer, 'https://web.axiom-it.co.za');
  assert.equal(loadConfig(base).licence.enabled, false);
  assert.throws(() => loadConfig({ ...base, LICENCE_KEY }, { licensing: { ...builtIn, appCode: '' } }), /app code/);
});

test('a release build refuses development licences and the test key', () => {
  const rsa = require('node:crypto').generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => loadConfig({ ...prod, LICENCE_KEY }, { licensing }), /test key/);
  assert.throws(() => loadConfig({ ...base, LICENCE_KEY }, { licensing: { ...licensing, publicKeys: { 'axl-1': rsa } } }), /P-256/);
  const c = loadConfig({ ...prod, LICENCE_KEY }, { licensing: { ...licensing, publicKeys: { 'axl-1': vectors.testKey.publicKeyPem } } });
  assert.equal(c.licence.allowDevelopment, false);
});

test('LICENCE_REQUIRED stops a customer deployment that has no licence key', () => {
  assert.throws(() => loadConfig({ ...prod, LICENCE_REQUIRED: 'true' }), /LICENCE_KEY/);
  assert.doesNotThrow(() => loadConfig({ ...base, LICENCE_KEY, LICENCE_REQUIRED: 'true' }, { licensing }));
});

test('variables of the older licence check are reported, not used', () => {
  const c = loadConfig({ ...base, AXIOM_LICENCE_API_KEY: 'x', PRODUCT_CODE: 'GATE' });
  assert.deepEqual(c.licence.legacyVars, ['AXIOM_LICENCE_API_KEY', 'PRODUCT_CODE']);
});

test('numbers and switches are range-checked', () => {
  assert.throws(() => loadConfig({ ...base, PORT: 'abc' }), /PORT/);
  assert.throws(() => loadConfig({ ...base, LICENCE_LOCK_MINUTES: '99' }), /LICENCE_LOCK_MINUTES/);
  assert.throws(() => loadConfig({ ...base, PWA_ENABLED: 'maybe' }), /PWA_ENABLED/);
  assert.throws(() => loadConfig({ ...base, STATUS_TOKEN: 'short' }), /STATUS_TOKEN/);
});

test('.env.example lists every variable the app reads, and holds no real secrets', () => {
  const example = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
  const sources = ['src/config.js', 'scripts/create-admin.js', 'test/helpers.js', 'scripts/backup.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
  const used = new Set([...sources.matchAll(/env(?:\.|\['|, ')([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]));
  ['NODE_ENV', 'RAILWAY_GIT_COMMIT_SHA'].forEach((v) => used.delete(v));
  for (const name of used) assert.match(example, new RegExp(`^#? ?${name}=`, 'm'), `${name} is missing from .env.example`);
  assert.doesNotMatch(example, /axl_[A-Za-z0-9_-]{43}|ax_live_[a-z0-9]{8}_[A-Za-z0-9_-]{43}/, 'no real-looking keys');
});

test('the lockfile only uses the public npm registry with integrity hashes', () => {
  const lock = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package-lock.json'), 'utf8'));
  assert.deepEqual(checkLockfile(lock), []);
  assert.ok(checkLockfile({ lockfileVersion: 3, packages: { 'node_modules/x': { resolved: 'git+https://example.test/x.git' } } }).length > 0);
});
