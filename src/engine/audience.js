'use strict';

/**
 * Who may receive a campaign. Used when a campaign starts (snapshot) and
 * again immediately before each email is sent.
 *
 * A contact is eligible when ALL of these hold:
 *   - subscribed (confirmed) to at least one of the campaign's lists
 *   - not on the active suppression register (bounced, complained,
 *     unsubscribed, manually suppressed, erased)
 *   - not held in the review queue
 *   - for a permission request (content with the "Give permission" link): not asked before
 */
const NOT_SUPPRESSED = (alias = 'c') => `
  NOT EXISTS (SELECT 1 FROM portal.suppressions s WHERE s.email_hash = ${alias}.email_hash AND s.lifted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM portal.review_queue r WHERE r.contact_id = ${alias}.id AND r.resolved_at IS NULL)`;

/**
 * POPIA s69(3): someone who is not a customer may be asked for permission to market to them only once. A campaign whose
 * content contains {{ consent_url }} (the "Give permission" link) is a permission request; it skips everyone an
 * earlier permission request was sent, or is being sent, to.
 */
const asksPermission = (html) => /\{\{\s*consent_url\s*\}\}/.test(html || '');
const NOT_ASKED_BEFORE = (alias = 'c') => `
  NOT EXISTS (SELECT 1 FROM portal.messages pm JOIN portal.campaigns pc ON pc.id = pm.campaign_id
               WHERE pm.contact_id = ${alias}.id AND pm.kind = 'campaign' AND pm.status IN ('queued', 'sending', 'sent', 'unknown')
                 AND pc.body_html ~ '\\{\\{\\s*consent_url\\s*\\}\\}')`;

/**
 * Optional segment narrowing: "AND <alias>.id IN (contacts matching the segment)".
 * Segments only narrow an audience; list membership still carries the consent.
 */
function segmentClause(rules, params, alias = 'c') {
  if (!rules) return '';
  const { BASE_SQL } = require('../services/mail/contactsRepo');
  const { compileRules } = require('../services/mail/segmentRules');
  const p = (v) => { params.push(v); return `$${params.length}`; };
  return ` AND ${alias}.id IN (SELECT seg.id FROM (${BASE_SQL}) seg WHERE ${compileRules(rules, p, 'seg')})`;
}

/** eligible = who will receive it; alreadyAsked = left out because an earlier permission request reached them. */
async function audienceCounts(db, listIds, segmentRules = null, { permissionRequest = false } = {}) {
  if (!listIds.length) return { eligible: 0, alreadyAsked: 0 };
  const params = [listIds];
  const seg = segmentClause(segmentRules, params);
  const { rows } = await db.query(
    `SELECT COUNT(DISTINCT c.id)::int AS n,
            COUNT(DISTINCT c.id) FILTER (WHERE NOT (${NOT_ASKED_BEFORE('c')}))::int AS asked
       FROM portal.contacts c
       JOIN portal.list_members m ON m.contact_id = c.id AND m.status = 'subscribed' AND m.list_id = ANY($1::int[])
      WHERE ${NOT_SUPPRESSED('c')}${seg}`, params);
  const asked = permissionRequest ? rows[0].asked : 0;
  return { eligible: rows[0].n - asked, alreadyAsked: asked };
}

/** Re-check for one queued campaign message just before sending. */
async function stillEligible(db, contactId, campaignId) {
  const { rows } = await db.query(
    `SELECT
       EXISTS (SELECT 1 FROM portal.suppressions s JOIN portal.contacts c ON c.email_hash = s.email_hash
                WHERE c.id = $1 AND s.lifted_at IS NULL) AS suppressed,
       EXISTS (SELECT 1 FROM portal.review_queue r WHERE r.contact_id = $1 AND r.resolved_at IS NULL) AS held,
       EXISTS (SELECT 1 FROM portal.list_members m JOIN portal.campaign_lists cl ON cl.list_id = m.list_id AND cl.campaign_id = $2
                WHERE m.contact_id = $1 AND m.status = 'subscribed') AS subscribed`, [contactId, campaignId]);
  const r = rows[0];
  if (r.suppressed) return { ok: false, reason: 'Suppressed after the campaign started' };
  if (r.held) return { ok: false, reason: 'Held for review after the campaign started' };
  if (!r.subscribed) return { ok: false, reason: 'No longer subscribed to the campaign lists' };
  return { ok: true };
}

module.exports = { NOT_SUPPRESSED, NOT_ASKED_BEFORE, asksPermission, audienceCounts, stillEligible, segmentClause };
