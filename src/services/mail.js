'use strict';
// Outgoing email through an outbox. queue() writes the message to email_outbox, inside the caller's transaction when it
// passes one, so an email exists only if the change it reports was saved. The sender then delivers due messages in the
// background, retrying with growing waits, and several app instances can share the work (FOR UPDATE SKIP LOCKED).
//
// Delivery is at least once: if the app stops in the moment between the mail server accepting a message and the row
// being marked sent, that message is sent again after the lease ends. Never put a password or a secret in an email.
const nodemailer = require('nodemailer');
const brand = require('../content/brand');
const appInfo = require('../content/app');

const MAX_ATTEMPTS = 6;
const RETRY_MINUTES = [1, 5, 15, 60, 240]; // waits after attempts 1 to 5
const LEASE_MINUTES = 10; // a claimed message is retried after this if its sender disappears
const POLL_MS = 30_000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;
const KEEP_DAYS = 30;
const EMBLEM = '/img/email/axiom-emblem-v1.jpg'; // bump the version in the name when the picture changes

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The legal footer on every email: the registered name and number. */
function legalLine(app = appInfo) {
  return app.registrationNumber ? `${app.legalName} · Reg. No. ${app.registrationNumber}` : app.legalName || app.company;
}

/**
 * Builds the plain-text and branded HTML versions of one email. Every value is escaped; links must be absolute https
 * (or http outside production) addresses on this app. Email clients ignore stylesheets, so the HTML uses inline styles
 * and tables, with the Axiom colours and the email font stack.
 */
function renderEmail({ heading, paragraphs, action = null }, { baseUrl, app = appInfo }) {
  const c = Object.fromEntries(brand.core.map((x) => [x.token.replace('--ax-', ''), x.hex]));
  const font = brand.type.emailStack;
  const text = [
    heading,
    '',
    ...paragraphs.flatMap((p) => [p, '']),
    ...(action ? [`${action.label}: ${action.url}`, ''] : []),
    '--',
    app.name,
    legalLine(app),
  ].join('\n');

  const para = (p) => `<p style="margin:0 0 16px 0;font-family:${font};font-size:15px;line-height:24px;color:#E6EAF2;">${escapeHtml(p)}</p>`;
  const button = action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px 0;"><tr><td bgcolor="${c.blue}" style="border-radius:6px;background-color:${c.blue};">`
      + `<a href="${escapeHtml(action.url)}" style="display:inline-block;padding:12px 22px;font-family:${font};font-size:15px;font-weight:600;color:${c.space};text-decoration:none;">${escapeHtml(action.label)}</a>`
      + '</td></tr></table>'
    : '';
  const html = `<!doctype html>
<html lang="en-ZA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background-color:${c.space};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${c.space}" style="background-color:${c.space};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:0 0 20px 0;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding:0 12px 0 0;"><img src="${escapeHtml(baseUrl + EMBLEM)}" width="44" height="44" alt="Axiom" style="display:block;border:0;border-radius:6px;"></td>
<td style="font-family:${font};"><div style="font-size:15px;font-weight:700;letter-spacing:4px;color:${c.silver};">AXIOM</div><div style="font-size:9px;letter-spacing:4px;color:${c.silver};">IT SOLUTION</div></td>
</tr></table>
</td></tr>
<tr><td bgcolor="#111A24" style="background-color:#111A24;border:1px solid #1F2A36;border-radius:14px;padding:28px 28px 12px 28px;">
<h1 style="margin:0 0 18px 0;font-family:${font};font-size:22px;line-height:30px;font-weight:600;color:#FFFFFF;">${escapeHtml(heading)}</h1>
${paragraphs.map(para).join('\n')}
${button}
</td></tr>
<tr><td style="padding:18px 4px 0 4px;font-family:${font};font-size:12px;line-height:18px;color:#9AA3B5;">${escapeHtml(app.name)}<br>${escapeHtml(legalLine(app))}</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
  return { text, html };
}

function transportOptions(smtp) {
  return {
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    requireTLS: smtp.requireTls,
    auth: smtp.user ? { user: smtp.user, pass: smtp.password } : undefined,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', servername: smtp.host },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
}

/** One line, no addresses or long server replies, so it is safe to store and show. */
const safeError = (err) => `${err.code || err.responseCode || 'ERROR'}: ${err.message || err}`.replace(/\s+/g, ' ').slice(0, 300);

function createMailService({ pool, config, logger, audit, transport = null, now = () => Date.now() }) {
  const smtp = config.smtp;
  const enabled = Boolean(smtp);
  const mailer = enabled ? (transport || nodemailer.createTransport(transportOptions(smtp))) : null;
  let timer = null;
  let running = null;
  let lastPrune = 0;

  /**
   * Queues one email. With email off it is logged instead (development) or skipped with a warning (production).
   * Returns the outbox id, or null when nothing was queued.
   */
  async function queue({ kind, to, subject, heading, paragraphs, action = null }, client = pool) {
    const { text, html } = renderEmail({ heading, paragraphs, action }, { baseUrl: config.baseUrl });
    if (!enabled) {
      if (config.isProd) logger.warn('email is off: message not sent', { kind });
      else if (!config.isTest) logger.info('email is off: this message would have been sent', { kind, subject, text });
      return null;
    }
    const { rows } = await client.query(
      'INSERT INTO email_outbox (kind, to_address, subject, text_body, html_body) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [kind, to, subject.slice(0, 200), text, html]
    );
    // Send soon, after the caller's transaction has had time to commit; the poll picks it up otherwise.
    if (timer) setTimeout(() => { deliverDue().catch(() => {}); }, 1000).unref();
    return rows[0].id;
  }

  /** Claims due messages (leasing them) and sends them. Safe to run on several instances at once. */
  async function deliverDue({ limit = 10 } = {}) {
    if (!enabled) return { sent: 0, retrying: 0, failed: 0 };
    if (running) return running;
    running = (async () => {
      const result = { sent: 0, retrying: 0, failed: 0 };
      const { rows } = await pool.query(
        `UPDATE email_outbox SET attempts = attempts + 1, next_attempt_at = now() + make_interval(mins => $2)
          WHERE id IN (SELECT id FROM email_outbox WHERE status = 'pending' AND next_attempt_at <= now()
                        ORDER BY next_attempt_at, id LIMIT $1 FOR UPDATE SKIP LOCKED)
          RETURNING id, kind, to_address, subject, text_body, html_body, attempts`,
        [limit, LEASE_MINUTES]
      );
      for (const m of rows) {
        try {
          await mailer.sendMail({
            from: smtp.from,
            ...(smtp.replyTo ? { replyTo: smtp.replyTo } : {}),
            to: m.to_address,
            subject: m.subject,
            text: m.text_body,
            html: m.html_body || undefined,
          });
          await pool.query("UPDATE email_outbox SET status = 'sent', sent_at = now(), text_body = NULL, html_body = NULL, last_error = NULL WHERE id = $1", [m.id]);
          result.sent += 1;
        } catch (err) {
          const message = safeError(err);
          if (m.attempts >= MAX_ATTEMPTS) {
            await pool.query("UPDATE email_outbox SET status = 'failed', last_error = $2, text_body = NULL, html_body = NULL WHERE id = $1", [m.id, message]);
            logger.error('email gave up', { id: m.id, kind: m.kind, attempts: m.attempts, error: message });
            await audit.record({ action: 'email.failed', targetType: 'email', targetId: m.id, details: { kind: m.kind, attempts: m.attempts, error: message } });
            result.failed += 1;
          } else {
            const wait = RETRY_MINUTES[Math.min(m.attempts, RETRY_MINUTES.length) - 1];
            await pool.query('UPDATE email_outbox SET next_attempt_at = now() + make_interval(mins => $2), last_error = $3 WHERE id = $1', [m.id, wait, message]);
            logger.warn('email send failed, will retry', { id: m.id, kind: m.kind, attempts: m.attempts, retryInMinutes: wait, error: message });
            result.retrying += 1;
          }
        }
      }
      await prune();
      return result;
    })().finally(() => { running = null; });
    return running;
  }

  async function prune() {
    if (now() - lastPrune < PRUNE_EVERY_MS) return;
    lastPrune = now();
    await pool.query(`DELETE FROM email_outbox WHERE status <> 'pending' AND created_at < now() - make_interval(days => $1)`, [KEEP_DAYS])
      .catch((err) => logger.error('email prune failed', { err }));
  }

  /** For the admin page: counts, and the latest messages without their bodies. */
  async function overview() {
    const counts = { pending: 0, sent: 0, failed: 0 };
    const { rows } = await pool.query('SELECT status, count(*)::int AS n FROM email_outbox GROUP BY status');
    for (const r of rows) counts[r.status] = r.n;
    const { rows: recent } = await pool.query(
      `SELECT id, kind, to_address, subject, status, attempts, last_error, created_at, sent_at, next_attempt_at
         FROM email_outbox ORDER BY id DESC LIMIT 25`
    );
    return { counts, recent };
  }

  /** Checks the connection and sign-in without sending. Never throws; the result is safe to show. */
  async function verify() {
    if (!enabled) return { ok: false, error: 'Email is off' };
    try {
      await mailer.verify();
      return { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: safeError(err) };
    }
  }

  function start() {
    if (!enabled || timer) return;
    const tick = async () => {
      try { await deliverDue(); } catch (err) { logger.error('email sender failed', { err }); }
      if (timer) { timer = setTimeout(tick, POLL_MS); timer.unref(); }
    };
    timer = setTimeout(tick, 2000);
    timer.unref();
  }

  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  return { enabled, queue, deliverDue, overview, verify, start, stop };
}

module.exports = { createMailService, renderEmail, transportOptions, legalLine, MAX_ATTEMPTS, EMBLEM };
