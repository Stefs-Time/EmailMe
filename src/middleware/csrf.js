'use strict';
// Synchronizer-token CSRF protection. The token lives in the server-side session and
// must be echoed back in the `_csrf` form field (or `x-csrf-token` header) on unsafe methods.
const crypto = require('node:crypto');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function csrfToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
  return req.session.csrfToken;
}

function csrfProtection(req, res, next) {
  // Lazily create the token only when a view asks for it, so plain page views don't create sessions.
  res.locals.csrfToken = () => csrfToken(req);
  if (SAFE_METHODS.has(req.method)) return next();
  const expected = req.session?.csrfToken;
  const provided = req.body?._csrf || req.get('x-csrf-token');
  if (!expected || typeof provided !== 'string' || !timingSafeEqualStr(expected, provided)) {
    const err = new Error('Invalid or missing CSRF token');
    err.status = 403;
    err.code = 'CSRF';
    return next(err);
  }
  return next();
}

function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

module.exports = { csrfProtection, csrfToken };
