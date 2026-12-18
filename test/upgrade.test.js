'use strict';
// Upgrading a database from before the Axiom framework (version 0.9, "MailHarbor"). That version kept its people,
// sessions and audit log in the `portal` schema and its own list of applied migrations. Migrations 100 and 111 take
// such a database over. This test builds one the way 0.9 did, upgrades it, and checks nothing was lost.
process.env.NODE_ENV = 'test';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const argon2 = require('argon2');
const { Pool } = require('pg');
const { loadConfig } = require('../src/config');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');
const { createLogger } = require('../src/logger');
const { migrate } = require('../scripts/migrate');
const { client } = require('./helpers');

const DB = process.env.TEST_DATABASE_URL;
const MIGRATIONS = path.join(__dirname, '..', 'migrations');
const OLD_PASSWORD = 'Manager-pass-2026';

let pool;
const old = {};

/** The 0.9 schema: its ten migrations, recorded under their old names in portal.schema_migrations. */
async function buildOldDatabase(db) {
  await db.query('DROP SCHEMA IF EXISTS portal CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public; CREATE SCHEMA portal;');
  await db.query('CREATE TABLE portal.schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
  const files = fs.readdirSync(MIGRATIONS).filter((f) => /^1(0[1-9]|10)_/.test(f)).sort();
  assert.equal(files.length, 10);
  for (const file of files) {
    await db.query(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'));
    await db.query('INSERT INTO portal.schema_migrations (version) VALUES ($1)', [`0${file.slice(1)}`]);
  }
}

before(async () => {
  const db = new Pool({ connectionString: DB });
  try {
    await buildOldDatabase(db);
    const hash = await argon2.hash(OLD_PASSWORD, { type: argon2.argon2id });
    const person = async (email, name, role, extra = {}) => (await db.query(
      `INSERT INTO portal.users (email, name, password_hash, role, status, managed_by_env) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [email, name, hash, role, extra.status || 'active', Boolean(extra.env)])).rows[0].id;
    old.admin = await person('Owner@Acme.example', 'Olive Owner', 'admin');
    old.manager = await person('manager@acme.example', 'Mandla Manager', 'manager');
    old.viewer = await person('viewer@acme.example', 'Vera Viewer', 'viewer', { status: 'disabled' });
    old.support = await person('support@axiom-it.co.za', 'Axiom Support', 'admin', { env: true });

    await db.query(`INSERT INTO portal.app_secrets (key, value) VALUES ('enc_key', 'the-key-that-protects-saved-passwords'), ('session_secret', 'old'), ('setup_code', 'OLDCODE123')`);
    await db.query(`INSERT INTO portal.sessions (sid, sess, expire) VALUES ('abc', '{}', NOW() + INTERVAL '1 day')`);
    old.campaign = (await db.query(`INSERT INTO portal.campaigns (name, subject, created_by) VALUES ('Spring news', 'Hello', $1) RETURNING id`, [old.manager])).rows[0].id;
    await db.query(`INSERT INTO portal.suppressions (email, email_hash, reason, created_by) VALUES ('gone@ok.example', 'hash-1', 'manual', $1)`, [old.admin]);
    old.contact = (await db.query(`INSERT INTO portal.contacts (email, email_hash) VALUES ('amy@ok.example', 'hash-amy') RETURNING id`)).rows[0].id;
    await db.query(`INSERT INTO portal.conversations (contact_id, email, subject, assigned_to) VALUES ($1, 'amy@ok.example', 'A question', $2)`, [old.contact, old.manager]);
    await db.query(`INSERT INTO portal.audit_log (actor_id, actor_email, action, target_type, target_id, details, ip, created_at) VALUES
      ($1::uuid, 'owner@acme.example', 'user.created', 'user', $2::text, '{"role":"manager"}', '203.0.113.7', '2026-03-01T08:00:00Z'),
      ($2::uuid, 'manager@acme.example', 'campaign.sent', 'campaign', $3, '{"recipients":12}', 'not-an-address', '2026-03-02T08:00:00Z'),
      (NULL, NULL, 'Inbox Auto-Unsubscribed!', 'contact', '5', '{}', NULL, '2026-03-03T08:00:00Z')`, [old.admin, old.manager, String(old.campaign)]);
  } finally {
    await db.end();
  }
  await migrate(DB, { log: () => {} });
  pool = createPool(loadConfig({ NODE_ENV: 'test', DATABASE_URL: DB, SESSION_SECRET: 'test-secret-test-secret-test-secret' }));
});

after(() => pool?.end());

test('the old migrations are taken over, not run twice, and upgrading again changes nothing', async () => {
  const { rows } = await pool.query('SELECT name FROM schema_migrations ORDER BY name');
  const names = rows.map((r) => r.name);
  for (const expected of ['001_core.sql', '100_adopt_portal_schema.sql', '101_init.sql', '110_ab_tests_automations.sql', '111_axiom_platform.sql']) assert.ok(names.includes(expected), expected);
  assert.equal(names.length, fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).length);
  const applied = [];
  await migrate(DB, { log: (line) => applied.push(line) });
  assert.equal(applied.filter((l) => /^applied/.test(l)).length, 0, 'a second run applies nothing');
});

test('everyone keeps their account: manager becomes staff, the managed support account becomes Axiom support', async () => {
  const { rows } = await pool.query('SELECT email, full_name, role, is_active, must_change_password FROM users ORDER BY email');
  assert.deepEqual(rows, [
    { email: 'manager@acme.example', full_name: 'Mandla Manager', role: 'staff', is_active: true, must_change_password: false },
    { email: 'owner@acme.example', full_name: 'Olive Owner', role: 'admin', is_active: true, must_change_password: false },
    { email: 'support@axiom-it.co.za', full_name: 'Axiom Support', role: 'support', is_active: true, must_change_password: false },
    { email: 'viewer@acme.example', full_name: 'Vera Viewer', role: 'viewer', is_active: false, must_change_password: false },
  ]);
});

test('records keep pointing at the person who made them', async () => {
  const id = async (email) => (await pool.query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id;
  const manager = await id('manager@acme.example');
  const owner = await id('owner@acme.example');
  assert.equal((await pool.query('SELECT created_by FROM portal.campaigns WHERE id = $1', [old.campaign])).rows[0].created_by, manager);
  assert.equal((await pool.query(`SELECT created_by FROM portal.suppressions WHERE email = 'gone@ok.example'`)).rows[0].created_by, owner);
  assert.equal((await pool.query(`SELECT assigned_to FROM portal.conversations WHERE email = 'amy@ok.example'`)).rows[0].assigned_to, manager);
  // Removing a person later must not remove their work.
  const fk = await pool.query(`SELECT confdeltype FROM pg_constraint WHERE conrelid = 'portal.campaigns'::regclass AND contype = 'f' AND confrelid = 'users'::regclass`);
  assert.deepEqual(fk.rows.map((r) => r.confdeltype), ['n'], 'ON DELETE SET NULL');
});

test('the audit log moves across with its times, and stays append-only', async () => {
  const { rows } = await pool.query(`SELECT occurred_at, actor_email, action, target_type, target_id, details, host(ip) AS ip, actor_id FROM audit_log ORDER BY occurred_at`);
  assert.equal(rows.length, 3);
  const manager = (await pool.query(`SELECT id FROM users WHERE email = 'manager@acme.example'`)).rows[0].id;
  assert.equal(rows[0].action, 'user.created');
  assert.equal(rows[0].occurred_at.toISOString(), '2026-03-01T08:00:00.000Z');
  assert.equal(rows[0].ip, '203.0.113.7');
  assert.equal(rows[0].target_id, manager, 'a user target carries the new id');
  assert.equal(rows[1].actor_id, manager);
  assert.equal(rows[1].ip, null, 'an address that is not a network address is left empty');
  assert.deepEqual(rows[1].details, { recipients: 12 });
  assert.equal(rows[2].action, 'legacy.action');
  assert.equal(rows[2].details.legacy_action, 'Inbox Auto-Unsubscribed!');
  await assert.rejects(pool.query('DELETE FROM audit_log'), /append-only|not allowed|cannot/i);
});

test('the old sign-in tables and secrets are gone; the key that protects saved passwords is kept', async () => {
  for (const table of ['portal.users', 'portal.sessions', 'portal.audit_log']) {
    assert.equal((await pool.query('SELECT to_regclass($1) AS t', [table])).rows[0].t, null, table);
  }
  const { rows } = await pool.query('SELECT key, value FROM portal.app_secrets ORDER BY key');
  assert.deepEqual(rows, [{ key: 'enc_key', value: 'the-key-that-protects-saved-passwords' }]);
});

test('people sign in with the password they already had, and a disabled account stays out', async () => {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: DB, SESSION_SECRET: 'test-secret-test-secret-test-secret', WORKERS: 'false' });
  const app = createApp({ config, pool, logger: createLogger({ quiet: true }) });
  await app.locals.services.mailRuntime.start();
  const manager = client(app);
  const ok = await manager.postForm('/login', '/login', { email: 'manager@acme.example', password: OLD_PASSWORD });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.location, '/app');
  const me = await manager.get('/api/v1/session').set('Accept', 'application/json');
  assert.equal(me.body.data.user.role, 'staff');
  const campaigns = await manager.get('/api/v1/campaigns').set('Accept', 'application/json');
  assert.equal(campaigns.status, 200);
  assert.ok(campaigns.body.data.some((c) => c.name === 'Spring news'));
  const disabled = await client(app).postForm('/login', '/login', { email: 'viewer@acme.example', password: OLD_PASSWORD });
  assert.equal(disabled.status, 401);
  await app.locals.services.mailRuntime.stop();
});
