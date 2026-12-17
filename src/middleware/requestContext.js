'use strict';
const crypto = require('node:crypto');

/**
 * Gives every request an id (sent back in X-Request-Id and shown on error pages so a customer can quote it) and
 * writes one log line per request. The line holds no query string, body or cookie, so no personal data or tokens.
 */
function requestContext({ logger, quiet = false }) {
  return (req, res, next) => {
    const incoming = req.get('x-request-id');
    req.id = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    res.set('X-Request-Id', req.id);
    if (quiet) return next();
    const start = process.hrtime.bigint();
    const path = req.path; // read now: inside a mounted router req.path is relative to the mount point
    res.on('finish', () => {
      if (['/healthz', '/readyz'].includes(path) || /^\/(vendor|img|css|js)\//.test(path)) return;
      const ms = Math.round(Number(process.hrtime.bigint() - start) / 1e5) / 10;
      const fields = { method: req.method, path, status: res.statusCode, ms, requestId: req.id };
      if (res.statusCode >= 500) logger.error('request', fields);
      else logger.info('request', fields);
    });
    return next();
  };
}

module.exports = { requestContext };
