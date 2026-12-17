'use strict';
// While the licence is blocked the app does not run: every page answers with the licence screen ("Contact Axiom IT
// Solution", spec §7) and the API with 403 LICENCE_BLOCKED. There is no way past it. What stays open:
//   * the licence screen itself and its "Try again", so a restored licence unlocks the app at once;
//   * sign-in, sign-out and the password page, so an administrator can reach the two things below;
//   * the admin licence page, and the audit log export: a customer can always take their records with them.
// An app that holds its customers' own data adds its export routes with allowWhenBlocked() (see docs/LICENSING.md).
// Health checks and static files are served before this gate and are never blocked.
const { wantsJson } = require('./errors');

const OPEN_WHEN_BLOCKED = new Set([
  '/licence', '/licence/retry', '/login', '/logout', '/account/password', '/privacy',
  '/admin/licence', '/admin/licence/check', '/admin/audit.csv',
]);

/** Keeps a route working while the licence is blocked. Only for exports of the customer's own data. */
const allowWhenBlocked = (...paths) => paths.forEach((p) => OPEN_WHEN_BLOCKED.add(p));

function licenceGate(licence) {
  return (req, res, next) => {
    const state = licence.state();
    res.locals.licence = state;
    if (state.mode !== 'blocked' || OPEN_WHEN_BLOCKED.has(req.path)) return next();
    if (wantsJson(req)) {
      const err = new Error('Licence blocked');
      err.status = 403;
      err.code = 'LICENCE_BLOCKED';
      err.publicMessage = `${state.screen.title}. ${state.screen.body} ${state.screen.contact}`;
      return next(err);
    }
    res.set('Cache-Control', 'no-store');
    return res.status(403).render('licence/blocked', { title: state.screen.title });
  };
}

module.exports = { licenceGate, allowWhenBlocked, OPEN_WHEN_BLOCKED };
