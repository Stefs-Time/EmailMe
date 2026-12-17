'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { checkLockfile } = require('../scripts/check-lockfile');

const base = { DATABASE_URL: 'postgres://u:p@localhost/db' };
const prod = { ...base, NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(32) };
const licence = {
  LICENCE_KEY: `axl_${'k'.repeat(43)}`,
  AXIOM_LICENCE_API_URL: 'https://web.example.test/api/v1',
  AXIOM_LICENCE_API_KEY: `ax_live_abcd1234_${'s'.repeat(43)}`,
};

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

test('licensing needs all three values, in the website\'s formats', () => {
  assert.equal(loadConfig({ ...base, ...licence }).licence.enabled, true);
  assert.throws(() => loadConfig({ ...base, LICENCE_KEY: licence.LICENCE_KEY }), /AXIOM_LICENCE_API_URL/);
  assert.throws(() => loadConfig({ ...base, ...licence, LICENCE_KEY: 'abc' }), /axl_/);
  assert.throws(() => loadConfig({ ...base, ...licence, AXIOM_LICENCE_API_KEY: 'abc' }), /ax_live_/);
  assert.throws(() => loadConfig({ ...prod, ...licence, AXIOM_LICENCE_API_URL: 'http://web.example.test' }), /https/);
  assert.throws(() => loadConfig({ ...prod, ...licence, AXIOM_LICENCE_API_URL: 'https://user:pw@web.example.test' }), /user name or password/);
});

test('LICENCE_REQUIRED stops a customer deployment that has no licence key', () => {
  assert.throws(() => loadConfig({ ...prod, LICENCE_REQUIRED: 'true' }), /LICENCE_KEY/);
  assert.doesNotThrow(() => loadConfig({ ...prod, ...licence, LICENCE_REQUIRED: 'true' }));
});

test('numbers and switches are range-checked', () => {
  assert.throws(() => loadConfig({ ...base, PORT: 'abc' }), /PORT/);
  assert.throws(() => loadConfig({ ...base, LICENCE_GRACE_DAYS: '99', ...licence }), /LICENCE_GRACE_DAYS/);
  assert.throws(() => loadConfig({ ...base, PWA_ENABLED: 'maybe' }), /PWA_ENABLED/);
  assert.throws(() => loadConfig({ ...base, STATUS_TOKEN: 'short' }), /STATUS_TOKEN/);
});

test('.env.example lists every variable the app reads, and holds no real secrets', () => {
  const example = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
  const sources = ['src/config.js', 'scripts/create-admin.js', 'test/helpers.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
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
