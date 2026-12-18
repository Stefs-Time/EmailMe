import { get, post } from '../api.js';
import { html, mount, $, num, pct, datetime, loading, campStatus, toast, errorToast, confirmModal } from '../ui.js';
import { stackedBars, lineChart, hbar, groupedBars, shortDay } from '../charts.js';
import { RATE_ROWS, diffBadge, healthList } from '../metrics.js';
import { bounceBadge } from './dashboard.js';
import { readableTags } from '../tags.js';

const TIMING = [['1h', 'Within 1 hour', '< 1 h'], ['6h', '1 to 6 hours', '1–6 h'], ['24h', '6 to 24 hours', '6–24 h'], ['3d', '1 to 3 days', '1–3 days'],
  ['7d', '3 to 7 days', '3–7 days'], ['later', 'After 7 days', '> 7 days']];

/** Cumulative first opens and clicks: hourly for the first 4 days, otherwise daily. */
function cumulative(firsts) {
  if (!firsts.length) return null;
  const times = firsts.map((f) => new Date(f.at).getTime());
  const start = Math.min(...times);
  const end = Math.max(...times);
  const daily = end - start > 96 * 3600e3;
  const step = daily ? 24 * 3600e3 : 3600e3;
  const from = daily ? new Date(new Date(start).setHours(0, 0, 0, 0)).getTime() : start;
  const n = Math.floor((end - from) / step) + 1;
  const open = new Array(n).fill(0);
  const click = new Array(n).fill(0);
  for (const f of firsts) {
    const i = Math.floor((new Date(f.at).getTime() - from) / step);
    (f.kind === 'open' ? open : click)[i] += f.n;
  }
  const run = (a) => { let t = 0; return a.map((v) => { t += v; return t; }); };
  const labels = Array.from({ length: n }, (_, i) => {
    const d = new Date(from + i * step);
    return daily ? shortDay(d) : `${shortDay(d)} ${d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
  });
  return { labels, open: run(open), click: run(click), daily };
}

/** A/B test: the two subjects side by side, the winner, and (before the result) a way to choose early. */
function abCard(c, meta, ab, canSend) {
  const d = meta.ab_decision;
  const metric = meta.ab_metric === 'clicks' ? 'click_rate' : 'open_rate';
  const undecided = !meta.ab_winner;
  const row = (v, subject, r) => html`<tr class="${meta.ab_winner === v ? 'table-success' : ''}">
    <th scope="row" class="text-nowrap">${v.toUpperCase()}${meta.ab_winner === v ? html` <span class="badge badge-success ms-1"><i class="bi bi-trophy me-1"></i>Winner</span>` : ''}</th>
    <td>${readableTags(subject)}</td><td class="num">${num(r.sent)}</td>
    <td class="num">${num(r.opened)} <span class="text-body-secondary small">${pct(r.open_rate)}</span></td>
    <td class="num">${num(r.clicked)} <span class="text-body-secondary small">${pct(r.click_rate)}</span></td></tr>`;
  const lead = ab.a[metric] !== null && ab.b[metric] !== null && ab.a[metric] !== ab.b[metric] ? (ab.b[metric] > ab.a[metric] ? 'B' : 'A') : null;
  return html`<div class="card mb-3" id="ab-card"><div class="card-header d-flex align-items-center gap-2 flex-wrap"><i class="bi bi-signpost-split"></i>A/B test of the subject line
      <span class="small fw-normal text-body-secondary">· winner by ${meta.ab_metric === 'clicks' ? 'click rate' : 'open rate'}</span></div>
    <div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>Subject</th><th></th><th class="num">Sent</th><th class="num">Opened</th><th class="num">Clicked</th></tr></thead><tbody>
      ${row('a', meta.subject, ab.a)}${row('b', meta.ab_subject_b, ab.b)}
      ${ab.rest.recipients ? html`<tr><th scope="row" class="fw-normal text-body-secondary">Rest</th><td class="text-body-secondary">${undecided ? 'Waiting for the result' : `Sent subject ${meta.ab_winner.toUpperCase()}`}</td>
        <td class="num">${num(ab.rest.sent)}${undecided ? html` <span class="text-body-secondary small">of ${num(ab.rest.recipients)}</span>` : ''}</td>
        <td class="num">${num(ab.rest.opened)} <span class="text-body-secondary small">${pct(ab.rest.open_rate)}</span></td>
        <td class="num">${num(ab.rest.clicked)} <span class="text-body-secondary small">${pct(ab.rest.click_rate)}</span></td></tr>` : ''}
    </tbody></table></div>
    <div class="card-body small">
      ${undecided ? html`<p class="mb-2"><i class="bi bi-hourglass-split me-1"></i>The winner is chosen automatically ${meta.ab_decides_at ? html`at <strong>${datetime(meta.ab_decides_at)}</strong>` : 'after the wait'}
          ${ab.rest.recipients ? html` and sent to the other ${num(ab.rest.recipients)} recipient(s)` : ''}.${lead ? ` So far ${lead} is ahead.` : ''}</p>
        ${canSend && ['sending', 'paused'].includes(c.status) ? html`<div class="d-flex gap-2 flex-wrap"><span class="align-self-center">Don't want to wait?</span>
          <button type="button" class="btn btn-sm btn-outline-primary" data-winner="a">Choose A now</button>
          <button type="button" class="btn btn-sm btn-outline-primary" data-winner="b">Choose B now</button></div>` : ''}`
      : html`<p class="mb-0"><i class="bi bi-check2-circle me-1 text-success"></i>${d?.reason === 'chosen' ? 'Chosen by a user' : d?.reason === 'tie' ? 'A tie, so subject A was used' : `Subject ${meta.ab_winner.toUpperCase()} had the higher ${meta.ab_metric === 'clicks' ? 'click' : 'open'} rate`}
          on ${datetime(meta.ab_decided_at)}.${ab.rest.recipients ? ` The other ${num(ab.rest.recipients)} recipient(s) received it.` : ''}
          ${ab.a.sent + ab.b.sent < 200 ? html`<span class="text-body-secondary">With ${num(ab.a.sent + ab.b.sent)} people in the test, a small difference may be chance.</span>` : ''}</p>`}
    </div></div>`;
}

export async function render(el, ctx, [id]) {
  let charts = [];
  let timer;
  mount(el, loading());

  async function draw() {
    const [{ data }, { data: meta }] = await Promise.all([get(`/reports/campaigns/${id}`), get(`/campaigns/${id}`)]);
    const c = data.campaign;
    if (c.status === 'draft' && ctx.can('campaigns:write')) { location.hash = `#/campaigns/${id}/edit`; return; }
    // Every number opens the recipients behind it (#/details).
    const tiles = [
      ['Recipients', c.targeted, 'people', null, 'all'],
      ['Sent', c.sent, 'send-check', null, 'sent'],
      ['Delivery failures', c.delivery_failures, 'exclamation-triangle', c.rates.bounce, 'bounced'],
      ['Hard bounces', c.hard_bounces, 'x-octagon', null, 'hard'],
      ['Soft bounces', c.soft_bounces, 'arrow-repeat', null, 'soft'],
      ['Needs review', c.review_bounces, 'hourglass-split', null, 'review'],
      ['Complaints', c.complaints, 'flag', c.rates.complaint, 'complaint'],
      ['Unsubscribes', c.unsubscribes, 'envelope-x', c.rates.unsubscribe, 'unsubscribed'],
      ['Unique opens', c.unique_opens, 'envelope-open', c.rates.open, 'opened'],
      ['Unique clicks', c.unique_clicks, 'cursor', c.rates.click, 'clicked'],
      ['Replies', c.replies, 'chat-left-text', null, `#/inbox?campaign=${id}`],
      // Only shown when they happened, or the campaign used the page
      ...(c.failed + c.skipped ? [['Not sent', c.failed + c.skipped, 'slash-circle', null, c.failed ? 'failed' : 'skipped']] : []),
      ...(c.consented ? [['Gave permission', c.consented, 'person-check', null, 'consented']] : []),
      ...(c.stayed ? [['Stayed subscribed', c.stayed, 'hand-thumbs-up', null, 'stayed']] : []),
      ...(c.preference_changes ? [['Preference changes', c.preference_changes, 'sliders', null, 'preferences']] : []),
    ];
    const detail = (outcome, extra = '') => `#/details?kind=recipients&campaign=${id}&outcome=${outcome}${extra}`;
    const done = c.sent + c.failed + c.skipped;
    const progress = c.targeted ? (done / c.targeted) * 100 : 0;
    const step = meta.automation; // an email of an automation: started and paused there, never finishes
    const canSend = ctx.can('campaigns:send') && !step;
    const b = data.benchmark;
    const cum = cumulative(data.firsts);
    const timing = (kind) => Object.fromEntries(data.timing.filter((t) => t.kind === kind).map((t) => [t.bucket, t.n]));
    const tOpen = timing('open');
    const tClick = timing('click');
    const firstOpens = Object.values(tOpen).reduce((a, v) => a + v, 0);
    const firstClicks = Object.values(tClick).reduce((a, v) => a + v, 0);
    const share = (n, total) => (total ? (n / total) * 100 : 0);
    const domainLink = (outcome, d, n) => (n ? html`<a class="num-link" href="${detail(outcome, `&domain=${encodeURIComponent(d)}`)}" aria-label="${num(n)} recipients at ${d}: ${outcome}. Show them">${num(n)}</a>` : '0');
    charts.forEach((x) => x.destroy());
    charts = [];
    mount(el, html`<nav aria-label="breadcrumb"><ol class="breadcrumb small">${step
      ? html`<li class="breadcrumb-item"><a href="#/automations">Automations</a></li><li class="breadcrumb-item"><a href="#/automations/${step.id}">${step.name}</a></li><li class="breadcrumb-item active">Email ${step.position}</li>`
      : html`<li class="breadcrumb-item"><a href="#/campaigns">Campaigns</a></li><li class="breadcrumb-item active">${c.name}</li>`}</ol></nav>
      <div class="page-head"><div><h1 class="d-flex gap-2 align-items-center flex-wrap">${c.name} ${campStatus(c.status)}</h1>
        <p>“${readableTags(c.subject)}”${c.ab_enabled ? html` / “${readableTags(c.ab_subject_b)}” <span class="badge badge-neutral">A/B</span>` : ''} · ${c.lists.join(', ') || '–'} · ${step ? `email ${step.position} of the automation “${step.name}”` : ''}${c.status === 'scheduled' ? `scheduled for ${datetime(c.send_at)}` : c.started_at ? `started ${datetime(c.started_at)}` : ''}${c.finished_at ? ` · finished ${datetime(c.finished_at)}` : ''}</p></div>
        <div class="d-flex gap-2 flex-wrap no-print">
          ${canSend && c.status === 'sending' ? html`<button class="btn btn-outline-primary" data-act="pause"><i class="bi bi-pause-fill me-1"></i>Pause</button>` : ''}
          ${canSend && c.status === 'paused' ? html`<button class="btn btn-outline-primary" data-act="resume"><i class="bi bi-play-fill me-1"></i>Resume</button>` : ''}
          ${canSend && ['sending', 'paused', 'scheduled'].includes(c.status) ? html`<button class="btn btn-outline-danger" data-act="cancel"><i class="bi bi-x-circle me-1"></i>Cancel</button>` : ''}
          ${ctx.can('campaigns:write') && c.status === 'scheduled' ? html`<a class="btn btn-outline-primary" href="#/campaigns/${id}/edit"><i class="bi bi-pencil me-1"></i>Edit</a>` : ''}
          ${ctx.can('campaigns:write') && !step ? html`<button class="btn btn-outline-light" data-act="duplicate"><i class="bi bi-copy me-1"></i>Duplicate</button>` : ''}
          ${step ? html`<a class="btn btn-outline-primary" href="#/automations/${step.id}"><i class="bi bi-diagram-3 me-1"></i>Open automation</a>` : ''}
          <a class="btn btn-outline-light" href="/api/v1/campaigns/${id}/preview" target="_blank" rel="noopener"><i class="bi bi-eye me-1"></i>View email</a>
          ${c.sent ? html`<a class="btn btn-outline-primary" href="/api/v1/reports/campaigns/${id}/report.pdf" download><i class="bi bi-file-earmark-pdf me-1"></i>Download PDF report</a>
            <button class="btn btn-outline-light" data-act="print"><i class="bi bi-printer me-1"></i>Print</button>` : ''}
        </div></div>
      ${c.status === 'paused' && meta.pause_reason ? html`<div class="alert-item warning"><i class="bi bi-pause-circle-fill"></i><div><strong>Paused.</strong> ${meta.pause_reason}</div></div>` : ''}
      ${step ? html`<div class="alert-item info"><i class="bi bi-diagram-3"></i><div>This email is sent by the automation <a href="#/automations/${step.id}">${step.name}</a>
        to each person ${step.position === 1 ? 'when they join the list' : 'after the previous email'}${step.delay_hours ? ` (after ${step.delay_hours % 24 === 0 ? `${step.delay_hours / 24} day(s)` : `${step.delay_hours} hour(s)`})` : ''}. The numbers grow as people reach it.</div></div>` : ''}
      ${!step && ['sending', 'paused'].includes(c.status) ? html`<div class="card mb-3"><div class="card-body"><div class="d-flex justify-content-between small mb-1">
        <span>${c.status === 'sending' ? 'Sending… this page updates automatically' : 'Paused'}</span><span>${num(done)} of ${num(c.targeted)} processed · ${num(c.pending)} waiting${data.ab && !meta.ab_winner && data.ab.rest.recipients ? ` (${num(data.ab.rest.recipients)} for the A/B result)` : ''}</span></div>
        <div class="hbar" role="progressbar" aria-valuenow="${Math.round(progress)}" aria-valuemin="0" aria-valuemax="100"><span data-w="${progress}"></span></div></div></div>` : ''}
      ${data.ab ? abCard(c, meta, data.ab, canSend) : ''}
      ${c.sent ? html`<div class="card mb-3 report-summary"><div class="card-header">Summary</div><div class="card-body">
        <div class="row g-3"><div class="col-lg-7">${data.summary.map((t) => html`<p class="mb-2">${t}</p>`)}</div>
          <div class="col-lg-5">${healthList(data.health)}</div></div></div></div>
      <div class="row g-3 mb-3">
        <div class="col-xl-6"><div class="card h-100"><div class="card-header">From sent to clicked <span class="small fw-normal text-body-secondary">· click a bar for the people</span></div><div class="card-body">
          <div class="chart-box sm"><canvas id="funnel" role="img" aria-label="Recipients ${num(c.targeted)}, sent ${num(c.sent)}, delivered ${num(c.delivered)}, opened ${num(c.unique_opens)}, clicked ${num(c.unique_clicks)}"></canvas></div></div></div></div>
        <div class="col-xl-6"><div class="card h-100"><div class="card-header">${b ? `Compared with your previous ${b.campaigns === 1 ? 'campaign' : `${b.campaigns} campaigns`}` : 'Rates'}</div>
          <div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>Measure</th><th class="num">This campaign</th>${b ? html`<th class="num">Previous average</th><th class="num">Difference</th>` : ''}</tr></thead><tbody>
          ${RATE_ROWS.map(([k, l, hint]) => html`<tr><td>${l}<div class="small text-body-secondary">${hint}</div></td><td class="num fw-semibold">${pct(c.rates[k])}</td>
            ${b ? html`<td class="num">${pct(b.rates[k])}</td><td class="num">${diffBadge(k, c.rates[k], b.rates[k])}</td>` : ''}</tr>`)}</tbody></table></div>
          ${b ? '' : html`<div class="card-body small text-body-secondary pt-2">Comparisons appear once you have sent more than one campaign.</div>`}</div></div>
      </div>` : ''}
      <h2 class="h6 fw-bold text-primary mt-2">All numbers <span class="small fw-normal text-body-secondary">· click any number for the people behind it</span></h2>
      <div class="row g-3 mb-3">${tiles.map(([l, v, icon, rate, outcome]) => html`<div class="col-6 col-md-4 col-xl"><a class="card kpi kpi-link" href="${outcome.startsWith('#') ? outcome : detail(outcome)}" aria-label="${l}: ${num(v)}. ${outcome.startsWith('#') ? 'Open them in the Inbox' : 'Show the recipients'}">
        <div class="label"><i class="bi bi-${icon}"></i>${l}</div><div class="value">${num(v)}</div><div class="sub">${rate !== null && rate !== undefined ? `${pct(rate)} of sent` : outcome.startsWith('#') ? 'Read and answer' : 'Show recipients'}</div></a></div>`)}</div>
      ${cum ? html`<div class="row g-3 mb-3">
        <div class="col-xl-7"><div class="card h-100"><div class="card-header">Opens and clicks over time <span class="small fw-normal text-body-secondary">· running total of people, ${cum.daily ? 'by day' : 'by hour'}</span></div><div class="card-body">
          <div class="chart-box"><canvas id="cum" role="img" aria-label="Running total of people who opened and clicked: ${num(c.unique_opens)} opened and ${num(c.unique_clicks)} clicked"></canvas></div></div></div></div>
        <div class="col-xl-5"><div class="card h-100"><div class="card-header">How soon people responded <span class="small fw-normal text-body-secondary">· after delivery</span></div>
          <div class="card-body pb-0"><div class="chart-box sm"><canvas id="timing" role="img" aria-label="First opens and first clicks by time after delivery"></canvas></div></div>
          <div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>After delivery</th><th class="num">First opens</th><th class="num" title="Share of all first opens up to this point">Cumulative</th><th class="num">First clicks</th></tr></thead><tbody>
          ${(() => { let run = 0; return TIMING.map(([k, l]) => { run += tOpen[k] || 0; return html`<tr><td>${l}</td><td class="num">${num(tOpen[k] || 0)}</td><td class="num">${firstOpens ? pct(share(run, firstOpens)) : '–'}</td><td class="num">${num(tClick[k] || 0)}</td></tr>`; }); })()}
          <tr class="fw-semibold"><td>Total</td><td class="num">${num(firstOpens)}</td><td class="num"></td><td class="num">${num(firstClicks)}</td></tr></tbody></table></div></div></div>
      </div>` : ''}
      <div class="row g-3">
        <div class="col-xl-7"><div class="card h-100"><div class="card-header">Activity by hour</div><div class="card-body">
          ${data.timeline.length ? html`<div class="chart-box"><canvas id="tl" role="img" aria-label="Emails sent, opens, clicks and bounces by hour"></canvas></div>` : html`<div class="text-body-secondary">No activity yet.</div>`}</div></div></div>
        <div class="col-xl-5"><div class="card h-100"><div class="card-header">Links clicked</div>
          ${data.links.length ? html`<div class="table-responsive"><table class="table table-sm"><thead><tr><th>Link</th><th class="num">Clicks</th><th class="num">People</th><th class="col-share">Share of clickers</th></tr></thead><tbody>
            ${data.links.map((l) => html`<tr><td class="small text-truncate mono link-cell" title="${l.url}">${l.url}</td><td class="num">${num(l.clicks)}</td>
              <td class="num">${l.unique_clicks ? html`<a class="num-link" href="${detail('clicked', `&link=${l.id}`)}" aria-label="${num(l.unique_clicks)} people clicked ${l.url}">${num(l.unique_clicks)}</a>` : '0'}</td>
              <td><div class="d-flex align-items-center gap-2"><div class="hbar flex-grow-1"><span data-w="${share(l.unique_clicks, c.unique_clicks)}"></span></div><span class="small text-body-secondary num">${pct(share(l.unique_clicks, c.unique_clicks))}</span></div></td></tr>`)}</tbody></table></div>`
            : html`<div class="card-body text-body-secondary">No tracked links in this email.</div>`}</div></div>
      </div>
      ${data.domains.length ? html`<div class="card mt-3"><div class="card-header">Results by email provider <span class="small fw-normal text-body-secondary">· top ${data.domains.length} recipient domains</span></div>
        <div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>Domain</th><th class="num">Sent</th><th class="num">Bounced</th><th class="num">Bounce rate</th><th class="num">Opened</th><th class="num">Open rate</th><th class="num">Clicked</th><th class="num">Click rate</th></tr></thead><tbody>
        ${data.domains.map((d) => html`<tr><td>${d.domain}</td><td class="num">${domainLink('sent', d.domain, d.sent)}</td>
          <td class="num">${domainLink('bounced', d.domain, d.bounced)}</td><td class="num ${d.rates.bounce >= 5 ? 'text-danger fw-semibold' : ''}">${pct(d.rates.bounce)}</td>
          <td class="num">${domainLink('opened', d.domain, d.opened)}</td><td class="num">${pct(d.rates.open)}</td>
          <td class="num">${domainLink('clicked', d.domain, d.clicked)}</td><td class="num">${pct(d.rates.click)}</td></tr>`)}</tbody></table></div>
        <div class="card-body small text-body-secondary py-2">A provider with a much higher bounce rate or a much lower open rate than the rest may be filtering your mail.</div></div>` : ''}
      <div class="card mt-3"><div class="card-header d-flex justify-content-between">Bounced recipients ${data.bounces.length ? html`<a class="small fw-normal" href="#/details?kind=bounces&campaign=${id}">View all</a>` : ''}</div>
        ${data.bounces.length ? html`<div class="table-responsive"><table class="table table-sm table-hover"><thead><tr><th>Contact</th><th>Type</th><th>Reason</th><th>Action</th><th>When</th></tr></thead><tbody>
          ${data.bounces.slice(0, 10).map((b) => html`<tr class="${b.contact_id ? 'row-link' : ''}" data-href="${b.contact_id ? `#/contacts/${b.contact_id}` : ''}"><td class="cell-email">${b.email || html`<span class="text-body-secondary">[erased]</span>`}</td><td>${bounceBadge(b.classification)}</td>
            <td class="small">${b.reason}${b.enhanced_code ? html` <span class="mono">${b.enhanced_code}</span>` : ''}<div class="text-body-secondary">via ${b.source}</div></td>
            <td class="small">${String(b.action_taken).replace(/_/g, ' ')}</td><td class="small text-nowrap">${datetime(b.bounced_at)}</td></tr>`)}</tbody></table></div>`
          : html`<div class="card-body text-body-secondary">No bounces.</div>`}</div>
      ${data.failures.length ? html`<div class="card mt-3"><div class="card-header d-flex justify-content-between">Not delivered or skipped <a class="small fw-normal" href="${detail(c.failed ? 'failed' : 'skipped')}">View all</a></div><div class="table-responsive"><table class="table table-sm"><thead><tr><th>Recipient</th><th>Status</th><th>Detail</th><th>When</th></tr></thead><tbody>
        ${data.failures.map((f) => html`<tr><td class="cell-email">${f.email || html`<span class="text-body-secondary">[erased]</span>`}</td><td class="text-capitalize">${f.status}</td><td class="small">${f.error || ''}</td><td class="small text-nowrap">${datetime(f.updated_at)}</td></tr>`)}</tbody></table></div></div>` : ''}`);

    const go = (href) => { location.hash = href; };
    if (c.sent) {
      const steps = [['Recipients', c.targeted, 'all', null], ['Sent', c.sent, 'sent', c.targeted ? share(c.sent, c.targeted) : null],
        ['Delivered', c.delivered, 'delivered', c.rates.delivered], ['Opened', c.unique_opens, 'opened', c.rates.open], ['Clicked', c.unique_clicks, 'clicked', c.rates.click]];
      charts.push(hbar($('#funnel', el), steps.map(([l, , , r]) => (r === null ? l : `${l} · ${pct(r)}`)), steps.map(([, v]) => v), 'People',
        (i) => go(detail(steps[i][2]))));
    }
    if (cum) {
      charts.push(lineChart($('#cum', el), cum.labels, [
        { key: 'opens', label: 'People who opened', data: cum.open },
        { key: 'clicks', label: 'People who clicked', data: cum.click },
      ]));
      charts.push(groupedBars($('#timing', el), TIMING.map(([, , short]) => short), [
        { key: 'opens', label: 'First opens', data: TIMING.map(([k]) => tOpen[k] || 0) },
        { key: 'clicks', label: 'First clicks', data: TIMING.map(([k]) => tClick[k] || 0) },
      ]));
    }
    if (data.timeline.length) {
      const hours = [...new Set(data.timeline.map((t) => t.at))].sort();
      const series = (kind) => hours.map((h) => data.timeline.find((t) => t.at === h && t.kind === kind)?.n || 0);
      charts.push(stackedBars($('#tl', el), hours.map((h) => `${shortDay(h)} ${new Date(h).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false })}`), [
        { key: 'added', label: 'Sent', data: series('sent') },
        { key: 'opens', label: 'Opens', data: series('open') },
        { key: 'clicks', label: 'Clicks', data: series('click') },
        { key: 'bounces', label: 'Bounces', data: series('bounce') },
      ]));
    }
    clearTimeout(timer);
    if (c.status === 'sending') timer = setTimeout(() => draw().catch(() => {}), 5000);
  }

  el.addEventListener('click', async (e) => {
    const row = e.target.closest('[data-href]');
    if (row?.dataset.href) { location.hash = row.dataset.href; return; }
    const w = e.target.closest('[data-winner]');
    if (w) {
      const v = w.dataset.winner.toUpperCase();
      const ok = await confirmModal({ title: `Choose subject ${v}?`, confirmLabel: `Send ${v} to the rest`,
        message: `Subject ${v} becomes the winner now and is sent to everyone who has not received the email yet. The test result so far is kept in the report.` });
      if (!ok) return;
      try {
        await post(`/campaigns/${id}/ab-winner`, { variant: w.dataset.winner });
        toast(`Subject ${v} is being sent to the rest`);
        await draw();
      } catch (err) { errorToast(err); }
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'print') { window.print(); return; }
    try {
      if (act === 'cancel') {
        const ok = await confirmModal({ title: 'Cancel this campaign?', danger: true, confirmLabel: 'Cancel campaign',
          message: 'Emails not yet sent will not be sent. Emails already delivered cannot be recalled. This cannot be undone (you can duplicate the campaign later).' });
        if (!ok) return;
      }
      if (act === 'duplicate') {
        const r = await post(`/campaigns/${id}/duplicate`);
        toast('Copy created');
        location.hash = `#/campaigns/${r.data.id}/edit`;
        return;
      }
      await post(`/campaigns/${id}/${act}`);
      toast({ pause: 'Campaign paused', resume: 'Sending resumed', cancel: 'Campaign cancelled' }[act]);
      await draw();
    } catch (err) { errorToast(err); }
  });

  await draw();
  return () => { clearTimeout(timer); charts.forEach((x) => x.destroy()); };
}
