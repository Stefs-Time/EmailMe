'use strict';
// One JSON line per log entry, so Railway's log search can filter by level, request id or event.
// Never pass passwords, tokens, session ids or request bodies to the logger.
function createLogger({ quiet = false, stream = process.stdout, errStream = process.stderr } = {}) {
  const write = (level, msg, fields = {}) => {
    if (quiet && level !== 'error') return;
    const entry = { time: new Date().toISOString(), level, msg, ...fields };
    if (fields.err instanceof Error) entry.err = { message: fields.err.message, code: fields.err.code, stack: fields.err.stack };
    (level === 'error' ? errStream : stream).write(`${JSON.stringify(entry)}\n`);
  };
  return {
    info: (msg, fields) => write('info', msg, fields),
    warn: (msg, fields) => write('warn', msg, fields),
    error: (msg, fields) => write('error', msg, fields),
  };
}

module.exports = { createLogger };
