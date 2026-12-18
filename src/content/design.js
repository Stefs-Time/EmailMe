'use strict';
// The Axiom design system, written for people. The /design pages render this file. Token values are repeated in
// public/css/app.css because CSS can't import JavaScript; test/design.test.js fails if the two drift.
// The brand itself (colours, type, logo, voice) lives in brand.js; this file covers how screens are built and moved.

const pages = Object.freeze([
  { slug: 'components', title: 'Components', group: 'Build', icon: 'bi-ui-checks-grid', summary: 'Buttons, forms, cards, badges, messages, tables and navigation, in every state.' },
  { slug: 'charts', title: 'Charts and figures', group: 'Build', icon: 'bi-bar-chart-line', charts: true, summary: 'Figures, trend lines, line, bar and donut charts, gauges and meters, with their colour order.' },
  { slug: 'patterns', title: 'Screen patterns', group: 'Build', icon: 'bi-layout-text-window-reverse', charts: true, summary: 'Whole screens put together: a dashboard, a list, a form, an empty page.' },
  { slug: 'motion', title: 'Motion basics', group: 'Move', icon: 'bi-wind', summary: 'Timing, easing, reveal on scroll, hover and focus, and the few things allowed to move all the time.' },
  { slug: 'parallax', title: 'Parallax', group: 'Move', icon: 'bi-layers', summary: 'Depth: layers that move at different speeds with the scroll or the pointer, and pinned scenes.' },
  { slug: 'construct', title: 'Construct', group: 'Move', icon: 'bi-bricks', summary: 'Something arrives: it assembles, materialises, switches on or is drawn.' },
  { slug: 'destroy', title: 'Destroy', group: 'Move', icon: 'bi-x-diamond', summary: 'Something is removed: it shatters, dissolves, switches off or closes up.' },
  { slug: 'explode', title: 'Explode', group: 'Move', icon: 'bi-stars', summary: 'Something bursts or comes apart: a win worth marking, or a look at what a thing is made of.' },
]);

// Token tables. Each value must appear in public/css/app.css exactly as written here.
const spacing = Object.freeze([
  { token: '--ax-s-1', value: '.25rem', px: 4, use: 'Between an icon and its label' },
  { token: '--ax-s-2', value: '.5rem', px: 8, use: 'Between buttons in a row, inside badges' },
  { token: '--ax-s-3', value: '.75rem', px: 12, use: 'Inside compact rows' },
  { token: '--ax-s-4', value: '1rem', px: 16, use: 'Default gap; padding of small cards' },
  { token: '--ax-s-5', value: '1.5rem', px: 24, use: 'Padding of cards; gap between cards' },
  { token: '--ax-s-6', value: '2rem', px: 32, use: 'Between groups inside a section' },
  { token: '--ax-s-7', value: '3rem', px: 48, use: 'Above and below a page header' },
  { token: '--ax-s-8', value: '4rem', px: 64, use: 'Above and below a section' },
  { token: '--ax-s-9', value: '6rem', px: 96, use: 'Large brand moments only' },
]);

const radius = Object.freeze([
  { token: '--ax-r-sm', value: '6px', cls: 'ax-rd-sm', use: 'Buttons, inputs, badges' },
  { token: '--ax-r-md', value: '10px', cls: 'ax-rd-md', use: 'Small tiles, menus, tooltips' },
  { token: '--ax-r-lg', value: '12px', cls: 'ax-rd-lg', use: 'Icon tiles, messages' },
  { token: '--ax-r-xl', value: '14px', cls: 'ax-rd-xl', use: 'Cards, dialogs' },
]);

const timing = Object.freeze([
  { token: '--ax-t-fast', value: '.15s', use: 'A colour change: button hover, link hover, a field gaining focus' },
  { token: '--ax-t', value: '.25s', use: 'Small movement: a card lifting, a menu opening' },
  { token: '--ax-t-slow', value: '.6s', use: 'Light effects and things arriving on scroll' },
  { token: '--ax-t-flow', value: '.9s', use: 'Construct, destroy and explode flows. Nothing takes longer than about a second' },
]);

const easing = Object.freeze([
  { token: '--ax-ease', value: 'cubic-bezier(.2, .7, .2, 1)', name: 'Settle', use: 'Arriving: quick start, soft landing. The default' },
  { token: '--ax-ease-in', value: 'cubic-bezier(.6, 0, .9, .4)', name: 'Leave', use: 'Going away: slow start, quick exit' },
  { token: '--ax-ease-io', value: 'cubic-bezier(.65, 0, .35, 1)', name: 'Travel', use: 'Moving from one place to another and staying on screen' },
]);

const series = Object.freeze([
  { token: '--ax-series-1', hex: '#00ABEB', name: 'Blue' },
  { token: '--ax-series-2', hex: '#E76624', name: 'Orange' },
  { token: '--ax-series-3', hex: '#00A888', name: 'Aqua' },
  { token: '--ax-series-4', hex: '#D28E05', name: 'Amber' },
  { token: '--ax-series-5', hex: '#E24D8B', name: 'Magenta' },
  { token: '--ax-series-6', hex: '#9887EF', name: 'Violet' },
]);

const buttons = Object.freeze([
  { name: 'Main action', cls: 'btn btn-primary', use: 'The one thing this screen is for. One per screen.' },
  { name: 'Second action', cls: 'btn btn-outline-light', use: 'The alternative next to the main action: Cancel, Back, Export.' },
  { name: 'Accent outline', cls: 'btn btn-outline-primary', use: 'A second action that should still draw the eye, such as "Add another".' },
  { name: 'Quiet', cls: 'btn btn-ghost', use: 'Actions inside toolbars, table rows and cards.' },
  { name: 'Remove', cls: 'btn btn-outline-danger', use: 'Starts something that deletes or cancels. Always asks before it acts.' },
  { name: 'Confirm removal', cls: 'btn btn-danger', use: 'Only inside the confirmation, for the final "Yes, delete".' },
  { name: 'Positive', cls: 'btn btn-success', use: 'Approve or mark as done, where blue would be confused with "continue".' },
  { name: 'Link', cls: 'btn btn-link', use: 'An action that reads as part of a sentence.' },
]);

const chartRules = Object.freeze([
  'Decide what the number has to say first. One number is a figure, not a chart; change over time is a line; comparing a few named things is a bar; parts of one whole are a donut with at most six parts.',
  'Series colours are used in their fixed order and never skipped or shuffled. The same thing keeps the same colour on every screen.',
  'At most six series. More than that becomes "Other", or several small charts.',
  'One value axis per chart. Two measures with different scales get two charts side by side.',
  'Text is never drawn in a series colour. A coloured mark next to the text carries the meaning.',
  'Status colours (green, amber, red) are never used as a series colour, and always come with a word.',
  'Charts are glass: fills fade from the series colour to clear, lines carry a soft glow, and the read-out is a blurred glass panel. The card is `.ax-glass` over `.ax-ambient` light.',
  'Every chart answers the pointer: a read-out of the values under it, and the series picked out when its name in the legend is pointed at.',
  'Every chart can show its numbers as a table, and is drawn from that table.',
  'Money is written as R 12 400 with a space for thousands; times are South African time.',
]);

// The four flows. `means` is what the movement tells the person; that is what makes them consistent across apps.
const flows = Object.freeze({
  parallax: {
    means: 'Depth. Things nearer to you move more than things far away.',
    use: ['The top of a public or sign-in page, where the brand sets the scene.', 'A product story told while scrolling: one idea per step.', 'A single featured card that leans towards the pointer.'],
    avoid: ['Working screens: tables, forms, dashboards. Depth there is a distraction.', 'Text that moves at a different speed from the page: it becomes hard to read.', 'More than one pinned scene on a page.'],
    how: ['Background layers move less than the page; nothing moves more than about 60 px.', 'Text always sits on its own layer above the art.', 'On phones, pinned scenes become ordinary stacked content.'],
  },
  construct: {
    means: 'Arrival. Something now exists that was not there before.',
    use: ['The first time a screen or a result appears.', 'Something the person just created: a new record, a generated report.', 'The main heading of a brand page.'],
    avoid: ['Content that was already on the screen. Rebuilding it says "this is new" when it is not.', 'Every card on a busy page. Build the one that matters and let the rest fade in.', 'Anything the person is waiting to read: the flow ends within a second.'],
    how: ['Pieces come in from below and from the left, and settle. Nothing overshoots.', 'The finished element is exactly the ordinary element: the flow leaves nothing behind.', 'Build once. Coming back to a page does not replay it.'],
  },
  destroy: {
    means: 'Removal. Something is gone and will not be back.',
    use: ['After a confirmed delete, as the visible proof that it happened.', 'Dismissing a message or closing a session.', 'Rows leaving a list: the gap closes so the list stays tidy.'],
    avoid: ['Before the server has confirmed. Destroy plays after success, never as a guess.', 'Hiding or filtering. Things that still exist fade or slide away instead.', 'Shatter for everyday deletes: it is for rare, deliberate removals.'],
    how: ['Pieces fall or drift away from the point of action, and fade.', 'Destructive actions ask first, in words, with the consequence stated.', 'Where the action can be undone, offer "Undo" in a message straight after.'],
  },
  explode: {
    means: 'Release. Energy let go: a milestone reached, or a thing opened up to show its parts.',
    use: ['A genuine win: the last step of a setup, a target met, a first sale.', 'An exploded view that separates the layers of a product so each can be named.', 'A deliberate, dramatic change of scene on a brand page.'],
    avoid: ['Everyday saves. A quiet "Saved" message is right for those.', 'Errors and warnings: an explosion reads as celebration.', 'More than once per task. Repeated, it stops meaning anything.'],
    how: ['Sparks are Axiom Blue, Electric Cyan, silver and white, and fade within a second.', 'An exploded view moves apart smoothly and holds still so labels can be read.', 'Nothing flashes: brightness changes are gentle and brief.'],
  },
});

const constructTypes = Object.freeze([
  { type: 'tiles', name: 'Assemble', what: 'Shards fly in from around the element and lock together.', when: 'A hero card, a result, a generated document.' },
  { type: 'materialise', name: 'Materialise', what: 'A sweep of light draws the element as particles gather into it.', when: 'Something produced by the system: a report, a scan result.' },
  { type: 'boot', name: 'Switch on', what: 'A point opens into a line, then into the panel.', when: 'Panels, dialogs and device-like displays.' },
  { type: 'wire', name: 'Blueprint', what: 'The outline is drawn, then the contents fade in.', when: 'Plans becoming real: a quote, a layout, a new setup.' },
  { type: 'chars', name: 'Letters', what: 'The letters of a heading drop into place.', when: 'One main heading on a brand page.' },
  { type: 'decode', name: 'Decode', what: 'Random characters resolve into the words, left to right.', when: 'Codes, references and short technical labels.' },
  { type: 'expand', name: 'Open up', what: 'A gap opens in a list and the row slides in.', when: 'A new row joining a list. The everyday one.' },
]);

const destroyTypes = Object.freeze([
  { type: 'collapse', name: 'Close up', what: 'The row slides out and the gap closes.', when: 'Deleting a row from a list. The everyday one.' },
  { type: 'dissolve', name: 'Dissolve', what: 'The element is wiped away as dust drifts off it.', when: 'Dismissing a message, clearing a result.' },
  { type: 'powerdown', name: 'Switch off', what: 'The panel squeezes to a bright line, then a point.', when: 'Closing a panel, ending a session, disconnecting a device.' },
  { type: 'shatter', name: 'Shatter', what: 'The element breaks into shards that fall away.', when: 'Rare, deliberate, permanent removal.' },
  { type: 'scatter', name: 'Scatter', what: 'The letters of a line lose their grip and fall.', when: 'Brand pages only: retiring a heading before the next appears.' },
]);

const motionRules = Object.freeze([
  'Motion explains: where something came from, where it went, what just changed. If it explains nothing, leave it out.',
  'One moving thing at a time. When a flow is playing, the rest of the screen is still.',
  'Nothing a person needs is ever only in the motion. Every screen reads the same with movement switched off.',
  'When a device asks for less motion, every flow jumps to its end state and parallax stops.',
  'Flows never block. Buttons and links work while something is still moving.',
  'Phones get the same meaning with less travel: shorter distances, no pinned scenes.',
]);

module.exports = Object.freeze({ pages, spacing, radius, timing, easing, series, buttons, chartRules, flows, constructTypes, destroyTypes, motionRules });
