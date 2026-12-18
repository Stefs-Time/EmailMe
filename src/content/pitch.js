'use strict';
// The admin-only pitch page (/admin/pitch): what Axiom Mail does, written to show a customer's decision makers.
// Keep it plain and specific, and follow the voice rules in src/content/brand.js: services are quoted (no prices),
// no VAT wording, and the industries left out until August 2027.
module.exports = Object.freeze({
  headline: 'Email your customers with confidence, and with the records to prove it',
  summary: 'Axiom Mail keeps your contacts, their consent and every email you send in one place of your own, so your team can reach the right people and you can show exactly who agreed to hear from you.',
  outcomes: [
    { icon: 'person-check', title: 'Consent on record', text: 'Every contact carries where they came from and when they agreed. Unsubscribes and complaints are honoured at once and can never be emailed by mistake.' },
    { icon: 'send-check', title: 'Campaigns that land', text: 'A drag-and-drop editor, tests before sending, A/B subject lines, scheduling and paced sending through your own mail server.' },
    { icon: 'shield-check', title: 'A clean sender reputation', text: 'Bounces and complaints are read and sorted automatically. Bad addresses are held back before they harm your delivery.' },
    { icon: 'bar-chart-line', title: 'Answers, not guesses', text: 'Opens, clicks, bounces and unsubscribes for every campaign, with the people behind each number one click away.' },
  ],
  includes: [
    'Contacts, lists and rule-based segments, with CSV import that checks and classifies every row',
    'Sign-up forms with double opt-in for your website',
    'Campaigns, welcome and follow-up automations, and an image library',
    'A shared inbox for replies, with assignment and notes',
    'Suppression list, review queue and full consent history for POPIA',
    'Campaign, audience, deliverability and usage reports, with CSV and PDF export',
    'Four roles (Axiom support, administrator, staff and viewer) and an audit log that can only be added to',
    'Your own database and deployment: your contacts are never mixed with another company\'s',
  ],
  nextStep: 'Talk to Axiom IT Solution about setting up Axiom Mail for your team.',
});
