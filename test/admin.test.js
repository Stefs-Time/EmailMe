'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, signedIn, client, csrfFrom, makeUser, PASSWORD } = require('./helpers');

let ctx;
let admin;
before(async () => {
  ctx = await setup();
  admin = await signedIn(ctx.app, ctx.users, { email: 'admin@example.test', role: 'admin', name: 'Ayesha Admin' });
});
after(() => ctx.pool.end());

const userByEmail = async (email) => (await ctx.pool.query('SELECT * FROM users WHERE email = $1', [email])).rows[0];

test('viewers and staff cannot open admin pages; admins can', async () => {
  for (const role of ['viewer', 'staff']) {
    const c = await signedIn(ctx.app, ctx.users, { email: `${role}@example.test`, role });
    assert.equal((await c.get('/admin')).status, 403);
    assert.equal((await c.get('/admin/users')).status, 403);
  }
  assert.equal((await client(ctx.app).get('/admin')).status, 302, 'signed-out visitors are sent to sign in');
  for (const page of ['/admin', '/admin/users', '/admin/audit', '/admin/licence', '/admin/pitch']) {
    assert.equal((await admin.get(page)).status, 200, page);
  }
});

test('an admin adds a person, who must choose their own password at first sign-in', async () => {
  const res = await admin.postForm('/admin/users', '/admin/users', { fullName: 'Sipho New', email: 'sipho@example.test', role: 'staff', password: 'temporary passphrase' });
  assert.equal(res.status, 303);
  const u = await userByEmail('sipho@example.test');
  assert.equal(u.role, 'staff');
  assert.equal(u.must_change_password, true);
  const { rows } = await ctx.pool.query("SELECT actor_email, details FROM audit_log WHERE action = 'user.created' AND target_id = $1", [String(u.id)]);
  assert.equal(rows[0].actor_email, 'admin@example.test');
  assert.equal(rows[0].details.role, 'staff');
});

test('a duplicate email is refused with a clear message', async () => {
  const res = await admin.postForm('/admin/users', '/admin/users', { fullName: 'Again', email: 'sipho@example.test', role: 'staff', password: 'temporary passphrase' });
  assert.equal(res.status, 409);
  assert.match(res.text, /already exists/);
});

test('a customer admin cannot create or change an Axiom support account', async () => {
  const res = await admin.postForm('/admin/users', '/admin/users', { fullName: 'Sneaky', email: 'sneaky@example.test', role: 'support', password: 'temporary passphrase' });
  assert.equal(res.status, 403);
  const support = await makeUser(ctx.users, { email: 'support@example.test', role: 'support' });
  const change = await admin.postForm('/admin/users', `/admin/users/${support.id}`, { role: 'viewer' });
  assert.equal(change.status, 403);
  assert.equal((await userByEmail('support@example.test')).role, 'support');
});

test('role changes and deactivation are recorded, and deactivation signs the person out', async () => {
  const c = await signedIn(ctx.app, ctx.users, { email: 'lerato@example.test', role: 'staff' });
  const target = await userByEmail('lerato@example.test');
  assert.equal((await admin.postForm('/admin/users', `/admin/users/${target.id}`, { role: 'viewer' })).status, 303);
  assert.equal((await userByEmail('lerato@example.test')).role, 'viewer');
  assert.equal((await admin.postForm('/admin/users', `/admin/users/${target.id}`, { isActive: 'false' })).status, 303);
  assert.equal((await c.get('/api/v1/me').set('Accept', 'application/json')).status, 401);
  const { rows } = await ctx.pool.query("SELECT details FROM audit_log WHERE action = 'user.updated' AND target_id = $1 ORDER BY id", [String(target.id)]);
  assert.deepEqual(rows.map((r) => Object.keys(r.details)), [['role'], ['active']]);
});

test('nobody can change their own role, and the last administrator cannot be removed', async () => {
  const me = await userByEmail('admin@example.test');
  const self = await admin.postForm('/admin/users', `/admin/users/${me.id}`, { role: 'viewer' });
  assert.equal(self.status, 403);
  // A second admin tries to remove the first, who is now the last other admin: allowed only while another stays.
  const second = await signedIn(ctx.app, ctx.users, { email: 'admin2@example.test', role: 'admin' });
  const first = await second.postForm('/admin/users', `/admin/users/${me.id}`, { role: 'staff' });
  assert.equal(first.status, 303, 'another admin and a support account remain, so this is allowed');
  await ctx.pool.query("UPDATE users SET is_active = false WHERE role = 'support'");
  const admin2 = await userByEmail('admin2@example.test');
  const { createUserService } = require('../src/services/users');
  const { withTransaction } = require('../src/db');
  await assert.rejects(
    withTransaction(ctx.pool, (cl) => createUserService(ctx.pool).update(admin2.id, { role: 'viewer' }, cl)),
    (err) => err.code === 'LAST_ADMIN'
  );
  await ctx.pool.query("UPDATE users SET role = 'admin' WHERE email = 'admin@example.test'");
});

test('an admin resets a password: the person is signed out and must choose a new one', async () => {
  const c = await signedIn(ctx.app, ctx.users, { email: 'forgot@example.test', role: 'staff' });
  const target = await userByEmail('forgot@example.test');
  const res = await admin.postForm(`/admin/users/${target.id}/reset`, `/admin/users/${target.id}/reset`, { password: 'another temporary pass' });
  assert.equal(res.status, 303);
  assert.equal((await c.get('/api/v1/me').set('Accept', 'application/json')).status, 401);
  const fresh = client(ctx.app);
  const login = await fresh.postForm('/login', '/login', { email: 'forgot@example.test', password: 'another temporary pass' });
  assert.equal(login.headers.location, '/account/password');
  const old = await client(ctx.app).postForm('/login', '/login', { email: 'forgot@example.test', password: PASSWORD });
  assert.equal(old.status, 401);
});

test('the audit log pages and exports as CSV, with spreadsheet formulas neutralised', async () => {
  const page = await admin.get('/admin/audit');
  assert.match(page.text, /user\.created/);
  const csv = await admin.get('/admin/audit.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.headers['content-disposition'], /attachment; filename="audit-log-/);
  const lines = csv.text.trim().split('\n');
  assert.equal(lines[0], 'id,occurred_at,actor_id,actor_email,action,target_type,target_id,details,ip,request_id');
  assert.ok(lines.length > 5);
  const { csvCell } = require('../src/services/audit');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
});

test('the JSON API takes the CSRF token in a header', async () => {
  const home = await admin.get('/app');
  const res = await admin.get('/api/v1/licence').set('Accept', 'application/json').set('X-CSRF-Token', csrfFrom(home.text));
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.mode, 'off');
});

test('with email off, adding a person queues nothing and the email page says how to turn it on', async () => {
  await admin.postForm('/admin/users', '/admin/users', { fullName: 'No Mail', email: 'nomail@example.test', role: 'viewer', password: 'temporary passphrase' });
  assert.equal((await ctx.pool.query('SELECT count(*)::int AS n FROM email_outbox')).rows[0].n, 0);
  const page = await admin.get('/admin/email');
  assert.equal(page.status, 200);
  assert.match(page.text, /Email isn't set up/);
  assert.doesNotMatch(page.text, /action="\/admin\/email\/test"/, 'no test button while email is off');
  const token = csrfFrom((await admin.get('/admin/users')).text);
  assert.equal((await admin.post('/admin/email/test').type('form').send({ _csrf: token })).status, 409);
});
