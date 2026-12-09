'use strict';

/**
 * Plain-language wording for campaign results, shared by the screens (via the JSON API) and the PDF report, so both
 * always say the same thing.
 */

const nf = new Intl.NumberFormat('en-ZA');
const num = (n) => (n === null || n === undefined ? '–' : nf.format(Number(n)));
const pct = (n) => (n === null || n === undefined ? '–' : `${Number(n).toFixed(1)}%`);
const plural = (n, one, many) => (n === 1 ? one : many);

/** "3.2 points higher" / "0.4 points lower" / "about the same". */
function compareWords(value, baseline) {
  if (value === null || value === undefined || baseline === null || baseline === undefined) return null;
  const d = Math.round((value - baseline) * 10) / 10;
  if (Math.abs(d) < 0.1) return 'about the same';
  return `${Math.abs(d).toFixed(1)} points ${d > 0 ? 'higher' : 'lower'}`;
}

/**
 * Deliverability checks as [level, text] with level good | warn | bad. Complaint limits follow the Gmail and Yahoo
 * bulk sender guidelines (keep below 0.1%, never reach 0.3%); bounce limits are common list-hygiene practice.
 */
function healthChecks(rates) {
  const out = [];
  if (rates.bounce !== null && rates.bounce !== undefined) {
    if (rates.bounce >= 5) out.push(['bad', `Bounce rate ${pct(rates.bounce)} is high. Remove invalid addresses before the next send; mailbox providers may start filtering your mail.`]);
    else if (rates.bounce >= 2) out.push(['warn', `Bounce rate ${pct(rates.bounce)} is above 2%. Check where these contacts came from.`]);
    else out.push(['good', `Bounce rate ${pct(rates.bounce)} is healthy (below 2%).`]);
  }
  if (rates.complaint !== null && rates.complaint !== undefined) {
    if (rates.complaint >= 0.3) out.push(['bad', `Complaint rate ${pct(rates.complaint)} is at or above 0.3%, the level at which Gmail and Yahoo filter or block bulk mail.`]);
    else if (rates.complaint >= 0.1) out.push(['warn', `Complaint rate ${pct(rates.complaint)} is above the recommended 0.1%. Check consent and how often this audience is emailed.`]);
    else out.push(['good', `Complaint rate ${pct(rates.complaint)} is below the recommended 0.1%.`]);
  }
  return out;
}

/** Summary sentences for one campaign report. */
function campaignSummary(c, { benchmark, links, timing }) {
  const r = c.rates;
  if (!c.sent) return ['Nothing has been sent yet.'];
  const lines = [
    `Sent to ${num(c.sent)} of ${num(c.targeted)} recipients${c.pending ? ` (${num(c.pending)} still waiting)` : ''}; ${num(c.delivered)} were delivered (${pct(r.delivered)}).`,
    `${num(c.unique_opens)} ${plural(c.unique_opens, 'person', 'people')} opened it (${pct(r.open)}) and ${num(c.unique_clicks)} clicked a link (${pct(r.click)})${r.ctor !== null ? `, so ${pct(r.ctor)} of those who opened went on to click` : ''}.`,
    `${num(c.unsubscribes)} unsubscribed, ${num(c.complaints)} marked it as spam${c.replies ? ` and ${num(c.replies)} replied` : ''}.`,
  ];
  if (benchmark) {
    lines.push(`Compared with your previous ${benchmark.campaigns === 1 ? 'campaign' : `${benchmark.campaigns} campaigns`}, the open rate was `
      + `${compareWords(r.open, benchmark.rates.open)} and the click rate ${compareWords(r.click, benchmark.rates.click)}.`);
  }
  const top = links.find((l) => l.unique_clicks);
  if (top) lines.push(`The most clicked link was ${top.url} (${num(top.unique_clicks)} ${plural(top.unique_clicks, 'person', 'people')}).`);
  const opens = timing.filter((t) => t.kind === 'open');
  const all = opens.reduce((a, t) => a + t.n, 0);
  if (all >= 10) {
    const day = opens.filter((t) => ['1h', '6h', '24h'].includes(t.bucket)).reduce((a, t) => a + t.n, 0);
    lines.push(`${Math.round((day / all) * 100)}% of first opens happened within 24 hours of delivery.`);
  }
  return lines;
}

const PERIOD_WORDS = { 30: 'the last 30 days', 90: 'the last 90 days', 365: 'the last 12 months' };

/** The campaign with the highest value of a rate. */
const best = (list, key) => list.filter((c) => c.rates[key] !== null).reduce((a, c) => (!a || c.rates[key] > a.rates[key] ? c : a), null);

/** Summary sentences for Campaign performance. */
function performanceSummary(list, t, days) {
  if (!list.length) return [];
  const when = days ? `In ${PERIOD_WORDS[days] || `the last ${days} days`}` : 'In total';
  const lines = [
    `${when} you sent ${num(t.campaigns)} ${plural(t.campaigns, 'campaign', 'campaigns')}: ${num(t.sent)} emails, of which ${num(t.delivered)} were delivered (${pct(t.rates.delivered)}).`,
    `Overall, ${pct(t.rates.open)} opened and ${pct(t.rates.click)} clicked; ${num(t.unsubscribes)} ${plural(t.unsubscribes, 'person', 'people')} unsubscribed (${pct(t.rates.unsubscribe)}).`,
  ];
  if (list.length > 1) {
    const o = best(list, 'open');
    const k = best(list, 'click');
    const b = best(list, 'bounce');
    if (o) lines.push(`Highest open rate: ${o.name} (${pct(o.rates.open)}).`);
    if (k) lines.push(`Highest click rate: ${k.name} (${pct(k.rates.click)}).`);
    if (b && b.rates.bounce >= 2) lines.push(`Highest bounce rate: ${b.name} (${pct(b.rates.bounce)}). Check that list before sending to it again.`);
  }
  return lines;
}

module.exports = { healthChecks, campaignSummary, performanceSummary, compareWords, num, pct };
