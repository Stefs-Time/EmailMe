'use strict';

/**
 * Background work, all in-process:
 *   sender     every second   deliver queued emails (rate-limited)
 *   scheduler  every 15 s     start campaigns whose send time has come; decide A/B tests
 *                             whose wait is over; enrol people in automations and queue
 *                             the automation emails that have fallen due
 *   mailbox    every N min    read the bounce mailbox (Email settings → Bounces)
 *   replies    every N min    read the replies mailbox into the Inbox (Email settings → Replies)
 *   upkeep     every minute   heartbeat, stale-send recovery, backup check,
 *                             hourly purge of old import staging rows and of
 *                             conversations past the Inbox retention period
 * Scheduler, mailbox and upkeep take a PostgreSQL advisory lock, so extra replicas are safe.
 */
const { Sender, startCampaign } = require('./sender');
const { pollMailbox } = require('./mailbox');
const { purgeOldConversations } = require('./inbox');
const { decideDueTests } = require('./abtest');
const { runAutomations } = require('./automations');
const { raiseAlert, resolveAlert } = require('../services/mail/records');

const LOCK_MAILBOX = 74219041;
const LOCK_UPKEEP = 74219042;
const LOCK_REPLIES = 74219043;
const LOCK_SCHEDULER = 74219044;

async function getState(db, key, fallback) {
  const { rows } = await db.query('SELECT value FROM portal.sync_state WHERE key = $1', [key]);
  return rows[0] ? rows[0].value : fallback;
}

async function setState(db, key, value) {
  await db.query(
    `INSERT INTO portal.sync_state (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, JSON.stringify(value)]);
}

async function withLock(pool, id, fn) {
  const client = await pool.connect();
  let locked = false;
  try {
    locked = (await client.query('SELECT pg_try_advisory_lock($1) AS ok', [id])).rows[0].ok;
    if (!locked) return null;
    return await fn();
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock($1)', [id]).catch(() => {});
    client.release();
  }
}

class Worker {
  constructor({ pool, settings, transport, logger, config = {}, maySend = () => true }) {
    this.pool = pool;
    // False while the licence is blocked: nothing new is sent or started. Reading the bounce and replies mailboxes
    // goes on, so bounces are still recorded and people who ask to unsubscribe still are.
    this.maySend = maySend;
    this.allowPrivate = Boolean(config.mail?.allowPrivateHosts);
    this.settings = settings;
    this.log = logger.child({ component: 'worker' });
    this.sender = new Sender({ pool, settings, transport, logger });
    this.timers = [];
    this.running = new Set();
    this.stopped = false;
    this.lastMailbox = 0;
    this.lastReplies = 0;
    this.lastHousekeeping = 0;
  }

  loop(name, everyMs, fn) {
    const run = async () => {
      if (this.stopped) return;
      const p = fn().catch((err) => this.log.error({ err, loop: name }, 'worker loop failed'));
      this.running.add(p);
      await p;
      this.running.delete(p);
      if (!this.stopped) this.timers.push(setTimeout(run, everyMs));
    };
    this.timers.push(setTimeout(run, 1000));
  }

  async start() {
    await this.sender.recoverInterrupted();
    this.loop('sender', 1000, async () => {
      // Keep sending while there is budget and work.
      for (let i = 0; i < 20 && !this.stopped && this.maySend(); i += 1) if (!(await this.sender.tick())) break;
    });
    this.loop('scheduler', 15000, () => (this.maySend() ? withLock(this.pool, LOCK_SCHEDULER, () => this.startDue()) : null));
    this.loop('mailbox', 30000, () => this.mailboxIfDue());
    this.loop('replies', 30000, () => this.repliesIfDue());
    this.loop('upkeep', 60000, () => withLock(this.pool, LOCK_UPKEEP, () => this.upkeep()));
  }

  async stop() {
    this.stopped = true;
    this.timers.forEach(clearTimeout);
    await Promise.allSettled([...this.running]);
  }

  async startDue() {
    const { rows } = await this.pool.query(
      `SELECT id FROM portal.campaigns WHERE status = 'scheduled' AND send_at <= NOW() ORDER BY send_at LIMIT 10`);
    for (const r of rows) {
      const n = await startCampaign(this.pool, r.id, this.settings);
      if (n !== null) this.log.info({ campaign: r.id, recipients: n }, 'scheduled campaign started');
    }
    for (const d of await decideDueTests(this.pool)) {
      this.log.info({ campaign: d.campaign, winner: d.winner, released: d.released }, 'A/B test decided');
    }
    const a = await runAutomations(this.pool);
    if (a.enrolled || a.queued) this.log.info(a, 'automations');
  }

  async mailboxIfDue(force = false) {
    const m = await this.settings.mailbox();
    if (!m.enabled) return null;
    if (!force && Date.now() - this.lastMailbox < m.interval_minutes * 60000) return null;
    this.lastMailbox = Date.now();
    return withLock(this.pool, LOCK_MAILBOX, () => pollMailbox({ pool: this.pool, settings: this.settings, logger: this.log, allowPrivate: this.allowPrivate }));
  }

  async repliesIfDue(force = false) {
    const m = await this.settings.mailbox('replies');
    if (!m.enabled) return null;
    if (!force && Date.now() - this.lastReplies < m.interval_minutes * 60000) return null;
    this.lastReplies = Date.now();
    return withLock(this.pool, LOCK_REPLIES, () => pollMailbox({ pool: this.pool, settings: this.settings, logger: this.log, kind: 'replies', allowPrivate: this.allowPrivate }));
  }

  async upkeep() {
    await setState(this.pool, 'heartbeat', { at: new Date().toISOString(), ok: true });
    await this.sender.recoverInterrupted();
    await this.checkBackups();
    await this.checkConfig();
    if (Date.now() - this.lastHousekeeping > 3600000) {
      this.lastHousekeeping = Date.now();
      // Unfinished imports lose their rows below, so they can no longer be continued: show them as cancelled.
      await this.pool.query(
        `UPDATE portal.imports SET status = 'cancelled', updated_at = NOW()
          WHERE status IN ('uploaded', 'previewed') AND created_at < NOW() - INTERVAL '30 days'`);
      const { rows } = await this.pool.query(
        `UPDATE portal.imports SET rows_purged_at = NOW()
          WHERE rows_purged_at IS NULL AND created_at < NOW() - INTERVAL '30 days' RETURNING id`);
      if (rows.length) await this.pool.query('DELETE FROM portal.import_rows WHERE import_id = ANY($1::uuid[])', [rows.map((r) => r.id)]);
      // Inbox retention (Email settings → Replies): closed conversations quiet for longer than the period.
      const s = await this.settings.all();
      const purged = await purgeOldConversations(this.pool, s.inbox_retention_months);
      if (purged) this.log?.info({ purged, months: s.inbox_retention_months }, 'old conversations deleted');
    }
  }

  /** Alerts for settings that block sending or compliance. */
  async checkConfig() {
    const s = await this.settings.all();
    const url = await this.settings.publicUrl();
    if (!url) {
      await raiseAlert(this.pool, 'public_url_missing', 'critical', 'The public URL is not set (Email settings → General). Emails cannot include unsubscribe links, so nothing will be sent.');
    } else await resolveAlert(this.pool, 'public_url_missing');
    if (!s.bounce_mailbox.enabled) {
      await raiseAlert(this.pool, 'bounce_mailbox_off', 'warning',
        'No bounce mailbox is configured (Email settings → Bounces). Rejections during sending are still recorded, but bounces that arrive later by email are not.');
    } else await resolveAlert(this.pool, 'bounce_mailbox_off');
    if (!s.replies_mailbox.enabled) {
      await raiseAlert(this.pool, 'replies_mailbox_off', 'warning',
        `Replies to campaigns go to ${s.reply_to || s.from_email || 'your sender address'}, outside Axiom Mail. Set up Email settings → Replies to read and answer them in the Inbox.`);
    } else await resolveAlert(this.pool, 'replies_mailbox_off');
  }

  /** Scope §8: backup execution status. */
  async checkBackups() {
    const s = await this.settings.all();
    const hours = s.backup_stale_hours;
    if (!hours) return;
    const hb = await getState(this.pool, 'backup_heartbeat', null);
    const ageH = hb ? (Date.now() - new Date(hb.at).getTime()) / 3600000 : Infinity;
    if (hb && !hb.ok) await raiseAlert(this.pool, 'backup_failed', 'critical', `The last database backup failed: ${hb.error || 'unknown error'}`);
    else await resolveAlert(this.pool, 'backup_failed');
    if (ageH > hours) {
      await raiseAlert(this.pool, 'backup_stale', 'warning', hb
        ? `No successful database backup in the last ${Math.floor(ageH)} hours.`
        : 'No database backup has been recorded yet.');
    } else await resolveAlert(this.pool, 'backup_stale');
  }
}

module.exports = { Worker, getState, setState };
