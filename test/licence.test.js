'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { setup, signedIn, csrfFrom } = require('./helpers');
const { evaluate } = require('../src/services/licence');

const LICENCE_ENV = {
  LICENCE_KEY: `axl_${'k'.repeat(43)}`,
  AXIOM_LICENCE_API_URL: 'https://web.example.test/api/v1',
  AXIOM_LICENCE_API_KEY: `ax_live_abcd1234_${'s'.repeat(43)}`,
  PRODUCT_CODE: 'GATE',
};

// A stand-in for the Axiom website. `answer` is what the next call returns; `calls` records what the app sent.
const website = { answer: null, calls: [] };
const fakeFetch = async (url, init) => {
  website.calls.push({ url, init });
  const a = website.answer;
  if (a instanceof Error) throw a;
  return { ok: a.httpStatus ? a.httpStatus < 300 : true, status: a.httpStatus || 200, json: async () => a.body };
};
const licenceAnswer = (overrides = {}) => ({
  body: { success: true, data: { valid: true, status: 'active', reason: null, licenceId: 'lic_1', productCode: 'GATE', modules: ['visitors'], expiresAt: null, noticeEndsAt: null, checkedAt: new Date().toISOString(), ...overrides } },
});

let ctx;
let admin;
before(async () => {
  ctx = await setup({ env: LICENCE_ENV, fetchImpl: fakeFetch });
  admin = await signedIn(ctx.app, ctx.users, { email: 'admin@example.test', role: 'admin' });
});
after(() => ctx.pool.end());
beforeEach(() => { website.calls = []; });

const licence = () => ctx.services.licence;
const addUser = async (c, email) => c.postForm('/admin/users', '/admin/users', { fullName: 'Someone', email, role: 'staff', password: 'temporary passphrase' });

test('before the first successful check the app is read-only', async () => {
  await licence().load();
  assert.equal(licence().state().mode, 'blocked');
  assert.equal((await addUser(admin, 'early@example.test')).status, 403);
});

test('the check sends the licence key and product code with the API key, and an active licence unlocks the app', async () => {
  website.answer = licenceAnswer();
  await licence().check();
  const call = website.calls[0];
  assert.equal(call.url, 'https://web.example.test/api/v1/licences/validate');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.Authorization, `Bearer ${LICENCE_ENV.AXIOM_LICENCE_API_KEY}`);
  assert.deepEqual(JSON.parse(call.init.body), { licenceKey: LICENCE_ENV.LICENCE_KEY, productCode: 'GATE' });
  assert.equal(call.init.redirect, 'error');
  assert.equal(licence().state().mode, 'active');
  assert.equal(licence().hasModule('visitors'), true);
  assert.equal(licence().hasModule('parcels'), false);
  assert.equal((await addUser(admin, 'ok@example.test')).status, 303);
  const { rows } = await ctx.pool.query("SELECT details FROM audit_log WHERE action = 'licence.mode_changed' ORDER BY id DESC LIMIT 1");
  assert.deepEqual([rows[0].details.from, rows[0].details.to], ['blocked', 'active']);
});

test('a notice period keeps the app working and shows admins a banner', async () => {
  website.answer = licenceAnswer({ status: 'notice', reason: 'Payment is overdue.', noticeEndsAt: '2027-01-10T08:00:00.000Z' });
  await licence().check();
  assert.equal(licence().state().mode, 'notice');
  const page = await admin.get('/admin');
  assert.match(page.text, /Licence notice/);
  assert.match(page.text, /Payment is overdue/);
  assert.equal((await addUser(admin, 'notice@example.test')).status, 303);
});

test('a suspended licence makes the app read-only, but reading, signing out and export still work', async () => {
  website.answer = licenceAnswer({ valid: false, status: 'suspended', reason: 'The account is suspended.' });
  await licence().check();
  assert.equal(licence().state().mode, 'blocked');
  const refused = await addUser(admin, 'blocked@example.test');
  assert.equal(refused.status, 403);
  assert.match(refused.text, /read-only until its licence is restored/);
  const api = await admin.post('/api/v1/anything').set('Accept', 'application/json').set('X-CSRF-Token', csrfFrom((await admin.get('/')).text));
  assert.equal(api.body.error.code, 'LICENCE_BLOCKED');
  assert.equal((await admin.get('/admin/users')).status, 200);
  assert.equal((await admin.get('/admin/audit.csv')).status, 200);
  assert.match((await admin.get('/')).text, /Read-only/);
});

test('an outage within the grace period changes nothing; past it, the app becomes read-only', async () => {
  website.answer = licenceAnswer();
  await licence().check();
  website.answer = new Error('connect ECONNREFUSED');
  await licence().check();
  assert.equal(licence().state().mode, 'active');
  assert.match(licence().state().lastError, /ECONNREFUSED/);
  // Pretend the last success was eight days ago (grace is seven by default).
  await ctx.pool.query("UPDATE licence_state SET last_success_at = now() - interval '8 days'");
  await licence().check();
  assert.equal(licence().state().mode, 'blocked');
  assert.match(licence().state().reason, /more than 7 days/);
});

test('an unexpected answer from the website counts as a failed check, not as a verdict', async () => {
  website.answer = licenceAnswer();
  await licence().check();
  website.answer = { body: { hello: 'world' } };
  await licence().check();
  assert.equal(licence().state().mode, 'active');
  assert.match(licence().state().lastError, /expected shape/);
  website.answer = { httpStatus: 500, body: {} };
  await licence().check();
  assert.match(licence().state().lastError, /HTTP 500/);
});

test('evaluate: expiry, product mismatch and unknown keys block the app', () => {
  const now = new Date('2026-12-17T10:00:00Z');
  const row = { status: 'active', valid: true, last_success_at: now, last_attempt_at: now, last_error: null, modules: [], product_code: 'GATE' };
  assert.equal(evaluate(row, { graceDays: 7, productCode: 'GATE' }, now).mode, 'active');
  assert.equal(evaluate({ ...row, expires_at: '2026-12-01T00:00:00Z' }, { graceDays: 7 }, now).mode, 'blocked');
  assert.equal(evaluate(row, { graceDays: 7, productCode: 'WASH' }, now).mode, 'blocked');
  assert.equal(evaluate({ ...row, status: 'unknown', valid: false }, { graceDays: 7 }, now).mode, 'blocked');
  assert.equal(evaluate(null, { graceDays: 7 }, now).mode, 'blocked');
});

test('only Axiom support can trigger a check from the licence page', async () => {
  const res = await admin.postForm('/admin/licence', '/admin/licence/check', {});
  assert.equal(res.status, 403);
  website.answer = licenceAnswer();
  const support = await signedIn(ctx.app, ctx.users, { email: 'support@example.test', role: 'support' });
  const ok = await support.postForm('/admin/licence', '/admin/licence/check', {});
  assert.equal(ok.status, 303);
  assert.equal(website.calls.length, 1);
});

test('Axiom support can still ask for a check while the app is read-only, so a restored licence unlocks it at once', async () => {
  website.answer = licenceAnswer({ valid: false, status: 'suspended', reason: 'Account suspended' });
  await licence().check();
  assert.equal(licence().state().mode, 'blocked');
  const support = await signedIn(ctx.app, ctx.users, { email: 'support-blocked@example.test', role: 'support' });
  website.answer = licenceAnswer();
  const res = await support.postForm('/admin/licence', '/admin/licence/check', {});
  assert.equal(res.status, 303);
  assert.equal(licence().state().mode, 'active');
});

test('a customer administrator still cannot ask for a check while the app is read-only', async () => {
  website.answer = licenceAnswer({ valid: false, status: 'suspended' });
  await licence().check();
  website.calls = [];
  const res = await admin.postForm('/admin/licence', '/admin/licence/check', {});
  assert.equal(res.status, 403);
  assert.equal(website.calls.length, 0);
});
