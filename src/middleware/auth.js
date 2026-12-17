'use strict';
// Sessions and roles. Every protected route checks the role on the server; hiding a link is never the control.

/** Roles from most to least powerful. support is Axiom's own support staff; admin is the customer's administrator. */
const ROLE_RANK = Object.freeze({ support: 4, admin: 3, staff: 2, viewer: 1 });
const ROLE_LABELS = Object.freeze({ support: 'Axiom support', admin: 'Administrator', staff: 'Staff', viewer: 'Viewer' });

/** Loads the signed-in user on every request. A deactivated user is signed out at once. */
function loadUser(users) {
  return async (req, res, next) => {
    res.locals.currentUser = null;
    const id = req.session?.userId;
    if (!id) return next();
    const user = await users.findById(id);
    if (!user || !user.is_active) {
      delete req.session.userId;
      return next();
    }
    req.user = user;
    res.locals.currentUser = user;
    return next();
  };
}

function requireAuth(req, res, next) {
  if (req.user) return next();
  if (req.accepts(['html', 'json']) === 'json') {
    const err = new Error('Sign in required');
    err.status = 401;
    return next(err);
  }
  req.session.returnTo = safeReturnPath(req.originalUrl);
  return res.redirect('/login');
}

/** Allows the named role and every role above it (requireRole('admin') lets support in too). */
function requireRole(minimum) {
  return (req, res, next) => {
    if (!req.user) return requireAuth(req, res, next);
    if ((ROLE_RANK[req.user.role] || 0) < ROLE_RANK[minimum]) {
      const err = new Error('Forbidden');
      err.status = 403;
      return next(err);
    }
    return next();
  };
}

/** A user whose password was set by an administrator must choose their own before doing anything else. */
function requirePasswordChange(req, res, next) {
  if (!req.user?.must_change_password) return next();
  if (['/account/password', '/logout'].includes(req.path) || req.method === 'HEAD') return next();
  if (req.accepts(['html', 'json']) === 'json') {
    const err = new Error('Password change required');
    err.status = 403;
    err.publicMessage = 'Change your password before you continue.';
    return next(err);
  }
  return res.redirect('/account/password');
}

/** Only same-site relative paths, so a crafted link can't redirect someone to another site after sign-in. */
function safeReturnPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  return value;
}

/** A new session id on sign-in prevents session fixation. */
function signIn(req, user) {
  const returnTo = safeReturnPath(req.session.returnTo);
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = user.id;
      return req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve(returnTo)));
    });
  });
}

function signOut(req) {
  return new Promise((resolve) => req.session.destroy(() => resolve()));
}

const atLeast = (user, role) => Boolean(user && (ROLE_RANK[user.role] || 0) >= ROLE_RANK[role]);

module.exports = { loadUser, requireAuth, requireRole, requirePasswordChange, signIn, signOut, safeReturnPath, atLeast, ROLE_RANK, ROLE_LABELS };
