// Shared wording and judgements for campaign results (campaign report and Campaign performance).
import { html, pct } from './ui.js';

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
  if (value === null || value === undefined || baseline === null || baseline === undefined) return html`<span class="text-muted-2">–</span>`;
  const d = Math.round((value - baseline) * 10) / 10;
  if (Math.abs(d) < 0.1) return html`<span class="text-muted-2">same</span>`;
  const good = (d > 0) === HIGHER_IS_BETTER.has(key);
  return html`<span class="diff ${good ? 'good' : 'bad'}"><i class="bi bi-arrow-${d > 0 ? 'up' : 'down'}-short" aria-hidden="true"></i>${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts<span class="visually-hidden"> (${good ? 'better' : 'worse'})</span></span>`;
}

/**
 * Deliverability checks with published thresholds. Complaint limits follow the Gmail and Yahoo bulk
 * sender guidelines (keep below 0.1%, never reach 0.3%); bounce limits are common list-hygiene practice.
 */
export function healthChecks(rates) {
  const out = [];
  if (rates.bounce !== null) {
    if (rates.bounce >= 5) out.push(['bad', `Bounce rate ${pct(rates.bounce)} is high. Remove invalid addresses before the next send; mailbox providers may start filtering your mail.`]);
    else if (rates.bounce >= 2) out.push(['warn', `Bounce rate ${pct(rates.bounce)} is above 2%. Check where these contacts came from.`]);
    else out.push(['good', `Bounce rate ${pct(rates.bounce)} is healthy (below 2%).`]);
  }
  if (rates.complaint !== null) {
    if (rates.complaint >= 0.3) out.push(['bad', `Complaint rate ${pct(rates.complaint)} is at or above 0.3%, the level at which Gmail and Yahoo filter or block bulk mail.`]);
    else if (rates.complaint >= 0.1) out.push(['warn', `Complaint rate ${pct(rates.complaint)} is above the recommended 0.1%. Check consent and how often this audience is emailed.`]);
    else out.push(['good', `Complaint rate ${pct(rates.complaint)} is below the recommended 0.1%.`]);
  }
  return out;
}

export function healthList(checks) {
  const icon = { good: 'check-circle-fill', warn: 'exclamation-triangle-fill', bad: 'x-octagon-fill' };
  return html`<ul class="health-list">${checks.map(([lvl, text]) => html`<li class="${lvl}"><i class="bi bi-${icon[lvl]}" aria-hidden="true"></i><span>${text}</span></li>`)}</ul>`;
}

/** "3.2 points higher" / "0.4 points lower" / "the same". */
export function compareWords(value, baseline) {
  if (value === null || baseline === null) return null;
  const d = Math.round((value - baseline) * 10) / 10;
  if (Math.abs(d) < 0.1) return 'about the same';
  return `${Math.abs(d).toFixed(1)} points ${d > 0 ? 'higher' : 'lower'}`;
}
