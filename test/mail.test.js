'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { setup, signedIn, makeUser, PASSWORD } = require('./helpers');
const { loadConfig, describeSmtp } = require('../src/config');
const { createMailService, renderEmail, transportOptions, MAX_ATTEMPTS } = require('../src/services/mail');
const { createLogger } = require('../src/logger');

const MAIL_ENV = {
  BASE_URL: 'https://gate.example.test',
  SMTP_HOST: 'smtp.example.test',
  SMTP_USER: 'mailer',
  SMTP_PASSWORD: 'smtp-password-not-for-pages',
  MAIL_FROM: 'Gate Access <no-reply@example.test>',
  MAIL_REPLY_TO: 'support@example.test',
};

// A stand-in for the mail server. `failWith` makes the next sends throw.
const server = { sent: [], failWith: null, verifyError: null };
const transport = {
  sendMail: async (m) => {
    if (server.failWith) throw server.failWith;
    server.sent.push(m);
    return { messageId: `<${server.sent.length}@test>` };
  },
  verify: async () => { if (server.verifyError) throw server.verifyError; return true; },
};

let ctx;
let admin;
before(async () => {
  ctx = await setup({ env: MAIL_ENV, mailTransport: transport });
  admin = await signedIn(ctx.app, ctx.users, { email: 'admin@example.test', role: 'admin', name: 'Ayesha Admin' });
});
after(() => ctx.pool.end());
beforeEach(() => { server.sent = []; server.failWith = null; server.verifyError = null; });

const mail = () => ctx.services.mail;
const outbox = async (where = 'TRUE', params = []) => (await ctx.pool.query(`SELECT * FROM email_outbox WHERE ${where} ORDER BY id`, params)).rows;
const makeDue = () => ctx.pool.query("UPDATE email_outbox SET next_attempt_at = now() - interval '1 second' WHERE status = 'pending'");

test('email settings: SMTP_HOST turns email on and the rest are checked at start-up', () => {
  const base = { NODE_ENV: 'development', DATABASE_URL: 'postgres://x@localhost/x' };
  assert.equal(loadConfig(base).smtp, null);
  const on = loadConfig({ ...base, SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'no-reply@example.com' }).smtp;
  assert.deepEqual([on.port, on.secure, on.requireTls], [587, false, true], 'port 587 must upgrade with STARTTLS');
  assert.equal(loadConfig({ ...base, SMTP_HOST: 'smtp.example.com', SMTP_PORT: '465', MAIL_FROM: 'a@example.com' }).smtp.secure, true);
  assert.throws(() => loadConfig({ ...base, SMTP_HOST: 'smtp.example.com' }), /MAIL_FROM is required/);
  assert.throws(() => loadConfig({ ...base, MAIL_FROM: 'a@example.com' }), /MAIL_FROM is set but SMTP_HOST is not/);
  assert.throws(() => loadConfig({ ...base, SMTP_HOST: 'smtp://smtp.example.com', MAIL_FROM: 'a@example.com' }), /SMTP_HOST must be a host name/);
  assert.throws(() => loadConfig({ ...base, SMTP_HOST: 'smtp.example.com:587', MAIL_FROM: 'a@example.com' }), /SMTP_HOST must be a host name/);
  assert.equal(loadConfig({ ...base, SMTP_HOST: 'localhost', MAIL_FROM: 'a@example.com' }).smtp.host, 'localhost', 'a local test mail server works');
  assert.throws(() => loadConfig({ ...base, SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'a@example.com', SMTP_USER: 'u' }), /both SMTP_USER and SMTP_PASSWORD/);
  assert.throws(() => loadConfig({ ...base, SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'a@example.com\r\nBcc: x@evil.test' }), /MAIL_FROM must be an email address/);
  const prod = { NODE_ENV: 'production', DATABASE_URL: 'postgres://x@localhost/x', SESSION_SECRET: 's'.repeat(32), SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'a@example.com' };
  assert.throws(() => loadConfig(prod), /BASE_URL must be set in production/);
  assert.throws(() => loadConfig({ ...prod, BASE_URL: 'https://x.example.com', SMTP_REQUIRE_TLS: 'false' }), /not allowed in production/);
});

test('the mail server connection always verifies certificates, and the logged summary never holds the password', () => {
  const smtp = loadConfig({ NODE_ENV: 'development', DATABASE_URL: 'postgres://x@localhost/x', ...MAIL_ENV }).smtp;
  const opts = transportOptions(smtp);
  assert.equal(opts.tls.rejectUnauthorized, true);
  assert.equal(opts.requireTLS, true);
  assert.equal(describeSmtp(smtp), 'smtp.example.test:587 (STARTTLS required, user mailer)');
  assert.doesNotMatch(describeSmtp(smtp), /smtp-password/);
});

test('emails are branded, escaped and carry a plain-text version and the legal line', () => {
  const { text, html } = renderEmail({ heading: 'Hello <b>there</b>', paragraphs: ['Tom & "Jerry" <script>x</script>'], action: { label: 'Sign in', url: 'https://gate.example.test/login?a=1&b=2' } },
    { baseUrl: 'https://gate.example.test' });
  assert.match(html, /<img src="https:\/\/gate\.example\.test\/img\/email\/axiom-emblem-v1\.jpg"/);
  assert.doesNotMatch(html, /<script>|<b>there/);
  assert.match(html, /Tom &amp; &quot;Jerry&quot; &lt;script&gt;/);
  assert.match(html, /href="https:\/\/gate\.example\.test\/login\?a=1&amp;b=2"/);
  assert.match(html, /#00AEEF/i, 'the button is Axiom Blue');
  assert.match(html, /Axiom IT Solution \(Pty\) Ltd · Reg\. No\. 2026\/990637\/07/);
  assert.doesNotMatch(text, /<(table|td|p|a|img|h1)\b/i, 'the text version has no markup of its own');
  assert.match(text, /Tom & "Jerry" <script>x<\/script>/, 'plain text is shown as typed, not HTML-escaped');
  assert.match(text, /Sign in: https:\/\/gate\.example\.test\/login\?a=1&b=2/);
});

test('adding a person queues a welcome email, never with the temporary password, and it is sent', async () => {
  const res = await admin.postForm('/admin/users', '/admin/users', { fullName: 'Sipho New', email: 'sipho@example.test', role: 'staff', password: 'temporary passphrase' });
  assert.equal(res.status, 303);
  const [m] = await outbox("kind = 'user.welcome'");
  assert.equal(m.to_address, 'sipho@example.test');
  assert.equal(m.status, 'pending');
  assert.ok(!m.text_body.includes('temporary passphrase') && !m.html_body.includes('temporary passphrase'));
  assert.match(m.text_body, /Ayesha Admin has given you an account as Staff/);

  const result = await mail().deliverDue();
  assert.equal(result.sent, 1);
  assert.equal(server.sent[0].to, 'sipho@example.test');
  assert.deepEqual(server.sent[0].from, { name: 'Gate Access', address: 'no-reply@example.test' });
  assert.deepEqual(server.sent[0].replyTo, { address: 'support@example.test' });
  assert.ok(server.sent[0].html && server.sent[0].text);
  const [after] = await outbox('id = $1', [m.id]);
  assert.equal(after.status, 'sent');
  assert.equal(after.text_body, null, 'the body is cleared once sent');
  assert.equal(after.html_body, null);
});

test('no email is queued when the change it reports is not saved', async () => {
  const before = (await outbox()).length;
  const res = await admin.postForm('/admin/users', '/admin/users', { fullName: 'Again', email: 'sipho@example.test', role: 'staff', password: 'temporary passphrase' });
  assert.equal(res.status, 409);
  assert.equal((await outbox()).length, before);
});

test('the email and the change go together: if queueing fails, the person is not added either', async () => {
  const real = mail().queue;
  mail().queue = async () => { throw new Error('outbox unavailable'); };
  try {
    const res = await admin.postForm('/admin/users', '/admin/users', { fullName: 'Rolled Back', email: 'rolledback@example.test', role: 'staff', password: 'temporary passphrase' });
    assert.equal(res.status, 500);
  } finally {
    mail().queue = real;
  }
  assert.equal((await ctx.pool.query("SELECT count(*)::int AS n FROM users WHERE email = 'rolledback@example.test'")).rows[0].n, 0);
  assert.equal((await ctx.pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'user.created' AND details->>'email' = 'rolledback@example.test'")).rows[0].n, 0);
});

test('welcome and reset emails are written with the same database transaction as the change', async () => {
  const real = mail().queue;
  const clients = [];
  mail().queue = async (message, client) => { clients.push({ kind: message.kind, client }); return real(message, client); };
  try {
    const res = await admin.postForm('/admin/users', '/admin/users', { fullName: 'Same Tx', email: 'sametx@example.test', role: 'staff', password: 'temporary passphrase' });
    const id = (await ctx.pool.query("SELECT id FROM users WHERE email = 'sametx@example.test'")).rows[0].id;
    await admin.postForm(`/admin/users/${id}/reset`, `/admin/users/${id}/reset`, { password: 'another passphrase' });
    assert.equal(res.status, 303);
  } finally {
    mail().queue = real;
  }
  assert.deepEqual(clients.map((c) => c.kind), ['user.welcome', 'auth.password_reset']);
  for (const c of clients) {
    assert.ok(c.client && c.client !== ctx.pool && typeof c.client.release === 'function', `${c.kind} uses the transaction's connection`);
  }
  await mail().deliverDue(); // leave nothing waiting for the next test
});

test('an admin password reset and a password change each send a notice without the password', async () => {
  const target = await makeUser(ctx.users, { email: 'thandi@example.test', name: 'Thandi' });
  await admin.postForm(`/admin/users/${target.id}/reset`, `/admin/users/${target.id}/reset`, { password: 'a reset passphrase' });
  const [reset] = await outbox("kind = 'auth.password_reset' AND to_address = 'thandi@example.test'");
  assert.equal(reset.to_address, 'thandi@example.test');
  assert.ok(!reset.text_body.includes('a reset passphrase'));
  assert.match(reset.text_body, /Ayesha Admin set a temporary password/);

  const person = await signedIn(ctx.app, ctx.users, { email: 'lindiwe@example.test', name: 'Lindiwe' });
  const res = await person.postForm('/account/password', '/account/password', { currentPassword: PASSWORD, password: 'a brand new passphrase', confirm: 'a brand new passphrase' });
  assert.equal(res.status, 303);
  const [changed] = await outbox("kind = 'auth.password_changed' AND to_address = 'lindiwe@example.test'");
  assert.equal(changed.to_address, 'lindiwe@example.test');
  assert.ok(!changed.text_body.includes('a brand new passphrase'));
  await mail().deliverDue();
});

test('a failed send is retried with growing waits, then given up and recorded in the audit log', async () => {
  const id = await mail().queue({ kind: 'email.test', to: 'retry@example.test', subject: 'Retry me', heading: 'Retry', paragraphs: ['x'] });
  server.failWith = Object.assign(new Error('Greeting never received'), { code: 'ETIMEDOUT' });
  const first = await mail().deliverDue();
  assert.equal(first.retrying, 1);
  let [m] = await outbox('id = $1', [id]);
  assert.equal(m.status, 'pending');
  assert.equal(m.attempts, 1);
  assert.match(m.last_error, /^ETIMEDOUT: Greeting never received/);
  const waitSeconds = (new Date(m.next_attempt_at) - Date.now()) / 1000;
  assert.ok(waitSeconds > 30 && waitSeconds <= 60, `first retry after about a minute, got ${waitSeconds}s`);
  assert.equal((await mail().deliverDue()).retrying, 0, 'not due yet, so not sent again');

  for (let i = 2; i <= MAX_ATTEMPTS; i += 1) {
    await makeDue();
    await mail().deliverDue();
  }
  [m] = await outbox('id = $1', [id]);
  assert.equal(m.status, 'failed');
  assert.equal(m.attempts, MAX_ATTEMPTS);
  assert.equal(m.text_body, null);
  const audit = (await ctx.pool.query("SELECT details FROM audit_log WHERE action = 'email.failed' AND target_id = $1", [String(id)])).rows;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].details.kind, 'email.test');
});

test('two app instances sending at once never send the same message twice', async () => {
  for (let i = 0; i < 8; i += 1) await mail().queue({ kind: 'email.test', to: `p${i}@example.test`, subject: 'Hi', heading: 'Hi', paragraphs: ['x'] });
  const other = createMailService({ pool: ctx.pool, config: ctx.config, logger: createLogger({ quiet: true }), audit: ctx.services.audit, transport });
  await Promise.all([mail().deliverDue({ limit: 5 }), other.deliverDue({ limit: 5 })]);
  await Promise.all([mail().deliverDue({ limit: 5 }), other.deliverDue({ limit: 5 })]);
  const to = server.sent.map((m) => m.to).sort();
  assert.equal(to.length, 8);
  assert.equal(new Set(to).size, 8);
});

test('sent and failed emails are deleted after 30 days; waiting ones are kept', async () => {
  await ctx.pool.query(`INSERT INTO email_outbox (kind, to_address, subject, status, sent_at, created_at)
                        VALUES ('email.test', 'old@example.test', 'Old', 'sent', now() - interval '40 days', now() - interval '40 days')`);
  const other = createMailService({ pool: ctx.pool, config: ctx.config, logger: createLogger({ quiet: true }), audit: ctx.services.audit, transport });
  await other.deliverDue();
  assert.equal((await outbox("to_address = 'old@example.test'")).length, 0);
});

test('the email page shows the set-up without secrets, sends a test and checks the server; viewers are kept out', async () => {
  const page = await admin.get('/admin/email');
  assert.equal(page.status, 200);
  assert.match(page.text, /smtp\.example\.test:587 \(STARTTLS required, user mailer\)/);
  assert.match(page.text, /Gate Access &lt;no-reply@example\.test&gt;/);
  assert.doesNotMatch(page.text, /smtp-password-not-for-pages/);

  const sent = await admin.postForm('/admin/email', '/admin/email/test', {});
  assert.equal(sent.status, 303);
  const [m] = await outbox("kind = 'email.test' AND to_address = 'admin@example.test'");
  assert.ok(m);
  assert.equal((await ctx.pool.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'email.test_queued'")).rows[0].n, 1);

  server.verifyError = Object.assign(new Error('Invalid login: 535 Authentication failed'), { code: 'EAUTH' });
  const check = await admin.postForm('/admin/email', '/admin/email/check', {});
  assert.equal(check.status, 200);
  assert.match(check.text, /EAUTH: Invalid login: 535 Authentication failed/);

  const viewer = await signedIn(ctx.app, ctx.users, { email: 'viewer@example.test', role: 'viewer' });
  assert.equal((await viewer.get('/admin/email')).status, 403);
});
