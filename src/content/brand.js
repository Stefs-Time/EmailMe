'use strict';
// The Axiom brand, written for people. The brand page (/) renders this file, and public/css/app.css repeats the
// colour values as CSS variables because CSS can't import JavaScript; test/brand.test.js fails if the two drift.
// Source: the Axiom website's docs/BRAND_AND_ENGINEERING.md. Change both together.

const core = Object.freeze([
  { name: 'Axiom Blue', token: '--ax-blue', hex: '#00AEEF', meaning: 'Innovation and trust', use: 'Main buttons, links, small labels above headings, icons, the thing you want people to look at.', contrast: '7.6:1 on Deep Space' },
  { name: 'Deep Space', token: '--ax-space', hex: '#0A0F14', meaning: 'Stability and focus', use: 'The page background, and the text colour on blue and cyan buttons.', contrast: 'Background' },
  { name: 'Steel Silver', token: '--ax-silver', hex: '#C0C6D4', meaning: 'Precision and quality', use: 'Structure: secondary text, strong borders and the wordmark.', contrast: '11.2:1 on Deep Space' },
  { name: 'Electric Cyan', token: '--ax-cyan', hex: '#00E5FF', meaning: 'Energy and progress', use: 'Hover states, highlights, glows, focus rings and anything live.', contrast: '12.5:1 on Deep Space' },
]);

const derived = Object.freeze([
  { name: 'Panel', token: '--ax-panel', value: '#111A24', use: 'Cards and panels' },
  { name: 'Raised panel', token: '--ax-panel-2', value: '#16212E', use: 'Raised panels, the start of a card gradient, menu hover' },
  { name: 'Hairline', token: '--ax-line', value: 'rgba(192, 198, 212, .14)', use: 'Thin borders and dividers' },
  { name: 'Muted text', token: '--ax-muted', value: '#9AA3B5', use: 'Secondary text (7.6:1 on Deep Space)' },
  { name: 'Body text', token: '--ax-text', value: '#E6EAF2', use: 'Everyday reading text (16:1)' },
  { name: 'Field', token: '--ax-field', value: '#0E151D', use: 'Inputs and sunken areas, one step below the page' },
  { name: 'Footer', token: '--ax-deep', value: '#070B10', use: 'The deepest surface, used for the footer' },
]);

const status = Object.freeze([
  { name: 'Success', hex: '#6EE7A0', example: 'Paid' },
  { name: 'Warning', hex: '#F5C451', example: 'Due soon' },
  { name: 'Danger', hex: '#FF8A8A', example: 'Overdue' },
  { name: 'Information', hex: '#00E5FF', example: 'New' },
]);

const colourRules = Object.freeze([
  'Text on an Axiom Blue or Electric Cyan button is always Deep Space, never white. White on blue is too faint to read comfortably.',
  'Cyan means energy and interaction. If everything glows, nothing does: at most one glowing thing per screen when nobody is touching it.',
  'Status colours only ever appear with a word next to them. Colour alone never carries the meaning.',
  'Axiom apps are dark. A light theme is not part of the brand yet.',
]);

const type = Object.freeze({
  family: 'Montserrat',
  stack: "'Montserrat', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
  emailStack: 'Montserrat, Arial, Helvetica, sans-serif',
  weights: [
    { weight: 300, name: 'Light', use: 'Lead paragraphs under a main heading' },
    { weight: 400, name: 'Regular', use: 'Everyday text' },
    { weight: 600, name: 'Semi-bold', use: 'Headings, labels and buttons' },
    { weight: 700, name: 'Bold', use: 'The main page heading and the AXIOM wordmark' },
  ],
  rules: [
    'Montserrat is served from the app itself, never from a font website, and only the four weights above.',
    'Headings are semi-bold with slightly tight letter spacing. The page\'s main heading is bold.',
    'Small labels above headings are upper case, widely spaced and in Axiom Blue.',
    'The tagline is upper case and very widely spaced, in Steel Silver with blue dots between the words.',
    'Codes, keys and reference numbers use the system\'s fixed-width font.',
  ],
});

const logo = Object.freeze({
  files: [
    { label: 'Full logo', path: '/img/logo-full.webp', use: 'Sign-in pages and large brand moments' },
    { label: 'Emblem', path: '/img/emblem.webp', use: 'App icons, small spaces, the navigation bar' },
    { label: 'Wordmark', path: '/img/wordmark.webp', use: 'Next to the emblem when space is wide and short' },
    { label: 'Email emblem', path: '/img/email/axiom-emblem-v1.jpg', use: 'The top of every email. Bump v1 in the name when it changes: mail clients keep old pictures by address' },
    { label: 'Link preview', path: '/img/og-default.jpg', use: 'The picture shown when someone shares a link to the app (1200 by 630)' },
  ],
  rules: [
    'Only on dark backgrounds. The logo\'s black field disappears on Deep Space; never put it on light or busy backgrounds.',
    'Don\'t stretch, recolour, rotate or add effects to the logo.',
    'Leave clear space around it at least as wide as the emblem\'s core.',
    'Icons are Bootstrap Icons in the outline style, in Axiom Blue, inside a rounded tile.',
    'Pictures are abstract: circuits, light and data. No stock photos of people and no client logos.',
    'Background art is circuit traces: animated light pulses on wide screens, the still version on phones and when someone\'s device asks for less motion. Text always sits on a darker layer over the art, so lines never cross words.',
  ],
});

const shape = Object.freeze([
  { name: 'Cards', value: '14 px corners' },
  { name: 'Icon tiles and messages', value: '12 px corners' },
  { name: 'Small tiles', value: '10 px corners' },
  { name: 'Buttons and inputs', value: '6 px corners' },
  { name: 'Borders', value: '1 px hairline; blue when active or hovered' },
  { name: 'Depth', value: 'Comes from light (blue and cyan glows), never grey drop shadows' },
  { name: 'Spacing', value: 'Generous: sections breathe, cards have comfortable padding, mobile first' },
]);

const motion = Object.freeze([
  'The feeling is systems coming alive: things light up, connect and settle. Never bouncy or playful.',
  'Quick changes (a button turning cyan) take 0.15 to 0.25 seconds; light effects take 0.45 to 0.8 seconds.',
  'Only movement and fades, which keeps every screen fast on a cheap phone.',
  'Four flows carry meaning, and are used only when that meaning is true: parallax is depth, construct is arrival, destroy is removal, explode is release. The design system (/design) shows each one.',
  'Nothing lasts longer than about a second, and nothing a person needs is only in the motion.',
  'When someone\'s device asks for less motion, every animation stops.',
  'Every hover effect has the same keyboard focus effect: a 2 px Electric Cyan outline with a little space around it.',
  'Every screen still works with JavaScript turned off.',
]);

const voice = Object.freeze([
  { rule: 'Plain, confident and specific.', example: '"We become your IT team", not buzzwords.' },
  { rule: 'South African English.', example: 'Organisation, colour, licence (as a noun), programme.' },
  { rule: 'Rand written with a space for thousands.', example: 'R 1 499.50' },
  { rule: 'Times in South African time.', example: '08:00 to 17:00 SAST' },
  { rule: 'Clients stay anonymous.', example: 'Never name a client, a former employer, a supplier tier or a certification.' },
  { rule: 'Services are quoted.', example: 'Only the Axiom website shows a few starting prices, from its price list. Never a rate card, costs or margins; products link to their own pricing.' },
  { rule: 'No VAT wording.', example: 'Axiom is not VAT-registered: no "incl. VAT" and no VAT number.' },
  { rule: 'Until the end of August 2027, leave out three industries.', example: 'No wording about food manufacturing plants, cold store management or yield management. Show the same capability for retail, liquor, cannabis, beauty and other industries.' },
  { rule: 'Talk about what the software does for people.', example: 'Never about how it was made or which tools made it.' },
  { rule: 'Contact details stay blank until they are confirmed.', example: 'No placeholder phone numbers.' },
]);

const accessibility = Object.freeze([
  'Every input has a visible label, and every error says how to fix it.',
  'Everything can be reached and used with a keyboard, in a sensible order.',
  'Text contrast meets WCAG 2.2 AA at least; the palette above is chosen to pass comfortably.',
  'Headings follow the page\'s structure, and images that carry meaning have a text alternative.',
  'A "Skip to content" link is the first thing a keyboard user reaches.',
]);

module.exports = Object.freeze({
  name: 'Axiom',
  fullName: 'Axiom IT Solution',
  tagline: ['Structure', 'Innovate', 'Transform'],
  feel: 'Technological, connected and precise. Dark deep-space surfaces, silver structure, and blue and cyan energy moving along circuit lines. Edgy and futuristic, but calm enough to read for hours, and always fast.',
  core,
  derived,
  status,
  colourRules,
  type,
  logo,
  shape,
  motion,
  voice,
  accessibility,
});
