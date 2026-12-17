'use strict';

/**
 * A/B tests of the subject line.
 *
 * When the campaign starts, a share of the recipients is split at random
 * between subject A and subject B (sender.assignVariants); everyone else is
 * held. Once the wait is over and the test emails have gone out, the subject
 * with the higher unique open rate (or click rate) wins and the held
 * recipients are released with it. A tie goes to A. A user with send rights
 * can also pick the winner early.
 *
 * Opens are indicative (image blocking, privacy proxies), so a click-based
 * test is more reliable when the email has a clear call to action.
 */
const { audit } = require('../services/mail/records');
const { withTransaction } = require('../services/mail/db');

/** Test results per subject: recipients in the test, sent, unique opens and clicks, rates. */
async function variantStats(db, campaignId) {
  const { rows } = await db.query(
    `SELECT m.variant,
            COUNT(*)::int AS recipients,
            COUNT(*) FILTER (WHERE m.status = 'sent')::int AS sent,
            COUNT(*) FILTER (WHERE m.status = 'sent' AND EXISTS (SELECT 1 FROM portal.tracking_events t WHERE t.message_id = m.id AND t.kind = 'open'))::int AS opened,
            COUNT(*) FILTER (WHERE m.status = 'sent' AND EXISTS (SELECT 1 FROM portal.tracking_events t WHERE t.message_id = m.id AND t.kind = 'click'))::int AS clicked
       FROM portal.messages m
      WHERE m.campaign_id = $1 AND m.kind = 'campaign'
      GROUP BY m.variant`, [campaignId]);
  const pick = (v) => rows.find((r) => r.variant === v) || { recipients: 0, sent: 0, opened: 0, clicked: 0 };
  const rate = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
  const shape = (r) => ({ recipients: r.recipients, sent: r.sent, opened: r.opened, clicked: r.clicked,
    open_rate: rate(r.opened, r.sent), click_rate: rate(r.clicked, r.sent) });
  return { a: shape(pick('a')), b: shape(pick('b')), rest: shape(pick(null)) };
}

/** The winner by the campaign's metric (tie → A). */
function chooseWinner(stats, metric) {
  const key = metric === 'clicks' ? 'click_rate' : 'open_rate';
  const a = stats.a[key] ?? 0;
  const b = stats.b[key] ?? 0;
  return { winner: b > a ? 'b' : 'a', reason: a === b ? 'tie' : 'higher' };
}

/**
 * Decides the test and releases everyone else with the winning subject.
 * `forced`: a user picked the winner. Returns the winner, or null if the
 * campaign has no undecided test.
 */
async function decideWinner(pool, campaignId, { forced = null, req = null } = {}) {
  return withTransaction(pool, async (db) => {
    const { rows } = await db.query(
      `SELECT id, ab_enabled, ab_winner, ab_metric, status FROM portal.campaigns WHERE id = $1 FOR UPDATE`, [campaignId]);
    const c = rows[0];
    if (!c || !c.ab_enabled || c.ab_winner || !['sending', 'paused'].includes(c.status)) return null;
    const stats = await variantStats(db, campaignId);
    const auto = chooseWinner(stats, c.ab_metric);
    const winner = forced || auto.winner;
    const decision = { metric: c.ab_metric, a: stats.a, b: stats.b, reason: forced ? 'chosen' : auto.reason };
    await db.query(
      `UPDATE portal.campaigns SET ab_winner = $2, ab_decided_at = NOW(), ab_decision = $3, updated_at = NOW() WHERE id = $1`,
      [campaignId, winner, decision]);
    const { rowCount } = await db.query(
      `UPDATE portal.messages SET next_attempt_at = NOW(), updated_at = NOW()
        WHERE campaign_id = $1 AND kind = 'campaign' AND variant IS NULL AND status = 'queued'`, [campaignId]);
    await audit(db, req, 'campaign.ab_decided', { targetType: 'campaign', targetId: campaignId,
      details: { winner, reason: decision.reason, released: rowCount } });
    return { winner, released: rowCount, decision };
  });
}

/**
 * Worker: decides every test whose wait is over and whose test emails have
 * gone out (retries waiting minutes or hours do not hold the decision up).
 */
async function decideDueTests(pool) {
  const { rows } = await pool.query(
    `SELECT c.id FROM portal.campaigns c
      WHERE c.ab_enabled AND c.ab_winner IS NULL AND c.status = 'sending'
        AND c.started_at + make_interval(hours => c.ab_wait_hours) <= NOW()
        AND NOT EXISTS (SELECT 1 FROM portal.messages m WHERE m.campaign_id = c.id AND m.kind = 'campaign' AND m.variant IS NOT NULL
                          AND (m.status = 'sending' OR (m.status = 'queued' AND m.attempts = 0)))
      ORDER BY c.started_at LIMIT 20`);
  const out = [];
  for (const r of rows) {
    const d = await decideWinner(pool, r.id);
    if (d) out.push({ campaign: r.id, ...d });
  }
  return out;
}

module.exports = { variantStats, chooseWinner, decideWinner, decideDueTests };
