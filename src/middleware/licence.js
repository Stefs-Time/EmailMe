'use strict';
// Read-only mode while the licence is blocked: reads, sign-in, sign-out, password changes and data export still work;
// every other change is refused with 403 LICENCE_BLOCKED. Routes that must keep working add themselves to ALLOWED.
// /admin/licence/check is allowed so Axiom support can unlock the app as soon as a licence is restored; the route
// itself still requires the support role.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ALLOWED_WHEN_BLOCKED = new Set(['/login', '/logout', '/account/password', '/admin/licence/check']);

function licenceGate(licence) {
  return (req, res, next) => {
    const state = licence.state();
    res.locals.licence = state;
    if (state.mode !== 'blocked' || SAFE_METHODS.has(req.method) || ALLOWED_WHEN_BLOCKED.has(req.path)) return next();
    const err = new Error('Licence blocked');
    err.status = 403;
    err.code = 'LICENCE_BLOCKED';
    err.publicMessage = 'This app is read-only until its licence is restored. You can still view and export your data. Please contact Axiom IT Solution.';
    return next(err);
  };
}

module.exports = { licenceGate, ALLOWED_WHEN_BLOCKED };
