'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { setup, signedIn } = require('./helpers');

let ctx;
before(async () => { ctx = await setup({ env: { STATUS_TOKEN: 'a-status-token-that-is-long-enough' } }); });
after(() => ctx.pool.end());

test('/healthz answers without touching sessions', async () => {
  const res = await request(ctx.app).get('/healthz');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'ok');
  assert.equal(res.headers['set-cookie'], undefined);
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('/readyz is ready when the database answers and migrations are applied', async () => {
  const res = await request(ctx.app).get('/readyz');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.status, 'ready');
  assert.equal(res.body.data.licence, 'off');
});

test('/version needs the status token when one is set', async () => {
  const denied = await request(ctx.app).get('/version');
  assert.equal(denied.status, 401);
  assert.equal(denied.body.error.code, 'UNAUTHORISED');
  const wrong = await request(ctx.app).get('/version').set('Authorization', 'Bearer wrong');
  assert.equal(wrong.status, 401);
  const ok = await request(ctx.app).get('/version').set('Authorization', 'Bearer a-status-token-that-is-long-enough');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.data.shellVersion, require('node:fs').readFileSync('SHELL_VERSION', 'utf8').trim());
  assert.equal(ok.body.data.appVersion, require('../package.json').version);
});

test('every response carries a request id and the security headers', async () => {
  const res = await request(ctx.app).get('/');
  assert.match(res.headers['x-request-id'], /^[0-9a-f-]{36}$/);
  const csp = res.headers['content-security-policy'];
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /style-src 'self'(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(res.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(res.headers['x-powered-by'], undefined);
});

test('a caller-supplied request id is kept only when it is safe', async () => {
  const good = await request(ctx.app).get('/healthz').set('X-Request-Id', 'abc12345-trace');
  assert.equal(good.headers['x-request-id'], 'abc12345-trace');
  const bad = await request(ctx.app).get('/healthz').set('X-Request-Id', '<script>');
  assert.notEqual(bad.headers['x-request-id'], '<script>');
});

test('unknown pages give a branded 404, unknown API routes give the JSON envelope', async () => {
  const page = await request(ctx.app).get('/no-such-page');
  assert.equal(page.status, 404);
  assert.match(page.text, /Page not found/);
  // The API tells a visitor nothing about which addresses exist: sign in first.
  const closed = await request(ctx.app).get('/api/v1/nothing');
  assert.equal(closed.status, 401);
  assert.equal(closed.body.error.code, 'UNAUTHORIZED');
  const person = await signedIn(ctx.app, ctx.users, { email: 'lost@example.test', role: 'viewer' });
  const api = await person.get('/api/v1/nothing').set('Accept', 'application/json');
  assert.equal(api.status, 404);
  assert.deepEqual(Object.keys(api.body).sort(), ['error', 'success']);
  assert.equal(api.body.error.code, 'NOT_FOUND');
  assert.ok(api.body.error.requestId);
});

test('robots.txt keeps the app out of search engines', async () => {
  const res = await request(ctx.app).get('/robots.txt');
  assert.match(res.text, /Disallow: \//);
});

test('the installable-app files are off unless PWA_ENABLED is set', async () => {
  assert.equal((await request(ctx.app).get('/manifest.webmanifest')).status, 404);
  assert.equal((await request(ctx.app).get('/sw.js')).status, 404);
});

test('migrations honour DATABASE_SSL: with it on, they never connect in plain text', async () => {
  const { migrationPool } = require('../scripts/migrate');
  const pool = migrationPool(process.env.TEST_DATABASE_URL, true);
  try {
    // Either the server offers TLS with a trusted certificate and the connection uses it, or the connection is refused.
    const { rows } = await pool.query('SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()');
    assert.equal(rows[0].ssl, true);
  } catch (err) {
    if (err instanceof assert.AssertionError) throw err;
    assert.match(err.message, /SSL|TLS|certificate/i);
  } finally {
    await pool.end();
  }
});
