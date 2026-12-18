// Shared display pieces for campaign results (campaign report and Campaign performance). The wording of
// summaries and deliverability checks comes from the server (src/modules/reports/insights.js), shared with the PDF.
import { html } from './ui.js';

/** Rates where higher is better; for the rest (bounce, unsubscribe, complaint) lower is better. */
const HIGHER_IS_BETTER = new Set(['delivered', 'open', 'click', 'ctor']);

export const RATE_ROWS = [
  ['delivered', 'Delivered', 'of emails sent reached a mailbox'],
  ['open', 'Open rate', 'opened (indicative)'],
  ['click', 'Click rate', 'clicked a link'],
  ['ctor', 'Click-to-open', 'of openers clicked'],
  ['bounce', 'Bounce rate', 'could not be delivered'],
  ['unsubscribe', 'Unsubscribe rate', 'unsubscribed'],
  ['complaint', 'Complaint rate', 'marked it as spam'],
];

/** Difference in percentage points, coloured by whether the change is good. */
export function diffBadge(key, value, baseline) {
  if (value === null || value === undefined || baseline === null || baseline === undefined) return html`<span class="text-body-secondary">–</span>`;
  const d = Math.round((value - baseline) * 10) / 10;
  if (Math.abs(d) < 0.1) return html`<span class="text-body-secondary">same</span>`;
  const good = (d > 0) === HIGHER_IS_BETTER.has(key);
  return html`<span class="diff ${good ? 'good' : 'bad'}"><i class="bi bi-arrow-${d > 0 ? 'up' : 'down'}-short" aria-hidden="true"></i>${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts<span class="visually-hidden"> (${good ? 'better' : 'worse'})</span></span>`;
}

export function healthList(checks) {
  const icon = { good: 'check-circle-fill', warn: 'exclamation-triangle-fill', bad: 'x-octagon-fill' };
  return html`<ul class="health-list">${checks.map(([lvl, text]) => html`<li class="${lvl}"><i class="bi bi-${icon[lvl]}" aria-hidden="true"></i><span>${text}</span></li>`)}</ul>`;
}
