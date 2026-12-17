'use strict';
// The admin-only pitch page (/admin/pitch): what this app does, written to show a customer's decision makers.
// Each app made from the framework replaces this content. Keep it plain and specific, and follow the voice rules in
// src/content/brand.js: services are quoted (no prices), no VAT wording, and the industries left out until August 2027.
module.exports = Object.freeze({
  headline: 'One solid starting point for every Axiom app',
  summary: 'Every Axiom app begins from the same tested base, so each new product starts secure, consistent and ready to run on day one.',
  outcomes: [
    { icon: 'shield-lock', title: 'Secure from the first screen', text: 'Strong password storage, protected sessions, roles checked on the server and a strict content policy.' },
    { icon: 'journal-check', title: 'Every change on record', text: 'An audit log that can only be added to, so you always know who did what and when.' },
    { icon: 'key', title: 'Licensed and accountable', text: 'Each app checks its licence with Axiom and keeps working through short outages.' },
    { icon: 'heart-pulse', title: 'Watched and healthy', text: 'Health checks, clear error references and graceful restarts on Railway.' },
  ],
  includes: [
    'Sign-in, password changes and four roles: Axiom support, administrator, staff and viewer',
    'User management for administrators',
    'Audit log with CSV export',
    'Licence status with a notice banner, and a clear contact screen if a licence lapses',
    'Health, readiness and version endpoints',
    'The Axiom look and feel, on every screen and phone size',
  ],
  nextStep: 'Talk to Axiom IT Solution about the app your team needs.',
});
