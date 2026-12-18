'use strict';
// What each role may do in the email product. The roles are the framework's (src/middleware/auth.js): each one can do
// everything the role below it can. The check is made on the server for every request; the screens only hide what a
// role can't use.
//   viewer  dashboards, contacts, reports, the Inbox (read only)
//   staff   + edit contacts and lists, import, export, suppress, answer the Inbox, write and send campaigns
//   admin   + lift a suppression, erase a contact, delete a list, Settings (Axiom support can do the same)
const { ROLE_RANK } = require('../../middleware/auth');
const { unauthorized, forbidden } = require('./errors');

const PERMISSIONS = Object.freeze({
  'contacts:read': 'viewer',
  'reports:read': 'viewer',
  'inbox:read': 'viewer',
  'inbox:reply': 'staff',
  'contacts:write': 'staff',
  'lists:write': 'staff',
  'imports:write': 'staff',
  'exports:read': 'staff',
  'suppression:add': 'staff',
  'review:resolve': 'staff',
  'system:read': 'staff',
  'campaigns:write': 'staff',
  'campaigns:send': 'staff',
  'lists:delete': 'admin',
  'suppression:lift': 'admin',
  'contacts:erase': 'admin',
  'settings:manage': 'admin',
});

function can(role, permission) {
  const minimum = PERMISSIONS[permission];
  return Boolean(minimum) && (ROLE_RANK[role] || 0) >= ROLE_RANK[minimum];
}

const permissionsFor = (role) => Object.keys(PERMISSIONS).filter((p) => can(role, p));

/** Every email API route needs a signed-in person. `name` is the name the email code has always used. */
function requireApiUser(req, _res, next) {
  if (!req.user) return next(unauthorized());
  req.user.name = req.user.full_name;
  return next();
}

function requirePermission(permission) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!can(req.user.role, permission)) return next(forbidden());
    return next();
  };
}

module.exports = { PERMISSIONS, can, permissionsFor, requireApiUser, requirePermission };
