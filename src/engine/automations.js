'use strict';

/**
 * Automations: a series of emails to everyone who joins a list.
 *
 *   enrol    people who join the list (subscribed, or confirmed for double
 *            opt-in) after the automation was first activated. Once per
 *            person: joining again does not restart the series.
 *   schedule the first email `delay` hours after joining; each next email
 *            `delay` hours after the previous one was actually sent. If an
 *            email was not sent (unsubscribed, suppressed, bounced, left the
 *            list), the series stops for that person.
 *   send     by the normal sender: each email is a campaign row (status
 *            'sending' while the automation is active), so the send-time
 *            checks, rate limits, tracking and unsubscribe links all apply.
 *
 * An email added later never reaches people whose turn for it was before it
 * existed (no sudden catch-up sends).
 */
const { withTransaction } = require('../services/mail/db');
const { NOT_SUPPRESSED } = require('./audience');
const { freezeContent } = require('./sender');

/** Enrols new list members of every active automation. */
async function enrol(db) {
  const { rowCount } = await db.query(
    `INSERT INTO portal.automation_enrolments (automation_id, contact_id, joined_at)
     SELECT a.id, m.contact_id, COALESCE(m.confirmed_at, m.created_at)
       FROM portal.automations a
       JOIN portal.list_members m ON m.list_id = a.list_id AND m.status = 'subscribed'
      WHERE a.status = 'active' AND COALESCE(m.confirmed_at, m.created_at) >= a.starts_from
     ON CONFLICT DO NOTHING`);
  return rowCount;
}

/** Queues every automation email that has fallen due. Returns the number queued. */
async function queueDue(db) {
  const { rows: steps } = await db.query(
    `SELECT s.id, s.automation_id, s.campaign_id, s.position, s.delay_hours, s.created_at, a.list_id,
            (SELECT p.campaign_id FROM portal.automation_steps p WHERE p.automation_id = s.automation_id AND p.position < s.position
              ORDER BY p.position DESC LIMIT 1) AS prev_campaign_id
       FROM portal.automation_steps s JOIN portal.automations a ON a.id = s.automation_id
      WHERE a.status = 'active' ORDER BY s.automation_id, s.position`);
  let queued = 0;
  for (const s of steps) {
    // Who is due: joined (first email) or got the previous email, `delay` hours ago, and not before this email existed.
    const base = s.prev_campaign_id
      ? `FROM portal.messages p JOIN portal.contacts c ON c.id = p.contact_id
          CROSS JOIN LATERAL (SELECT p.sent_at + make_interval(hours => $3) AS due) d
         WHERE p.campaign_id = $5 AND p.kind = 'campaign' AND p.status = 'sent'
           AND EXISTS (SELECT 1 FROM portal.automation_enrolments e WHERE e.automation_id = $4 AND e.contact_id = c.id)`
      : `FROM portal.automation_enrolments e JOIN portal.contacts c ON c.id = e.contact_id
          CROSS JOIN LATERAL (SELECT e.joined_at + make_interval(hours => $3) AS due) d
         WHERE e.automation_id = $4`;
    const params = [s.campaign_id, s.list_id, s.delay_hours, s.automation_id];
    if (s.prev_campaign_id) params.push(s.prev_campaign_id);
    const { rowCount } = await db.query(
      `INSERT INTO portal.messages (kind, campaign_id, contact_id, email)
       SELECT 'campaign', $1, c.id, c.email ${base}
          AND d.due <= NOW() AND d.due >= $${params.length + 1}
          AND EXISTS (SELECT 1 FROM portal.list_members lm WHERE lm.contact_id = c.id AND lm.list_id = $2 AND lm.status = 'subscribed')
          AND ${NOT_SUPPRESSED('c')}
          AND NOT EXISTS (SELECT 1 FROM portal.messages x WHERE x.campaign_id = $1 AND x.kind = 'campaign' AND x.contact_id = c.id)
       ON CONFLICT DO NOTHING`, [...params, s.created_at]);
    queued += rowCount;
  }
  return queued;
}

/** One worker pass: enrol, then queue what is due. */
async function runAutomations(pool) {
  const enrolled = await enrol(pool);
  const queued = await queueDue(pool);
  return { enrolled, queued };
}

/**
 * Starts (or resumes) an automation: freezes each email's content and design
 * and lets the sender send them. Throws if it cannot be activated.
 */
async function activate(pool, settings, automationId) {
  const s = await settings.all();
  const publicUrl = await settings.publicUrl();
  return withTransaction(pool, async (db) => {
    const { rows } = await db.query('SELECT * FROM portal.automations WHERE id = $1 FOR UPDATE', [automationId]);
    const a = rows[0];
    if (!a || a.status === 'active') return null;
    const { rows: steps } = await db.query(
      `SELECT c.* FROM portal.automation_steps st JOIN portal.campaigns c ON c.id = st.campaign_id
        WHERE st.automation_id = $1 ORDER BY st.position`, [automationId]);
    for (const c of steps) {
      // The list of each email is the automation's list (send-time checks use it).
      await db.query('DELETE FROM portal.campaign_lists WHERE campaign_id = $1', [c.id]);
      await db.query(
        `INSERT INTO portal.campaign_lists (campaign_id, list_id, list_name) SELECT $1, id, name FROM portal.lists WHERE id = $2`, [c.id, a.list_id]);
      await freezeContent(db, c, s, publicUrl);
      await db.query(`UPDATE portal.campaigns SET status = 'sending', pause_reason = NULL WHERE id = $1`, [c.id]);
    }
    await db.query(
      `UPDATE portal.automations SET status = 'active', starts_from = COALESCE(starts_from, NOW()), updated_at = NOW() WHERE id = $1`, [automationId]);
    return { steps: steps.length };
  });
}

/** Pauses an automation: nothing is enrolled or sent until it is activated again; its emails can be edited. */
async function pause(pool, automationId) {
  return withTransaction(pool, async (db) => {
    const { rowCount } = await db.query(
      `UPDATE portal.automations SET status = 'paused', updated_at = NOW() WHERE id = $1 AND status = 'active'`, [automationId]);
    if (!rowCount) return false;
    await db.query(`UPDATE portal.campaigns SET status = 'draft', updated_at = NOW() WHERE automation_id = $1`, [automationId]);
    return true;
  });
}

module.exports = { runAutomations, enrol, queueDue, activate, pause };
