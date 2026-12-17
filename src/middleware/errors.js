'use strict';
// 404 and error handling. People see a plain message and a reference; the log gets the detail. Clients that ask for
// JSON get the standard error envelope: { success: false, error: { code, message, details, requestId } }.

/** Maps known low-level errors to HTTP statuses. */
function classify(err) {
  for (const s of [err.status, err.statusCode]) if (Number.isInteger(s) && s >= 400 && s < 600) return s;
  switch (err.code) {
    case '22P02': case '22003': case '22001': case '23514': return 400;
    case '23505': return 409;
    case 'ECONNREFUSED': case 'ETIMEDOUT': case 'ENOTFOUND': case '57P01': case '57P03': case '53300': return 503;
    default:
      return /timeout exceeded when trying to connect|Connection terminated/i.test(err.message || '') ? 503 : 500;
  }
}

const MESSAGES = {
  400: ['Bad request', 'The request could not be processed. Please check the form and try again.'],
  401: ['Sign in required', 'Please sign in and try again.'],
  403: ['Access denied', 'You don\'t have access to this page.'],
  404: ['Page not found', 'We couldn\'t find that page.'],
  409: ['Conflict', 'That change conflicts with existing data. Please refresh and try again.'],
  413: ['Too large', 'That submission is too large.'],
  422: ['Please check the form', 'Some details need attention.'],
  429: ['Slow down', 'Too many attempts. Please wait a few minutes and try again.'],
  503: ['Temporarily unavailable', 'We can\'t reach the database right now. Please try again in a minute.'],
  500: ['Something went wrong', 'Something went wrong on our side. Please try again shortly.'],
};

const wantsJson = (req) => req.path.startsWith('/api/') || req.accepts(['html', 'json']) === 'json';

function notFound(req, res) {
  if (wantsJson(req)) {
    return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Resource not found', details: [], requestId: req.id } });
  }
  return res.status(404).render('errors/error', { title: 'Page not found', status: 404, heading: MESSAGES[404][0], message: MESSAGES[404][1] });
}

function errorHandler(logger) {
  // Express recognises an error handler by its four arguments, so `_next` must stay.
  return (err, req, res, _next) => {
    const status = classify(err);
    if (status >= 500) logger.error('request failed', { method: req.method, path: req.path, status, requestId: req.id, err });
    else if (status !== 404) logger.warn('request refused', { method: req.method, path: req.path, status, requestId: req.id, code: err.code || null });
    if (res.headersSent) return req.socket?.destroy();

    const [heading, fallback] = MESSAGES[status] || MESSAGES[500];
    let message = fallback;
    if (status === 403 && err.code === 'CSRF') message = 'Your form expired. Please go back, refresh the page and try again.';
    else if (status < 500 && err.publicMessage) message = err.publicMessage;
    if (status === 503) res.set('Retry-After', '30');
    res.status(status);

    if (wantsJson(req)) {
      const code = err.code && /^[A-Z_]+$/.test(err.code) ? err.code : `HTTP_${status}`;
      return res.json({ success: false, error: { code, message, details: Array.isArray(err.details) ? err.details : [], requestId: req.id } });
    }
    return res.render('errors/error', { title: heading, status, heading, message }, (renderErr, html) => {
      if (renderErr) {
        logger.error('error page failed to render', { requestId: req.id, err: renderErr });
        return res.type('text/plain').send(`${heading}. ${message} (reference ${req.id})`);
      }
      return res.send(html);
    });
  };
}

module.exports = { notFound, errorHandler, classify, wantsJson };
