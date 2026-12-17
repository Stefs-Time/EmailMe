'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, client, csrfFrom, makeUser, signedIn, PASSWORD } = require('./helpers');
const { loadConfig } = require('../src/config');

let ctx;
before(async () => { ctx = await setup({ env: { LOGIN_MAX_ATTEMPTS: '3', LOGIN_LOCK_MINUTES: '15' } }); });
after(() => ctx.pool.end());

const signIn = (email, password) => client(ctx.app).postForm('/login', '/login', { email, password });
const auditCount = async (action) => (await ctx.pool.query('SELECT count(*)::int AS n FROM audit_log WHERE action = $1', [action])).rows[0].n;
/** Moves an email's throttle row back in time, as if `minutes` had passed. */
const travel = (email, minutes) => ctx.pool.query(
  `UPDATE login_throttle SET window_started_at = window_started_at - make_interval(mins => $2),
     locked_until = locked_until - make_interval(mins => $2) WHERE email = $1`, [email, minutes]);

test('after too many tries one account is locked, even for the right password, and the lock is recorded once', async () => {
  await makeUser(ctx.users, { email: 'lerato@example.test' });
  for (let i = 0; i < 3; i += 1) assert.equal((await signIn('lerato@example.test', 'wrong password')).status, 401);
  const locked = await signIn('lerato@example.test', PASSWORD);
  assert.equal(locked.status, 429);
  assert.match(locked.text, /Too many sign-in attempts for this email address/);
  assert.ok(Number(locked.headers['retry-after']) > 0 && Number(locked.headers['retry-after']) <= 15 * 60);
  assert.equal((await signIn('lerato@example.test', PASSWORD)).status, 429);
  assert.equal(await auditCount('auth.login_locked'), 1);
});

test('an unknown email is limited the same way, so the limit reveals nothing about which emails have accounts', async () => {
  for (let i = 0; i < 3; i += 1) assert.equal((await signIn('ghost@example.test', 'wrong password')).status, 401);
  const res = await signIn('ghost@example.test', 'wrong password');
  assert.equal(res.status, 429);
  assert.match(res.text, /Too many sign-in attempts for this email address/);
});

test('the limit is per email: other accounts are not affected', async () => {
  await makeUser(ctx.users, { email: 'sipho@example.test' });
  assert.equal((await signIn('sipho@example.test', PASSWORD)).status, 303);
});

test('a successful sign-in starts the count afresh', async () => {
  await makeUser(ctx.users, { email: 'anele@example.test' });
  await signIn('anele@example.test', 'wrong password');
  await signIn('anele@example.test', 'wrong password');
  assert.equal((await signIn('anele@example.test', PASSWORD)).status, 303);
  for (let i = 0; i < 3; i += 1) assert.equal((await signIn('anele@example.test', 'wrong password')).status, 401);
});

test('the lock ends by itself after LOGIN_LOCK_MINUTES', async () => {
  await makeUser(ctx.users, { email: 'zanele@example.test' });
  for (let i = 0; i < 4; i += 1) await signIn('zanele@example.test', 'wrong password');
  assert.equal((await signIn('zanele@example.test', PASSWORD)).status, 429);
  await travel('zanele@example.test', 16);
  assert.equal((await signIn('zanele@example.test', PASSWORD)).status, 303);
});

test('an administrator resetting the password lifts the lock', async () => {
  const target = await makeUser(ctx.users, { email: 'pieter@example.test' });
  for (let i = 0; i < 4; i += 1) await signIn('pieter@example.test', 'wrong password');
  const admin = await signedIn(ctx.app, ctx.users, { email: 'admin@example.test', role: 'admin' });
  const reset = await admin.postForm(`/admin/users/${target.id}/reset`, `/admin/users/${target.id}/reset`, { password: 'a new temporary passphrase' });
  assert.equal(reset.status, 303);
  assert.equal((await signIn('pieter@example.test', 'a new temporary passphrase')).status, 303);
});

test('a burst of parallel guesses gets no more password checks than the limit allows', async () => {
  await makeUser(ctx.users, { email: 'burst@example.test' });
  const c = client(ctx.app);
  const token = csrfFrom((await c.get('/login')).text);
  const results = await Promise.all(Array.from({ length: 12 }, () =>
    c.post('/login').type('form').send({ _csrf: token, email: 'burst@example.test', password: 'wrong password' })));
  const statuses = results.map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 401).length, 3, `statuses: ${statuses}`);
  assert.equal(statuses.filter((s) => s === 429).length, 9);
});

test('the limit settings are checked at start-up', () => {
  const base = { NODE_ENV: 'test', DATABASE_URL: 'postgres://x@localhost/x' };
  assert.equal(loadConfig(base).loginMaxAttempts, 5);
  assert.equal(loadConfig(base).loginLockMinutes, 15);
  assert.throws(() => loadConfig({ ...base, LOGIN_MAX_ATTEMPTS: '2' }), /LOGIN_MAX_ATTEMPTS/);
  assert.throws(() => loadConfig({ ...base, LOGIN_LOCK_MINUTES: '0' }), /LOGIN_LOCK_MINUTES/);
});
