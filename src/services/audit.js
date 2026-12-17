'use strict';
// The append-only audit log. record() never throws into the caller's flow unless the caller passes a transaction
// client, in which case a failed audit write rolls the whole change back (the change and its record go together).

const MAX_DETAILS = 4000; // characters of JSON

function createAuditService(pool, logger) {
  async function record({ actor = null, action, targetType = null, targetId = null, details = {}, req = null }, client = null) {
    let json = JSON.stringify(details ?? {});
    if (json.length > MAX_DETAILS) json = JSON.stringify({ truncated: true });
    const params = [
      actor?.id ?? null,
      actor?.email ?? null,
      action,
      targetType,
      targetId === null || targetId === undefined ? null : String(targetId),
      json,
      req?.ip || null,
      req?.id || null,
    ];
    const sql = `INSERT INTO audit_log (actor_id, actor_email, action, target_type, target_id, details, ip, request_id)
                 VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`;
    if (client) return client.query(sql, params);
    try {
      await pool.query(sql, params);
    } catch (err) {
      logger.error('audit write failed', { action, err });
    }
    return null;
  }

  /** Newest first, keyset-paginated on id so deep pages stay fast. */
  async function list({ beforeId = null, limit = 50 } = {}) {
    const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const { rows } = await pool.query(
      `SELECT id, occurred_at, actor_id, actor_email, action, target_type, target_id, details, host(ip) AS ip, request_id
         FROM audit_log WHERE ($1::bigint IS NULL OR id < $1) ORDER BY id DESC LIMIT $2`,
      [beforeId, size + 1]
    );
    const hasMore = rows.length > size;
    const items = rows.slice(0, size);
    return { items, nextBeforeId: hasMore ? items[items.length - 1].id : null };
  }

  /** Streams every row as CSV, oldest first, in batches (export works even when the licence is blocked). */
  async function* exportCsv() {
    const header = ['id', 'occurred_at', 'actor_id', 'actor_email', 'action', 'target_type', 'target_id', 'details', 'ip', 'request_id'];
    yield `${header.join(',')}\n`;
    let afterId = 0;
    for (;;) {
      const { rows } = await pool.query(
        `SELECT id, occurred_at, actor_id, actor_email, action, target_type, target_id, details::text AS details, host(ip) AS ip, request_id
           FROM audit_log WHERE id > $1 ORDER BY id LIMIT 1000`,
        [afterId]
      );
      if (!rows.length) return;
      for (const r of rows) {
        yield `${header.map((h) => csvCell(h === 'occurred_at' ? r[h].toISOString() : r[h])).join(',')}\n`;
      }
      afterId = rows[rows.length - 1].id;
    }
  }

  return { record, list, exportCsv };
}

/** Quotes a CSV cell and neutralises spreadsheet formulas (a cell starting with = + - @ is prefixed with '). */
function csvCell(value) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

module.exports = { createAuditService, csvCell };
