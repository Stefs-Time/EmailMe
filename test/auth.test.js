'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { setup, client, csrfFrom, makeUser, signedIn, PASSWORD } = require('./helpers');

let ctx;
before(async () => { ctx = await setup(); });
after(() => ctx.pool.end());

const auditActions = async () => (await ctx.pool.query('SELECT action FROM audit_log ORDER BY id')).rows.map((r) => r.action);

test('signing in with the right password works, records it, and issues a new session id', async () => {
  await makeUser(ctx.users, { email: 'thandi@example.test', role: 'staff' });
  const c = client(ctx.app);
  const page = await c.get('/login');
  const before = (page.headers['set-cookie'] || []).find((x) => x.startsWith('axiom.sid='));
  const res = await c.post('/login').type('form').send({ _csrf: csrfFrom(page.text), email: 'THANDI@example.test ', password: PASSWORD });
  assert.equal(res.status, 303);
  const afterCookie = (res.headers['set-cookie'] || []).find((x) => x.startsWith('axiom.sid='));
  assert.ok(afterCookie, 'a session cookie is set');
  assert.notEqual(afterCookie.split(';')[0], before?.split(';')[0], 'the session id changes on sign-in');
  assert.match(afterCookie, /HttpOnly/);
  assert.match(afterCookie, /SameSite=Lax/);
  const me = await c.get('/api/v1/me').set('Accept', 'application/json');
  assert.equal(me.body.data.email, 'thandi@example.test');
  assert.ok((await auditActions()).includes('auth.login'));
});

test('a wrong password or unknown email gives the same message and is recorded', async () => {
  const c = client(ctx.app);
  const wrong = await c.postForm('/login', '/login', { email: 'thandi@example.test', password: 'not the password' });
  const unknown = await c.postForm('/login', '/login', { email: 'nobody@example.test', password: 'not the password' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.match(wrong.text, /Email or password is incorrect/);
  assert.match(unknown.text, /Email or password is incorrect/);
  assert.equal((await auditActions()).filter((a) => a === 'auth.login_failed').length, 2);
});

test('a deactivated account cannot sign in', async () => {
  const u = await makeUser(ctx.users, { email: 'gone@example.test', role: 'staff' });
  await ctx.pool.query('UPDATE users SET is_active = false WHERE id = $1', [u.id]);
  const res = await client(ctx.app).postForm('/login', '/login', { email: 'gone@example.test', password: PASSWORD });
  assert.equal(res.status, 401);
});

test('forms without a valid CSRF token are refused', async () => {
  const res = await request(ctx.app).post('/login').type('form').send({ email: 'thandi@example.test', password: PASSWORD });
  assert.equal(res.status, 403);
  assert.match(res.text, /form expired/);
});

test('invalid input is explained next to the field', async () => {
  const res = await client(ctx.app).postForm('/login', '/login', { email: 'not-an-email', password: '' });
  assert.equal(res.status, 422);
  assert.match(res.text, /Enter a valid email address/);
});

test('return paths after sign-in stay on this site', async () => {
  const { safeReturnPath } = require('../src/middleware/auth');
  assert.equal(safeReturnPath('/admin/users'), '/admin/users');
  assert.equal(safeReturnPath('//evil.example'), null);
  assert.equal(safeReturnPath('https://evil.example'), null);
  assert.equal(safeReturnPath('/\\evil.example'), null);
});

test('signing out ends the session', async () => {
  const c = await signedIn(ctx.app, ctx.users, { email: 'leave@example.test', role: 'viewer' });
  const home = await c.get('/app');
  const res = await c.post('/logout').type('form').send({ _csrf: csrfFrom(home.text) });
  assert.equal(res.status, 303);
  const me = await c.get('/api/v1/me').set('Accept', 'application/json');
  assert.equal(me.status, 401);
});

test('a temporary password must be changed before anything else, and the change signs out other devices', async () => {
  const c = await signedIn(ctx.app, ctx.users, { email: 'temp@example.test', role: 'staff', mustChangePassword: true });
  const other = client(ctx.app);
  await other.postForm('/login', '/login', { email: 'temp@example.test', password: PASSWORD });

  const blocked = await c.get('/app');
  assert.equal(blocked.status, 302);
  assert.equal(blocked.headers.location, '/account/password');

  const tooShort = await c.postForm('/account/password', '/account/password', { currentPassword: PASSWORD, password: 'short', confirm: 'short' });
  assert.equal(tooShort.status, 422);
  assert.match(tooShort.text, /at least 12 characters/);

  const wrongCurrent = await c.postForm('/account/password', '/account/password', { currentPassword: 'nope nope nope', password: 'a brand new passphrase', confirm: 'a brand new passphrase' });
  assert.equal(wrongCurrent.status, 422);

  const changed = await c.postForm('/account/password', '/account/password', { currentPassword: PASSWORD, password: 'a brand new passphrase', confirm: 'a brand new passphrase' });
  assert.equal(changed.status, 303);
  assert.equal((await c.get('/app')).status, 200, 'this device carries on');
  assert.equal((await other.get('/api/v1/me').set('Accept', 'application/json')).status, 401, 'the other device is signed out');
  assert.ok((await auditActions()).includes('auth.password_changed'));
});

test('passwords are stored with Argon2id, never in plain text', async () => {
  const { rows } = await ctx.pool.query("SELECT password_hash FROM users WHERE email = 'thandi@example.test'");
  assert.match(rows[0].password_hash, /^\$argon2id\$/);
});
