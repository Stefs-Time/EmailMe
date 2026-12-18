'use strict';
// The email engine writes its log lines as (fields, message), the framework's logger takes (message, fields).
// This puts the first in front of the second, so the engine's lines come out as the framework's JSON lines.

function engineLogger(logger, bindings = {}) {
  const write = (level) => (first, second) => {
    const fields = typeof first === 'object' && first !== null ? first : {};
    const message = typeof first === 'string' ? first : second || '';
    logger[level](message, { ...bindings, ...fields });
  };
  return {
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    debug: () => {},
    child: (more) => engineLogger(logger, { ...bindings, ...more }),
  };
}

module.exports = { engineLogger };
