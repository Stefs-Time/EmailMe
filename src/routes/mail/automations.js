'use strict';

/**
 * Automations: an email series for everyone who joins a list.
 *
 *   GET    /api/automations                       automations with their totals
 *   POST   /api/automations                       create (name, list) with a first email   (campaigns:write)
 *   GET    /api/automations/:id                   one automation, its emails and their results
 *   PUT    /api/automations/:id                   rename; change the list until first activated (campaigns:write)
 *   DELETE /api/automations/:id                   only while nothing has been sent           (campaigns:write)
 *   POST   /api/automations/:id/steps             add an email at the end                   (campaigns:write)
 *   PATCH  /api/automations/:id/steps/:step       change an email's delay                   (campaigns:write)
 *   DELETE /api/automations/:id/steps/:step       remove an email that has not been sent    (campaigns:write)
 *   POST   /api/automations/:id/activate          start or resume                           (campaigns:send)
 *   POST   /api/automations/:id/pause             stop enrolling and sending                (campaigns:send)
 *
 * The emails themselves are edited in the campaign editor (#/campaigns/:id/edit);
 * they are campaign rows with automation_id set. Editing needs the automation
 * to be in draft or paused, so what is sent never changes mid-send.
 */
const express = require('express');
const { z } = require('zod');
const { parse, notFound, conflict, validation, idParam: id } = require('../../services/mail/errors');
const { requirePermission } = require('../../services/mail/permissions');
const { withTransaction } = require('../../services/mail/db');
const { audit } = require('../../services/mail/records');
const { starterDocument } = require('../../engine/blocks');
const { activate, pause } = require('../../engine/automations');
const { shapeCampaign, CAMPAIGN_METRICS } = require('./reports');
const { loadCampaign, readinessProblems, resolveContent } = require('./campaigns');

const MAX_STEPS = 20;
const delayHours = z.coerce.number().int().min(0).max(8760);

function automationRoutes({ pool, settings, transport }) {
  const r = express.Router();
  r.use(requirePermission('contacts:read'));

  async function load(automationId) {
    const { rows } = await pool.query(
      `SELECT a.*, l.name AS list_name, l.optin AS list_optin, u.name AS created_by_name,
              (SELECT COUNT(*)::int FROM portal.automation_enrolments e WHERE e.automation_id = a.id) AS enrolled
         FROM portal.automations a LEFT JOIN portal.lists l ON l.id = a.list_id LEFT JOIN portal.users u ON u.id = a.created_by
        WHERE a.id = $1`, [automationId]);
    if (!rows[0]) throw notFound('Automation not found');
    const { rows: steps } = await pool.query(
      `SELECT st.id AS step_id, st.position, st.delay_hours, st.created_at AS step_created_at, x.*
         FROM portal.automation_steps st JOIN (${CAMPAIGN_METRICS}) x ON x.id = st.campaign_id
        WHERE st.automation_id = $1 ORDER BY st.position`, [automationId]);
    // Still to receive each email: people in the series who got the previous one (or joined) but not this one yet.
    const { rows: waiting } = await pool.query(
      `SELECT st.id, COUNT(*)::int AS n FROM portal.automation_steps st
         JOIN portal.automation_steps prev ON prev.automation_id = st.automation_id AND prev.position = st.position - 1
         JOIN portal.messages p ON p.campaign_id = prev.campaign_id AND p.kind = 'campaign' AND p.status = 'sent'
        WHERE st.automation_id = $1
          AND NOT EXISTS (SELECT 1 FROM portal.messages m WHERE m.campaign_id = st.campaign_id AND m.kind = 'campaign' AND m.contact_id = p.contact_id)
        GROUP BY st.id
       UNION ALL
       SELECT st.id, COUNT(*)::int FROM portal.automation_steps st JOIN portal.automation_enrolments e ON e.automation_id = st.automation_id
        WHERE st.automation_id = $1 AND st.position = 1
          AND NOT EXISTS (SELECT 1 FROM portal.messages m WHERE m.campaign_id = st.campaign_id AND m.kind = 'campaign' AND m.contact_id = e.contact_id)
        GROUP BY st.id`, [automationId]);
    const waitingBy = new Map(waiting.map((w) => [w.id, w.n]));
    const shaped = steps.map(({ step_id: stepId, position, delay_hours: delay, step_created_at: createdAt, ...c }) => ({
      id: stepId, position, delay_hours: delay, created_at: createdAt, waiting: waitingBy.get(stepId) || 0, campaign: shapeCampaign(c) }));
    return { ...rows[0], steps: shaped };
  }

  /** Re-numbers positions 1..n after a removal. */
  async function renumber(db, automationId) {
    await db.query(
      `UPDATE portal.automation_steps s SET position = x.rn
         FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY position) AS rn FROM portal.automation_steps WHERE automation_id = $1) x
        WHERE s.id = x.id`, [automationId]);
  }

  async function addStep(db, automationId, { delay, name, userId }) {
    const { rows: n } = await db.query('SELECT COUNT(*)::int AS n FROM portal.automation_steps WHERE automation_id = $1', [automationId]);
    if (n[0].n >= MAX_STEPS) throw conflict(`An automation can have up to ${MAX_STEPS} emails`);
    const s = await settings.all();
    const content = resolveContent(starterDocument(), undefined, s);
    const { rows } = await db.query(
      `INSERT INTO portal.campaigns (name, subject, editor, body_html, body_json, track_opens, track_clicks, created_by, automation_id)
       VALUES ($1, '', 'builder', $2, $3, $4, $5, $6, $7) RETURNING id`,
      [name, content.html, content.json, s.track_opens, s.track_clicks, userId, automationId]);
    await db.query(
      `INSERT INTO portal.automation_steps (automation_id, campaign_id, position, delay_hours) VALUES ($1, $2, $3, $4)`,
      [automationId, rows[0].id, n[0].n + 1, delay]);
    return { campaignId: rows[0].id, position: n[0].n + 1 };
  }

  const notWhileActive = (a) => {
    if (a.status === 'active') throw conflict('Pause the automation first: its emails are being sent.');
  };

  r.get('/', async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT a.id, a.name, a.status, a.list_id, l.name AS list_name, a.starts_from, a.created_at, a.updated_at,
              (SELECT COUNT(*)::int FROM portal.automation_steps st WHERE st.automation_id = a.id) AS steps,
              (SELECT COUNT(*)::int FROM portal.automation_enrolments e WHERE e.automation_id = a.id) AS enrolled,
              (SELECT COUNT(*)::int FROM portal.messages m JOIN portal.campaigns c ON c.id = m.campaign_id
                WHERE c.automation_id = a.id AND m.kind = 'campaign' AND m.status = 'sent') AS sent
         FROM portal.automations a LEFT JOIN portal.lists l ON l.id = a.list_id
        ORDER BY CASE a.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END, a.created_at DESC LIMIT 200`);
    res.json({ success: true, data: rows });
  });

  r.post('/', requirePermission('campaigns:write'), async (req, res) => {
    const body = parse(z.object({ name: z.string().trim().min(1).max(200), list_id: z.coerce.number().int().positive() }), req.body);
    const created = await withTransaction(pool, async (db) => {
      const l = await db.query('SELECT id FROM portal.lists WHERE id = $1', [body.list_id]);
      if (!l.rowCount) throw validation('That list does not exist');
      const { rows } = await db.query(
        `INSERT INTO portal.automations (name, list_id, created_by) VALUES ($1, $2, $3) RETURNING id`, [body.name, body.list_id, req.user.id]);
      await addStep(db, rows[0].id, { delay: 0, name: `${body.name}: email 1`, userId: req.user.id });
      await audit(db, req, 'automation.created', { targetType: 'automation', targetId: rows[0].id, details: { name: body.name } });
      return rows[0].id;
    });
    res.status(201).json({ success: true, data: await load(created) });
  });

  r.get('/:id', async (req, res) => {
    const a = await load(parse(id, req.params.id));
    // Each email's readiness (shown before activating).
    const problems = {};
    for (const st of a.steps) {
      const c = await loadCampaign(pool, st.campaign.id);
      problems[st.id] = c.status === 'draft' ? await readinessProblems(pool, settings, c, transport, { step: true }) : [];
    }
    res.json({ success: true, data: { ...a, problems } });
  });

  r.put('/:id', requirePermission('campaigns:write'), async (req, res) => {
    const automationId = parse(id, req.params.id);
    const body = parse(z.object({ name: z.string().trim().min(1).max(200), list_id: z.coerce.number().int().positive() }), req.body);
    const a = await load(automationId);
    if (body.list_id !== a.list_id) {
      // Who is in the series depends on the list: it is fixed once people have been enrolled.
      if (a.starts_from) throw conflict('The list cannot be changed once the automation has been activated. Create a new automation instead.');
      const l = await pool.query('SELECT id FROM portal.lists WHERE id = $1', [body.list_id]);
      if (!l.rowCount) throw validation('That list does not exist');
    }
    await pool.query('UPDATE portal.automations SET name = $2, list_id = $3, updated_at = NOW() WHERE id = $1', [automationId, body.name, body.list_id]);
    await audit(pool, req, 'automation.updated', { targetType: 'automation', targetId: automationId, details: body });
    res.json({ success: true, data: await load(automationId) });
  });

  r.delete('/:id', requirePermission('campaigns:write'), async (req, res) => {
    const automationId = parse(id, req.params.id);
    const a = await load(automationId);
    notWhileActive(a);
    if (a.steps.some((st) => st.campaign.sent > 0)) {
      throw conflict('This automation has sent emails, which are kept for reporting. Pause it instead.');
    }
    await pool.query('DELETE FROM portal.automations WHERE id = $1', [automationId]);
    await audit(pool, req, 'automation.deleted', { targetType: 'automation', targetId: automationId, details: { name: a.name } });
    res.json({ success: true, data: {} });
  });

  r.post('/:id/steps', requirePermission('campaigns:write'), async (req, res) => {
    const automationId = parse(id, req.params.id);
    const body = parse(z.object({ delay_hours: delayHours.default(72) }), req.body || {});
    const a = await load(automationId);
    notWhileActive(a);
    const step = await withTransaction(pool, (db) => addStep(db, automationId,
      { delay: body.delay_hours, name: `${a.name}: email ${a.steps.length + 1}`, userId: req.user.id }));
    await audit(pool, req, 'automation.step_added', { targetType: 'automation', targetId: automationId, details: { position: step.position } });
    res.status(201).json({ success: true, data: { ...(await load(automationId)), new_campaign_id: step.campaignId } });
  });

  r.patch('/:id/steps/:step', requirePermission('campaigns:write'), async (req, res) => {
    const automationId = parse(id, req.params.id);
    const stepId = parse(id, req.params.step);
    const body = parse(z.object({ delay_hours: delayHours }), req.body);
    const a = await load(automationId);
    notWhileActive(a);
    const { rowCount } = await pool.query(
      'UPDATE portal.automation_steps SET delay_hours = $3 WHERE id = $2 AND automation_id = $1', [automationId, stepId, body.delay_hours]);
    if (!rowCount) throw notFound('Email not found in this automation');
    await audit(pool, req, 'automation.step_updated', { targetType: 'automation', targetId: automationId, details: { step: stepId, delay_hours: body.delay_hours } });
    res.json({ success: true, data: await load(automationId) });
  });

  r.delete('/:id/steps/:step', requirePermission('campaigns:write'), async (req, res) => {
    const automationId = parse(id, req.params.id);
    const stepId = parse(id, req.params.step);
    const a = await load(automationId);
    notWhileActive(a);
    const st = a.steps.find((x) => x.id === stepId);
    if (!st) throw notFound('Email not found in this automation');
    if (a.steps.length === 1) throw conflict('An automation needs at least one email. Delete the automation instead.');
    if (st.campaign.targeted > 0) throw conflict('This email has already been sent to people and is kept for reporting. It cannot be removed.');
    await withTransaction(pool, async (db) => {
      await db.query('DELETE FROM portal.campaigns WHERE id = $1 AND automation_id = $2', [st.campaign.id, automationId]);
      await renumber(db, automationId);
      await audit(db, req, 'automation.step_removed', { targetType: 'automation', targetId: automationId, details: { position: st.position } });
    });
    res.json({ success: true, data: await load(automationId) });
  });

  r.post('/:id/activate', requirePermission('campaigns:send'), async (req, res) => {
    const automationId = parse(id, req.params.id);
    const a = await load(automationId);
    if (a.status === 'active') throw conflict('The automation is already active');
    if (!a.list_id) throw validation('Choose the list that starts the automation');
    const problems = [];
    for (const st of a.steps) {
      const c = await loadCampaign(pool, st.campaign.id);
      for (const p of await readinessProblems(pool, settings, c, transport, { step: true })) problems.push({ message: `Email ${st.position}: ${p}` });
    }
    if (problems.length) throw validation('The automation is not ready to start', problems);
    await activate(pool, settings, automationId);
    await audit(pool, req, a.starts_from ? 'automation.resumed' : 'automation.activated', { targetType: 'automation', targetId: automationId });
    res.json({ success: true, data: await load(automationId) });
  });

  r.post('/:id/pause', requirePermission('campaigns:send'), async (req, res) => {
    const automationId = parse(id, req.params.id);
    await load(automationId);
    if (!(await pause(pool, automationId))) throw conflict('Only an active automation can be paused');
    await audit(pool, req, 'automation.paused', { targetType: 'automation', targetId: automationId });
    res.json({ success: true, data: await load(automationId) });
  });

  return r;
}

module.exports = { automationRoutes };
