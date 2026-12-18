'use strict';

/**
 * Campaigns: authoring, preview, test sends and the send lifecycle
 *   draft → scheduled → sending ⇄ paused → sent      (or cancelled)
 *
 * An A/B test (subject line) is part of a campaign: POST /:id/ab-winner picks
 * the winner early. The emails of an automation are campaign rows too
 * (automation_id set): they are edited, previewed and tested here, but
 * started, paused and deleted only through their automation.
 */
const express = require('express');
const { z } = require('zod');
const { parse, notFound, conflict, validation, badRequest, idParam: id } = require('../../services/mail/errors');
const { requirePermission } = require('../../services/mail/permissions');
const { withTransaction } = require('../../db');
const { audit } = require('../../services/mail/records');
const { renderMessage, sanitize } = require('../../engine/render');
const { renderDocument, documentSchema, starterDocument, documentFromHtml } = require('../../engine/blocks');
const { themeFrom } = require('../../engine/layout');
const { listSamples, getSample, SAMPLE_IDS } = require('../../engine/samples');
const { startCampaign } = require('../../engine/sender');
const { variantStats, decideWinner } = require('../../engine/abtest');
const { audienceCounts, asksPermission } = require('../../engine/audience');
const { isValidEmail, normalizeEmail } = require('../../services/mail/email');

const EDITABLE = ['draft', 'scheduled'];

const campaignBody = z.object({
  name: z.string().trim().min(1).max(200),
  subject: z.string().trim().max(300).default(''),
  preheader: z.string().trim().max(300).default(''),
  from_name: z.string().trim().max(120).default(''),
  from_email: z.union([z.string().trim().email().max(254), z.literal('')]).default(''),
  reply_to: z.union([z.string().trim().email().max(254), z.literal('')]).default(''),
  // Content is always a builder document. Raw HTML (API clients) becomes one HTML block.
  body_json: z.unknown().optional(),
  body_html: z.string().max(500000).optional(),
  track_opens: z.boolean().default(true),
  track_clicks: z.boolean().default(true),
  list_ids: z.array(z.coerce.number().int().positive()).max(50).default([]),
  // Narrow the list audience to a saved segment (lists still carry the consent).
  segment_id: z.coerce.number().int().positive().nullable().optional(),
  utm_enabled: z.boolean().default(true),
  utm_campaign: z.string().trim().max(80).regex(/^[\w.\- ]*$/, 'Use letters, numbers, - _ . and spaces').default(''),
  // A/B test of the subject line (see engine/abtest.js).
  ab_enabled: z.boolean().default(false),
  ab_subject_b: z.string().trim().max(300).default(''),
  ab_test_percent: z.coerce.number().int().refine((n) => [10, 20, 30, 40, 50, 100].includes(n), 'Choose 10, 20, 30, 40, 50 or 100 %').default(20),
  ab_metric: z.enum(['opens', 'clicks']).default('opens'),
  ab_wait_hours: z.coerce.number().int().min(1).max(72).default(4),
});

const AB_MIN_RECIPIENTS = 10;
const STEP_CONFLICT = 'This email is part of an automation: start, pause or delete it from Automations.';

const SAMPLE = { first_name: 'Thandi', last_name: 'Nkosi', email: 'thandi@example.co.za', company: 'Example (Pty) Ltd', attribs: { city: 'Johannesburg' } };

/**
 * Validates the builder document and renders it on the server (the browser's
 * HTML is never trusted). body_html is kept for search and readiness checks;
 * what is sent is rendered again with the email design until the campaign starts.
 */
function resolveContent(bodyJson, bodyHtml, s) {
  const input = bodyJson ?? (bodyHtml !== undefined ? documentFromHtml(bodyHtml) : starterDocument());
  const { doc, html } = renderDocument(parse(documentSchema, input), s);
  return { html: sanitize(html), json: doc };
}

/** A deleted segment referenced by a stale editor → a clear message instead of a database error. */
function missingSegment(err) {
  if (err.code === '23503' && /segment/.test(err.constraint || err.detail || '')) {
    throw validation('The selected segment no longer exists. Choose another segment or "Everyone on the lists".');
  }
  throw err;
}

async function loadCampaign(db, campaignId) {
  const { rows } = await db.query(
    `SELECT c.*, u.full_name AS created_by_name, sg.rules AS segment_rules, COALESCE(sg.name, c.segment_name) AS segment_label,
            (SELECT JSON_BUILD_OBJECT('id', a.id, 'name', a.name, 'status', a.status, 'position', st.position, 'delay_hours', st.delay_hours,
                                      'list_name', (SELECT name FROM portal.lists WHERE id = a.list_id))
               FROM portal.automation_steps st JOIN portal.automations a ON a.id = st.automation_id WHERE st.campaign_id = c.id) AS automation,
            COALESCE((SELECT JSON_AGG(JSON_BUILD_OBJECT('id', cl.list_id, 'name', cl.list_name) ORDER BY cl.list_name)
                        FROM portal.campaign_lists cl WHERE cl.campaign_id = c.id), '[]') AS lists
       FROM portal.campaigns c LEFT JOIN users u ON u.id = c.created_by
       LEFT JOIN portal.segments sg ON sg.id = c.segment_id WHERE c.id = $1`, [campaignId]);
  if (!rows[0]) throw notFound('Campaign not found');
  return rows[0];
}

async function setLists(db, campaignId, listIds) {
  await db.query('DELETE FROM portal.campaign_lists WHERE campaign_id = $1', [campaignId]);
  if (!listIds.length) return;
  const { rows } = await db.query('SELECT id, name FROM portal.lists WHERE id = ANY($1::int[])', [listIds]);
  if (rows.length !== new Set(listIds).size) throw validation('One or more selected lists do not exist');
  for (const l of rows) {
    await db.query('INSERT INTO portal.campaign_lists (campaign_id, list_id, list_name) VALUES ($1, $2, $3)', [campaignId, l.id, l.name]);
  }
}

/** Everything that must be true before a campaign may be scheduled or sent. */
const NO_MAIL_SERVER = 'Set up your mail server (Email settings → Sending → Your mail server); nothing can be sent until then.';

async function readinessProblems(pool, settings, c, transport, { step = false } = {}) {
  const s = await settings.all();
  const problems = [];
  if (transport && !(await transport.describe()).configured) problems.push(NO_MAIL_SERVER);
  if (!c.subject) problems.push('Add a subject line.');
  if (!(c.from_email || s.from_email)) problems.push('Set a sender address (campaign or Email settings → Sending).');
  if (!step && !c.lists.length) problems.push('Choose at least one list.');
  const stripped = c.body_html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  if (!stripped && !/<img\s/i.test(c.body_html)) problems.push('Write the email content.');
  if (c.body_json) {
    const all = (c.body_json.blocks || []).flatMap((b) => (b.type === 'columns' ? b.props.columns.flat() : [b]));
    if (all.some((b) => b.type === 'button' && b.props.label?.trim() && (b.props.link || 'url') === 'url' && !b.props.url)) {
      problems.push('A button has no link: select it and choose where it goes (a web address, or a Axiom Mail page such as Unsubscribe).');
    }
    if (all.some((b) => b.type === 'image' && b.props.src && !b.props.alt?.trim())) problems.push('An image has no description (alt text) for people who cannot see it.');
  }
  if (!(await settings.publicUrl())) problems.push('Set the public URL (Email settings → General) so unsubscribe links work.');
  if (!s.org_address) problems.push('Add your organisation\'s postal address (Email settings → General); it is shown in every email footer.');
  if (!step && c.ab_enabled) {
    if (!c.ab_subject_b) problems.push('A/B test: write subject B, or switch the test off.');
    else if (c.ab_subject_b === c.subject) problems.push('A/B test: subject B is the same as subject A.');
    if (c.ab_metric === 'opens' && !c.track_opens) problems.push('A/B test: the winner is chosen by opens, but open tracking is off.');
    if (c.ab_metric === 'clicks' && !c.track_clicks) problems.push('A/B test: the winner is chosen by clicks, but click tracking is off.');
  }
  const audience = !step && c.lists.length ? await audienceCounts(pool, c.lists.map((l) => l.id), c.segment_rules, { permissionRequest: asksPermission(c.body_html) }) : null;
  if (audience && !audience.eligible) {
    problems.push(audience.alreadyAsked ? 'Everyone on the selected lists has already been asked for permission (POPIA allows asking only once).'
      : c.segment_id ? 'Nobody on the selected lists matches the segment.' : 'The selected lists have no eligible recipients.');
  } else if (audience && c.ab_enabled && audience.eligible < AB_MIN_RECIPIENTS) {
    problems.push(`A/B test: at least ${AB_MIN_RECIPIENTS} recipients are needed (there are ${audience.eligible}). Switch the test off for this send.`);
  }
  return problems;
}

function campaignRoutes({ pool, settings, transport }) {
  const r = express.Router();

  r.get('/', requirePermission('contacts:read'), async (req, res) => {
    const q = parse(z.object({
      page: z.coerce.number().int().min(1).default(1),
      per_page: z.coerce.number().int().min(1).max(100).default(20),
      q: z.string().trim().max(200).optional(),
      status: z.enum(['draft', 'scheduled', 'sending', 'paused', 'cancelled', 'sent']).optional(),
    }), req.query);
    const params = [];
    const where = ['c.automation_id IS NULL']; // automation emails are listed under their automation
    if (q.q) { params.push(`%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`); where.push(`(c.name ILIKE $${params.length} OR c.subject ILIKE $${params.length})`); }
    if (q.status) { params.push(q.status); where.push(`c.status = $${params.length}`); }
    params.push(q.per_page, (q.page - 1) * q.per_page);
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.subject, c.status, c.send_at, c.started_at, c.finished_at, c.created_at, c.updated_at, c.pause_reason,
              COALESCE((SELECT ARRAY_AGG(cl.list_name ORDER BY cl.list_name) FROM portal.campaign_lists cl WHERE cl.campaign_id = c.id), '{}') AS lists,
              (SELECT COUNT(*)::int FROM portal.messages m WHERE m.campaign_id = c.id AND m.kind = 'campaign') AS targeted,
              (SELECT COUNT(*)::int FROM portal.messages m WHERE m.campaign_id = c.id AND m.kind = 'campaign' AND m.status = 'sent') AS sent,
              c.ab_enabled, c.ab_winner, COUNT(*) OVER() AS total
         FROM portal.campaigns c ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY COALESCE(c.started_at, c.send_at, c.created_at) DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    res.json({ success: true, data: rows.map(({ total, ...x }) => x), meta: { total: Number(rows[0]?.total || 0), page: q.page, perPage: q.per_page } });
  });

  /** Ready-made designs for the "new campaign" gallery (defined before /:id). */
  r.get('/samples', requirePermission('contacts:read'), (_req, res) => {
    res.json({ success: true, data: listSamples() });
  });
  r.get('/samples/:sample', requirePermission('contacts:read'), (req, res) => {
    const sample = getSample(String(req.params.sample));
    if (!sample) throw notFound('Sample not found');
    res.json({ success: true, data: sample });
  });

  r.get('/:id', requirePermission('contacts:read'), async (req, res) => {
    const c = await loadCampaign(pool, parse(id, req.params.id));
    const permissionRequest = asksPermission(c.body_html);
    const { eligible, alreadyAsked } = await audienceCounts(pool, c.lists.map((l) => l.id), c.segment_rules, { permissionRequest });
    const problems = EDITABLE.includes(c.status) ? await readinessProblems(pool, settings, c, transport, { step: Boolean(c.automation) }) : [];
    const ab = c.ab_enabled && c.started_at ? await variantStats(pool, c.id) : null;
    const s = await settings.all();
    // What the editor needs to show the email as it will look: brand colours and the default sender.
    const defaults = { design: themeFrom(s), from_name: s.from_name || s.org_name, from_email: s.from_email, reply_to: s.reply_to,
      replies_collected: Boolean(s.replies_mailbox.enabled) };
    res.json({ success: true, data: { ...c, eligible, already_asked: alreadyAsked, permission_request: permissionRequest, problems, defaults, ab,
      ab_decides_at: c.ab_enabled && c.started_at && !c.ab_winner ? new Date(new Date(c.started_at).getTime() + c.ab_wait_hours * 3600000) : null } });
  });

  r.post('/', requirePermission('campaigns:write'), async (req, res) => {
    const body = parse(campaignBody.partial({ name: true }).extend({
      name: z.string().trim().min(1).max(200).default('Untitled campaign'),
      sample: z.enum(SAMPLE_IDS).optional(), // start from a ready-made design
    }), req.body);
    if (body.sample) {
      const sample = getSample(body.sample);
      body.body_json = sample.doc;
      body.subject ||= sample.subject;
      body.preheader ||= sample.preheader;
    }
    const s = await settings.all();
    const content = resolveContent(body.body_json, body.body_html, s);
    // Sender fields stay empty unless set: empty means "use Email settings → Sending" at send time.
    const created = await withTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `INSERT INTO portal.campaigns (name, subject, preheader, from_name, from_email, reply_to, editor, body_html,
                                       track_opens, track_clicks, created_by, body_json, segment_id, utm_enabled, utm_campaign,
                                       ab_enabled, ab_subject_b, ab_test_percent, ab_metric, ab_wait_hours)
         VALUES ($1,$2,$3,$4,$5,$6,'builder',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
        [body.name, body.subject || '', body.preheader || '', body.from_name || '', body.from_email || '',
          body.reply_to || '', content.html,
          body.track_opens ?? s.track_opens, body.track_clicks ?? s.track_clicks, req.user.id, content.json,
          body.segment_id ?? null, body.utm_enabled ?? true, body.utm_campaign || '',
          body.ab_enabled ?? false, body.ab_subject_b || '', body.ab_test_percent ?? 20, body.ab_metric || 'opens', body.ab_wait_hours ?? 4]);
      await setLists(db, rows[0].id, body.list_ids || []);
      await audit(db, req, 'campaign.created', { targetType: 'campaign', targetId: rows[0].id, details: { name: body.name } });
      return rows[0].id;
    }).catch(missingSegment);
    res.status(201).json({ success: true, data: await loadCampaign(pool, created) });
  });

  r.put('/:id', requirePermission('campaigns:write'), async (req, res) => {
    const campaignId = parse(id, req.params.id);
    const body = parse(campaignBody, req.body);
    const content = resolveContent(body.body_json, body.body_html, await settings.all());
    await withTransaction(pool, async (db) => {
      const { rows } = await db.query('SELECT status, automation_id FROM portal.campaigns WHERE id = $1 FOR UPDATE', [campaignId]);
      if (!rows[0]) throw notFound('Campaign not found');
      const step = Boolean(rows[0].automation_id);
      if (step && !EDITABLE.includes(rows[0].status)) throw conflict('Pause the automation to edit its emails.');
      if (!EDITABLE.includes(rows[0].status)) throw conflict(`A ${rows[0].status} campaign can no longer be edited. Duplicate it to send a new version.`);
      // An automation email goes to the automation's list, never a segment, and is never A/B tested.
      if (step) Object.assign(body, { segment_id: null, ab_enabled: false });
      await db.query(
        `UPDATE portal.campaigns SET name=$2, subject=$3, preheader=$4, from_name=$5, from_email=$6, reply_to=$7,
                editor='builder', body_html=$8, body_text='', track_opens=$9, track_clicks=$10, body_json=$11,
                segment_id=$12, utm_enabled=$13, utm_campaign=$14, ab_enabled=$15, ab_subject_b=$16, ab_test_percent=$17,
                ab_metric=$18, ab_wait_hours=$19, updated_at=NOW() WHERE id=$1`,
        [campaignId, body.name, body.subject, body.preheader, body.from_name, body.from_email, body.reply_to,
          content.html, body.track_opens, body.track_clicks, content.json,
          body.segment_id ?? null, body.utm_enabled, body.utm_campaign,
          body.ab_enabled, body.ab_subject_b, body.ab_test_percent, body.ab_metric, body.ab_wait_hours]);
      if (!step) await setLists(db, campaignId, body.list_ids);
    }).catch(missingSegment);
    res.json({ success: true, data: await loadCampaign(pool, campaignId) });
  });

  r.post('/:id/duplicate', requirePermission('campaigns:write'), async (req, res) => {
    const src = await loadCampaign(pool, parse(id, req.params.id));
    if (src.automation_id) throw conflict(STEP_CONFLICT);
    const newId = await withTransaction(pool, async (db) => {
      const { rows } = await db.query(
        `INSERT INTO portal.campaigns (name, subject, preheader, from_name, from_email, reply_to, editor, body_html, body_text,
                                       track_opens, track_clicks, created_by, body_json, segment_id, utm_enabled, utm_campaign,
                                       ab_enabled, ab_subject_b, ab_test_percent, ab_metric, ab_wait_hours)
         SELECT 'Copy of ' || name, subject, preheader, from_name, from_email, reply_to, 'builder', body_html, '',
                track_opens, track_clicks, $2, body_json, segment_id, utm_enabled, utm_campaign,
                ab_enabled, ab_subject_b, ab_test_percent, ab_metric, ab_wait_hours FROM portal.campaigns WHERE id = $1 RETURNING id`, [src.id, req.user.id]);
      await setLists(db, rows[0].id, src.lists.map((l) => l.id).filter(Boolean));
      await audit(db, req, 'campaign.duplicated', { targetType: 'campaign', targetId: rows[0].id, details: { from: src.id } });
      return rows[0].id;
    });
    res.status(201).json({ success: true, data: { id: newId } });
  });

  r.delete('/:id', requirePermission('campaigns:write'), async (req, res) => {
    const campaignId = parse(id, req.params.id);
    const { rows: own } = await pool.query('SELECT automation_id FROM portal.campaigns WHERE id = $1', [campaignId]);
    if (own[0]?.automation_id) throw conflict(STEP_CONFLICT);
    const { rows } = await pool.query(`DELETE FROM portal.campaigns WHERE id = $1 AND status = 'draft' RETURNING name`, [campaignId]);
    if (!rows[0]) throw conflict('Only draft campaigns can be deleted (sent campaigns are kept for reporting)');
    await audit(pool, req, 'campaign.deleted', { targetType: 'campaign', targetId: campaignId, details: { name: rows[0].name } });
    res.json({ success: true, data: {} });
  });

  /** Rendered preview with sample data. Served sandboxed: no scripts, no same-origin access. */
  r.get('/:id/preview', requirePermission('contacts:read'), async (req, res) => {
    const c = await loadCampaign(pool, parse(id, req.params.id));
    const s = await settings.all();
    const msg = renderMessage({ campaign: { ...c, track_opens: false, track_clicks: false },
      contact: SAMPLE, token: '00000000-0000-0000-0000-000000000000', settings: s, publicUrl: (await settings.publicUrl()) || 'https://example.invalid', isTest: true });
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline'; font-src https: data:");
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(req.query.format === 'text' ? `<pre style="white-space:pre-wrap;font:14px/1.5 monospace;padding:16px">${msg.text.replace(/[&<>]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[x]))}</pre>` : msg.html);
  });

  r.post('/:id/test', requirePermission('campaigns:write'), async (req, res) => {
    const campaignId = parse(id, req.params.id);
    const body = parse(z.object({ emails: z.array(z.string().trim()).min(1).max(5) }), req.body);
    const emails = body.emails.map(normalizeEmail);
    const bad = emails.filter((e) => !isValidEmail(e));
    if (bad.length) throw validation(`Invalid address: ${bad.join(', ')}`);
    const c = await loadCampaign(pool, campaignId);
    if (!(await settings.publicUrl())) throw badRequest('Set the public URL in Email settings → General first.');
    // Queuing a test that can never leave would show "Test sent" for an email that never arrives.
    if (transport && !(await transport.describe()).configured) throw badRequest(NO_MAIL_SERVER);
    // With an A/B test, one test per subject.
    const variants = c.ab_enabled && c.ab_subject_b ? ['a', 'b'] : [null];
    for (const e of emails) {
      for (const v of variants) {
        await pool.query(
          `INSERT INTO portal.messages (kind, campaign_id, email, payload) VALUES ('test', $1, $2, $3)`,
          [campaignId, e, { sample: { ...SAMPLE, email: e }, ...(v ? { variant: v } : {}) }]);
      }
    }
    await audit(pool, req, 'campaign.test_sent', { targetType: 'campaign', targetId: campaignId, details: { count: emails.length * variants.length } });
    res.status(202).json({ success: true, data: { queued: emails.length * variants.length, variants: variants.length } });
  });

  r.post('/:id/schedule', requirePermission('campaigns:send'), async (req, res) => {
    const campaignId = parse(id, req.params.id);
    const body = parse(z.object({ send_at: z.coerce.date() }), req.body);
    if (body.send_at.getTime() < Date.now() - 60000) throw validation('Choose a time in the future');
    const c = await loadCampaign(pool, campaignId);
    if (c.automation_id) throw conflict(STEP_CONFLICT);
    if (!EDITABLE.includes(c.status)) throw conflict(`A ${c.status} campaign cannot be scheduled`);
    const problems = await readinessProblems(pool, settings, c, transport);
    if (problems.length) throw validation('This campaign is not ready to send', problems.map((m) => ({ message: m })));
    await pool.query(`UPDATE portal.campaigns SET status = 'scheduled', send_at = $2, updated_at = NOW() WHERE id = $1`, [campaignId, body.send_at]);
    await audit(pool, req, 'campaign.scheduled', { targetType: 'campaign', targetId: campaignId, details: { send_at: body.send_at } });
    res.json({ success: true, data: await loadCampaign(pool, campaignId) });
  });

  r.post('/:id/unschedule', requirePermission('campaigns:send'), async (req, res) => {
    const campaignId = parse(id, req.params.id);
    const { rowCount } = await pool.query(`UPDATE portal.campaigns SET status = 'draft', send_at = NULL, updated_at = NOW() WHERE id = $1 AND status = 'scheduled'`, [campaignId]);
    if (!rowCount) throw conflict('Only a scheduled campaign can be unscheduled');
    await audit(pool, req, 'campaign.unscheduled', { targetType: 'campaign', targetId: campaignId });
    res.json({ success: true, data: await loadCampaign(pool, campaignId) });
  });

  r.post('/:id/send', requirePermission('campaigns:send'), async (req, res) => {
    const campaignId = parse(id, req.params.id);
    const c = await loadCampaign(pool, campaignId);
    if (c.automation_id) throw conflict(STEP_CONFLICT);
    if (!EDITABLE.includes(c.status)) throw conflict(`A ${c.status} campaign cannot be sent`);
    const problems = await readinessProblems(pool, settings, c, transport);
    if (problems.length) throw validation('This campaign is not ready to send', problems.map((m) => ({ message: m })));
    const n = await startCampaign(pool, campaignId, settings);
    if (n === null) throw conflict('The campaign was already started');
    await audit(pool, req, 'campaign.sent', { targetType: 'campaign', targetId: campaignId, details: { recipients: n } });
    res.json({ success: true, data: { recipients: n } });
  });

  const transition = (action, from, to, extra = '') => async (req, res) => {
    const campaignId = parse(id, req.params.id);
    const { rowCount } = await pool.query(
      `UPDATE portal.campaigns SET status = $3, ${extra} updated_at = NOW() WHERE id = $1 AND status = ANY($2::text[]) AND automation_id IS NULL`,
      [campaignId, from, to]);
    if (!rowCount) throw conflict(`This campaign cannot be ${action} in its current state`);
    if (to === 'cancelled') {
      await pool.query(`UPDATE portal.messages SET status = 'cancelled', updated_at = NOW() WHERE campaign_id = $1 AND status = 'queued'`, [campaignId]);
      await pool.query(`UPDATE portal.campaigns SET finished_at = NOW() WHERE id = $1`, [campaignId]);
    }
    await audit(pool, req, `campaign.${action}`, { targetType: 'campaign', targetId: campaignId });
    res.json({ success: true, data: await loadCampaign(pool, campaignId) });
  };
  /** A/B test: send the rest now with the chosen subject, without waiting for the result. */
  r.post('/:id/ab-winner', requirePermission('campaigns:send'), async (req, res) => {
    const campaignId = parse(id, req.params.id);
    const body = parse(z.object({ variant: z.enum(['a', 'b']) }), req.body);
    const c = await loadCampaign(pool, campaignId);
    if (!c.ab_enabled) throw conflict('This campaign has no A/B test');
    if (c.ab_winner) throw conflict(`The winner was already chosen: subject ${c.ab_winner.toUpperCase()}`);
    const d = await decideWinner(pool, campaignId, { forced: body.variant, req });
    if (!d) throw conflict('The A/B test can only be decided while the campaign is sending or paused');
    res.json({ success: true, data: { ...(await loadCampaign(pool, campaignId)), released: d.released } });
  });

  r.post('/:id/pause', requirePermission('campaigns:send'), transition('paused', ['sending'], 'paused', `pause_reason = 'Paused by a user',`));
  r.post('/:id/resume', requirePermission('campaigns:send'), transition('resumed', ['paused'], 'sending', 'pause_reason = NULL,'));
  r.post('/:id/cancel', requirePermission('campaigns:send'), transition('cancelled', ['sending', 'paused', 'scheduled'], 'cancelled'));

  return r;
}

module.exports = { campaignRoutes, SAMPLE, loadCampaign, readinessProblems, resolveContent };
