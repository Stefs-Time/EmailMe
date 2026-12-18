'use strict';

/**
 * Inbox: replies to campaigns, read and answered inside Axiom Mail.
 *
 * Incoming (from the replies mailbox, and any human message that reaches the
 * bounce mailbox):
 *   1. classify: auto-reply (out of office) | unsubscribe request | reply
 *   2. thread:   In-Reply-To / References name the campaign email we sent
 *                (Message-ID <uuid@domain>, or the stored smtp_message_id for
 *                older sends) or an earlier message in a conversation.
 *                Otherwise the sender's address links it to the contact and to
 *                their most recent campaign (last 30 days).
 *   3. store:    text, sanitised HTML (served sandboxed, remote images blocked
 *                by default) and attachments (≤ 10 MB each, download only).
 *   4. act:      a clear unsubscribe request from the contact's own address is
 *                honoured at once (Email settings → Replies, on by default); anything
 *                less certain is left for a person.
 *
 * Retention: conversations closed and quiet for longer than the retention
 * period (Email settings → Replies, months; 0 = keep) are deleted by the worker.
 *
 * Outgoing: answers are sent through the same SMTP server with In-Reply-To and
 * References, so they thread in the recipient's mail client, and their own
 * Message-ID, so a further reply joins the same conversation.
 */
const crypto = require('node:crypto');
const { simpleParser } = require('mailparser');
const { sanitize, htmlToText, escapeHtml } = require('./render');
const { normalizeEmail, isValidEmail } = require('../services/mail/email');
const { withTransaction } = require('../db');

const MAX_TEXT = 200000;
const MAX_HTML = 1000000;
const MAX_ATTACHMENT = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 20;
const THREAD_DAYS = 30;
const UUID_IN_ID = /^<?(?:reply\.)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})@/i;

/** Message-IDs from In-Reply-To and References, newest first, with angle brackets. */
function referencedIds(mail) {
  const refs = Array.isArray(mail.references) ? mail.references : String(mail.references || '').split(/\s+/);
  const all = [mail.inReplyTo, ...refs.reverse()].filter(Boolean).flatMap((x) => String(x).match(/<[^<>\s]+>/g) || []);
  return [...new Set(all)].slice(0, 30);
}

const header = (mail, name) => {
  const v = mail.headers?.get(name);
  return v === undefined || v === null ? '' : (typeof v === 'object' ? (v.value || v.text || JSON.stringify(v)) : String(v));
};

/** Out-of-office and other automatic answers (RFC 3834 and common vendor headers). */
function isAutoReply(mail) {
  const auto = header(mail, 'auto-submitted').toLowerCase();
  if (auto && auto !== 'no') return true;
  if (header(mail, 'x-autoreply') || header(mail, 'x-autorespond') || header(mail, 'x-autoresponse')) return true;
  if (/^(auto_reply|autoreply)$/i.test(header(mail, 'precedence').trim())) return true;
  return /^\s*(auto(matic)?[\s-]*(reply|response|antwort)|out of (the )?office|abwesenheit|automatisch(e)? antwort|i am (currently )?out of the office)/i.test(mail.subject || '');
}

/** The new part of a reply: everything above the quoted original. */
function newText(text) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) break;
    if (/^\s*On .{4,200}wrote:\s*$/i.test(line) || /^\s*-{2,}\s*Original Message\s*-{2,}/i.test(line) || /^\s*From:\s.+/i.test(line)) break;
    out.push(line);
  }
  return out.join('\n').trim();
}

const UNSUBSCRIBE = /\b(unsubscribe|un-subscribe|opt[\s-]?out|remove me|take me off|stop (sending|emailing|contacting)|do not (email|contact) me|don'?t (email|contact) me|no more emails)\b/i;
// "Please don't unsubscribe me", "I didn't mean to opt out": the phrase is there, the request is not.
const NEGATED = /\b(don'?t|do not|didn'?t|did not|never|not|no need to)\s+(?:(?:want|wish|mean|meant|need|ask|asking)\s+(?:to\s+)?|(?:please\s+)?)?(unsubscribe|un-subscribe|opt[\s-]?out|remove me|take me off)\b/gi;
const cleanForMatch = (t) => String(t || '').replace(/[\u2018\u2019]/g, "'").replace(NEGATED, ' ');

/** "Please remove me", "unsubscribe", "stop emailing me"… (only in the new text, never in the quoted email). */
function isUnsubscribeRequest(text) {
  return UNSUBSCRIBE.test(cleanForMatch(newText(text).slice(0, 1500)));
}

/**
 * Safe to act on without a person: short, or the subject itself asks. A long
 * email that mentions "remove me" somewhere (e.g. from a CC list) waits for a person.
 */
const AUTO_MAX_CHARS = 600;
function clearRequest(subject, text) {
  return UNSUBSCRIBE.test(cleanForMatch(subject)) || newText(text).length <= AUTO_MAX_CHARS;
}

function classify(mail, text) {
  if (isAutoReply(mail)) return 'auto_reply';
  if (isUnsubscribeRequest(text)) return 'unsubscribe_request';
  return 'reply';
}

/**
 * Stores one incoming email in the Inbox.
 * @returns {Promise<{status: 'stored'|'duplicate'|'ignored', conversationId?: number, category?: string}>}
 */
async function ingestReply(pool, settings, raw, { source = 'replies mailbox' } = {}) {
  const mail = await simpleParser(raw, { skipImageLinks: true });
  const from = mail.from?.value?.[0] || {};
  const fromEmail = normalizeEmail(from.address || '');
  if (!fromEmail || !isValidEmail(fromEmail)) return { status: 'ignored', reason: 'no sender' };
  if (/^(mailer-daemon|postmaster)@/i.test(fromEmail)) return { status: 'ignored', reason: 'system sender' };
  const s = await settings.all();
  // Never ingest our own emails (e.g. a copy kept in the mailbox).
  if ([s.from_email, s.reply_to].filter(Boolean).map(normalizeEmail).includes(fromEmail) && !mail.inReplyTo) {
    return { status: 'ignored', reason: 'own address' };
  }
  const rfcId = mail.messageId ? `<${String(mail.messageId).replace(/^<|>$/g, '')}>` : null;
  const html = mail.html ? sanitize(String(mail.html), { received: true }).slice(0, MAX_HTML) : null;
  const text = (mail.text || (mail.html ? htmlToText(String(mail.html)) : '')).slice(0, MAX_TEXT);
  const category = classify(mail, text);
  const refs = referencedIds(mail);
  // Ordered by arrival, not the sender's Date header (whole seconds, and senders' clocks can be wrong).
  const receivedAt = new Date();

  try {
    return await withTransaction(pool, async (db) => {
      if (rfcId) {
        const dup = await db.query(`SELECT 1 FROM portal.inbox_messages WHERE direction = 'in' AND rfc_message_id = $1`, [rfcId]);
        if (dup.rowCount) return { status: 'duplicate' };
      }
      // 1. Thread: an earlier message in a conversation, or the campaign email we sent.
      let conversationId = null;
      let message = null;
      let matchedBy = 'none';
      if (refs.length) {
        const conv = await db.query(
          `SELECT conversation_id FROM portal.inbox_messages WHERE rfc_message_id = ANY($1::text[]) ORDER BY id DESC LIMIT 1`, [refs]);
        conversationId = conv.rows[0]?.conversation_id || null;
        const uuids = refs.map((r) => (UUID_IN_ID.exec(r) || [])[1]).filter(Boolean);
        const m = await db.query(
          `SELECT id, campaign_id, contact_id FROM portal.messages
            WHERE ${uuids.length ? 'uuid = ANY($2::uuid[]) OR ' : ''}smtp_message_id = ANY($1::text[]) ORDER BY id DESC LIMIT 1`,
          uuids.length ? [refs, uuids] : [refs]);
        message = m.rows[0] || null;
        if (message || conversationId) matchedBy = 'header';
      }
      const contact = message?.contact_id
        ? { id: message.contact_id }
        : (await db.query('SELECT id FROM portal.contacts WHERE LOWER(email) = $1', [fromEmail])).rows[0] || null;
      if (!message && !conversationId && contact) {
        // 2. No headers: the most recent campaign email sent to this person.
        const m = await db.query(
          `SELECT id, campaign_id, contact_id FROM portal.messages
            WHERE contact_id = $1 AND kind = 'campaign' AND sent_at > NOW() - ${THREAD_DAYS} * INTERVAL '1 day'
            ORDER BY sent_at DESC LIMIT 1`, [contact.id]);
        message = m.rows[0] || null;
        if (message) matchedBy = 'sender';
      }
      if (!conversationId) {
        const existing = await db.query(
          `SELECT id FROM portal.conversations WHERE LOWER(email) = $1
              AND (($2::int IS NOT NULL AND campaign_id = $2) OR ($2::int IS NULL AND last_message_at > NOW() - ${THREAD_DAYS} * INTERVAL '1 day'))
            ORDER BY last_message_at DESC LIMIT 1`, [fromEmail, message?.campaign_id ?? null]);
        conversationId = existing.rows[0]?.id || null;
      }
      if (!conversationId) {
        const created = await db.query(
          `INSERT INTO portal.conversations (contact_id, campaign_id, email, name, subject, category, status, last_message_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [contact?.id || null, message?.campaign_id || null, fromEmail, String(from.name || '').slice(0, 200),
            String(mail.subject || '(no subject)').slice(0, 500), category, category === 'auto_reply' ? 'closed' : 'open', receivedAt]);
        conversationId = created.rows[0].id;
      }
      const ins = await db.query(
        `INSERT INTO portal.inbox_messages (conversation_id, direction, rfc_message_id, in_reply_to, references_hdr, from_email, from_name,
                                            to_email, subject, text_body, html_body, message_id, matched_by, source, created_at)
         VALUES ($1, 'in', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
        [conversationId, rfcId, mail.inReplyTo || null, refs.join(' ') || null, fromEmail, String(from.name || '').slice(0, 200),
          mail.to?.value?.[0]?.address || null, String(mail.subject || '').slice(0, 500), text, html, message?.id || null, matchedBy, source, receivedAt]);
      for (const a of (mail.attachments || []).slice(0, MAX_ATTACHMENTS)) {
        const size = a.size || a.content?.length || 0;
        await db.query(
          `INSERT INTO portal.inbox_attachments (inbox_message_id, filename, content_type, size, data, content_id) VALUES ($1, $2, $3, $4, $5, $6)`,
          [ins.rows[0].id, String(a.filename || 'attachment').replace(/[\r\n"\\/]/g, '_').slice(0, 200),
            String(a.contentType || 'application/octet-stream').slice(0, 100), size, size <= MAX_ATTACHMENT ? a.content : null,
            a.cid ? String(a.cid).replace(/^<|>$/g, '').slice(0, 300) : null]);
      }
      // A real reply reopens the conversation; an auto-reply never does. Unsubscribe requests stand out.
      await db.query(
        `UPDATE portal.conversations SET
            unread = CASE WHEN $2 = 'auto_reply' THEN unread ELSE TRUE END,
            status = CASE WHEN $2 = 'auto_reply' THEN status ELSE 'open' END,
            category = CASE WHEN $2 = 'unsubscribe_request' THEN 'unsubscribe_request'
                            WHEN $2 = 'reply' AND category = 'auto_reply' THEN 'reply' ELSE category END,
            contact_id = COALESCE(contact_id, $3), campaign_id = COALESCE(campaign_id, $4),
            last_direction = 'in', last_message_at = GREATEST(last_message_at, $5), message_count = message_count + 1, updated_at = NOW()
          WHERE id = $1`, [conversationId, category, contact?.id || null, message?.campaign_id || null, receivedAt]);
      // 3. Act: a clear request, from the contact's own address (a forwarded or shared email never unsubscribes someone else).
      let autoUnsubscribed = false;
      if (category === 'unsubscribe_request' && s.inbox_auto_unsubscribe && contact && clearRequest(mail.subject, text)) {
        const { rows: cr } = await db.query('SELECT email FROM portal.contacts WHERE id = $1', [contact.id]);
        if (cr[0] && normalizeEmail(cr[0].email) === fromEmail) {
          const { rows: cv } = await db.query('SELECT id, contact_id, campaign_id, email FROM portal.conversations WHERE id = $1', [conversationId]);
          const conv = { ...cv[0], contact_id: cv[0].contact_id || contact.id };
          await honourUnsubscribe(db, s, conv, { actorType: 'system', auto: true });
          autoUnsubscribed = true;
        }
      }
      return { status: 'stored', conversationId, category, autoUnsubscribed };
    });
  } catch (err) {
    if (err.code === '23505') return { status: 'duplicate' }; // the same email arrived twice at once
    throw err;
  }
}

/**
 * Unsubscribes the contact behind a conversation, records why, adds a note and
 * closes the conversation. Used by the "Unsubscribe" button and automatically
 * on ingest. `db` must be a transaction client.
 * @returns {Promise<{already: boolean, scope: 'all'|'lists'}>}
 */
async function honourUnsubscribe(db, s, conv, { actorType, actorId = null, actorName = '', auto = false, req = null }) {
  // Required here, not at the top: contacts → sender → … must not load the Inbox engine first.
  const { unsubscribeContact } = require('../services/mail/contacts');
  const { audit } = require('../services/mail/records');
  let listIds = null;
  if (!s.global_unsubscribe && conv.campaign_id) {
    listIds = (await db.query('SELECT list_id FROM portal.campaign_lists WHERE campaign_id = $1 AND list_id IS NOT NULL', [conv.campaign_id])).rows.map((x) => x.list_id);
  }
  const global = s.global_unsubscribe || !listIds?.length;
  // Already done (e.g. they also clicked the link): record nothing twice.
  const { rows: st } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM portal.suppressions sp JOIN portal.contacts c ON c.email_hash = sp.email_hash
                     WHERE c.id = $1 AND sp.lifted_at IS NULL) AS suppressed,
            EXISTS (SELECT 1 FROM portal.list_members m WHERE m.contact_id = $1 AND m.status <> 'unsubscribed'
                     AND ($2::int[] IS NULL OR m.list_id = ANY($2::int[]))) AS subscribed`, [conv.contact_id, global ? null : listIds]);
  const already = global ? st[0].suppressed : !st[0].subscribed;
  if (!already) {
    await unsubscribeContact(db, {
      contactId: conv.contact_id, campaignId: conv.campaign_id, listIds, global,
      note: `Asked by email reply (conversation ${conv.id})${auto ? ', processed automatically' : ''}`, actorType, actorId, source: 'reply',
    });
  }
  const scope = global ? 'all marketing' : 'the lists of this campaign';
  const note = already
    ? `${conv.email} was already unsubscribed (${scope}). Nothing more to do.`
    : `${auto ? 'Unsubscribed automatically' : 'Unsubscribed'}: ${conv.email} (${scope}), as requested in this email.`;
  await db.query(
    `INSERT INTO portal.inbox_messages (conversation_id, direction, text_body, sent_by, from_name, source)
     VALUES ($1, 'note', $2, $3, $4, $5)`, [conv.id, note, actorId, auto ? 'Axiom Mail' : actorName, auto ? 'automatic' : 'portal']);
  await db.query(`UPDATE portal.conversations SET status = 'closed', message_count = message_count + 1, updated_at = NOW() WHERE id = $1`, [conv.id]);
  await audit(db, auto ? null : req, auto ? 'inbox.auto_unsubscribed' : 'inbox.unsubscribed',
    { targetType: 'conversation', targetId: conv.id, details: { contact: conv.contact_id, already, scope: global ? 'all' : 'lists' } });
  return { already, scope: global ? 'all' : 'lists' };
}

/**
 * Retention: deletes conversations (with their messages and attachments) that
 * are closed and have had no activity for `months`. Open conversations are kept,
 * whatever their age: someone still has to deal with them.
 * @returns {Promise<number>} conversations deleted
 */
async function purgeOldConversations(pool, months) {
  if (!months) return 0;
  let total = 0;
  for (;;) {
    // In batches, so a first run over years of replies never holds one huge transaction.
    const { rowCount } = await pool.query(
      `DELETE FROM portal.conversations WHERE id IN (
         SELECT id FROM portal.conversations
          WHERE status = 'closed' AND last_message_at < NOW() - make_interval(months => $1::int) AND updated_at < NOW() - make_interval(months => $1::int)
          LIMIT 500)`, [months]);
    total += rowCount;
    if (rowCount < 500) break;
  }
  if (total) {
    await pool.query(
      `INSERT INTO audit_log (action, target_type, details) VALUES ('inbox.retention_purged', 'conversation', $1::jsonb)`,
      [JSON.stringify({ count: total, months })]);
  }
  return total;
}

/** "On 19 Nov 2026, Thandi wrote:" + the message, quoted. */
function quoteOf(m) {
  if (!m) return { text: '', html: '' };
  const when = new Date(m.created_at).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short' });
  const who = m.from_name ? `${m.from_name} <${m.from_email}>` : m.from_email;
  const body = String(m.text_body || '').slice(0, 6000);
  return {
    text: `On ${when}, ${who} wrote:\n${body.split('\n').map((l) => `> ${l}`).join('\n')}`,
    html: `<div style="color:#5f6b7a;margin-top:16px">On ${escapeHtml(when)}, ${escapeHtml(who)} wrote:</div>`
      + `<blockquote style="margin:4px 0 0 .8ex;border-left:2px solid #ccd3dc;padding-left:1ex;color:#475467">${escapeHtml(body).replace(/\n/g, '<br>')}</blockquote>`,
  };
}

/**
 * Sends an answer in a conversation and records it.
 * @returns {Promise<{ok: boolean, error?: string, id: number}>}
 */
async function sendReply(pool, settings, transport, { conversationId, user, body, attachments = [] }) {
  const { rows: cv } = await pool.query(
    `SELECT v.*, c.from_name AS c_from_name, c.from_email AS c_from_email, c.reply_to AS c_reply_to
       FROM portal.conversations v LEFT JOIN portal.campaigns c ON c.id = v.campaign_id WHERE v.id = $1`, [conversationId]);
  const conv = cv[0];
  if (!conv) return null;
  const s = await settings.all();
  const { rows: lastIn } = await pool.query(
    `SELECT * FROM portal.inbox_messages WHERE conversation_id = $1 AND direction = 'in' ORDER BY created_at DESC, id DESC LIMIT 1`, [conversationId]);
  const { rows: chain } = await pool.query(
    `SELECT rfc_message_id FROM portal.inbox_messages WHERE conversation_id = $1 AND rfc_message_id IS NOT NULL ORDER BY created_at, id`, [conversationId]);
  const fromEmail = conv.c_from_email || s.from_email;
  if (!fromEmail) throw Object.assign(new Error('No sender address configured (Email settings → Sending).'), { status: 400, code: 'BAD_REQUEST' });
  const fromName = conv.c_from_name || s.from_name || s.org_name;
  const domain = fromEmail.split('@')[1] || 'axiom-mail.invalid';
  const rfcId = `<reply.${crypto.randomUUID()}@${domain}>`;
  const subject = /^\s*re:/i.test(conv.subject) ? conv.subject : `Re: ${conv.subject}`;
  const inReplyTo = lastIn[0]?.rfc_message_id || null;
  const references = [...new Set(chain.map((r) => r.rfc_message_id))].slice(-10).join(' ') || undefined;
  const q = quoteOf(lastIn[0]);
  const text = `${body}\n\n${q.text}`.trim();
  const files = attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType }));
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1b2430">${escapeHtml(body).replace(/\n/g, '<br>')}${q.html}</div>`;

  let error = null;
  try {
    await transport.sendMail({
      from: { name: fromName, address: fromEmail },
      to: conv.email,
      replyTo: conv.c_reply_to || s.reply_to || undefined,
      subject, text, html,
      messageId: rfcId,
      inReplyTo: inReplyTo || undefined,
      references,
      headers: { 'Auto-Submitted': 'no' },
      attachments: files.length ? files : undefined,
      envelope: { from: s.bounce_address || fromEmail, to: conv.email },
    });
  } catch (err) {
    error = String(err.response || err.message).slice(0, 500);
  }
  // The answer and its files are kept with the conversation (also when sending failed, so nothing is lost).
  const id = await withTransaction(pool, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO portal.inbox_messages (conversation_id, direction, rfc_message_id, in_reply_to, references_hdr, from_email, from_name, to_email,
                                          subject, text_body, html_body, sent_by, send_status, error, source)
       VALUES ($1, 'out', $2, $3, $4, $5, $6, $7, $8, $9, NULL, $10, $11, $12, 'portal') RETURNING id`,
      [conversationId, rfcId, inReplyTo, references || null, fromEmail, user.name || '', conv.email, subject, body, user.id,
        error ? 'failed' : 'sent', error]);
    for (const a of files) {
      await db.query(
        `INSERT INTO portal.inbox_attachments (inbox_message_id, filename, content_type, size, data) VALUES ($1, $2, $3, $4, $5)`,
        [rows[0].id, a.filename, a.contentType, a.content.length, a.content]);
    }
    if (!error) {
      await db.query(
        `UPDATE portal.conversations SET last_direction = 'out', last_message_at = NOW(), message_count = message_count + 1,
                unread = FALSE, updated_at = NOW() WHERE id = $1`, [conversationId]);
    }
    return rows[0].id;
  });
  return { ok: !error, error, id };
}

module.exports = { ingestReply, sendReply, honourUnsubscribe, purgeOldConversations, classify, newText, isAutoReply, isUnsubscribeRequest,
  clearRequest, referencedIds };
