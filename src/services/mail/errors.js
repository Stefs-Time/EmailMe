'use strict';

/** Application error that maps cleanly onto the JSON error envelope. */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    // The framework's error handler shows publicMessage to the person (src/middleware/errors.js).
    this.publicMessage = message;
  }
}

const badRequest = (msg, details) => new AppError(400, 'BAD_REQUEST', msg, details);
const validation = (msg, details) => new AppError(422, 'VALIDATION_ERROR', msg, details);
const unauthorized = (msg = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', msg);
const forbidden = (msg = 'You do not have permission to do that') => new AppError(403, 'FORBIDDEN', msg);
const notFound = (msg = 'Not found') => new AppError(404, 'NOT_FOUND', msg);
const conflict = (msg, details) => new AppError(409, 'CONFLICT', msg, details);
const upstream = (msg, details) => new AppError(502, 'UPSTREAM_ERROR', msg, details);

/** Parses `data` with a zod schema, throwing a 422 with field details on failure. */
/** A numeric id in a URL path (/api/v1/campaigns/:id). */
const idParam = require('zod').z.coerce.number({ error: 'Not a valid id' }).int('Not a valid id').positive('Not a valid id');

function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    const details = r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    // A single value (e.g. an id in the URL) has no field name: its own message says more than "some fields".
    throw validation(details.length === 1 && !details[0].field ? details[0].message : 'Some fields are invalid', details);
  }
  return r.data;
}

/**
 * Last in the email API: answers in the JSON envelope with the message the email code wrote (also for a 502 from a
 * mail server, where the message is the useful part) and names upload problems. Anything else goes on to the
 * framework's error handler.
 */
function apiErrors(logger) {
  return (err, req, res, next) => {
    let e = err;
    if (err?.name === 'MulterError') {
      e = err.code === 'LIMIT_FILE_SIZE' ? new AppError(413, 'UPLOAD_ERROR', 'The file is too large') : new AppError(400, 'UPLOAD_ERROR', 'File upload failed');
    }
    if (!(e instanceof AppError) || res.headersSent) return next(err);
    if (e.status >= 500) logger.error('request failed', { method: req.method, path: req.path, status: e.status, requestId: req.id, err: e });
    return res.status(e.status).json({ success: false, error: { code: e.code, message: e.message, details: e.details ?? [], requestId: req.id } });
  };
}

module.exports = { apiErrors, AppError, badRequest, validation, unauthorized, forbidden, notFound, conflict, upstream, parse, idParam };
