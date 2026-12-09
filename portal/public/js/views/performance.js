// Campaign performance: every campaign sent in a period, side by side, with totals, trends and a sortable table.
import { get, download } from '../api.js';
import { html, mount, $, num, pct, date, loading, empty } from '../ui.js';
import { lineChart, stackedBars, shortDay } from '../charts.js';
import { RATE_ROWS, healthChecks, healthList } from '../metrics.js';

const SMALL = 50; // sends below this are hidden by default: a few recipients give extreme rates
const PERIODS = [[30, '30 days'], [90, '90 days'], [365, '12 months'], [0, 'All time']];
const COLUMNS = [
  ['name', 'Campaign', (c) => c.name.toLowerCase()],
  ['started_at', 'Sent on', (c) => c.started_at],
  ['sent', 'Sent', (c) => c.sent],
  ['delivered', 'Delivered', (c) => c.rates.delivered],
  ['open', 'Opened', (c) => c.rates.open],
  ['click', 'Clicked', (c) => c.rates.click],
  ['ctor', 'Click-to-open', (c) => c.rates.ctor ?? -1],
  ['bounce', 'Bounced', (c) => c.rates.bounce],
  ['unsubscribe', 'Unsubscribed', (c) => c.rates.unsubscribe],
  ['complaint', 'Complaints', (c) => c.rates.complaint],
];

/** The campaign with the highest value of a rate. */
const best = (list, key) => list.filter((c) => c.rates[key] !== null)
  .reduce((a, c) => (!a || c.rates[key] > a.rates[key] ? c : a), null);

export async function render(el, ctx) {
  const q = ctx.query();
  const state = { days: Number(q.get('days') ?? 90), sort: 'started_at', dir: -1, small: false };
  if (!PERIODS.some(([d]) => d === state.days)) state.days = 90;
  let charts = [];

  mount(el, html`<div class="page-head"><div><h1>Campaign performance</h1><p>How your campaigns compare: delivery, opens, clicks and unsubscribes, campaign by campaign.</p></div>
    <div class="d-flex gap-2 flex-wrap align-items-center no-print">
      <div class="btn-group btn-group-sm" role="group" aria-label="Period">${PERIODS.map(([d, l]) => html`<button class="btn btn-outline-primary ${d === state.days ? 'active' : ''}" data-days="${d}" aria-pressed="${d === state.days}">${l}</button>`)}</div>
      <button class="btn btn-sm btn-light" data-act="print"><i class="bi bi-printer me-1"></i>Print or save as PDF</button>
      ${ctx.can('exports:read') ? html`<button class="btn btn-sm btn-outline-primary" data-act="csv"><i class="bi bi-download me-1"></i>Export all campaigns</button>` : ''}</div></div>
    <div id="body">${loading()}</div>`);

  const go = (href) => { location.hash = href; };
  const recipients = (c, outcome) => `#/details?kind=recipients&campaign=${c.id}&outcome=${outcome}`;
  const cellLink = (c, n, outcome, rate) => html`${n ? html`<a class="num-link" href="${recipients(c, outcome)}" aria-label="${num(n)} recipients of ${c.name}: ${outcome}. Show them">${num(n)}</a>` : '0'}${rate !== undefined ? html` <span class="small text-muted-2">${pct(rate)}</span>` : ''}`;

  function table(list, t) {
    const col = COLUMNS.find(([k]) => k === state.sort);
    const rows = [...list].sort((a, b) => { const x = col[2](a); const y = col[2](b); return (x > y ? 1 : x < y ? -1 : 0) * state.dir; });
    const flag = (cls) => (cls ? `num ${cls}` : 'num');
    return html`<div class="table-responsive"><table class="table table-sm table-hover align-middle mb-0 perf-table"><thead><tr>
      ${COLUMNS.map(([k, l]) => html`<th class="${k === 'name' ? '' : 'num'}" aria-sort="${k === state.sort ? (state.dir > 0 ? 'ascending' : 'descending') : 'none'}">
        <button class="sort-btn" data-sort="${k}">${l}${k === state.sort ? html` <i class="bi bi-caret-${state.dir > 0 ? 'up' : 'down'}-fill" aria-hidden="true"></i>` : ''}</button></th>`)}</tr></thead><tbody>
      ${rows.map((c) => html`<tr><td><a class="fw-semibold text-decoration-none" href="#/campaigns/${c.id}">${c.name}</a><div class="small text-muted-2 text-truncate subject-cell">${c.subject}</div></td>
        <td class="num text-nowrap">${date(c.started_at)}</td>
        <td class="num">${cellLink(c, c.sent, 'sent')}</td>
        <td class="num">${cellLink(c, c.delivered, 'delivered', c.rates.delivered)}</td>
        <td class="num">${cellLink(c, c.unique_opens, 'opened', c.rates.open)}</td>
        <td class="num">${cellLink(c, c.unique_clicks, 'clicked', c.rates.click)}</td>
        <td class="num">${pct(c.rates.ctor)}</td>
        <td class="${flag(c.rates.bounce >= 5 ? 'text-danger fw-semibold' : c.rates.bounce >= 2 ? 'text-warning-emphasis' : '')}">${cellLink(c, c.delivery_failures, 'bounced', c.rates.bounce)}</td>
        <td class="num">${cellLink(c, c.unsubscribes, 'unsubscribed', c.rates.unsubscribe)}</td>
        <td class="${flag(c.rates.complaint >= 0.3 ? 'text-danger fw-semibold' : c.rates.complaint >= 0.1 ? 'text-warning-emphasis' : '')}">${cellLink(c, c.complaints, 'complaint', c.rates.complaint)}</td></tr>`)}
      <tr class="total-row"><td>All ${num(t.campaigns)} campaigns</td><td></td><td class="num">${num(t.sent)}</td><td class="num">${num(t.delivered)} <span class="small">${pct(t.rates.delivered)}</span></td>
        <td class="num">${num(t.unique_opens)} <span class="small">${pct(t.rates.open)}</span></td><td class="num">${num(t.unique_clicks)} <span class="small">${pct(t.rates.click)}</span></td>
        <td class="num">${pct(t.rates.ctor)}</td><td class="num">${num(t.delivery_failures)} <span class="small">${pct(t.rates.bounce)}</span></td>
        <td class="num">${num(t.unsubscribes)} <span class="small">${pct(t.rates.unsubscribe)}</span></td><td class="num">${num(t.complaints)} <span class="small">${pct(t.rates.complaint)}</span></td></tr>
      </tbody></table></div>`;
  }

  async function load() {
    charts.forEach((c) => c.destroy());
    charts = [];
    mount($('#body', el), loading());
    const { data, meta } = await get(`/reports/performance?days=${state.days}&min_sent=${state.small ? 0 : SMALL}`);
    const list = data.campaigns;
    const t = data.totals;
    const period = PERIODS.find(([d]) => d === state.days)[1].toLowerCase();
    if (!list.length) {
      mount($('#body', el), html`<div class="card">${empty('graph-up', `No campaigns sent ${state.days ? `in the last ${period}` : 'yet'}`, 'Results appear here once a campaign starts sending.')}</div>`);
      return;
    }
    const bOpen = best(list, 'open');
    const bClick = best(list, 'click');
    const wBounce = best(list, 'bounce');
    const lines = [
      `${state.days ? `In the last ${period}` : 'In total'} you sent ${num(t.campaigns)} ${t.campaigns === 1 ? 'campaign' : 'campaigns'}: ${num(t.sent)} emails, of which ${num(t.delivered)} were delivered (${pct(t.rates.delivered)}).`,
      `Overall, ${pct(t.rates.open)} opened and ${pct(t.rates.click)} clicked; ${num(t.unsubscribes)} people unsubscribed (${pct(t.rates.unsubscribe)}).`,
    ];
    if (list.length > 1) {
      if (bOpen) lines.push(`Highest open rate: ${bOpen.name} (${pct(bOpen.rates.open)}).`);
      if (bClick) lines.push(`Highest click rate: ${bClick.name} (${pct(bClick.rates.click)}).`);
      if (wBounce && wBounce.rates.bounce >= 2) lines.push(`Highest bounce rate: ${wBounce.name} (${pct(wBounce.rates.bounce)}). Check that list before sending to it again.`);
    }
    const tiles = [
      ['Campaigns', t.campaigns, null, 'send'], ['Emails sent', t.sent, null, 'send-check'],
      ...RATE_ROWS.filter(([k]) => ['delivered', 'open', 'click', 'ctor', 'bounce', 'unsubscribe'].includes(k)).map(([k, l]) => [l, null, t.rates[k], { delivered: 'inbox', open: 'envelope-open', click: 'cursor', ctor: 'funnel', bounce: 'exclamation-triangle', unsubscribe: 'envelope-x' }[k]]),
    ];
    const label = (c) => `${shortDay(c.started_at)} · ${c.name.length > 22 ? `${c.name.slice(0, 21)}…` : c.name}`;
    const smallNote = meta.hidden || state.small ? html`<div class="small-note no-print mb-3"><i class="bi bi-funnel me-1" aria-hidden="true"></i>
      ${meta.hidden ? `${num(meta.hidden)} small ${meta.hidden === 1 ? 'campaign' : 'campaigns'} (under ${SMALL} emails, such as tests) ${meta.hidden === 1 ? 'is' : 'are'} left out, because a few recipients give misleading rates.`
        : `Showing every campaign, including small ones (under ${SMALL} emails).`}
      <button class="btn btn-link btn-sm p-0 align-baseline" data-act="small">${meta.hidden ? 'Include them' : 'Leave them out'}</button></div>` : '';
    mount($('#body', el), html`${smallNote}
      <div class="row g-3 mb-3">${tiles.map(([l, n, r, icon]) => html`<div class="col-6 col-md-3 col-xl"><div class="card kpi"><div class="label"><i class="bi bi-${icon}"></i>${l}</div>
        <div class="value">${n !== null ? num(n) : pct(r)}</div><div class="sub">${n !== null ? (l === 'Campaigns' ? `${period}` : 'across all campaigns') : 'weighted average'}</div></div></div>`)}</div>
      <div class="card mb-3 report-summary"><div class="card-header">Summary</div><div class="card-body"><div class="row g-3">
        <div class="col-lg-7">${lines.map((x) => html`<p class="mb-2">${x}</p>`)}</div><div class="col-lg-5">${healthList(healthChecks(t.rates))}</div></div></div></div>
      <div class="row g-3 mb-3">
        <div class="col-xl-7"><div class="card h-100"><div class="card-header">Rates by campaign <span class="small fw-normal text-muted-2">· oldest to newest; click a point to open the campaign</span></div><div class="card-body">
          <div class="chart-box"><canvas id="rates" role="img" aria-label="Open, click and bounce rate for each campaign; the table below has the same figures"></canvas></div></div></div></div>
        <div class="col-xl-5"><div class="card h-100"><div class="card-header">Emails per campaign <span class="small fw-normal text-muted-2">· click a bar to open it</span></div><div class="card-body">
          <div class="chart-box"><canvas id="vol" role="img" aria-label="Delivered and bounced emails for each campaign; the table below has the same figures"></canvas></div></div></div></div>
      </div>
      <div class="card"><div class="card-header d-flex justify-content-between flex-wrap gap-2"><span>All campaigns <span class="small fw-normal text-muted-2">· click a column heading to sort; click a number for the people</span></span>
        ${meta.truncated ? html`<span class="small fw-normal text-muted-2">Showing the newest 200 campaigns</span>` : ''}</div>
        <div id="tbl">${table(list, t)}</div></div>
      <p class="small text-muted-2 mt-3 mb-0"><i class="bi bi-info-circle me-1"></i>Rates are percentages of emails sent; click-to-open is clicks as a percentage of opens. Averages are weighted by emails sent, so large campaigns count more.
        Opens are indicative (image blocking and privacy protection hide some, security scanners add others); clicks and unsubscribes are exact.</p>`);

    const open = (i) => go(`#/campaigns/${list[i].id}`);
    charts.push(lineChart($('#rates', el), list.map(label), [
      { key: 'opens', label: 'Open rate', data: list.map((c) => c.rates.open) },
      { key: 'clicks', label: 'Click rate', data: list.map((c) => c.rates.click) },
      { key: 'bounces', label: 'Bounce rate', data: list.map((c) => c.rates.bounce) },
    ], { onPick: open, percent: true, points: true }));
    charts.push(stackedBars($('#vol', el), list.map(label), [
      { key: 'delivered', label: 'Delivered', data: list.map((c) => c.delivered) },
      { key: 'bounces', label: 'Bounced', data: list.map((c) => c.delivery_failures) },
    ], open));

    $('#tbl', el).onclick = (e) => {
      const s = e.target.closest('[data-sort]');
      if (!s) return;
      const k = s.dataset.sort;
      state.dir = state.sort === k ? -state.dir : (k === 'name' ? 1 : -1);
      state.sort = k;
      mount($('#tbl', el), table(list, t));
      $(`[data-sort="${k}"]`, el)?.focus();
    };
  }

  el.addEventListener('click', (e) => {
    const p = e.target.closest('[data-days]');
    if (p) {
      state.days = Number(p.dataset.days);
      el.querySelectorAll('[data-days]').forEach((x) => { x.classList.toggle('active', x === p); x.setAttribute('aria-pressed', String(x === p)); });
      history.replaceState(null, '', `#/performance?days=${state.days}`);
      load();
      return;
    }
    const a = e.target.closest('[data-act]');
    if (a?.dataset.act === 'print') window.print();
    if (a?.dataset.act === 'small') { state.small = !state.small; load(); }
    if (a?.dataset.act === 'csv') download('/reports/campaigns.csv');
  });
  await load();
  return () => charts.forEach((c) => c.destroy());
}
