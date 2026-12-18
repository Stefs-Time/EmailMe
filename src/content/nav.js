'use strict';
// The main menu. One menu for every screen: the working screens live on one page (/app) and are addressed by the
// part after the #, so a link here works from the admin pages too. `match` names the screen that marks the entry as
// current (public/js/mail/app.js); `perm` and `notPerm` are permissions from src/services/mail/permissions.js and
// `role` is a minimum framework role. The server checks every request again: this only decides what is shown.
const { can } = require('../services/mail/permissions');
const { ROLE_RANK } = require('../middleware/auth');

const MENU = Object.freeze([
  { label: 'Dashboard', href: '/app#/', match: 'dashboard' },
  { label: 'Contacts', items: [
    { label: 'Contacts', href: '/app#/contacts', icon: 'people', match: 'contact' },
    { label: 'Import', href: '/app#/import', icon: 'cloud-arrow-up', match: 'import', perm: 'imports:write' },
    // Viewers cannot import, but may still review what was imported.
    { label: 'Import history', href: '/app#/imports', icon: 'clock-history', match: 'imports', notPerm: 'imports:write' },
    { label: 'Lists', href: '/app#/lists', icon: 'card-list', match: 'lists' },
    { label: 'Segments', href: '/app#/segments', icon: 'funnel', match: 'segments' },
    { label: 'Sign-up forms', href: '/app#/forms', icon: 'ui-checks', match: 'forms' },
    { divider: true },
    { label: 'Review queue', href: '/app#/review', icon: 'hourglass-split', match: 'review', badge: 'review' },
    { label: 'Suppression list', href: '/app#/suppression', icon: 'slash-circle', match: 'suppression' },
  ] },
  { label: 'Email', badge: 'inbox', items: [
    { label: 'Inbox', href: '/app#/inbox', icon: 'inbox', match: 'inbox', badge: 'inbox', perm: 'inbox:read' },
    { label: 'Campaigns', href: '/app#/campaigns', icon: 'send', match: 'campaign' },
    { label: 'Automations', href: '/app#/automations', icon: 'diagram-3', match: 'automations' },
    { label: 'Images', href: '/app#/images', icon: 'images', match: 'images' },
  ] },
  { label: 'Insights', items: [
    { label: 'Campaign performance', href: '/app#/performance', icon: 'graph-up', match: 'performance' },
    { label: 'Audience and bounces', href: '/app#/reports', icon: 'bar-chart-line', match: 'reports' },
    { label: 'Mail usage', href: '/app#/usage', icon: 'envelope-paper', match: 'usage' },
    { label: 'Exports', href: '/app#/exports', icon: 'download', match: 'exports', perm: 'exports:read' },
  ] },
  { label: 'Help', items: [
    { label: 'Guides', href: '/app#/guides', icon: 'journal-text', match: 'guides' },
    { label: 'Product overview', href: '/app#/overview', icon: 'file-earmark-richtext', match: 'overview' },
  ] },
  { label: 'Admin', items: [
    { label: 'System health', href: '/app#/system', icon: 'heart-pulse', match: 'system', perm: 'system:read' },
    { label: 'Email settings', href: '/app#/settings', icon: 'gear', match: 'settings', perm: 'settings:manage' },
    { divider: true },
    { label: 'Users', href: '/admin/users', icon: 'person-gear', role: 'admin' },
    { label: 'Audit log', href: '/admin/audit', icon: 'shield-check', role: 'admin' },
    { label: 'Licence', href: '/admin/licence', icon: 'key', role: 'admin' },
    { label: 'Administration', href: '/admin', icon: 'sliders', role: 'admin' },
  ] },
]);

const allowed = (role, e) => (!e.perm || can(role, e.perm)) && (!e.notPerm || !can(role, e.notPerm))
  && (!e.role || (ROLE_RANK[role] || 0) >= ROLE_RANK[e.role]);

/** The menu for one role: entries the role can't use are left out, and so are groups and dividers left empty. */
function forRole(role) {
  const out = [];
  for (const entry of MENU) {
    if (!entry.items) { if (allowed(role, entry)) out.push(entry); continue; }
    const items = entry.items.filter((i) => i.divider || allowed(role, i))
      .filter((i, n, all) => !i.divider || (n > 0 && n < all.length - 1 && !all[n - 1].divider));
    while (items.length && items[items.length - 1].divider) items.pop();
    if (!items.some((i) => !i.divider)) continue;
    out.push({ ...entry, badge: entry.badge && items.some((i) => i.badge === entry.badge) ? entry.badge : null, items });
  }
  return out;
}

module.exports = { MENU, forRole };
