'use strict';
// End-to-end acceptance tests of the email product, against a real PostgreSQL database and a local mail server
// (test/support/smtpSink.js). They run in order and build on each other: one organisation, from its first contacts
// to its reports. Sign-in, users, roles and the audit log themselves are the framework's and have their own tests.
process.env.NODE_ENV = 'test';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { startSink } = require('./support/smtpSink');
const { loadConfig } = require('../src/config');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');
const { createLogger } = require('../src/logger');
const { migrate } = require('../scripts/migrate');
const { createUserService } = require('../src/services/users');

const DB = process.env.TEST_DATABASE_URL;
if (!DB) throw new Error('Set TEST_DATABASE_URL to a disposable PostgreSQL database to run the tests (it is wiped).');
const t = test;
const API = '/api/v1';

let sink; let server; let base; let pool; let worker; let settings; let transport; let users; let runtime;
const jar = {};
const csrf = {};
let listId; let doubleListId; let campaignId;

async function http(who, method, path, body, { raw, form } = {}) {
  jar[who] ||= new Map();
  const headers = { Accept: 'application/json' };
  const cookies = [...jar[who].entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  if (cookies) headers.Cookie = cookies;
  if (method !== 'GET' && csrf[who]) headers['X-CSRF-Token'] = csrf[who];
  let payload;
  if (body instanceof FormData) payload = body;
  else if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; payload = new URLSearchParams(body).toString(); }
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(base + path, { method, headers, body: payload, redirect: 'manual' });
  for (const c of res.headers.getSetCookie()) {
    const [kv] = c.split(';');
    const i = kv.indexOf('=');
    jar[who].set(kv.slice(0, i), kv.slice(i + 1));
  }
  if (raw) return res;
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ...json };
}

/** What the screens load first: who is signed in, and the token to send with every change. */
async function session(who) {
  const s = await http(who, 'GET', `${API}/session`);
  assert.equal(s.status, 200, `the session of ${who} answered ${s.status}: ${JSON.stringify(s.error || {})}`);
  csrf[who] = s.data.csrfToken;
  return s.data;
}

/** Signs in through the framework's sign-in form, as a person does. */
async function login(who, email, password) {
  const page = await (await http(who, 'GET', '/login', undefined, { raw: true })).text();
  const token = /name="_csrf" value="([^"]+)"/.exec(page)[1];
  const res = await http(who, 'POST', '/login', { _csrf: token, email, password }, { raw: true, form: true });
  assert.equal(res.status, 303, `sign-in as ${email} answered ${res.status}`);
  await session(who);
}

/** Runs the sender until nothing more can be sent right now. */
async function drain() {
  for (let i = 0; i < 50; i += 1) {
    worker.sender.tokens = 1000;
    if (!(await worker.sender.tick())) break;
  }
  await new Promise((r) => setTimeout(r, 200));
}

const sinkTo = (email) => sink.messages.filter((m) => m.envelope.rcptTo.some((r) => r.address === email));

async function contact(email) {
  const r = await http('admin', 'GET', `/api/v1/contacts?q=${encodeURIComponent(email)}`);
  return r.data.find((c) => c.email === email);
}

async function webhook(event) {
  const { rows } = await pool.query(`SELECT value FROM portal.settings WHERE key = 'webhook_token'`);
  return fetch(`${base}/webhooks/bounce?token=${rows[0].value}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(event) });
}

async function addContact(email, extra = {}) {
  const r = await http('admin', 'POST', '/api/v1/contacts', { email, firstName: email.split('@')[0], listIds: [listId], consent: { method: 'web_form' }, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r));
  return r.data.id;
}

async function newCampaign(name, lists = [listId], body = '<p>Hello {{ first_name | "friend" }}, <a href="https://example.org/offer">see the offer</a>.</p>') {
  const c = await http('admin', 'POST', '/api/v1/campaigns', { name });
  const r = await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, {
    name, subject: `${name} for {{ first_name }}`, preheader: 'Preview', from_name: 'Acme', from_email: 'news@acme.example', reply_to: '',
    body_html: body, track_opens: true, track_clicks: true, list_ids: lists,
  });
  assert.equal(r.status, 200, JSON.stringify(r));
  return c.data.id;
}

async function runImport(csv, options) {
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), 'test.csv');
  const up = await http('admin', 'POST', '/api/v1/imports', form);
  assert.equal(up.status, 201, JSON.stringify(up));
  const pv = await http('admin', 'POST', `/api/v1/imports/${up.data.id}/preview`, { mapping: up.data.mapping, options });
  assert.equal(pv.status, 200, JSON.stringify(pv));
  const preview = pv.data.import.summary.preview;
  if (!pv.data.import.summary.importable) return { preview, result: {} };
  assert.equal((await http('admin', 'POST', `/api/v1/imports/${up.data.id}/commit`)).status, 202);
  for (let i = 0; i < 100; i += 1) {
    const s = await http('admin', 'GET', `/api/v1/imports/${up.data.id}`);
    if (s.data.status === 'completed') return { preview, result: s.data.summary };
    assert.notEqual(s.data.status, 'failed', s.data.error);
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('import did not finish');
}

before(async () => {
  sink = await startSink();
  const reset = new Pool({ connectionString: DB });
  try {
    await reset.query('DROP SCHEMA IF EXISTS portal CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } finally {
    await reset.end();
  }
  await migrate(DB, { log: () => {} });
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: DB, SESSION_SECRET: 'test-secret-test-secret-test-secret', WORKERS: 'false',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(sink.port), SMTP_USER: sink.user, SMTP_PASSWORD: sink.pass, SMTP_REQUIRE_TLS: 'false',
    MAIL_FROM: 'Acme Trading <news@acme.example>' });
  pool = createPool(config);
  const app = createApp({ config, pool, logger: createLogger({ quiet: true }) });
  users = createUserService(pool);
  runtime = app.locals.services.mailRuntime;
  ({ settings, transport, worker } = runtime);
  await runtime.start(); // WORKERS=false: the start-up steps run, the background loops do not (the tests drive them)
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  server?.closeAllConnections?.();
  await runtime?.stop();
  await pool?.end();
  await sink?.close();
});

// ---- Setup & security -------------------------------------------------------
t('a new deployment: the first administrator signs in and sets up the organisation', async () => {
  assert.equal((await http('anon', 'GET', `${API}/session`)).status, 401, 'the API needs a signed-in person');
  await users.create({ email: 'owner@acme.example', fullName: 'Owner', password: 'Owner-pass-2026-long', role: 'admin', mustChangePassword: false });
  await login('admin', 'owner@acme.example', 'Owner-pass-2026-long');
  const me = await session('admin');
  assert.equal(me.user.role, 'admin');
  assert.ok(me.user.permissions.includes('settings:manage'));
  const first = await http('admin', 'PUT', `${API}/settings`, { org_name: 'Acme Trading', public_url: 'https://mail.acme.example', from_email: 'news@acme.example' });
  assert.equal(first.status, 200, JSON.stringify(first));
  const st = await http('admin', 'PUT', `${API}/settings`, { org_address: '12 Main Road, Rosebank', send_rate_per_second: 50 });
  assert.equal(st.data.org_name, 'Acme Trading', 'partial settings updates keep other values');
  assert.equal(st.data.public_url, 'https://mail.acme.example');
});

t('security: CSRF required; a viewer is read-only; staff work but cannot change settings', async () => {
  const saved = csrf.admin;
  csrf.admin = '';
  assert.equal((await http('admin', 'POST', `${API}/lists`, { name: 'x' })).status, 403);
  csrf.admin = saved;
  await users.create({ email: 'viewer@acme.example', fullName: 'Viewer', password: 'Viewer-pass-2026-long', role: 'viewer', mustChangePassword: false });
  await login('viewer', 'viewer@acme.example', 'Viewer-pass-2026-long');
  assert.equal((await http('viewer', 'GET', `${API}/contacts`)).status, 200);
  assert.equal((await http('viewer', 'POST', `${API}/lists`, { name: 'x' })).status, 403);
  assert.equal((await http('viewer', 'POST', `${API}/campaigns`, { name: 'x' })).status, 403);
  assert.equal((await http('viewer', 'GET', `${API}/settings`)).status, 403);
  assert.equal((await http('viewer', 'GET', `${API}/exports/contacts.csv`, undefined, { raw: true })).status, 403);
  await users.create({ email: 'staff@acme.example', fullName: 'Staff', password: 'Staff-pass-2026-long', role: 'staff', mustChangePassword: false });
  await login('staff', 'staff@acme.example', 'Staff-pass-2026-long');
  const made = await http('staff', 'POST', `${API}/lists`, { name: 'Made by staff' });
  assert.equal(made.status, 201);
  assert.equal((await http('staff', 'DELETE', `${API}/lists/${made.data.id}`)).status, 403, 'deleting a list needs an administrator');
  assert.equal((await http('staff', 'PUT', `${API}/settings`, { org_name: 'Nope' })).status, 403);
  assert.equal((await http('admin', 'DELETE', `${API}/lists/${made.data.id}`)).status, 200);
  // The old addresses are gone, not left open.
  assert.equal((await http('admin', 'GET', '/api/contacts')).status, 404);
});

// ---- Contacts & import -----------------------------------------------------
t('setup data: lists', async () => {
  listId = (await http('admin', 'POST', '/api/v1/lists', { name: 'Newsletter' })).data.id;
  doubleListId = (await http('admin', 'POST', '/api/v1/lists', { name: 'Confirmed only', optin: 'double' })).data.id;
  assert.ok(listId && doubleListId);
});

t('TC02/TC03: CSV import validates, de-duplicates and requires consent', async () => {
  const csv = ['Email,First Name,Surname,Company,consent_method,city',
    'alice@ok.example,Alice,Anders,Acme,web_form,Durban', 'bob@ok.example,Bob,Botha,,web_form,', 'carol@ok.example,Carol,Cele,,web_form,',
    'hard-dan@ok.example,Dan,Dube,,web_form,', 'soft-eve@ok.example,Eve,Els,,web_form,', 'policy-pat@ok.example,Pat,Pillay,,web_form,',
    'ALICE@ok.example,Dup,Licate,,web_form,', 'not-an-email,Bad,Row,,web_form,', 'noconsent@ok.example,No,Consent,,,'].join('\n');
  const { preview, result } = await runImport(csv, { listIds: [listId], source: 'import-1', subscriptionStatus: 'confirmed', consent: { method: '' } });
  assert.deepEqual([preview.new, preview.duplicate, preview.invalid_email, preview.missing_consent], [6, 1, 1, 1]);
  assert.equal(result.imported, 6);
  const alice = await contact('alice@ok.example');
  assert.equal(alice.status, 'active');
  assert.equal(alice.attribs.city, 'Durban');
  assert.equal(alice.company, 'Acme');
  const again = await runImport('email,consent_method\nalice@ok.example,web_form', { listIds: [listId], consent: { method: '' } });
  assert.equal(again.preview.existing_unchanged, 1, 'TC03: no duplicate record');
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM portal.contacts WHERE LOWER(email) = 'alice@ok.example'`);
  assert.equal(rows[0].n, 1);
});

// ---- Sending -----------------------------------------------------------------
t('TC04: personalised individual emails with unsubscribe headers; TC05 hard bounce; 5.7.1 held for review', async () => {
  campaignId = await newCampaign('November news');
  const ready = await http('admin', 'GET', `/api/v1/campaigns/${campaignId}`);
  assert.deepEqual(ready.data.problems, []);
  assert.equal(ready.data.eligible, 6);
  const sent = await http('admin', 'POST', `/api/v1/campaigns/${campaignId}/send`);
  assert.equal(sent.data.recipients, 6);
  await drain();

  const mails = sinkTo('alice@ok.example');
  assert.equal(mails.length, 1);
  const m = mails[0];
  assert.equal(m.envelope.rcptTo.length, 1, 'one recipient per message');
  assert.equal(m.parsed.subject, 'November news for Alice');
  assert.match(m.parsed.html, /Hello Alice/);
  assert.match(m.parsed.html, /12 Main Road, Rosebank/, 'sender postal address in footer');
  assert.match(m.raw, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
  assert.match(m.raw.replace(/\r\n[ \t]+/g, ' '), /List-Unsubscribe: <https:\/\/mail\.acme\.example\/u\//);
  assert.match(m.parsed.html, /https:\/\/mail\.acme\.example\/t\/c\//, 'click tracking');
  assert.match(m.parsed.text, /Unsubscribe: https:\/\/mail\.acme\.example\/u\//);

  assert.equal((await contact('hard-dan@ok.example')).status, 'hard_bounced', 'TC05');
  assert.equal((await contact('policy-pat@ok.example')).status, 'pending_review');
  const soft = await pool.query(`SELECT status, error FROM portal.messages WHERE email = 'soft-eve@ok.example'`);
  assert.equal(soft.rows[0].status, 'queued', 'TC06: temporary failure is retried');
  assert.match(soft.rows[0].error, /4\.2\.2/);
});

t('TC06/TC07: soft bounces are counted and suppressed after the limit', async () => {
  for (let i = 0; i < 4; i += 1) {
    await pool.query(`UPDATE portal.messages SET next_attempt_at = NOW() WHERE email = 'soft-eve@ok.example' AND status = 'queued'`);
    await drain();
  }
  const msg = await pool.query(`SELECT status FROM portal.messages WHERE email = 'soft-eve@ok.example'`);
  assert.equal(msg.rows[0].status, 'failed');
  let eve = await contact('soft-eve@ok.example');
  assert.equal(eve.status, 'soft_bounced');
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await webhook({ email: 'soft-eve@ok.example', type: 'soft', reason: '452 4.2.2 mailbox full', id: `evt-soft-${i}` })).status, 200);
  }
  assert.equal((await webhook({ email: 'soft-eve@ok.example', type: 'soft', reason: 'dup', id: 'evt-soft-1' })).status, 200, 'duplicate event ignored');
  eve = await contact('soft-eve@ok.example');
  assert.equal(eve.status, 'hard_bounced');
  assert.equal(eve.suppression_reason, 'soft_limit');
});

t('TC13: campaign report counts are correct and the campaign completes', async () => {
  const c = (await http('admin', 'GET', `/api/v1/reports/campaigns/${campaignId}`)).data.campaign;
  assert.equal(c.status, 'sent');
  assert.equal(c.targeted, 6);
  assert.equal(c.sent, 3);
  assert.equal(c.hard_bounces, 1);
  assert.equal(c.review_bounces, 1);
  assert.equal(c.soft_bounces, 1);
});

t('tracking: open pixel and click redirect (stored URLs only)', async () => {
  const { rows } = await pool.query(`SELECT uuid FROM portal.messages WHERE email = 'alice@ok.example' AND kind = 'campaign'`);
  const token = rows[0].uuid;
  assert.equal((await fetch(`${base}/t/o/${token}.gif`)).status, 200);
  const { rows: l } = await pool.query('SELECT id FROM portal.links WHERE campaign_id = $1', [campaignId]);
  const click = await fetch(`${base}/t/c/${token}/${l[0].id}`, { redirect: 'manual' });
  assert.equal(click.status, 302);
  // UTM tags are on by default (Email settings → Sending): Google Analytics sees the campaign.
  assert.equal(click.headers.get('location'), 'https://example.org/offer?utm_source=axiom-mail&utm_medium=email&utm_campaign=november-news');
  assert.equal((await fetch(`${base}/t/c/${token}/999999`, { redirect: 'manual' })).status, 404);
  await new Promise((r) => setTimeout(r, 200));
  const c = (await http('admin', 'GET', `/api/v1/reports/campaigns/${campaignId}`)).data.campaign;
  assert.equal(c.unique_opens, 1);
  assert.equal(c.unique_clicks, 1);
});

t('TC08: one-click unsubscribe suppresses immediately and is attributed to the campaign', async () => {
  const { rows } = await pool.query(`SELECT uuid FROM portal.messages WHERE email = 'bob@ok.example' AND kind = 'campaign'`);
  const page = await fetch(`${base}/u/${rows[0].uuid}`);
  assert.match(await page.text(), /Unsubscribe\?/, 'GET shows a confirmation page and changes nothing');
  assert.equal((await contact('bob@ok.example')).status, 'active');
  const r = await fetch(`${base}/u/${rows[0].uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  assert.equal(r.status, 200);
  assert.equal((await contact('bob@ok.example')).status, 'unsubscribed');
  assert.equal((await http('admin', 'GET', `/api/v1/reports/campaigns/${campaignId}`)).data.campaign.unsubscribes, 1);
});

t('TC11: complaint via webhook suppresses; a bad webhook token is rejected', async () => {
  assert.equal((await fetch(`${base}/webhooks/bounce?token=wrong`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  await webhook({ email: 'carol@ok.example', type: 'complaint', id: 'evt-c1' });
  assert.equal((await contact('carol@ok.example')).status, 'complaint');
});

t('TC09/TC10/TC12: re-imports stay suppressed and the next campaign excludes them', async () => {
  const csv = 'email,consent_method\nbob@ok.example,web_form\nhard-dan@ok.example,web_form\ncarol@ok.example,web_form\nsoft-eve@ok.example,web_form';
  const { preview } = await runImport(csv, { listIds: [listId], consent: { method: '' } });
  assert.equal(preview.suppressed, 4);
  const c2 = await newCampaign('December news');
  assert.equal((await http('admin', 'GET', `/api/v1/campaigns/${c2}`)).data.eligible, 1, 'only alice (pat is held)');
  sink.messages.length = 0;
  await http('admin', 'POST', `/api/v1/campaigns/${c2}/send`);
  await drain();
  assert.deepEqual(sink.messages.map((m) => m.envelope.rcptTo[0].address), ['alice@ok.example']);
});

t('adding to a list never re-subscribes someone who unsubscribed from it', async () => {
  const alice = await contact('alice@ok.example');
  await http('admin', 'POST', '/api/v1/contacts/actions', { action: 'unsubscribe_from_lists', ids: [alice.id], listIds: [listId] });
  const r = await http('admin', 'POST', '/api/v1/contacts/actions', { action: 'add_to_lists', ids: [alice.id], listIds: [listId] });
  assert.equal(r.data.changed, 0);
  const { rows } = await pool.query('SELECT status FROM portal.list_members WHERE contact_id = $1 AND list_id = $2', [alice.id, listId]);
  assert.equal(rows[0].status, 'unsubscribed');
});

t('suppression is checked again at send time (unsubscribed mid-campaign gets nothing)', async () => {
  const id = await addContact('late@ok.example');
  const c3 = await newCampaign('Flash sale');
  await http('admin', 'POST', `/api/v1/campaigns/${c3}/send`);
  await http('admin', 'POST', '/api/v1/contacts/actions', { action: 'unsubscribe', ids: [id], note: 'phoned in' });
  sink.messages.length = 0;
  await drain();
  assert.equal(sinkTo('late@ok.example').length, 0);
  const { rows } = await pool.query(`SELECT status FROM portal.messages WHERE campaign_id = $1 AND email = 'late@ok.example'`, [c3]);
  assert.equal(rows[0].status, 'skipped');
});

t('review hold: releasing makes the contact eligible again', async () => {
  const pat = await contact('policy-pat@ok.example');
  assert.equal((await http('admin', 'POST', `/api/v1/contacts/${pat.id}/review`, { resolution: 'valid', note: 'DMARC fixed' })).status, 200);
  assert.equal((await contact('policy-pat@ok.example')).status, 'active');
});

t('double opt-in: confirmation email; GET does not confirm, POST does', async () => {
  sink.messages.length = 0;
  await http('admin', 'POST', '/api/v1/contacts', { email: 'dee@ok.example', firstName: 'Dee', listIds: [doubleListId], consent: { method: 'web_form' } });
  assert.equal((await contact('dee@ok.example')).status, 'unconfirmed');
  await drain();
  const mail = sinkTo('dee@ok.example')[0];
  assert.match(mail.parsed.subject, /confirm/i);
  const link = /https:\/\/mail\.acme\.example(\/s\/confirm\/[0-9a-f-]{36})/.exec(mail.parsed.html)[1];
  await fetch(base + link);
  assert.equal((await contact('dee@ok.example')).status, 'unconfirmed', 'link scanners (GET) cannot confirm');
  await fetch(base + link, { method: 'POST' });
  assert.equal((await contact('dee@ok.example')).status, 'active');
});

t('reactivation requires an admin, a reason and new consent', async () => {
  const sup = (await http('admin', 'GET', '/api/v1/suppressions?q=bob%40ok.example')).data[0];
  assert.equal((await http('admin', 'POST', `/api/v1/suppressions/${sup.id}/lift`, { reason: 'short', consent: { method: 'web_form' } })).status, 422);
  const ok = await http('admin', 'POST', `/api/v1/suppressions/${sup.id}/lift`, {
    reason: 'Re-subscribed with signed form on 10 Nov', resubscribe: true, consent: { method: 'paper_form', evidence: 'Form ref 991' } });
  assert.equal(ok.status, 200, JSON.stringify(ok));
  assert.equal((await contact('bob@ok.example')).status, 'active');
});

t('POPIA erasure keeps only a hash; the erased person cannot be re-imported', async () => {
  const carol = await contact('carol@ok.example');
  assert.equal((await http('admin', 'POST', `/api/v1/contacts/${carol.id}/erase`, { confirm: 'ERASE' })).status, 200);
  assert.equal(await contact('carol@ok.example'), undefined);
  const { preview } = await runImport('email,consent_method\ncarol@ok.example,web_form', { listIds: [listId], consent: { method: '' } });
  assert.equal(preview.suppressed, 1);
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM portal.suppressions WHERE email = 'carol@ok.example'`);
  assert.equal(rows[0].n, 0);
});

t('TC14: SMTP unavailable pauses the campaign, raises a critical alert, and loses nothing', async () => {
  const { createTransport } = require('../src/engine/mailer');
  const { Worker } = require('../src/engine/worker');
  const { engineLogger } = require('../src/services/mail/log');
  const badConfig = loadConfig({ NODE_ENV: 'test', DATABASE_URL: DB, SESSION_SECRET: 'test-secret-test-secret-test-secret', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1',
    SMTP_REQUIRE_TLS: 'false', MAIL_FROM: 'Acme Trading <news@acme.example>' });
  const bad = createTransport(badConfig);
  const w = new Worker({ pool, settings, transport: bad, logger: engineLogger(createLogger({ quiet: true })), config: badConfig });
  await addContact('paused@ok.example');
  const c4 = await newCampaign('Paused one');
  await http('admin', 'POST', `/api/v1/campaigns/${c4}/send`);
  w.sender.tokens = 100;
  await w.sender.tick();
  const r = await http('admin', 'GET', `/api/v1/campaigns/${c4}`);
  assert.equal(r.data.status, 'paused');
  assert.match(r.data.pause_reason, /Paused automatically/);
  const { rows } = await pool.query(`SELECT severity FROM portal.alerts WHERE key = 'smtp_unavailable' AND resolved_at IS NULL`);
  assert.equal(rows[0].severity, 'critical');
  const { rows: q } = await pool.query(`SELECT status FROM portal.messages WHERE campaign_id = $1`, [c4]);
  assert.ok(q.every((m) => m.status === 'queued'), 'nothing was lost');
  bad.close();
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${c4}/resume`)).status, 200);
  await pool.query(`UPDATE portal.messages SET next_attempt_at = NOW() WHERE campaign_id = $1`, [c4]);
  await drain();
  assert.equal((await http('admin', 'GET', `/api/v1/campaigns/${c4}`)).data.status, 'sent');
  const { rows: a } = await pool.query(`SELECT 1 FROM portal.alerts WHERE key = 'smtp_unavailable' AND resolved_at IS NULL`);
  assert.equal(a.length, 0, 'alert resolves after a successful send');
});

t('TC14 (scope): bounce mailbox unavailable raises a critical alert; password stored encrypted', async () => {
  const closed = require('node:net').createServer();
  await new Promise((r) => closed.listen(0, '127.0.0.1', r));
  const port = closed.address().port;
  await new Promise((r) => closed.close(r)); // nothing listens there now
  const put = await http('admin', 'PUT', '/api/v1/settings', {
    bounce_mailbox: { enabled: true, host: '127.0.0.1', port, secure: false, user: 'bounces', password: 'secret-pw-123' },
  });
  assert.equal(put.status, 200, JSON.stringify(put));
  assert.equal(put.data.bounce_mailbox.password, undefined, 'password never returned');
  assert.equal(put.data.bounce_mailbox.password_set, true);
  const { rows: raw } = await pool.query(`SELECT value::text AS v FROM portal.settings WHERE key = 'bounce_mailbox'`);
  assert.ok(!raw[0].v.includes('secret-pw-123'), 'password encrypted at rest');
  const poll = await http('admin', 'POST', '/api/v1/settings/mailbox-poll');
  assert.ok(poll.data.error, JSON.stringify(poll));
  const { rows } = await pool.query(`SELECT severity FROM portal.alerts WHERE key = 'bounce_mailbox_error' AND resolved_at IS NULL`);
  assert.equal(rows[0]?.severity, 'critical');
  const health = await http('admin', 'GET', '/api/v1/system/health');
  assert.equal(health.status, 200);
  await http('admin', 'PUT', '/api/v1/settings', { bounce_mailbox: { enabled: false } });
});

t('drag-and-drop builder: new campaigns start in the builder; the server validates, renders and sends the design', async () => {
  await addContact('builder-bea@ok.example');
  const c = await http('admin', 'POST', '/api/v1/campaigns', { name: 'Builder campaign' });
  assert.equal(c.status, 201);
  assert.equal(c.data.editor, 'builder');
  assert.equal(c.data.body_json.blocks.length, 3, 'starter design');

  const base = { name: 'Builder campaign', subject: 'Designed for {{ first_name }}', preheader: '', from_name: 'Acme', from_email: 'news@acme.example',
    reply_to: '', editor: 'builder', body_text: '', track_opens: true, track_clicks: true, list_ids: [listId] };
  const bad = await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, { ...base, body_json: { blocks: [{ id: 'x', type: 'button', props: { url: 'javascript:alert(1)' } }] } });
  assert.equal(bad.status, 422, 'invalid design rejected');
  assert.ok(bad.error.details.some((d) => d.field.includes('url')));

  const design = { version: 1, blocks: [
    { id: 'h', type: 'heading', props: { text: 'Hi {{ first_name | "friend" }}', align: 'center' } },
    { id: 'c', type: 'columns', props: { columns: [
      [{ id: 'i', type: 'image', props: { src: 'https://cdn.acme.example/p.png', alt: 'Product' } }],
      [{ id: 't', type: 'text', props: { html: '<p onclick="x()">Only <strong>R99</strong></p>' } }]] } },
    { id: 'b', type: 'button', props: { label: 'Buy now', url: '' } },
  ] };
  let r = await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, { ...base, body_json: design });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.ok((await http('admin', 'GET', `/api/v1/campaigns/${c.data.id}`)).data.problems.some((p) => /button has no link/.test(p)), 'readiness flags a button without a link');
  assert.doesNotMatch(JSON.stringify(r.data.body_json), /onclick/, 'stored design is cleaned');

  design.blocks[2].props.url = 'https://shop.acme.example/buy';
  r = await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, { ...base, body_json: design });
  assert.deepEqual((await http('admin', 'GET', `/api/v1/campaigns/${c.data.id}`)).data.problems, []);
  assert.match(r.data.body_html, /class="mh-col"/);

  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${c.data.id}/send`)).status, 200);
  await drain();
  const [m] = sinkTo('builder-bea@ok.example');
  assert.ok(m, 'builder email delivered');
  assert.match(m.parsed.html, />Hi builder-bea<\/h2>/);
  assert.match(m.parsed.html, /<strong>R99<\/strong>/);
  assert.match(m.parsed.html, /https:\/\/mail\.acme\.example\/t\/c\/[^"]+/, 'button link is click-tracked');
  assert.doesNotMatch(m.parsed.html, /shop\.acme\.example\/buy"/, 'raw button URL replaced by the tracked redirect');

  const dup = await http('admin', 'POST', `/api/v1/campaigns/${c.data.id}/duplicate`);
  const copy = await http('admin', 'GET', `/api/v1/campaigns/${dup.data.id}`);
  assert.equal(copy.data.editor, 'builder');
  assert.equal(copy.data.body_json.blocks.length, 3, 'duplicate keeps the design');
});

t('email design: one layout from Settings wraps every email; sent campaigns keep the design they were sent with', async () => {
  // Validated like any setting.
  assert.equal((await http('admin', 'PUT', '/api/v1/settings', { email_brand_color: 'red' })).status, 422);
  assert.equal((await http('admin', 'PUT', '/api/v1/settings', { email_logo_url: 'javascript:alert(1)' })).status, 422);
  assert.equal((await http('viewer', 'GET', '/api/v1/settings/email-preview')).status, 403, 'design is an administrator setting');
  const saved = await http('admin', 'PUT', '/api/v1/settings', {
    email_logo_url: 'https://cdn.acme.example/logo.png', email_brand_color: '#aa0011', email_heading_color: '#003322',
    email_background: '#eef3f1', email_font: 'georgia', email_footer_text: 'Proudly South African.', email_show_preferences: false,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved));

  // Preview: unsaved values in the query string, nothing stored.
  const pv = await http('admin', 'GET', '/api/v1/settings/email-preview?email_brand_color=%23123456&email_logo_url=', undefined, { raw: true });
  const pvHtml = await pv.text();
  assert.match(pv.headers.get('content-security-policy'), /sandbox/);
  assert.match(pvHtml, /background-color:#123456/, 'preview uses the unsaved brand colour');
  assert.doesNotMatch(pvHtml, /logo\.png/, 'and the unsaved (empty) logo');
  assert.equal((await settings.all()).email_brand_color, '#aa0011', 'preview does not save');

  await addContact('design-dee@ok.example');
  const c = await http('admin', 'POST', '/api/v1/campaigns', { name: 'Uses the design' });
  assert.equal(c.data.from_email, '', 'sender left empty means Email settings → Sending');
  assert.equal((await http('admin', 'GET', `/api/v1/campaigns/${c.data.id}`)).data.defaults.design.brand, '#aa0011', 'editor gets the brand colours');
  c.data.body_json.blocks.find((b) => b.type === 'button').props.url = 'https://acme.example/spring';
  const r = await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, {
    name: 'Uses the design', subject: 'Spring', preheader: '', from_name: '', from_email: '', reply_to: '',
    body_json: c.data.body_json, track_opens: false, track_clicks: false, list_ids: [listId],
  });
  assert.equal(r.status, 200, JSON.stringify(r));
  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${c.data.id}/send`)).status, 200);
  await drain();
  const [m] = sinkTo('design-dee@ok.example');
  assert.ok(m, 'delivered');
  assert.match(m.parsed.html, /src="https:\/\/cdn\.acme\.example\/logo\.png"/, 'logo header');
  assert.match(m.parsed.html, /background-color:#eef3f1/, 'page background');
  assert.match(m.parsed.html, /Georgia/, 'font');
  assert.match(m.parsed.html, /bgcolor="#aa0011"/, 'button follows the brand colour');
  assert.match(m.parsed.html, /color:#003322/, 'heading follows the heading colour');
  assert.match(m.parsed.html, /Proudly South African\./);
  assert.doesNotMatch(m.parsed.html, /Manage preferences/, 'preferences link switched off');
  assert.equal((m.parsed.html.match(/\/u\/[0-9a-f-]{36}/g) || []).length, 1, 'exactly one unsubscribe link (from the footer)');
  assert.equal(m.parsed.from.value[0].address, 'news@acme.example', 'sender from Settings');

  // Frozen: changing the design later never changes what was sent.
  const frozen = (await pool.query('SELECT layout_html FROM portal.campaigns WHERE id = $1', [c.data.id])).rows[0].layout_html;
  assert.match(frozen, /#eef3f1/);
  await http('admin', 'PUT', '/api/v1/settings', { email_brand_color: '#0055ff', email_background: '#ffffff' });
  const { rows: msg } = await pool.query(`SELECT uuid FROM portal.messages WHERE campaign_id = $1 AND kind = 'campaign'`, [c.data.id]);
  const view = await (await fetch(`${base}/v/${msg[0].uuid}`)).text();
  assert.match(view, /bgcolor="#aa0011"/, 'view in browser shows the colours it was sent with');
  assert.doesNotMatch(view, /#0055ff/);
  const draft = await http('admin', 'POST', '/api/v1/campaigns', { name: 'New look' });
  const pv2 = await (await http('admin', 'GET', `/api/v1/campaigns/${draft.data.id}/preview`, undefined, { raw: true })).text();
  assert.match(pv2, /bgcolor="#0055ff"/, 'drafts use the current design');
  await http('admin', 'PUT', '/api/v1/settings', { email_logo_url: '', email_background: '#f4f6f9', email_brand_color: '#1f4e8c', email_show_preferences: true });

  // Raw HTML from API clients becomes one HTML block in the builder.
  const api = await http('admin', 'PUT', `/api/v1/campaigns/${draft.data.id}`, { name: 'New look', subject: 'x', body_html: '<p>From the API <script>x()</script></p>', list_ids: [listId] });
  assert.equal(api.status, 200, JSON.stringify(api));
  assert.equal(api.data.editor, 'builder');
  assert.equal(api.data.body_json.blocks[0].type, 'html');
  assert.doesNotMatch(api.data.body_html, /<script/);
  assert.equal((await http('admin', 'GET', '/api/v1/templates')).status, 404, 'templates are gone');
});

t('samples and personalisation chips: ready-made designs; imported columns offered as fields', async () => {
  const samples = await http('admin', 'GET', '/api/v1/campaigns/samples');
  assert.ok(samples.data.length >= 8);
  for (const id of ['promotion', 'product-launch', 'still-interested', 'find-out-more']) assert.ok(samples.data.some((s) => s.id === id), id);

  const c = await http('admin', 'POST', '/api/v1/campaigns', { name: 'Win-back', sample: 'still-interested' });
  assert.equal(c.status, 201);
  assert.equal(c.data.editor, 'builder');
  assert.match(c.data.subject, /are you still interested/);
  assert.match(c.data.body_html, /href="\{\{ unsubscribe_url \}\}"/, 'easy way out links to unsubscribe');
  const promo = await http('admin', 'POST', '/api/v1/campaigns', { name: 'Promo', sample: 'promotion' });
  const ready = await http('admin', 'GET', `/api/v1/campaigns/${promo.data.id}`);
  assert.ok(ready.data.problems.some((p) => /button has no link/.test(p)), 'web-address buttons in samples must be given a link before sending');
  assert.equal((await http('admin', 'POST', '/api/v1/campaigns', { name: 'x', sample: 'nope' })).status, 422);
  assert.equal((await http('admin', 'GET', '/api/v1/campaigns/samples/nope')).status, 404);

  await http('admin', 'POST', '/api/v1/contacts', { email: 'attr-ann@ok.example', firstName: 'Ann', listIds: [listId], consent: { method: 'web_form' }, attribs: { city: 'Durban' } });
  const facets = await http('admin', 'GET', '/api/v1/contacts/facets');
  assert.ok(facets.data.attributes.includes('city'), 'imported columns are offered as personalisation chips');
});

t('platform-managed links: buttons go to Axiom Mail pages (stay subscribed, preferences, unsubscribe) with no URL to type', async () => {
  const l2 = await http('admin', 'POST', '/api/v1/lists', { name: 'Events', optin: 'single' });
  assert.equal(l2.status, 201, JSON.stringify(l2));
  const add = await http('admin', 'POST', '/api/v1/contacts', { email: 'pref-pat@ok.example', firstName: 'Pat', listIds: [listId, l2.data.id], consent: { method: 'web_form' } });
  assert.equal(add.status, 201, JSON.stringify(add));
  const add2 = await http('admin', 'POST', '/api/v1/contacts', { email: 'all-al@ok.example', firstName: 'Al', listIds: [l2.data.id], consent: { method: 'web_form' } });
  assert.equal(add2.status, 201);

  const c = await http('admin', 'POST', '/api/v1/campaigns', { name: 'Still interested?', sample: 'still-interested' });
  assert.equal(c.data.body_json.blocks.find((b) => b.type === 'button').props.link, 'stay', 'sample button uses the built-in page');
  const design = c.data.body_json;
  design.blocks.push({ id: 'pb', type: 'button', props: { label: 'Manage preferences', link: 'preferences' } });
  const r = await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, {
    name: 'Still interested?', subject: 'Still interested?', preheader: '', from_name: 'Acme', from_email: 'news@acme.example', reply_to: '',
    editor: 'builder', body_json: design, body_text: '', track_opens: false, track_clicks: true, list_ids: [l2.data.id],
  });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual((await http('admin', 'GET', `/api/v1/campaigns/${c.data.id}`)).data.problems, [], 'no URL needed for platform links');

  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${c.data.id}/send`)).status, 200);
  await drain();
  const [m] = sinkTo('pref-pat@ok.example');
  const link = (re) => { const x = m.parsed.html.match(re); assert.ok(x, `missing ${re}`); return x[0].replace('https://mail.acme.example', ''); };
  const stay = link(/https:\/\/mail\.acme\.example\/s\/stay\/[0-9a-f-]{36}/);
  const prefs = link(/https:\/\/mail\.acme\.example\/p\/[0-9a-f-]{36}/);
  link(/https:\/\/mail\.acme\.example\/u\/[0-9a-f-]{36}/);

  // Stay subscribed: GET only shows a page (scanner-safe); POST records it.
  let res = await fetch(base + stay);
  assert.match(await res.text(), /Yes, keep me subscribed/);
  assert.equal((await pool.query(`SELECT 1 FROM portal.recipient_events WHERE event_type = 'stayed_subscribed'`)).rowCount, 0);
  res = await fetch(base + stay, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.match(await res.text(), /Thank you/);

  // Preferences: keep one list, drop the other (no global suppression).
  res = await fetch(base + prefs);
  const page1 = await res.text();
  assert.match(page1, /Events/);
  res = await fetch(base + prefs, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `action=save&keep=${listId}` });
  assert.match(await res.text(), /preferences have been saved/);
  const pat = await contact('pref-pat@ok.example');
  const subs = (await http('admin', 'GET', `/api/v1/contacts/${pat.id}`)).data.subscriptions;
  assert.equal(subs.find((s) => s.list_id === l2.data.id || s.id === l2.data.id)?.status, 'unsubscribed');
  assert.equal(subs.find((s) => s.list_id === listId || s.id === listId)?.status, 'subscribed');
  assert.notEqual(pat.status, 'unsubscribed', 'still subscribed to the other list');
  // A forged form cannot re-subscribe anyone.
  await fetch(base + prefs, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `action=save&keep=${listId}&keep=${l2.data.id}` });
  const subs2 = (await http('admin', 'GET', `/api/v1/contacts/${pat.id}`)).data.subscriptions;
  assert.equal(subs2.find((s) => s.list_id === l2.data.id || s.id === l2.data.id)?.status, 'unsubscribed');

  // "Unsubscribe from everything" suppresses.
  const [m2] = sinkTo('all-al@ok.example');
  const prefs2 = m2.parsed.html.match(/https:\/\/mail\.acme\.example(\/p\/[0-9a-f-]{36})/)[1];
  await fetch(base + prefs2, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'action=all' });
  assert.equal((await contact('all-al@ok.example')).status, 'unsubscribed');

  const report = await http('admin', 'GET', `/api/v1/reports/campaigns/${c.data.id}`);
  const rc = report.data.campaign || report.data;
  assert.equal(rc.stayed, 1);
  assert.equal(rc.preference_changes, 2);
  assert.ok(rc.unsubscribes >= 2);

  const usage = await http('admin', 'GET', '/api/v1/reports/usage?days=7');
  assert.equal(usage.status, 200);
  assert.ok(usage.data.totals.today >= 2);
  assert.ok(usage.data.daily.length === 7);
  assert.equal(usage.data.actions.stayed_subscribed, 1);
  assert.ok(usage.data.byCampaign.some((x) => x.id === c.data.id));
});

t('permission request: introduction sample asks for consent; "Yes" records evidence once; suppressed never re-consented', async () => {
  const l = await http('admin', 'POST', '/api/v1/lists', { name: 'Prospects', optin: 'single' });
  for (const [email, name] of [['pr-yes@ok.example', 'Yasmin'], ['pr-quiet@ok.example', 'Quinn'], ['pr-out@ok.example', 'Otto']]) {
    const a = await http('admin', 'POST', '/api/v1/contacts', { email, firstName: name, listIds: [l.data.id], consent: { method: 'other', evidence: 'Business card, Expo 2026' } });
    assert.equal(a.status, 201, JSON.stringify(a));
  }
  const c = await http('admin', 'POST', '/api/v1/campaigns', { name: 'Intro to prospects', sample: 'permission-request' });
  assert.equal(c.status, 201, JSON.stringify(c));
  const btn = c.data.body_json.blocks.find((b) => b.type === 'button');
  assert.equal(btn.props.link, 'consent', 'sample button goes to the permission page');
  assert.match(c.data.body_html, /href="\{\{ consent_url \}\}"/);
  const r = await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, {
    name: 'Intro to prospects', subject: 'May we keep in touch?', preheader: '', from_name: 'Acme', from_email: 'news@acme.example', reply_to: '',
    editor: 'builder', body_json: c.data.body_json, body_text: '', track_opens: false, track_clicks: true, list_ids: [l.data.id],
  });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual((await http('admin', 'GET', `/api/v1/campaigns/${c.data.id}`)).data.problems, []);

  // Without a mail server nothing can leave: the test send is refused and readiness says why (no false "Test sent").
  const realConfig = transport.config;
  transport.config = { ...realConfig, smtp: null };
  try {
    const noSmtp = await http('admin', 'POST', `/api/v1/campaigns/${c.data.id}/test`, { emails: ['tester@ok.example'] });
    assert.equal(noSmtp.status, 400);
    assert.match(noSmtp.error.message, /Set up your mail server/);
    assert.ok((await http('admin', 'GET', `/api/v1/campaigns/${c.data.id}`)).data.problems.some((p) => /Set up your mail server/.test(p)));
  } finally { transport.config = realConfig; }

  // A test email's link opens an explanation page and records nothing.
  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${c.data.id}/test`, { emails: ['tester@ok.example'] })).status, 202);
  await drain();
  const testLink = sinkTo('tester@ok.example')[0].parsed.html.match(/https:\/\/mail\.acme\.example(\/s\/consent\/[0-9a-f-]{36})/)[1];
  let res = await fetch(base + testLink, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.match(await res.text(), /This is a test email/);

  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${c.data.id}/send`)).status, 200);
  await drain();
  const linkFor = (email) => sinkTo(email)[0].parsed.html.match(/https:\/\/mail\.acme\.example(\/s\/consent\/[0-9a-f-]{36})/)[1];
  const yes = linkFor('pr-yes@ok.example');
  assert.match(sinkTo('pr-yes@ok.example')[0].parsed.html, /\/u\/[0-9a-f-]{36}/, '"No thanks" goes to the unsubscribe page');

  // GET only asks (link scanners); nothing recorded yet.
  res = await fetch(base + yes);
  const ask = await res.text();
  assert.match(ask, /Yes, you may contact me/);
  assert.match(ask, /No thanks, don't contact me again|No thanks, don&#39;t contact me again/);
  const yesC = await contact('pr-yes@ok.example');
  const countGranted = async (id) => (await pool.query(
    `SELECT 1 FROM portal.consent_records WHERE contact_id = $1 AND method = 'permission_email' AND action = 'granted'`, [id])).rowCount;
  assert.equal(await countGranted(yesC.id), 0);

  // POST records consent with evidence, once.
  res = await fetch(base + yes, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.match(await res.text(), /may now email you/);
  await fetch(base + yes, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.equal(await countGranted(yesC.id), 1, 'clicking twice records one consent');
  const rec = (await pool.query(`SELECT purpose, source, evidence, campaign_id, obtained_at FROM portal.consent_records
                                  WHERE contact_id = $1 AND method = 'permission_email'`, [yesC.id])).rows[0];
  assert.equal(rec.campaign_id, c.data.id);
  assert.equal(rec.source, 'permission-email');
  assert.match(rec.purpose, /Marketing emails from/);
  assert.match(rec.evidence, /Intro to prospects/);
  assert.ok(rec.obtained_at);
  const detail = (await http('admin', 'GET', `/api/v1/contacts/${yesC.id}`)).data;
  assert.equal((detail.contact || detail).consent?.method ?? (await contact('pr-yes@ok.example')).consent?.method, 'permission_email');

  // An unsubscribed (suppressed) address is never turned back into consent by a link.
  const out = await contact('pr-out@ok.example');
  const unsub = linkFor('pr-out@ok.example').replace('/s/consent/', '/u/');
  await fetch(base + unsub, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
  res = await fetch(base + linkFor('pr-out@ok.example'), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: '' });
  assert.match(await res.text(), /currently unsubscribed/);
  assert.equal(await countGranted(out.id), 0);

  // Report and usage count it; a segment finds exactly the people who said yes.
  const rc = (await http('admin', 'GET', `/api/v1/reports/campaigns/${c.data.id}`)).data;
  assert.equal((rc.campaign || rc).consented, 1);
  assert.equal((await http('admin', 'GET', '/api/v1/reports/usage?days=7')).data.actions.consent_given, 1);
  const pv = await http('admin', 'POST', '/api/v1/segments/preview', { rules: { match: 'all', conditions: [
    { field: 'consent', op: 'is', value: 'permission_email' }, { field: 'status', op: 'is', value: 'eligible' }] } });
  assert.equal(pv.status, 200, JSON.stringify(pv));
  assert.deepEqual(pv.data.sample.map((x) => x.email), ['pr-yes@ok.example']);

  // POPIA s69: ask only once. A second permission request skips everyone the first one reached.
  assert.equal((await http('admin', 'POST', '/api/v1/contacts', { email: 'pr-new@ok.example', firstName: 'Nia', listIds: [l.data.id],
    consent: { method: 'other', evidence: 'Business card, Expo 2026' } })).status, 201);
  const c2 = await http('admin', 'POST', '/api/v1/campaigns', { name: 'Intro again', sample: 'permission-request' });
  assert.equal((await http('admin', 'PUT', `/api/v1/campaigns/${c2.data.id}`, {
    name: 'Intro again', subject: 'May we keep in touch?', preheader: '', from_name: 'Acme', from_email: 'news@acme.example', reply_to: '',
    editor: 'builder', body_json: c2.data.body_json, body_text: '', track_opens: false, track_clicks: true, list_ids: [l.data.id],
  })).status, 200);
  const g2 = (await http('admin', 'GET', `/api/v1/campaigns/${c2.data.id}`)).data;
  assert.equal(g2.permission_request, true);
  assert.equal(g2.already_asked, 2, 'pr-yes and pr-quiet were asked (pr-out is suppressed anyway)');
  assert.equal(g2.eligible, 1);
  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${c2.data.id}/send`)).status, 200);
  await drain();
  assert.deepEqual(sink.messages.flatMap((m) => m.envelope.rcptTo.map((x) => x.address)).sort(), ['pr-new@ok.example']);

  // Once everyone has been asked, readiness says so instead of offering to send.
  const c3 = await http('admin', 'POST', '/api/v1/campaigns', { name: 'Intro third time', sample: 'permission-request' });
  await http('admin', 'PUT', `/api/v1/campaigns/${c3.data.id}`, {
    name: 'Intro third time', subject: 'May we keep in touch?', preheader: '', from_name: 'Acme', from_email: 'news@acme.example', reply_to: '',
    editor: 'builder', body_json: c3.data.body_json, body_text: '', track_opens: false, track_clicks: true, list_ids: [l.data.id],
  });
  const g3 = (await http('admin', 'GET', `/api/v1/campaigns/${c3.data.id}`)).data;
  assert.equal(g3.eligible, 0);
  assert.ok(g3.problems.some((x) => /already been asked for permission/.test(x)), JSON.stringify(g3.problems));
});

t('upgrade from templates: started campaigns keep their template; the default template becomes the email design; old drafts become builder documents', async () => {
  const { upgradeToEmailDesign } = require('../src/services/mail/emailDesign');
  const tpl = (await pool.query(`INSERT INTO portal.templates (name, html, editor, body_json, is_default) VALUES ('Old brand',
    '<html><body style="background:#123123">OLD {{ content }} <a href="{{ unsubscribe_url }}">Unsubscribe</a></body></html>', 'builder',
    $1, FALSE) RETURNING id`, [{ version: 1, settings: { page_bg: '#123123', font: 'verdana' }, blocks: [
    { id: 'l', type: 'image', props: { src: 'https://cdn.acme.example/old-logo.png', align: 'center' } }, { id: 'c', type: 'content' },
    { id: 'f', type: 'footer', props: { text: 'Old footer', prefs: false } }] }])).rows[0].id;
  await pool.query('UPDATE portal.templates SET is_default = FALSE');
  await pool.query('UPDATE portal.templates SET is_default = TRUE WHERE id = $1', [tpl]);
  const sent = (await pool.query(`INSERT INTO portal.campaigns (name, subject, status, started_at, template_id, editor, body_html)
    VALUES ('Sent long ago', 'Old', 'sent', NOW() - INTERVAL '30 days', $1, 'visual', '<p>Old content</p>') RETURNING id`, [tpl])).rows[0].id;
  const legacy = (await pool.query(`INSERT INTO portal.campaigns (name, subject, status, editor, body_html)
    VALUES ('Old HTML draft', 'Draft', 'draft', 'html', '<p>Hand-written <b>HTML</b></p>') RETURNING id`)).rows[0].id;
  await pool.query(`DELETE FROM portal.settings WHERE key IN ('email_font', 'email_logo_url', 'email_header_align', 'email_footer_text', 'email_show_preferences')`);
  await pool.query(`DELETE FROM portal.sync_state WHERE key = 'email_design_upgrade'`);
  await pool.query(`UPDATE portal.campaigns SET layout_html = NULL WHERE id = $1`, [sent]);
  settings.invalidate();

  await upgradeToEmailDesign(pool, settings, null);
  const c = (await pool.query('SELECT layout_html FROM portal.campaigns WHERE id = $1', [sent])).rows[0];
  assert.match(c.layout_html, /OLD \{\{ content \}\}/, 'sent campaign keeps its template');
  const view = await http('admin', 'GET', `/api/v1/campaigns/${sent}/preview`, undefined, { raw: true });
  assert.match(await view.text(), /OLD <p>Old content<\/p>/);
  const s = await settings.all();
  assert.equal(s.email_font, 'verdana');
  assert.equal(s.email_logo_url, 'https://cdn.acme.example/old-logo.png');
  assert.equal(s.email_header_align, 'center');
  assert.equal(s.email_footer_text, 'Old footer');
  assert.equal(s.email_show_preferences, false);
  assert.equal(s.email_background, '#f4f6f9', 'a value already set is not overwritten');
  const d = (await http('admin', 'GET', `/api/v1/campaigns/${legacy}`)).data;
  assert.equal(d.editor, 'builder');
  assert.equal(d.body_json.blocks[0].type, 'html');
  assert.match(d.body_json.blocks[0].props.html, /Hand-written <b>HTML<\/b>/);

  // Runs once.
  await pool.query(`UPDATE portal.campaigns SET layout_html = 'changed' WHERE id = $1`, [sent]);
  await upgradeToEmailDesign(pool, settings, null);
  assert.equal((await pool.query('SELECT layout_html FROM portal.campaigns WHERE id = $1', [sent])).rows[0].layout_html, 'changed');
  await http('admin', 'PUT', '/api/v1/settings', { email_logo_url: '', email_header_align: 'left', email_show_preferences: true, email_font: 'arial' });
});

t('report details: every number opens exactly the recipients or events behind it', async () => {
  const l = await http('admin', 'POST', '/api/v1/lists', { name: 'Drill-down', optin: 'single' });
  const people = ['dd-ann@ok.example', 'dd-ben@ok.example', 'dd-cat@ok.example', 'dd-dan@ok.example'];
  for (const email of people) await http('admin', 'POST', '/api/v1/contacts', { email, firstName: email.slice(3, 6), listIds: [l.data.id], consent: { method: 'web_form' } });
  const id = await newCampaign('Drill-down campaign', [l.data.id]);
  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${id}/send`)).status, 200);
  await drain();
  const tok = async (email) => (await pool.query(`SELECT id, uuid FROM portal.messages WHERE campaign_id = $1 AND email = $2`, [id, email])).rows[0];
  const ann = await tok('dd-ann@ok.example');
  const ben = await tok('dd-ben@ok.example');
  const cat = await tok('dd-cat@ok.example');
  const { rows: links } = await pool.query('SELECT id FROM portal.links WHERE campaign_id = $1', [id]);
  await fetch(`${base}/t/o/${ann.uuid}.gif`);
  await fetch(`${base}/t/o/${ben.uuid}.gif`);
  await fetch(`${base}/t/c/${ben.uuid}/${links[0].id}`, { redirect: 'manual' });
  await webhook({ email: 'dd-cat@ok.example', type: 'hard', reason: '550 5.1.1 user unknown', message_id: cat.uuid, id: 'dd-1' });
  await fetch(`${base}/u/${ann.uuid}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  await new Promise((r) => setTimeout(r, 200));

  const report = (await http('admin', 'GET', `/api/v1/reports/campaigns/${id}`)).data.campaign;
  const detail = async (q) => {
    const r = await http('viewer', 'GET', `/api/v1/reports/details?kind=recipients&campaign=${id}&${q}`);
    assert.equal(r.status, 200, JSON.stringify(r));
    return r;
  };
  const emails = (r) => r.data.map((x) => x.email).sort();
  // Each tile's number equals the rows it opens.
  for (const [outcome, n] of [['all', report.targeted], ['sent', report.sent], ['opened', report.unique_opens], ['clicked', report.unique_clicks],
    ['hard', report.hard_bounces], ['bounced', report.delivery_failures], ['unsubscribed', report.unsubscribes]]) {
    assert.equal((await detail(`outcome=${outcome}`)).meta.total, n, outcome);
  }
  assert.deepEqual(emails(await detail('outcome=opened')), ['dd-ann@ok.example', 'dd-ben@ok.example']);
  assert.deepEqual(emails(await detail(`outcome=clicked&link=${links[0].id}`)), ['dd-ben@ok.example']);
  assert.deepEqual(emails(await detail('outcome=hard')), ['dd-cat@ok.example']);
  assert.deepEqual(emails(await detail('outcome=unsubscribed')), ['dd-ann@ok.example']);
  assert.deepEqual(emails(await detail('outcome=not_opened')), ['dd-cat@ok.example', 'dd-dan@ok.example']);
  const row = (await detail('outcome=clicked')).data[0];
  assert.equal(row.clicks, 1);
  assert.equal(row.opens, 1);
  assert.ok(row.contact_id, 'rows link to the contact');
  const page = await detail('outcome=all&per_page=2&page=2');
  assert.equal(page.data.length, 2);
  assert.equal(page.meta.total, 4);
  assert.deepEqual(emails(await detail('outcome=all&q=dd-dan')), ['dd-dan@ok.example']);

  // Bounces, recipient actions and messages
  const b = await http('viewer', 'GET', `/api/v1/reports/details?kind=bounces&campaign=${id}&classification=hard&domain=ok.example`);
  assert.deepEqual(b.data.map((x) => x.email), ['dd-cat@ok.example']);
  assert.equal(b.data[0].code, '5.1.1');
  const ev = await http('viewer', 'GET', `/api/v1/reports/details?kind=events&type=unsubscribed&campaign=${id}`);
  assert.deepEqual(ev.data.map((x) => x.email), ['dd-ann@ok.example']);
  const ms = await http('viewer', 'GET', `/api/v1/reports/details?kind=messages&campaign=${id}&state=sent&days=1`);
  assert.equal(ms.meta.total, 4);
  assert.equal((await http('viewer', 'GET', `/api/v1/reports/details?kind=messages&campaign=${id}&state=sent&since=${encodeURIComponent(new Date(Date.now() + 60000).toISOString())}`)).meta.total, 0);

  // Detailed report: delivered, click-to-open, results by domain, response timing, comparison baseline
  const full = (await http('viewer', 'GET', `/api/v1/reports/campaigns/${id}`)).data;
  assert.equal(full.campaign.delivered, 3, '4 sent minus 1 hard bounce');
  assert.equal(full.campaign.rates.delivered, 75);
  assert.equal(full.campaign.rates.ctor, 50, '1 clicker of 2 openers');
  assert.equal((await detail('outcome=delivered')).meta.total, full.campaign.delivered);
  const dom = full.domains.find((d) => d.domain === 'ok.example');
  assert.deepEqual([dom.sent, dom.bounced, dom.opened, dom.clicked], [4, 1, 2, 1]);
  assert.equal(dom.rates.open, 50);
  assert.equal((await detail('outcome=opened&domain=ok.example')).meta.total, dom.opened, 'domain numbers open their recipients');
  assert.equal((await detail('outcome=bounced&domain=ok.example')).meta.total, dom.bounced);
  assert.equal((await detail('outcome=opened&domain=other.example')).meta.total, 0);
  const firsts = (kind, rows) => rows.filter((x) => x.kind === kind).reduce((n, x) => n + x.n, 0);
  assert.equal(firsts('open', full.timing), full.campaign.unique_opens);
  assert.equal(firsts('click', full.timing), full.campaign.unique_clicks);
  assert.equal(firsts('open', full.firsts), full.campaign.unique_opens);
  assert.ok(full.timing.every((x) => x.bucket === '1h'), 'all opened within the hour');
  assert.ok(full.benchmark && full.benchmark.campaigns >= 1 && full.benchmark.campaigns <= 10, 'earlier campaigns form the baseline');
  assert.ok(full.benchmark.sent > 0 && full.benchmark.rates.open !== undefined);
  assert.ok(full.summary.some((l) => /2 people opened it \(50\.0%\) and 1 clicked/.test(l)), JSON.stringify(full.summary));
  assert.deepEqual(full.health.map(([level]) => level), ['bad', 'good'], '25% bounce is bad; no complaints is good');
  assert.equal(full.bounceCodes[0].code, '5.1.1');

  // PDF report: totals only, any role that can read reports
  const pdf = await http('viewer', 'GET', `/api/v1/reports/campaigns/${id}/report.pdf`, undefined, { raw: true });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /attachment; filename="campaign-report-drill-down-campaign-\d{4}-\d{2}-\d{2}\.pdf"/);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  assert.ok(bytes.length > 5000, `PDF has content (${bytes.length} bytes)`);
  assert.ok((bytes.toString('latin1').match(/\/Type \/Page\b/g) || []).length >= 1, 'at least one page');
  assert.ok(!bytes.toString('latin1').includes('dd-cat@ok.example'), 'no email addresses in the PDF');
  assert.equal((await http('viewer', 'GET', '/api/v1/reports/campaigns/999999/report.pdf', undefined, { raw: true })).status, 404);
  assert.equal((await http('viewer', 'GET', '/api/v1/reports/campaigns/abc/report.pdf', undefined, { raw: true })).status, 422);

  // Campaign performance across campaigns
  const perf = await http('viewer', 'GET', '/api/v1/reports/performance?days=0');
  assert.equal(perf.status, 200);
  const mine = perf.data.campaigns.find((x) => x.id === id);
  assert.equal(mine.delivered, 3);
  assert.equal(perf.data.totals.campaigns, perf.data.campaigns.length);
  assert.equal(perf.data.totals.sent, perf.data.campaigns.reduce((n, x) => n + x.sent, 0));
  assert.ok(perf.data.campaigns.every((x) => x.sent > 0), 'only campaigns that sent');
  const times = perf.data.campaigns.map((x) => new Date(x.started_at).getTime());
  assert.deepEqual(times, [...times].sort((x, y) => x - y), 'oldest first');
  assert.equal((await http('viewer', 'GET', '/api/v1/reports/performance?days=-1')).status, 422);
  assert.ok(perf.data.summary[0].startsWith('In total you sent'), perf.data.summary[0]);
  assert.ok(Array.isArray(perf.data.health) && perf.data.health.length === 2);
  const big = await http('viewer', 'GET', '/api/v1/reports/performance?days=0&min_sent=4');
  assert.ok(big.data.campaigns.every((x) => x.sent >= 4), 'small sends left out');
  assert.equal(big.meta.hidden, perf.data.campaigns.length - big.data.campaigns.length);
  assert.equal(big.data.totals.sent, big.data.campaigns.reduce((n, x) => n + x.sent, 0), 'totals match what is shown');
  const none = await http('viewer', 'GET', '/api/v1/reports/performance?days=0&min_sent=999999');
  assert.equal(none.data.campaigns.length, perf.data.campaigns.length, 'filter ignored when nothing reaches it');

  // Validation, permissions and CSV
  assert.equal((await http('viewer', 'GET', '/api/v1/reports/details?kind=recipients')).status, 422, 'campaign required');
  assert.equal((await http('viewer', 'GET', '/api/v1/reports/details?kind=nope')).status, 422);
  assert.equal((await http('viewer', 'GET', `/api/v1/reports/details?kind=recipients&campaign=${id}&outcome=drop%20table`)).status, 422);
  assert.equal((await http('viewer', 'GET', '/api/v1/reports/details?kind=bounces&domain=x%27%3B--')).status, 422);
  assert.equal((await http('viewer', 'GET', `/api/v1/reports/details?kind=recipients&campaign=${id}&format=csv`, undefined, { raw: true })).status, 403, 'viewers cannot export');
  const csv = await http('admin', 'GET', `/api/v1/reports/details?kind=recipients&campaign=${id}&outcome=opened&format=csv`, undefined, { raw: true });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const text = await csv.text();
  assert.match(text, /Email,Name,Delivery/);
  assert.equal(text.trim().split(/\r\n/).length, 3, 'header + 2 opened');
});

t('image library: uploads are compressed and stored in PostgreSQL, served publicly, protected while in use', async () => {
  const sharp = require('sharp');
  const big = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#3a7bd5' } }).png().toBuffer();
  const form = new FormData();
  form.append('files', new Blob([big], { type: 'image/png' }), 'Summer banner.png');
  form.append('files', new Blob([Buffer.from('not an image')], { type: 'image/png' }), 'broken.png');
  const up = await http('admin', 'POST', '/api/v1/images', form);
  assert.equal(up.status, 201, JSON.stringify(up));
  const [ok, bad] = up.data;
  assert.equal(ok.ok, true);
  assert.equal(ok.image.mime, 'image/jpeg', 'opaque PNG photo stored as JPEG');
  assert.equal(ok.image.width, 1200);
  assert.ok(ok.image.bytes < ok.image.original_bytes);
  assert.equal(ok.image.name, 'Summer banner');
  assert.equal(bad.ok, false);

  const res = await fetch(base + ok.image.path);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.match(res.headers.get('cache-control'), /immutable/);
  const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
  assert.equal(meta.width, 1200);
  assert.equal(meta.exif, undefined, 'metadata stripped');

  const again = new FormData();
  again.append('files', new Blob([big], { type: 'image/png' }), 'copy.png');
  assert.equal((await http('admin', 'POST', '/api/v1/images', again)).data[0].existed, true, 'identical image stored once');
  assert.equal((await fetch(`${base}/img/00000000-0000-0000-0000-000000000000.jpg`)).status, 404);

  // In use by a campaign → cannot be deleted.
  const c = await http('admin', 'POST', '/api/v1/campaigns', { name: 'With image' });
  const doc = c.data.body_json;
  doc.blocks.unshift({ id: 'img1', type: 'image', props: { src: `https://mail.acme.example${ok.image.path}`, alt: 'Banner' } });
  await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, { name: 'With image', subject: 's', from_email: 'news@acme.example', editor: 'builder', body_json: doc, list_ids: [] });
  const delUsed = await http('admin', 'DELETE', `/api/v1/images/${ok.image.id}`);
  assert.equal(delUsed.status, 409);
  const list = await http('admin', 'GET', '/api/v1/images');
  assert.ok(list.meta.storage.count >= 1);
});

t('UTM tagging: Google Analytics tags added to web links (frozen at send), per-campaign off switch', async () => {
  await http('admin', 'PUT', '/api/v1/settings', { utm_enabled: true, utm_source: 'axiom-mail', utm_medium: 'email', utm_domains: '' });
  await addContact('utm-uma@ok.example');
  const mk = async (name, utm) => {
    const c = await http('admin', 'POST', '/api/v1/campaigns', { name });
    const doc = c.data.body_json;
    doc.blocks.find((b) => b.type === 'button').props.url = 'https://shop.acme.example/sale?x=1';
    const r = await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, { name, subject: name, from_email: 'news@acme.example', editor: 'builder',
      body_json: doc, list_ids: [listId], track_clicks: true, track_opens: false, ...utm });
    assert.equal(r.status, 200, JSON.stringify(r));
    return c.data.id;
  };
  const tagged = await mk('Spring Sale 2026', { utm_enabled: true, utm_campaign: '' });
  const plain = await mk('No tags please', { utm_enabled: false });
  for (const id of [tagged, plain]) {
    sink.messages.length = 0;
    assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${id}/send`)).status, 200);
    await drain();
    const [m] = sinkTo('utm-uma@ok.example');
    const click = m.parsed.html.match(/https:\/\/mail\.acme\.example(\/t\/c\/[^"]+)/)[1];
    const res = await fetch(base + click, { redirect: 'manual' });
    const loc = res.headers.get('location');
    if (id === tagged) {
      assert.equal(loc, 'https://shop.acme.example/sale?x=1&utm_source=axiom-mail&utm_medium=email&utm_campaign=spring-sale-2026');
      assert.deepEqual((await pool.query('SELECT utm_params FROM portal.campaigns WHERE id = $1', [id])).rows[0].utm_params.campaign, 'spring-sale-2026');
    } else {
      assert.equal(loc, 'https://shop.acme.example/sale?x=1', 'campaign switched UTM off');
    }
    assert.doesNotMatch(m.parsed.html, /\/u\/[0-9a-f-]{36}\?utm_/, 'Axiom Mail pages never tagged');
  }
});

t('saved segments: rules with bound parameters, contact filter, campaign narrowing, delete protection', async () => {
  await http('admin', 'POST', '/api/v1/contacts', { email: 'seg-dee@ok.example', firstName: 'Dee', listIds: [listId], consent: { method: 'web_form' }, attribs: { city: 'Umhlanga' } });
  await http('admin', 'POST', '/api/v1/contacts', { email: 'seg-cal@ok.example', firstName: 'Cal', listIds: [listId], consent: { method: 'web_form' }, attribs: { city: 'Cape Town' } });
  const rules = { match: 'all', conditions: [{ field: 'attribute', key: 'city', op: 'is', value: 'umhlanga' }, { field: 'status', op: 'is', value: 'eligible' },
    { field: 'created_at', op: 'within_days', value: 30 }, { field: 'last_open_at', op: 'not_within_days', value: 90 }] };
  const pv = await http('admin', 'POST', '/api/v1/segments/preview', { rules });
  assert.equal(pv.status, 200, JSON.stringify(pv));
  assert.equal(pv.data.counts.total, 1);
  assert.equal(pv.data.sample[0].email, 'seg-dee@ok.example');

  // Validation and injection safety
  assert.equal((await http('admin', 'POST', '/api/v1/segments/preview', { rules: { conditions: [{ field: 'status', op: 'drop table', value: 'x' }] } })).status, 422);
  assert.equal((await http('admin', 'POST', '/api/v1/segments/preview', { rules: { conditions: [{ field: 'email', op: 'is', value: 'x' }] } })).status, 422);
  const inj = await http('admin', 'POST', '/api/v1/segments/preview', { rules: { conditions: [{ field: 'source', op: 'is', value: "x'); DROP TABLE portal.contacts; --" }] } });
  assert.equal(inj.data.counts.total, 0);
  assert.ok((await pool.query('SELECT COUNT(*)::int AS n FROM portal.contacts')).rows[0].n > 0, 'tables intact');

  const seg = await http('admin', 'POST', '/api/v1/segments', { name: 'Durban', rules });
  assert.equal(seg.status, 201);
  assert.equal((await http('admin', 'POST', '/api/v1/segments', { name: 'durban', rules })).status, 409, 'names are unique');
  const filtered = await http('admin', 'GET', `/api/v1/contacts?segment_id=${seg.data.id}`);
  assert.deepEqual(filtered.data.map((x) => x.email), ['seg-dee@ok.example']);

  const c = await http('admin', 'POST', '/api/v1/campaigns', { name: 'Durban only' });
  const doc = c.data.body_json;
  doc.blocks.find((b) => b.type === 'button').props.url = 'https://acme.example';
  const put = await http('admin', 'PUT', `/api/v1/campaigns/${c.data.id}`, { name: 'Durban only', subject: 'Hi Durban', from_email: 'news@acme.example',
    editor: 'builder', body_json: doc, list_ids: [listId], segment_id: seg.data.id });
  assert.equal(put.status, 200, JSON.stringify(put));
  const g = await http('admin', 'GET', `/api/v1/campaigns/${c.data.id}`);
  assert.equal(g.data.eligible, 1, 'segment narrows the list audience');
  assert.equal((await http('admin', 'DELETE', `/api/v1/segments/${seg.data.id}`)).status, 409, 'in use by a draft');
  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${c.data.id}/send`)).data.recipients, 1);
  await drain();
  assert.deepEqual(sink.messages.map((m) => m.envelope.rcptTo[0].address), ['seg-dee@ok.example']);
  assert.equal((await pool.query('SELECT segment_name FROM portal.campaigns WHERE id = $1', [c.data.id])).rows[0].segment_name, 'Durban');
});

t('sign-up forms: consent evidence, double opt-in, bot protection, suppression never bypassed', async () => {
  const crypto = require('node:crypto');
  const dbl = await http('admin', 'POST', '/api/v1/lists', { name: 'Form double', optin: 'double' });
  const f = await http('admin', 'POST', '/api/v1/forms', { name: 'Website footer', list_ids: [listId, dbl.data.id],
    settings: { fields: { first_name: 'required' }, consent_text: 'Yes, email me news and specials. I can unsubscribe any time.' } });
  assert.equal(f.status, 201, JSON.stringify(f));
  const url = `/f/${f.data.token}`;
  const page = await fetch(base + url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors \*/);
  assert.equal(page.headers.get('x-frame-options'), null, 'embeddable');
  const html = await page.text();
  assert.match(html, /name="_t" value="[^"]+"/);
  // A token rendered 5 seconds ago (signed with the app secret), as a person would submit.
  const t = (Date.now() - 5000).toString(36);
  const token = `${t}.${crypto.createHmac('sha256', 'form:test-secret-test-secret-test-secret').update(`${f.data.id}.${t}`).digest('base64url')}`;
  const submit = (fields) => fetch(base + url, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _t: token, consent: 'yes', ...fields }).toString() });

  // Bots: no token / too fast / honeypot → "thank you" but nothing stored.
  let r = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=bot1@ok.example&first_name=B&consent=yes' });
  assert.match(await r.text(), /Thank you/);
  r = await submit({ email: 'bot2@ok.example', first_name: 'B', website: 'http://spam.example' });
  assert.match(await r.text(), /Thank you/);
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM portal.contacts WHERE email LIKE 'bot%'`)).rows[0].n, 0);

  // Validation
  r = await submit({ email: 'form-fay@ok.example' });
  assert.equal(r.status, 400);
  assert.match(await r.text(), /First name is required/);
  r = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _t: token, email: 'form-fay@ok.example', first_name: 'Fay' }).toString() });
  assert.match(await r.text(), /tick the box/);

  // A real sign-up
  r = await submit({ email: 'Form-Fay@OK.example', first_name: 'Fay' });
  assert.match(await r.text(), /Thank you/);
  const fay = await contact('form-fay@ok.example');
  assert.ok(fay, 'contact created');
  const detail = (await http('admin', 'GET', `/api/v1/contacts/${fay.id}`)).data;
  assert.equal(detail.contact?.first_name ?? detail.first_name, 'Fay');
  const subs = Object.fromEntries(detail.subscriptions.map((s) => [s.id, s.status]));
  assert.equal(subs[listId], 'subscribed');
  assert.equal(subs[dbl.data.id], 'unconfirmed', 'double opt-in list waits for confirmation');
  const consent = await pool.query(`SELECT method, evidence FROM portal.consent_records WHERE contact_id = $1 AND source LIKE 'Form:%'`, [fay.id]);
  assert.equal(consent.rows[0].method, 'web_form');
  assert.match(consent.rows[0].evidence, /Website footer.*IP.*Statement accepted: "Yes, email me news/);
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM portal.messages WHERE kind = 'optin' AND contact_id = $1`, [fay.id])).rows[0].n, 1);

  // Suppressed address: same reply, never re-subscribed.
  await addContact('form-sam@ok.example');
  const sam = await contact('form-sam@ok.example');
  assert.equal((await http('admin', 'POST', '/api/v1/contacts/actions', { action: 'unsubscribe', ids: [sam.id], note: 'asked' })).status, 200);
  r = await submit({ email: 'form-sam@ok.example', first_name: 'Sam' });
  assert.match(await r.text(), /Thank you/);
  assert.equal((await contact('form-sam@ok.example')).status, 'unsubscribed');

  const subsApi = await http('admin', 'GET', `/api/v1/forms/${f.data.id}/submissions`);
  assert.equal(subsApi.meta.totals.rejected, 2);
  assert.equal(subsApi.meta.totals.confirmation_sent, 1);
  assert.equal(subsApi.meta.totals.suppressed, 1);

  // Closed forms
  await http('admin', 'PUT', `/api/v1/forms/${f.data.id}`, { name: 'Website footer', status: 'disabled', list_ids: [listId], settings: {} });
  const closedRes = await fetch(`${base}${url}?embed=1`);
  assert.equal(closedRes.status, 404);
  // Embedded copies on customers' websites must show the "closed" message, not a browser "refused to connect" box.
  assert.match(closedRes.headers.get('content-security-policy'), /frame-ancestors \*/);
  assert.equal(closedRes.headers.get('x-frame-options'), null);
  assert.match(await closedRes.text(), /This sign-up form is closed/);

  // The audit log names what an entry was about.
  const formAudit = (await pool.query(`SELECT actor_id, target_type FROM audit_log WHERE action LIKE 'form.%' ORDER BY id LIMIT 1`)).rows[0];
  assert.ok(formAudit?.actor_id, 'changes to forms are in the framework audit log, with who made them');
});

t('exports and campaign report download as CSV', async () => {
  const text = await (await http('admin', 'GET', '/api/v1/exports/contacts.csv?status=suppressed', undefined, { raw: true })).text();
  assert.ok(text.includes('hard-dan@ok.example'));
  assert.ok(!text.includes('dee@ok.example'));
  const consent = await (await http('admin', 'GET', '/api/v1/exports/consent.csv', undefined, { raw: true })).text();
  assert.ok(consent.includes('withdrawn'));
  const camp = await (await http('admin', 'GET', '/api/v1/reports/campaigns.csv', undefined, { raw: true })).text();
  assert.ok(camp.includes('November news'));
});

t('inbox: replies are classified, threaded to the campaign and contact, read safely, answered and acted on', async () => {
  const MailComposer = require('nodemailer/lib/mail-composer');
  const { handleMessage } = require('../src/engine/mailbox');
  const raw = (opts) => new MailComposer({ date: new Date(), ...opts }).compile().build();
  const handle = (buf) => handleMessage({ pool, settings, logger: { warn() {}, error() {} } }, buf, { kind: 'replies', ref: 'test' });

  // This test covers the manual path; automatic processing has its own test below.
  assert.equal((await http('admin', 'PUT', '/api/v1/settings', { inbox_auto_unsubscribe: false })).status, 200);
  const l = await http('admin', 'POST', '/api/v1/lists', { name: 'Inbox list', optin: 'single' });
  for (const [email, name] of [['ib-amy@ok.example', 'Amy'], ['ib-bob@ok.example', 'Bob']]) {
    await http('admin', 'POST', '/api/v1/contacts', { email, firstName: name, listIds: [l.data.id], consent: { method: 'web_form' } });
  }
  const campId = await newCampaign('Inbox campaign', [l.data.id]);
  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${campId}/send`)).status, 200);
  await drain();
  const sentToAmy = sinkTo('ib-amy@ok.example')[0];
  const amyMsg = (await pool.query(`SELECT uuid FROM portal.messages WHERE campaign_id = $1 AND email = 'ib-amy@ok.example'`, [campId])).rows[0];
  assert.equal(sentToAmy.parsed.messageId, `<${amyMsg.uuid}@acme.example>`, 'campaign emails carry our own Message-ID');

  // 1. A reply, threaded by In-Reply-To; the HTML is sanitised; the attachment is kept.
  const amyReply = await raw({
    from: 'Amy Adams <ib-amy@ok.example>', to: 'news@acme.example', subject: 'Re: Inbox campaign', inReplyTo: sentToAmy.parsed.messageId,
    references: sentToAmy.parsed.messageId,
    text: 'Thanks! What are your prices for 50 units?\n\nOn Tue, Acme wrote:\n> Hello Amy, unsubscribe here',
    html: '<p>Thanks! What are your prices?</p><script>alert(1)</script><img src="https://tracker.example/p.gif"><img src="cid:sketch@amy" alt="Sketch">',
    attachments: [{ filename: 'order.pdf', content: Buffer.from('%PDF-1.4 test') },
      { filename: 'sketch.png', contentType: 'image/png', cid: 'sketch@amy', content: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') }],
  });
  assert.equal(await handle(amyReply), 'reply');
  assert.equal(await handle(amyReply), 'reply', 'the same email again is recognised');
  const { rows: amyConvs } = await pool.query(`SELECT * FROM portal.conversations WHERE email = 'ib-amy@ok.example'`);
  assert.equal(amyConvs.length, 1);
  const amyConv = amyConvs[0];
  assert.equal(amyConv.campaign_id, campId);
  assert.ok(amyConv.contact_id);
  assert.equal(amyConv.category, 'reply', 'quoted "unsubscribe" text does not count');
  assert.equal(amyConv.status, 'open');
  assert.equal(amyConv.message_count, 1, 'stored once');
  const stored = (await pool.query(`SELECT * FROM portal.inbox_messages WHERE conversation_id = $1`, [amyConv.id])).rows[0];
  assert.equal(stored.matched_by, 'header');
  assert.doesNotMatch(stored.html_body, /<script/);

  // 2. Out-of-office: kept, closed, never counted as needing a reply.
  await handle(await raw({ from: 'ib-bob@ok.example', to: 'news@acme.example', subject: 'Out of office: Inbox campaign',
    headers: { 'Auto-Submitted': 'auto-replied' }, text: 'I am away until Monday.' }));
  let bob = (await pool.query(`SELECT * FROM portal.conversations WHERE email = 'ib-bob@ok.example'`)).rows[0];
  assert.equal(bob.category, 'auto_reply');
  assert.equal(bob.status, 'closed');
  // 3. Then a real "remove me" without any headers: matched by sender, joins Bob's conversation and stands out.
  await handle(await raw({ from: 'ib-bob@ok.example', to: 'news@acme.example', subject: 'Re: Inbox campaign', text: 'Please remove me from your list.' }));
  bob = (await pool.query(`SELECT * FROM portal.conversations WHERE email = 'ib-bob@ok.example'`)).rows[0];
  assert.equal(bob.category, 'unsubscribe_request');
  assert.equal(bob.status, 'open');
  assert.equal(bob.campaign_id, campId, 'linked to the campaign Bob was sent');
  // 4. A stranger; 5. a delivery report (still a bounce, not a conversation).
  await handle(await raw({ from: 'stranger@else.example', to: 'news@acme.example', subject: 'Partnership', text: 'Hi, can we talk?' }));
  assert.equal((await pool.query(`SELECT contact_id FROM portal.conversations WHERE email = 'stranger@else.example'`)).rows[0].contact_id, null);
  const dsn = Buffer.from(`From: MAILER-DAEMON@mx.example\r\nTo: bounces@acme.example\r\nSubject: Undelivered\r\nContent-Type: multipart/report; report-type=delivery-status; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nFailed\r\n--b\r\nContent-Type: message/delivery-status\r\n\r\nFinal-Recipient: rfc822; nobody-ib@ok.example\r\nAction: failed\r\nStatus: 5.1.1\r\n--b--\r\n`);
  assert.equal(await handle(dsn), 'bounce');

  // Reading: list, counts, the thread, the sandboxed original, the attachment.
  const list = await http('viewer', 'GET', '/api/v1/inbox?view=open');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.map((c) => c.email).filter((e) => e.startsWith('ib-') || e.startsWith('stranger')).sort(),
    ['ib-amy@ok.example', 'ib-bob@ok.example', 'stranger@else.example']);
  assert.match(list.data.find((c) => c.email === 'ib-amy@ok.example').snippet, /What are your prices/);
  const counts = (await http('viewer', 'GET', '/api/v1/inbox/counts')).data;
  assert.ok(counts.unsubscribe >= 1 && counts.open >= 3);
  assert.equal((await http('viewer', 'GET', '/api/v1/inbox?view=auto')).data.some((c) => c.email === 'ib-bob@ok.example'), false, 'Bob is no longer just an auto-reply');
  const thread = await http('viewer', 'GET', `/api/v1/inbox/${amyConv.id}`);
  assert.equal(thread.data.campaign, 'Inbox campaign');
  const orderPdf = thread.data.messages[0].attachments.find((a) => a.filename === 'order.pdf');
  assert.ok(orderPdf);
  assert.equal(orderPdf.inline, false);
  assert.equal(thread.data.messages[0].attachments.find((a) => a.filename === 'sketch.png').inline, true);
  assert.equal((await pool.query('SELECT unread FROM portal.conversations WHERE id = $1', [amyConv.id])).rows[0].unread, false, 'opened = read');
  const h = await http('viewer', 'GET', `/api/v1/inbox/messages/${thread.data.messages[0].id}/html`, undefined, { raw: true });
  assert.match(h.headers.get('content-security-policy'), /sandbox.*img-src data:/, 'remote images blocked by default');
  const original = await h.text();
  assert.doesNotMatch(original, /<script/);
  assert.match(original, /<img src="data:image\/png;base64,iVBORw0KGgo[^"]+" alt="Sketch"/, 'an image embedded in the email (cid:) is shown in place');
  assert.doesNotMatch(original, /tracker\.example/, 'remote images are not even attempted');
  const att = await http('viewer', 'GET', `/api/v1/inbox/attachments/${orderPdf.id}`, undefined, { raw: true });
  assert.match(att.headers.get('content-disposition'), /^attachment; filename="order.pdf"/);
  assert.equal(att.headers.get('content-type'), 'application/octet-stream');

  // Answering: viewers cannot; a manager/admin reply is threaded, and the next answer joins the conversation.
  assert.equal((await http('viewer', 'POST', `/api/v1/inbox/${amyConv.id}/reply`, { body: 'x' })).status, 403);
  assert.equal((await http('admin', 'POST', `/api/v1/inbox/${amyConv.id}/reply`, { body: '' })).status, 422);
  sink.messages.length = 0;
  const rep = await http('admin', 'POST', `/api/v1/inbox/${amyConv.id}/reply`, { body: 'Hi Amy, 50 units are R4 500.\n\nKind regards\nThandi' });
  assert.equal(rep.status, 201, JSON.stringify(rep));
  const out = sinkTo('ib-amy@ok.example')[0];
  assert.ok(out, 'reply delivered');
  assert.equal(out.parsed.subject, 'Re: Inbox campaign');
  assert.equal(out.parsed.inReplyTo, stored.rfc_message_id);
  assert.match(out.parsed.text, /R4 500[\s\S]*> Thanks! What are your prices/);
  assert.match(out.parsed.messageId, /^<reply\.[0-9a-f-]{36}@acme\.example>$/);
  await handle(await raw({ from: 'ib-amy@ok.example', to: 'news@acme.example', subject: 'Re: Inbox campaign', inReplyTo: out.parsed.messageId, text: 'Great, please send an invoice.' }));
  const amyAfter = (await http('admin', 'GET', `/api/v1/inbox/${amyConv.id}`)).data;
  assert.deepEqual(amyAfter.messages.map((m) => m.direction), ['in', 'out', 'in'], 'one conversation');

  // Notes, assignment, closing
  assert.equal((await http('admin', 'POST', `/api/v1/inbox/${amyConv.id}/notes`, { body: 'Quote sent; follow up Friday.' })).status, 201);
  const me = (await http('admin', 'GET', '/api/v1/session')).data.user;
  const asg = await http('admin', 'PATCH', `/api/v1/inbox/${amyConv.id}`, { assigned_to: me.id });
  assert.equal(asg.status, 200, JSON.stringify(asg));
  assert.ok((await http('admin', 'GET', '/api/v1/inbox?view=mine')).data.some((c) => c.id === amyConv.id));
  const cls = await http('admin', 'PATCH', `/api/v1/inbox/${amyConv.id}`, { status: 'closed' });
  assert.equal(cls.status, 200, JSON.stringify(cls));
  assert.equal((await http('admin', 'GET', '/api/v1/inbox?view=open')).data.some((c) => c.id === amyConv.id), false);
  assert.equal((await http('admin', 'PATCH', `/api/v1/inbox/${amyConv.id}`, { assigned_to: 999999 })).status, 409);

  // "Remove me" → one click unsubscribes the contact, notes it and closes the conversation.
  const unsub = await http('admin', 'POST', `/api/v1/inbox/${bob.id}/unsubscribe`);
  assert.equal(unsub.status, 200, JSON.stringify(unsub));
  assert.equal(unsub.data.status, 'closed');
  assert.equal((await contact('ib-bob@ok.example')).status, 'unsubscribed');
  assert.ok((await http('admin', 'GET', `/api/v1/inbox/${bob.id}`)).data.messages.some((m) => m.direction === 'note' && /Unsubscribed/.test(m.text_body)));

  // Reports and POPIA
  assert.equal((await http('admin', 'GET', `/api/v1/reports/campaigns/${campId}`)).data.campaign.replies, 2);
  const amyId = amyConv.contact_id;
  const exported = await http('admin', 'GET', `/api/v1/contacts/${amyId}/export`, undefined, { raw: true });
  assert.match(await exported.text(), /please send an invoice/);
  const er = await http('admin', 'POST', `/api/v1/contacts/${amyId}/erase`, { confirm: 'ERASE' });
  assert.equal(er.status, 200, JSON.stringify(er));
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM portal.conversations WHERE email = 'ib-amy@ok.example'`)).rows[0].n, 0, 'erasure removes the conversation');
});

t('inbox: clear unsubscribe requests are processed automatically, answers carry attachments, old conversations expire', async () => {
  const MailComposer = require('nodemailer/lib/mail-composer');
  const { handleMessage } = require('../src/engine/mailbox');
  const { isUnsubscribeRequest, purgeOldConversations } = require('../src/engine/inbox');
  const raw = (opts) => new MailComposer({ date: new Date(), ...opts }).compile().build();
  const handle = (buf) => handleMessage({ pool, settings, logger: { warn() {}, error() {} } }, buf, { kind: 'replies', ref: 'test' });
  assert.equal((await http('admin', 'PUT', '/api/v1/settings', { inbox_auto_unsubscribe: true })).status, 200);

  // The classifier: negations and quoted text are not requests.
  assert.equal(isUnsubscribeRequest('Please unsubscribe me.'), true);
  assert.equal(isUnsubscribeRequest('Stop emailing me'), true);
  assert.equal(isUnsubscribeRequest("Please don't unsubscribe me, I love these!"), false);
  assert.equal(isUnsubscribeRequest('I didn’t mean to opt out. Can you add me back?'), false);
  assert.equal(isUnsubscribeRequest('Thanks!\n\nOn Tue, Acme wrote:\n> unsubscribe here'), false);

  const l = await http('admin', 'POST', '/api/v1/lists', { name: 'Auto inbox list', optin: 'single' });
  for (const [email, name] of [['au-cat@ok.example', 'Cat'], ['au-dan@ok.example', 'Dan'], ['au-eve@ok.example', 'Eve']]) {
    await http('admin', 'POST', '/api/v1/contacts', { email, firstName: name, listIds: [l.data.id], consent: { method: 'web_form' } });
  }
  const campId = await newCampaign('Auto inbox campaign', [l.data.id]);
  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${campId}/send`)).status, 200);
  await drain();
  const sent = (email) => sinkTo(email)[0].parsed.messageId;

  // 1. A short, clear request from the contact's own address: unsubscribed at once, noted, closed, audited.
  await handle(await raw({ from: 'au-cat@ok.example', to: 'news@acme.example', subject: 'Re: Auto inbox campaign', inReplyTo: sent('au-cat@ok.example'),
    text: 'Please unsubscribe me.\n\nOn Tue, Acme wrote:\n> Hello Cat' }));
  const cat = (await pool.query(`SELECT * FROM portal.conversations WHERE email = 'au-cat@ok.example'`)).rows[0];
  assert.equal(cat.category, 'unsubscribe_request');
  assert.equal(cat.status, 'closed', 'handled: nothing left for a person');
  assert.equal((await contact('au-cat@ok.example')).status, 'unsubscribed');
  const catThread = (await http('admin', 'GET', `/api/v1/inbox/${cat.id}`)).data;
  const note = catThread.messages.find((m) => m.direction === 'note');
  assert.equal(note.source, 'automatic');
  assert.match(note.text_body, /^Unsubscribed automatically: au-cat@ok\.example \(all marketing\)/);
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM audit_log WHERE action = 'inbox.auto_unsubscribed' AND target_id = $1`, [String(cat.id)])).rows[0].n, 1);
  const ev = (await pool.query(`SELECT actor_type, details FROM portal.recipient_events WHERE contact_id = $1 AND event_type = 'unsubscribed'`, [cat.contact_id])).rows[0];
  assert.equal(ev.actor_type, 'system');
  assert.equal(ev.details.source, 'reply');
  assert.match(ev.details.note, /processed automatically/);
  // Asking again changes nothing and is noted as already done.
  await handle(await raw({ from: 'au-cat@ok.example', to: 'news@acme.example', subject: 'Re: Auto inbox campaign', text: 'Unsubscribe.' }));
  const catAgain = (await http('admin', 'GET', `/api/v1/inbox/${cat.id}`)).data;
  assert.match(catAgain.messages.filter((m) => m.direction === 'note').pop().text_body, /already unsubscribed/);
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM portal.recipient_events WHERE contact_id = $1 AND event_type = 'unsubscribed'`, [cat.contact_id])).rows[0].n, 1);

  // 2. From another address (a forward, a shared mailbox): flagged for a person, nobody unsubscribed.
  await handle(await raw({ from: 'boss@else.example', to: 'news@acme.example', subject: 'Re: Auto inbox campaign', inReplyTo: sent('au-dan@ok.example'),
    text: 'Remove me please.' }));
  const fwd = (await pool.query(`SELECT * FROM portal.conversations WHERE email = 'boss@else.example'`)).rows[0];
  assert.equal(fwd.category, 'unsubscribe_request');
  assert.equal(fwd.status, 'open');
  assert.equal((await contact('au-dan@ok.example')).status, 'active', 'never unsubscribes someone else');

  // 3. A long email that mentions it in passing: flagged, not actioned.
  await handle(await raw({ from: 'au-eve@ok.example', to: 'news@acme.example', subject: 'Re: Auto inbox campaign', inReplyTo: sent('au-eve@ok.example'),
    text: `${'We are reorganising our team and I would like to tell you about it. '.repeat(12)}Also, remove me from the CC list of the other thread.` }));
  const eve = (await pool.query(`SELECT * FROM portal.conversations WHERE email = 'au-eve@ok.example'`)).rows[0];
  assert.equal(eve.category, 'unsubscribe_request');
  assert.equal(eve.status, 'open');
  assert.equal((await contact('au-eve@ok.example')).status, 'active');

  // 4. Switched off: flagged only.
  assert.equal((await http('admin', 'PUT', '/api/v1/settings', { inbox_auto_unsubscribe: false })).status, 200);
  await handle(await raw({ from: 'au-dan@ok.example', to: 'news@acme.example', subject: 'Re: Auto inbox campaign', inReplyTo: sent('au-dan@ok.example'), text: 'Unsubscribe me' }));
  const dan = (await pool.query(`SELECT * FROM portal.conversations WHERE email = 'au-dan@ok.example'`)).rows[0];
  assert.equal(dan.status, 'open');
  assert.equal((await contact('au-dan@ok.example')).status, 'active');
  assert.equal((await http('admin', 'PUT', '/api/v1/settings', { inbox_auto_unsubscribe: true })).status, 200);

  // Answers with attachments: sent with the email and kept in the conversation.
  const form = (body, files, close = false) => {
    const f = new FormData();
    f.set('body', body);
    f.set('close', String(close));
    for (const [name, content, type] of files) f.append('files', new Blob([content], { type }), name);
    return f;
  };
  sink.messages.length = 0;
  const rep = await http('admin', 'POST', `/api/v1/inbox/${eve.id}/reply`,
    form('Hi Eve, the price list is attached.', [['Price list 2027.pdf', '%PDF-1.4 prices', 'application/pdf'], ['notes.txt', 'hello', 'text/plain']], true));
  assert.equal(rep.status, 201, JSON.stringify(rep));
  const out = sinkTo('au-eve@ok.example')[0];
  assert.deepEqual(out.parsed.attachments.map((a) => a.filename).sort(), ['Price list 2027.pdf', 'notes.txt']);
  assert.equal(out.parsed.attachments.find((a) => a.filename === 'notes.txt').content.toString(), 'hello');
  const eveThread = (await http('admin', 'GET', `/api/v1/inbox/${eve.id}`)).data;
  assert.equal(eveThread.status, 'closed', 'close=true from a form');
  const outMsg = eveThread.messages.find((m) => m.direction === 'out');
  assert.deepEqual(outMsg.attachments.map((a) => a.filename).sort(), ['Price list 2027.pdf', 'notes.txt']);
  const dl = await http('admin', 'GET', `/api/v1/inbox/attachments/${outMsg.attachments.find((a) => a.filename === 'notes.txt').id}`, undefined, { raw: true });
  assert.equal(await dl.text(), 'hello');
  // Only files: allowed. Programs: refused. Too many / too large: refused. Viewers: refused.
  assert.equal((await http('admin', 'POST', `/api/v1/inbox/${eve.id}/reply`, form('', [['a.txt', 'x', 'text/plain']]))).status, 201);
  const exe = await http('admin', 'POST', `/api/v1/inbox/${eve.id}/reply`, form('See attached', [['setup.EXE', 'MZ', 'application/octet-stream']]));
  assert.equal(exe.status, 400);
  assert.match(exe.error.message, /program or script/);
  const many = await http('admin', 'POST', `/api/v1/inbox/${eve.id}/reply`, form('x', Array.from({ length: 11 }, (_, i) => [`f${i}.txt`, 'x', 'text/plain'])));
  assert.equal(many.status, 400);
  const big = await http('admin', 'POST', `/api/v1/inbox/${eve.id}/reply`, form('x', [['big.bin', Buffer.alloc(10 * 1024 * 1024 + 1), 'application/octet-stream']]));
  assert.equal(big.status, 400);
  assert.match(big.error.message, /10 MB/);
  const together = await http('admin', 'POST', `/api/v1/inbox/${eve.id}/reply`,
    form('x', [['a.bin', Buffer.alloc(8 * 1024 * 1024), 'application/octet-stream'], ['b.bin', Buffer.alloc(8 * 1024 * 1024), 'application/octet-stream'],
      ['c.bin', Buffer.alloc(8 * 1024 * 1024), 'application/octet-stream']]));
  assert.equal(together.status, 400);
  assert.match(together.error.message, /20 MB together/);
  assert.equal((await http('viewer', 'POST', `/api/v1/inbox/${eve.id}/reply`, form('x', [['a.txt', 'x', 'text/plain']]))).status, 403);

  // Retention: closed and quiet for longer than the period → deleted; open ones are kept whatever their age.
  assert.equal((await http('admin', 'PUT', '/api/v1/settings', { inbox_retention_months: 121 })).status, 422);
  assert.equal((await http('admin', 'PUT', '/api/v1/settings', { inbox_retention_months: 12 })).status, 200);
  await pool.query(`UPDATE portal.conversations SET last_message_at = NOW() - INTERVAL '13 months', updated_at = NOW() - INTERVAL '13 months'
                     WHERE id = ANY($1::int[])`, [[cat.id, fwd.id]]);
  assert.equal(await purgeOldConversations(pool, 0), 0, '0 = keep forever');
  worker.lastHousekeeping = 0;
  await worker.upkeep();
  const left = (await pool.query('SELECT id FROM portal.conversations WHERE id = ANY($1::int[])', [[cat.id, fwd.id, eve.id]])).rows.map((r) => r.id).sort();
  assert.deepEqual(left, [fwd.id, eve.id].sort(), 'the old closed one is gone; the old open one and the recent one stay');
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM portal.inbox_messages WHERE conversation_id = $1`, [cat.id])).rows[0].n, 0);
  const purgedAudit = (await pool.query(`SELECT details FROM audit_log WHERE action = 'inbox.retention_purged' ORDER BY id DESC LIMIT 1`)).rows[0];
  assert.equal(purgedAudit.details.count, 1);
  assert.equal((await contact('au-cat@ok.example')).status, 'unsubscribed', 'the unsubscribe itself is kept');
  await http('admin', 'PUT', '/api/v1/settings', { inbox_retention_months: 0 });
});

t('A/B test: a share gets subject A or B, the winner goes to everyone else; a user can pick early', async () => {
  const { chooseWinner } = require('../src/engine/abtest');
  assert.deepEqual(chooseWinner({ a: { open_rate: 10 }, b: { open_rate: 12 } }, 'opens'), { winner: 'b', reason: 'higher' });
  assert.deepEqual(chooseWinner({ a: { open_rate: 10 }, b: { open_rate: 10 } }, 'opens'), { winner: 'a', reason: 'tie' });
  assert.deepEqual(chooseWinner({ a: { click_rate: 3, open_rate: 1 }, b: { click_rate: 2, open_rate: 50 } }, 'clicks'), { winner: 'a', reason: 'higher' });

  const l = await http('admin', 'POST', '/api/v1/lists', { name: 'AB list', optin: 'single' });
  for (let i = 0; i < 20; i += 1) {
    await http('admin', 'POST', '/api/v1/contacts', { email: `ab-${i}@ok.example`, firstName: `P${i}`, listIds: [l.data.id], consent: { method: 'web_form' } });
  }
  const campId = await newCampaign('AB campaign', [l.data.id]);
  const orig = (await http('admin', 'GET', `/api/v1/campaigns/${campId}`)).data;
  const put = (extra) => http('admin', 'PUT', `/api/v1/campaigns/${campId}`, {
    name: orig.name, subject: 'Subject A for {{ first_name }}', preheader: '', from_name: '', from_email: '', reply_to: '',
    body_json: orig.body_json, track_opens: true, track_clicks: true, list_ids: [l.data.id], ...extra });
  assert.equal((await put({ ab_enabled: true, ab_test_percent: 15 })).status, 422, 'only the offered test sizes');
  await put({ ab_enabled: true, ab_subject_b: '' });
  assert.equal((await http('admin', 'GET', `/api/v1/campaigns/${campId}`)).data.problems.some((p) => /subject B/.test(p)), true);
  await put({ ab_enabled: true, ab_subject_b: 'Subject B for {{ first_name }}', ab_test_percent: 20, ab_metric: 'opens', ab_wait_hours: 4, track_opens: false });
  assert.ok((await http('admin', 'GET', `/api/v1/campaigns/${campId}`)).data.problems.some((p) => /open tracking is off/.test(p)));
  await put({ ab_enabled: true, ab_subject_b: 'Subject B for {{ first_name }}', ab_test_percent: 20, ab_metric: 'opens', ab_wait_hours: 4 });
  assert.deepEqual((await http('admin', 'GET', `/api/v1/campaigns/${campId}`)).data.problems, []);

  // A test email per subject.
  sink.messages.length = 0;
  const tst = await http('admin', 'POST', `/api/v1/campaigns/${campId}/test`, { emails: ['ab-tester@ok.example'] });
  assert.equal(tst.data.queued, 2);
  await drain();
  assert.deepEqual(sinkTo('ab-tester@ok.example').map((m) => m.parsed.subject.replace(/^\[TEST\]\s*/, '')).sort(), ['Subject A for Thandi', 'Subject B for Thandi']);

  // Start: 2 get A, 2 get B, 16 wait.
  sink.messages.length = 0;
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${campId}/send`)).status, 200);
  const split = (await pool.query(
    `SELECT variant, COUNT(*)::int AS n, BOOL_AND(next_attempt_at = 'infinity') AS held FROM portal.messages WHERE campaign_id = $1 AND kind = 'campaign' GROUP BY variant ORDER BY variant`, [campId])).rows;
  assert.deepEqual(split, [{ variant: 'a', n: 2, held: false }, { variant: 'b', n: 2, held: false }, { variant: null, n: 16, held: true }]);
  await drain();
  assert.equal(sink.messages.length, 4, 'only the test group is sent');
  assert.equal(sink.messages.filter((m) => /^Subject B for P\d+$/.test(m.parsed.subject)).length, 2);
  assert.equal((await http('admin', 'GET', `/api/v1/campaigns/${campId}`)).data.status, 'sending', 'waits for the result');

  // B is opened more; the wait is over: the worker decides and sends B to the rest.
  const { rows: bMsgs } = await pool.query(`SELECT id, uuid FROM portal.messages WHERE campaign_id = $1 AND variant = 'b'`, [campId]);
  await fetch(`${base}/t/o/${bMsgs[0].uuid}.gif`);
  await worker.startDue();
  assert.equal((await pool.query('SELECT ab_winner FROM portal.campaigns WHERE id = $1', [campId])).rows[0].ab_winner, null, 'not before the wait');
  await pool.query(`UPDATE portal.campaigns SET started_at = NOW() - INTERVAL '5 hours' WHERE id = $1`, [campId]);
  await worker.startDue();
  const decided = (await http('admin', 'GET', `/api/v1/campaigns/${campId}`)).data;
  assert.equal(decided.ab_winner, 'b');
  assert.equal(decided.ab_decision.reason, 'higher');
  assert.equal(decided.ab_decision.b.opened, 1);
  sink.messages.length = 0;
  await drain();
  assert.equal(sink.messages.length, 16);
  assert.ok(sink.messages.every((m) => /^Subject B for P\d+$/.test(m.parsed.subject)), 'the rest get the winning subject');
  const rep = (await http('admin', 'GET', `/api/v1/reports/campaigns/${campId}`)).data;
  assert.equal(rep.campaign.status, 'sent');
  assert.deepEqual([rep.ab.a.sent, rep.ab.b.sent, rep.ab.rest.sent], [2, 2, 16]);
  assert.equal(rep.ab.b.open_rate, 50);
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM audit_log WHERE action = 'campaign.ab_decided' AND target_id = $1`, [String(campId)])).rows[0].n, 1);
  const pdf = await http('admin', 'GET', `/api/v1/reports/campaigns/${campId}/report.pdf`, undefined, { raw: true });
  assert.equal(pdf.status, 200);
  const csv = await (await http('admin', 'GET', '/api/v1/reports/campaigns.csv', undefined, { raw: true })).text();
  assert.match(csv.split('\n')[0], /A\/B subject B,A\/B winner/);
  assert.match(csv.split('\n').find((line) => line.startsWith(`${campId},`)), /,B\r?$/, 'the export names the winner');

  // Picking early: viewers cannot; a manager or admin can; only once.
  const camp2 = await newCampaign('AB early', [l.data.id]);
  const b2 = (await http('admin', 'GET', `/api/v1/campaigns/${camp2}`)).data;
  await http('admin', 'PUT', `/api/v1/campaigns/${camp2}`, { name: b2.name, subject: 'A2', preheader: '', from_name: '', from_email: '', reply_to: '',
    body_json: b2.body_json, track_opens: true, track_clicks: true, list_ids: [l.data.id], ab_enabled: true, ab_subject_b: 'B2', ab_test_percent: 100, ab_wait_hours: 24 });
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${camp2}/ab-winner`, { variant: 'a' })).status, 409, 'not before it starts');
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${camp2}/send`)).status, 200);
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM portal.messages WHERE campaign_id = $1 AND variant IS NULL`, [camp2])).rows[0].n, 0, '100 %: everyone is in the test');
  assert.equal((await http('viewer', 'POST', `/api/v1/campaigns/${camp2}/ab-winner`, { variant: 'a' })).status, 403);
  const early = await http('admin', 'POST', `/api/v1/campaigns/${camp2}/ab-winner`, { variant: 'a' });
  assert.equal(early.status, 200, JSON.stringify(early));
  assert.equal(early.data.ab_decision.reason, 'chosen');
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${camp2}/ab-winner`, { variant: 'b' })).status, 409);
  await drain();
  // Duplicating keeps the test set-up, not the result.
  const dup = await http('admin', 'POST', `/api/v1/campaigns/${camp2}/duplicate`);
  const copy = (await http('admin', 'GET', `/api/v1/campaigns/${dup.data.id}`)).data;
  assert.deepEqual([copy.ab_enabled, copy.ab_subject_b, copy.ab_winner], [true, 'B2', null]);
});

t('automations: people who join a list get the series in order; it stops when they leave; edits need a pause', async () => {
  const l = await http('admin', 'POST', '/api/v1/lists', { name: 'Welcome list', optin: 'single' });
  await http('admin', 'POST', '/api/v1/contacts', { email: 'au-before@ok.example', firstName: 'Before', listIds: [l.data.id], consent: { method: 'web_form' } });
  assert.equal((await http('viewer', 'POST', '/api/v1/automations', { name: 'Welcome', list_id: l.data.id })).status, 403);
  const created = await http('admin', 'POST', '/api/v1/automations', { name: 'Welcome series', list_id: l.data.id });
  assert.equal(created.status, 201, JSON.stringify(created));
  const autoId = created.data.id;
  assert.equal(created.data.status, 'draft');
  assert.equal(created.data.steps.length, 1);
  const step1 = created.data.steps[0];
  assert.equal(step1.delay_hours, 0);
  // The emails are edited like campaigns but are not campaigns.
  assert.equal((await http('admin', 'GET', '/api/v1/campaigns?per_page=100')).data.some((c) => c.id === step1.campaign.id), false);
  const editStep = async (campaignId, subject) => {
    const cur = (await http('admin', 'GET', `/api/v1/campaigns/${campaignId}`)).data;
    return http('admin', 'PUT', `/api/v1/campaigns/${campaignId}`, { name: cur.name, subject, preheader: '', from_name: '', from_email: '', reply_to: '',
      body_html: '<p>Hi {{ first_name }}, welcome.</p>', track_opens: true, track_clicks: true, list_ids: [], ab_enabled: true, ab_subject_b: 'ignored' });
  };
  assert.equal((await editStep(step1.campaign.id, 'Welcome, {{ first_name }}')).status, 200);
  const s1 = (await http('admin', 'GET', `/api/v1/campaigns/${step1.campaign.id}`)).data;
  assert.equal(s1.ab_enabled, false, 'automation emails are not A/B tested');
  assert.equal(s1.automation.id, autoId);
  assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${step1.campaign.id}/send`)).status, 409, 'started only through the automation');
  assert.equal((await http('admin', 'DELETE', `/api/v1/campaigns/${step1.campaign.id}`)).status, 409);
  const added = await http('admin', 'POST', `/api/v1/automations/${autoId}/steps`, { delay_hours: 48 });
  assert.equal(added.status, 201);
  const step2 = added.data.steps[1];
  assert.equal(step2.position, 2);
  // Not ready: email 2 has no subject.
  const notReady = await http('admin', 'POST', `/api/v1/automations/${autoId}/activate`);
  assert.equal(notReady.status, 422);
  assert.ok(notReady.error.details.some((d) => /^Email 2: Add a subject line/.test(d.message)), JSON.stringify(notReady.error));
  assert.equal((await editStep(step2.campaign.id, 'Two days in, {{ first_name }}')).status, 200);
  assert.equal((await http('viewer', 'POST', `/api/v1/automations/${autoId}/activate`)).status, 403);
  const act = await http('admin', 'POST', `/api/v1/automations/${autoId}/activate`);
  assert.equal(act.status, 200, JSON.stringify(act));
  assert.equal(act.data.status, 'active');
  assert.ok(act.data.steps.every((st) => st.campaign.status === 'sending'));
  assert.equal((await editStep(step1.campaign.id, 'Changed')).status, 409, 'no edits while active');
  assert.equal((await http('admin', 'DELETE', `/api/v1/lists/${l.data.id}`)).status, 409, 'the list is in use');

  // Joining after activation starts the series; people already on the list do not get it.
  await http('admin', 'POST', '/api/v1/contacts', { email: 'au-new@ok.example', firstName: 'Nia', listIds: [l.data.id], consent: { method: 'web_form' } });
  await http('admin', 'POST', '/api/v1/contacts', { email: 'au-leaver@ok.example', firstName: 'Lee', listIds: [l.data.id], consent: { method: 'web_form' } });
  sink.messages.length = 0;
  await worker.startDue();
  await drain();
  assert.deepEqual(sinkTo('au-new@ok.example').map((m) => m.parsed.subject), ['Welcome, Nia']);
  assert.equal(sinkTo('au-before@ok.example').length, 0);
  assert.match(sinkTo('au-new@ok.example')[0].parsed.html, /\/u\//, 'with an unsubscribe link');
  await worker.startDue();
  await drain();
  assert.equal(sinkTo('au-new@ok.example').length, 1, 'email 2 waits 48 hours');
  assert.equal((await http('admin', 'GET', `/api/v1/campaigns/${step1.campaign.id}`)).data.status, 'sending', 'automation emails never complete');

  // Lee leaves the list; 48 hours later only Nia gets email 2.
  const lee = await contact('au-leaver@ok.example');
  assert.equal((await http('admin', 'POST', '/api/v1/contacts/actions', { action: 'unsubscribe', ids: [lee.id] })).status, 200);
  // Simulate 49 hours passing (emails and the automation's set-up both moved back).
  await pool.query(`UPDATE portal.messages SET sent_at = NOW() - INTERVAL '49 hours' WHERE campaign_id = $1`, [step1.campaign.id]);
  await pool.query(`UPDATE portal.automation_steps SET created_at = NOW() - INTERVAL '3 days' WHERE automation_id = $1`, [autoId]);
  sink.messages.length = 0;
  await worker.startDue();
  await drain();
  assert.deepEqual(sinkTo('au-new@ok.example').map((m) => m.parsed.subject), ['Two days in, Nia']);
  assert.equal(sinkTo('au-leaver@ok.example').length, 0, 'the series stops for someone who unsubscribed');
  // Joining again does not restart it.
  await worker.startDue();
  assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM portal.automation_enrolments WHERE automation_id = $1`, [autoId])).rows[0].n, 2);

  // Results, pause, edit, resume; what has been sent cannot be removed.
  const view = (await http('viewer', 'GET', `/api/v1/automations/${autoId}`)).data;
  assert.equal(view.enrolled, 2);
  assert.deepEqual(view.steps.map((st) => st.campaign.sent), [2, 1]);
  const listed = (await http('viewer', 'GET', '/api/v1/automations')).data.find((a) => a.id === autoId);
  assert.deepEqual([listed.steps, listed.enrolled, listed.sent], [2, 2, 3]);
  assert.equal((await http('admin', 'POST', `/api/v1/automations/${autoId}/pause`)).data.status, 'paused');
  assert.equal((await editStep(step2.campaign.id, 'Day two, {{ first_name }}')).status, 200);
  assert.equal((await http('admin', 'DELETE', `/api/v1/automations/${autoId}/steps/${step1.id}`)).status, 409);
  assert.equal((await http('admin', 'DELETE', `/api/v1/automations/${autoId}`)).status, 409);
  const changeList = await http('admin', 'PUT', `/api/v1/automations/${autoId}`, { name: 'Welcome series', list_id: listId });
  assert.equal(changeList.status, 409);
  const step3 = (await http('admin', 'POST', `/api/v1/automations/${autoId}/steps`, { delay_hours: 24 })).data.steps[2];
  assert.equal((await http('admin', 'PATCH', `/api/v1/automations/${autoId}/steps/${step3.id}`, { delay_hours: 9000 })).status, 422);
  assert.equal((await http('admin', 'PATCH', `/api/v1/automations/${autoId}/steps/${step3.id}`, { delay_hours: 12 })).data.steps[2].delay_hours, 12);
  assert.equal((await http('admin', 'DELETE', `/api/v1/automations/${autoId}/steps/${step3.id}`)).data.steps.length, 2);
  assert.equal((await http('admin', 'POST', `/api/v1/automations/${autoId}/activate`)).data.status, 'active');
  assert.equal((await pool.query('SELECT subject FROM portal.campaigns WHERE id = $1', [step2.campaign.id])).rows[0].subject, 'Day two, {{ first_name }}');

  // A draft automation that never sent can be deleted with its emails.
  const tmp = (await http('admin', 'POST', '/api/v1/automations', { name: 'Temp', list_id: l.data.id })).data;
  assert.equal((await http('admin', 'DELETE', `/api/v1/automations/${tmp.id}`)).status, 200);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM portal.campaigns WHERE automation_id = $1', [tmp.id])).rows[0].n, 0);
  await http('admin', 'POST', `/api/v1/automations/${autoId}/pause`);
});

t('mail server in Settings: the customer manages it; password encrypted and never returned; sending switches over', async () => {
  const own = await startSink({ user: 'cust', pass: 'cust-pass-2026' });
  try {
    let st = (await http('admin', 'GET', '/api/v1/settings')).data;
    assert.equal(st.mail_server.source, 'hosting', 'starts on the operator default (SMTP_* variables)');
    assert.equal((await http('viewer', 'PUT', '/api/v1/settings', { smtp: { host: 'x' } })).status, 403);

    // Check before saving: wrong password, then right one.
    let v = await http('admin', 'POST', '/api/v1/settings/smtp-verify', { host: '127.0.0.1', port: own.port, security: 'none', user: 'cust', password: 'wrong' });
    assert.equal(v.data.ok, false);
    assert.match(v.data.error, /username or password/);
    v = await http('admin', 'POST', '/api/v1/settings/smtp-verify', { host: '127.0.0.1', port: own.port, security: 'none', user: 'cust', password: 'cust-pass-2026' });
    assert.equal(v.data.ok, true, JSON.stringify(v));
    assert.equal((await http('admin', 'PUT', '/api/v1/settings', { smtp: { host: 'bad host!' } })).status, 422);

    const saved = await http('admin', 'PUT', '/api/v1/settings', { smtp: { host: '127.0.0.1', port: own.port, security: 'none', user: 'cust', password: 'cust-pass-2026' } });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    assert.equal(saved.data.mail_server.source, 'settings');
    assert.equal(saved.data.smtp.password_set, true);
    assert.doesNotMatch(JSON.stringify(saved), /cust-pass-2026/, 'the password is never returned');
    const raw = (await pool.query(`SELECT value::text AS v FROM portal.settings WHERE key = 'smtp'`)).rows[0].v;
    assert.doesNotMatch(raw, /cust-pass-2026/, 'encrypted at rest');

    // Test email and campaigns now go through the customer's server.
    own.messages.length = 0;
    sink.messages.length = 0;
    const tst = await http('admin', 'POST', '/api/v1/settings/smtp-test', { to: 'smtp-check@ok.example' });
    assert.equal(tst.data.ok, true, JSON.stringify(tst));
    assert.equal(own.messages.length, 1, 'delivered by the customer server');
    assert.equal(sink.messages.length, 0);
    await addContact('own-smtp@ok.example');
    const camp = await newCampaign('Own server');
    assert.equal((await http('admin', 'POST', `/api/v1/campaigns/${camp}/send`)).status, 200);
    await drain();
    assert.ok(own.messages.some((m) => m.envelope.rcptTo.some((r) => r.address === 'own-smtp@ok.example')), 'campaign sent through the customer server');
    const health = (await http('admin', 'GET', '/api/v1/system/health')).data;
    assert.equal(health.smtp.source, 'settings');
    assert.equal(health.smtp.ok, true);

    // A different server without a new password: the old password is not sent there.
    st = (await http('admin', 'PUT', '/api/v1/settings', { smtp: { host: '127.0.0.2', port: own.port, security: 'none', user: 'cust' } })).data;
    assert.equal(st.smtp.password_set, false);
    // Clearing the server returns to the operator default.
    st = (await http('admin', 'PUT', '/api/v1/settings', { smtp: { host: '' } })).data;
    assert.equal(st.mail_server.source, 'hosting');
  } finally {
    await http('admin', 'PUT', '/api/v1/settings', { smtp: { host: '' } });
    await own.close();
  }
});
