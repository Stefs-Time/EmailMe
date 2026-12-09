'use strict';

/** Application error that maps cleanly onto the JSON error envelope. */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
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
/** A numeric id in a URL path (/api/campaigns/:id). */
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

module.exports = { AppError, badRequest, validation, unauthorized, forbidden, notFound, conflict, upstream, parse, idParam };
