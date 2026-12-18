'use strict';
// Licensing end to end: the app, the unmodified reference client and a stand-in for the Axiom back office that
// signs its answers with the spec's published test key.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { setup, signedIn, client, csrfFrom } = require('./helpers');
const { createLicenceService, describe } = require('../src/services/licence');
const { createLogger } = require('../src/logger');
const { keyFingerprint } = require('../licensing/axiom-website/clients/node/axiom-licence');
const vectors = require('../licensing/axiom-website/docs/licensing/test-vectors.json');

const LICENCE_KEY = `axl_${'k'.repeat(43)}`;
const ISSUER = 'https://web.axiom-it.co.za';
const licensing = { appCode: 'demo-app', issuer: ISSUER, publicKeys: { 'test-only-1': vectors.testKey.publicKeyPem } };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// The test clock only moves forward: a clock set back is itself something the client refuses.
const clock = { ahead: 0 };
const now = () => Date.now() + clock.ahead;

const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
function sign(claims, privateKeyPem = vectors.testKey.privateKeyPem) {
  const input = `${b64({ alg: 'ES256', typ: 'axl+jwt', kid: 'test-only-1' })}.${b64(claims)}`;
  return `${input}.${crypto.sign('sha256', Buffer.from(input), { key: privateKeyPem, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

// The stand-in back office. `answer` is the decision it gives; `fail` makes it unreachable; `calls` records requests.
const office = { answer: {}, fail: null, signWith: undefined, calls: [] };
const ACTIVE = { st: 'active', run: true, msg: null, env: 'production' };
const fakeFetch = async (url, init) => {
  office.calls.push({ url, init });
  if (office.fail) throw office.fail;
  const body = JSON.parse(init.body);
  const iat = Math.floor(now() / 1000);
  const a = { ...ACTIVE, ...office.answer };
  const token = sign({
    ver: 1, iss: ISSUER, aud: body.appCode, sub: '0b6f3c1e-8a52-4f7b-a1d4-5e2c9b7d3a10', iat, nbf: iat, exp: iat + 7 * 86400,
    jti: crypto.randomUUID(), nonce: body.nonce, kfp: keyFingerprint(body.licenceKey), inst: body.instanceId.toLowerCase(),
    st: a.st, run: a.run, msg: a.msg, rfs: 21600, env: a.env,
    lic: a.run ? { id: '0b6f3c1e-8a52-4f7b-a1d4-5e2c9b7d3a10', kind: a.env, app: 'Demo App', customer: 'Example Customer (Pty) Ltd', modules: ['visitors'], seats: 1, expiresAt: null, noticeEndsAt: a.noticeEndsAt || null } : null,
  }, office.signWith);
  return { status: 200, headers: new Headers(), json: async () => ({ success: true, data: { token } }) };
};

let ctx;
let admin;
before(async () => {
  ctx = await setup({ env: { LICENCE_KEY }, licensing, fetchImpl: fakeFetch, now });
  admin = await signedIn(ctx.app, ctx.users, { email: 'admin@example.test', role: 'admin' });
});
after(async () => {
  ctx.services.licence.stop();
  await ctx.pool.end();
});
beforeEach(() => { Object.assign(office, { answer: {}, fail: null, signWith: undefined, calls: [] }); });

const licence = () => ctx.services.licence;
const addUser = async (c, email) => c.postForm('/admin/users', '/admin/users', { fullName: 'Someone', email, role: 'staff', password: 'temporary passphrase' });
const installation = async () => (await ctx.pool.query('SELECT * FROM licence_installation')).rows[0];

test('until the licence has been checked the app does not run: every page is the licence screen', async () => {
  assert.equal(licence().state().mode, 'blocked');
  const page = await admin.get('/admin/users');
  assert.equal(page.status, 403);
  assert.match(page.text, /Licence could not be checked/);
  assert.match(page.text, /info@axiom-it\.co\.za/);
  assert.match(page.text, /Try again/);
  assert.equal((await request(ctx.app).get('/readyz')).status, 200, 'health checks are never blocked');
});

test('the check sends only what the spec lists, with no API key, and a signed "run" answer starts the app', async () => {
  const state = await licence().start();
  const call = office.calls[0];
  assert.equal(call.url, 'https://web.axiom-it.co.za/api/licensing/v1/check');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.redirect, 'error');
  assert.equal(Object.keys(call.init.headers).some((h) => /authorization/i.test(h)), false);
  const sent = JSON.parse(call.init.body);
  assert.deepEqual(Object.keys(sent).sort(), ['appCode', 'appVersion', 'instanceId', 'licenceKey', 'nonce', 'platform']);
  assert.equal(sent.appCode, 'demo-app');
  assert.equal(sent.platform, 'server');
  assert.match(sent.instanceId, /^[0-9a-f-]{36}$/);
  assert.equal(state.mode, 'active');
  assert.equal(state.customer, 'Example Customer (Pty) Ltd');
  assert.equal(licence().hasModule('visitors'), true);
  assert.equal(licence().hasModule('parcels'), false);
  assert.equal((await addUser(admin, 'ok@example.test')).status, 303);
  // The installation ID and the signed answer are kept in the database, so a deploy keeps them.
  const row = await installation();
  assert.equal(row.instance_id, sent.instanceId);
  assert.equal(row.token.split('.').length, 3);
  assert.equal(licence().state().instanceId, row.instance_id);
});

test('a notice period keeps the app working and shows administrators a banner', async () => {
  office.answer = { st: 'notice', msg: 'Payment is overdue.', noticeEndsAt: '2027-01-10T08:00:00.000Z' };
  await licence().check();
  assert.equal(licence().state().mode, 'notice');
  const page = await admin.get('/admin');
  assert.match(page.text, /Account notice/);
  assert.match(page.text, /Payment is overdue/);
  assert.match(page.text, /notice period ends/);
  assert.equal((await addUser(admin, 'notice@example.test')).status, 303);
});

test('a licence withdrawn while the app is running gives people time to save, then locks the app', async () => {
  await licence().check();
  assert.equal(licence().state().mode, 'active');
  office.answer = { st: 'suspended', run: false, msg: 'The account is suspended.' };
  await licence().check();
  assert.equal(licence().state().mode, 'locking');
  const warned = await admin.get('/admin/users');
  assert.equal(warned.status, 200);
  assert.match(warned.text, /This app locks at/);
  assert.equal((await addUser(admin, 'saving@example.test')).status, 303, 'work in progress can still be saved');

  clock.ahead += 11 * MINUTE;
  assert.equal(licence().state().mode, 'blocked');
  const page = await admin.get('/admin/users');
  assert.equal(page.status, 403);
  assert.match(page.text, /Contact Axiom IT Solution/);
  assert.match(page.text, /The account is suspended\./);
  assert.match(page.text, /info@axiom-it\.co\.za/);
  assert.ok(page.text.includes((await installation()).instance_id.slice(0, 8)), 'the screen shows the short installation ID');
  assert.equal((await addUser(admin, 'blocked@example.test')).status, 403);
  const api = await admin.get('/api/v1/me').set('Accept', 'application/json');
  assert.equal(api.status, 403);
  assert.equal(api.body.error.code, 'LICENCE_BLOCKED');
  // What stays open: the admin licence page and the export of the customer's records.
  assert.equal((await admin.get('/admin/licence')).status, 200);
  assert.equal((await admin.get('/admin/audit.csv')).status, 200);
  const { rows } = await ctx.pool.query("SELECT details FROM audit_log WHERE action = 'licence.mode_changed' ORDER BY id DESC LIMIT 1");
  assert.deepEqual([rows[0].details.from, rows[0].details.to, rows[0].details.status], ['active', 'locking', 'suspended']);
});

test('"Try again" on the licence screen needs no sign-in and unlocks the app as soon as the licence is restored', async () => {
  assert.equal(licence().state().mode, 'blocked');
  const visitor = client(ctx.app);
  const screen = await visitor.get('/licence');
  assert.equal(screen.status, 200);
  const res = await visitor.post('/licence/retry').type('form').send({ _csrf: csrfFrom(screen.text) });
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, require('../src/content/app').homePath);
  assert.equal(licence().state().mode, 'active');
  assert.equal((await visitor.get('/licence')).status, 302, 'no licence screen while the app runs');
  assert.equal((await request(ctx.app).post('/licence/retry')).status, 403, 'the button is protected against cross-site requests');
});

test('an answer that is not signed by a pinned key is not trusted', async () => {
  office.signWith = vectors.otherKey.privateKeyPem;
  office.answer = { st: 'revoked', run: false };
  await licence().check();
  assert.equal(licence().state().mode, 'active', 'a forged refusal changes nothing');
  assert.equal(licence().state().offline, true);
});

test('an outage changes nothing while the saved answer is valid; after it expires the app locks', async () => {
  await licence().check();
  office.fail = new Error('connect ECONNREFUSED');
  await licence().check();
  assert.equal(licence().state().mode, 'active');
  assert.equal(licence().state().offline, true);
  assert.equal((await addUser(admin, 'offline@example.test')).status, 303);

  clock.ahead += 8 * DAY; // the saved answer is good for seven days
  await licence().check();
  assert.equal(licence().state().mode, 'locking');
  clock.ahead += 11 * MINUTE;
  assert.equal(licence().state().mode, 'blocked');
  const page = await admin.get('/');
  assert.equal(page.status, 403);
  assert.match(page.text, /Licence could not be checked/);

  office.fail = null;
  await licence().check();
  assert.equal(licence().state().mode, 'active');
});

test('an administrator can ask for a check from the licence page, and it is recorded', async () => {
  const res = await admin.postForm('/admin/licence', '/admin/licence/check', {});
  assert.equal(res.status, 303);
  assert.equal(office.calls.length, 1);
  const { rows } = await ctx.pool.query("SELECT actor_email, details FROM audit_log WHERE action = 'licence.checked' ORDER BY id DESC LIMIT 1");
  assert.equal(rows[0].actor_email, 'admin@example.test');
  assert.equal(rows[0].details.mode, 'active');
  const page = await admin.get('/admin/licence');
  assert.match(page.text, /Example Customer \(Pty\) Ltd/);
});

// A second copy of the service on the same database: what a restart or another replica sees.
const anotherService = (overrides = {}) => createLicenceService({
  pool: ctx.pool, logger: createLogger({ quiet: true }), audit: ctx.services.audit, fetchImpl: fakeFetch, now,
  config: { ...ctx.config, licence: { ...ctx.config.licence, ...overrides } },
});

test('a restart keeps the installation ID (so it takes no new seat) and runs on the saved answer while offline', async () => {
  await licence().check();
  office.fail = new Error('getaddrinfo ENOTFOUND');
  const restarted = anotherService();
  try {
    const state = await restarted.start();
    assert.equal(state.instanceId, (await installation()).instance_id);
    assert.equal(JSON.parse(office.calls.at(-1).init.body).instanceId, state.instanceId);
    assert.equal(state.mode, 'active');
    assert.equal(state.offline, true);
  } finally {
    restarted.stop();
  }
});

test('a release build refuses a development licence', async () => {
  office.answer = { env: 'development' };
  const release = anotherService({ allowDevelopment: false });
  try {
    const state = await release.start();
    assert.equal(state.mode, 'blocked');
    assert.equal(state.status, 'development_not_allowed');
    assert.match(state.screen.body, /development licence/);
  } finally {
    release.stop();
  }
  const debug = anotherService({ allowDevelopment: true });
  try {
    assert.equal((await debug.start()).mode, 'active');
  } finally {
    debug.stop();
  }
});

test('describe: the mode, the lock time and the screens', () => {
  const at = Date.parse('2026-12-17T10:00:00Z');
  const running = { run: true, status: 'active', message: null, offline: false, licence: { id: 'l1', modules: ['a', 7], seats: 2 }, expiresAt: '2026-12-24T10:00:00.000Z' };
  const refused = { run: false, status: 'revoked', message: 'Revoked.', offline: false };
  assert.equal(describe(running, { now: at }).mode, 'active');
  assert.deepEqual(describe(running, { now: at }).modules, ['a']);
  assert.equal(describe({ ...running, status: 'notice' }, { now: at }).mode, 'notice');
  assert.equal(describe(refused, { now: at }).mode, 'blocked');
  assert.equal(describe(refused, { now: at, lockAt: at + 1 }).mode, 'locking');
  assert.equal(describe(refused, { now: at, lockAt: at }).mode, 'blocked');
  assert.equal(describe(refused, { now: at }).screen.title, 'Contact Axiom IT Solution');
  assert.equal(describe(null, { now: at }).mode, 'blocked');
  assert.equal(describe(null, { now: at }).screen.kind, 'retry');
  assert.equal(describe({ run: false, status: 'unknown', message: null }, { now: at }).screen.kind, 'blocked');
});
