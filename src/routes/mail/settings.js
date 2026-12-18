'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { z } = require('zod');
const { parse, badRequest } = require('../../services/mail/errors');
const { requirePermission } = require('../../services/mail/permissions');
const { audit } = require('../../services/mail/records');
const { isValidEmail } = require('../../services/mail/email');
const { testMailbox } = require('../../engine/mailbox');
const { SETTINGS_SCHEMA } = require('../../services/mail/settings');
const { renderMessage } = require('../../engine/render');

const SAMPLE = { first_name: 'Thandi', last_name: 'Nkosi', email: 'thandi@example.co.za', company: 'Example (Pty) Ltd', attribs: {} };
const PREVIEW_DOC = {
  version: 1,
  blocks: [
    { id: 'p1', type: 'heading', props: { text: 'Hello {{ first_name | "there" }}', level: 1 } },
    { id: 'p2', type: 'text', props: { html: '<p>This is how every email looks: your header, the campaign in the white card, and the footer with your address and the unsubscribe link. <a href="https://example.co.za">Links</a> use your brand colour.</p>' } },
    { id: 'p3', type: 'button', props: { label: 'Buttons use your brand colour', url: 'https://example.co.za' } },
  ],
};

function settingsRoutes({ pool, settings, transport, config, worker }) {
  const r = express.Router();
  r.use(requirePermission('settings:manage'));

  r.get('/', async (_req, res) => {
    res.json({ success: true, data: { ...(await settings.forUi()), mail_server: await transport.describe() } });
  });

  r.put('/', async (req, res) => {
    // Plain (unencrypted) mail server connections are only for local test servers.
    if (config.isProd && req.body?.smtp?.security === 'none') throw badRequest('Your mail server must use TLS or STARTTLS.');
    const changed = await settings.update(req.body || {}, req.user.id);
    await audit(pool, req, 'settings.updated', { details: { changed } });
    // Clear (or raise) the dashboard's configuration alerts now, not at the next worker pass a minute later.
    await worker?.checkConfig?.().catch(() => {});
    res.json({ success: true, data: { ...(await settings.forUi()), mail_server: await transport.describe() } });
  });

  /**
   * Sample email with the email design, for the Settings preview. Unsaved values
   * come in the query string and are validated like a save (nothing is stored).
   * Served sandboxed: no scripts, no same-origin access.
   */
  r.get('/email-preview', async (req, res) => {
    const draft = {};
    for (const [k, v] of Object.entries(req.query)) {
      if (!k.startsWith('email_') || typeof v !== 'string' || !SETTINGS_SCHEMA.shape[k]) continue;
      const value = k === 'email_show_preferences' ? v === 'true' : v;
      const ok = SETTINGS_SCHEMA.shape[k].safeParse(value);
      if (ok.success) draft[k] = ok.data;
    }
    const s = { ...(await settings.all()), ...draft };
    const msg = renderMessage({
      campaign: { status: 'draft', editor: 'builder', body_json: PREVIEW_DOC, subject: 'Preview', preheader: '', track_opens: false, track_clicks: false, utm_enabled: false },
      contact: SAMPLE, token: '00000000-0000-0000-0000-000000000000', settings: s,
      publicUrl: (await settings.publicUrl()) || 'https://example.invalid', isTest: true,
    });
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline'; font-src https: data:");
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(msg.html);
  });

  /** Connects to the mail server in the form (unsaved values; blank password = the saved one) and signs in. */
  r.post('/smtp-verify', async (req, res) => {
    const body = parse(z.object({
      host: z.string().trim().min(1, 'Enter the server name').max(255),
      port: z.coerce.number().int().min(1).max(65535),
      security: z.enum(['auto', 'tls', 'starttls', 'none']),
      user: z.string().trim().max(255).default(''),
      password: z.string().max(500).optional(),
    }), req.body || {});
    if (config.isProd && body.security === 'none') throw badRequest('Your mail server must use TLS or STARTTLS.');
    try {
      await transport.test(body);
      await audit(pool, req, 'settings.smtp_verified', { details: { ok: true, host: body.host } });
      res.json({ success: true, data: { ok: true } });
    } catch (err) {
      await audit(pool, req, 'settings.smtp_verified', { details: { ok: false, host: body.host } });
      const msg = err.code === 'EAUTH' ? 'The server rejected the username or password (some providers need an SMTP-specific password).'
        : String(err.response || err.message).slice(0, 300);
      res.json({ success: true, data: { ok: false, error: msg } });
    }
  });

  /** Sends one real email straight through SMTP and reports the server's answer (TC01). */
  r.post('/smtp-test', async (req, res) => {
    const body = parse(z.object({ to: z.string().trim().max(254) }), req.body);
    if (!isValidEmail(body.to)) throw badRequest('Enter a valid email address');
    const s = await settings.all();
    if (!s.from_email) throw badRequest('Set a sender address first (Email settings → Sending)');
    try {
      await transport.verify();
      const info = await transport.sendMail({
        from: { name: s.from_name || s.org_name, address: s.from_email }, to: body.to,
        subject: `${s.org_name}: SMTP test from Axiom Mail`,
        text: `This is a test email from Axiom Mail.\n\nIf you received it, outgoing email is working.\nServer: ${(await transport.describe()).host || '(none)'}`,
        envelope: { from: s.bounce_address || s.from_email, to: body.to },
      });
      await audit(pool, req, 'settings.smtp_tested', { details: { ok: true } });
      res.json({ success: true, data: { ok: true, response: info.response } });
    } catch (err) {
      await audit(pool, req, 'settings.smtp_tested', { details: { ok: false } });
      res.json({ success: true, data: { ok: false, error: String(err.response || err.message).slice(0, 300) } });
    }
  });

  // kind: 'bounce' (Email settings → Bounces) or 'replies' (Email settings → Replies)
  r.post('/mailbox-test', async (req, res) => {
    const body = parse(z.object({ kind: z.enum(['bounce', 'replies']).default('bounce'), host: z.string().optional(), port: z.coerce.number().optional(),
      secure: z.boolean().optional(), user: z.string().optional(), password: z.string().optional(), folder: z.string().optional() }), req.body || {});
    const { kind, ...fields } = body;
    const saved = await settings.mailbox(kind);
    const m = { ...saved, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== '')) };
    if (!m.host || !m.user || !m.password) throw badRequest('Enter the host, username and password');
    try {
      const out = await testMailbox(m, { allowPrivate: config.mail.allowPrivateHosts });
      res.json({ success: true, data: { ok: true, messages: out.messages } });
    } catch (err) {
      res.json({ success: true, data: { ok: false, error: err.authenticationFailed ? 'Login failed: check the username and password' : String(err.responseText || err.message).slice(0, 300) } });
    }
  });

  r.post('/mailbox-poll', async (req, res) => {
    const { kind } = parse(z.object({ kind: z.enum(['bounce', 'replies']).default('bounce') }), req.body || {});
    const out = kind === 'replies' ? await worker.repliesIfDue(true) : await worker.mailboxIfDue(true);
    await audit(pool, req, 'settings.mailbox_polled', { details: { kind, ...(out || {}) } });
    res.json({ success: true, data: out || { skipped: true } });
  });

  r.post('/webhook-token', async (req, res) => {
    await settings.update({ webhook_token: crypto.randomBytes(24).toString('base64url') }, req.user.id);
    await audit(pool, req, 'settings.webhook_token_rotated');
    res.json({ success: true, data: await settings.forUi() });
  });

  return r;
}

module.exports = { settingsRoutes };
