import { get, post } from '../api.js';
import { html, mount, $, num, pct, datetime, loading, campStatus, toast, errorToast, confirmModal } from '../ui.js';
import { stackedBars, lineChart, hbar, groupedBars, shortDay } from '../charts.js';
import { RATE_ROWS, diffBadge, healthChecks, healthList, compareWords } from '../metrics.js';
import { bounceBadge } from './dashboard.js';

const TIMING = [['1h', 'Within 1 hour', '< 1 h'], ['6h', '1 to 6 hours', '1–6 h'], ['24h', '6 to 24 hours', '6–24 h'], ['3d', '1 to 3 days', '1–3 days'],
  ['7d', '3 to 7 days', '3–7 days'], ['later', 'After 7 days', '> 7 days']];

/** Plain-language summary of the results. */
function summary(c, data) {
  const r = c.rates;
  const parts = [];
  if (!c.sent) return ['Nothing has been sent yet.'];
  parts.push(`Sent to ${num(c.sent)} of ${num(c.targeted)} recipients${c.pending ? ` (${num(c.pending)} still waiting)` : ''}; ${num(c.delivered)} were delivered (${pct(r.delivered)}).`);
  parts.push(`${num(c.unique_opens)} people opened it (${pct(r.open)}) and ${num(c.unique_clicks)} clicked a link (${pct(r.click)})${r.ctor !== null ? `, so ${pct(r.ctor)} of those who opened went on to click` : ''}.`);
  parts.push(`${num(c.unsubscribes)} unsubscribed, ${num(c.complaints)} marked it as spam${c.replies ? ` and ${num(c.replies)} replied` : ''}.`);
  const b = data.benchmark;
  if (b) {
    const o = compareWords(r.open, b.rates.open);
    const k = compareWords(r.click, b.rates.click);
    parts.push(`Compared with your previous ${b.campaigns === 1 ? 'campaign' : `${b.campaigns} campaigns`}, the open rate was ${o} and the click rate ${k}.`);
  }
  const top = data.links.find((l) => l.unique_clicks);
  if (top) parts.push(`The most clicked link was ${top.url} (${num(top.unique_clicks)} ${top.unique_clicks === 1 ? 'person' : 'people'}).`);
  const opens = data.timing.filter((t) => t.kind === 'open');
  const all = opens.reduce((a, t) => a + t.n, 0);
  if (all >= 10) {
    const day = opens.filter((t) => ['1h', '6h', '24h'].includes(t.bucket)).reduce((a, t) => a + t.n, 0);
    parts.push(`${Math.round((day / all) * 100)}% of first opens happened within 24 hours of delivery.`);
  }
  return parts;
}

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
    return daily ? shortDay(d) : d.toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit' });
  });
  return { labels, open: run(open), click: run(click), daily };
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
    const canSend = ctx.can('campaigns:send');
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
    mount(el, html`<nav aria-label="breadcrumb"><ol class="breadcrumb small"><li class="breadcrumb-item"><a href="#/campaigns">Campaigns</a></li><li class="breadcrumb-item active">${c.name}</li></ol></nav>
      <div class="page-head"><div><h1 class="d-flex gap-2 align-items-center flex-wrap">${c.name} ${campStatus(c.status)}</h1>
        <p>“${c.subject}” · ${c.lists.join(', ') || '–'} · ${c.status === 'scheduled' ? `scheduled for ${datetime(c.send_at)}` : c.started_at ? `started ${datetime(c.started_at)}` : ''}${c.finished_at ? ` · finished ${datetime(c.finished_at)}` : ''}</p></div>
        <div class="d-flex gap-2 flex-wrap no-print">
          ${canSend && c.status === 'sending' ? html`<button class="btn btn-outline-primary" data-act="pause"><i class="bi bi-pause-fill me-1"></i>Pause</button>` : ''}
          ${canSend && c.status === 'paused' ? html`<button class="btn btn-teal" data-act="resume"><i class="bi bi-play-fill me-1"></i>Resume</button>` : ''}
          ${canSend && ['sending', 'paused', 'scheduled'].includes(c.status) ? html`<button class="btn btn-outline-danger" data-act="cancel"><i class="bi bi-x-circle me-1"></i>Cancel</button>` : ''}
          ${ctx.can('campaigns:write') && c.status === 'scheduled' ? html`<a class="btn btn-outline-primary" href="#/campaigns/${id}/edit"><i class="bi bi-pencil me-1"></i>Edit</a>` : ''}
          ${ctx.can('campaigns:write') ? html`<button class="btn btn-light" data-act="duplicate"><i class="bi bi-copy me-1"></i>Duplicate</button>` : ''}
          <a class="btn btn-light" href="/api/campaigns/${id}/preview" target="_blank" rel="noopener"><i class="bi bi-eye me-1"></i>View email</a>
          ${c.sent ? html`<button class="btn btn-light" data-act="print"><i class="bi bi-printer me-1"></i>Print or save as PDF</button>` : ''}
        </div></div>
      ${c.status === 'paused' && meta.pause_reason ? html`<div class="alert-item warning"><i class="bi bi-pause-circle-fill"></i><div><strong>Paused.</strong> ${meta.pause_reason}</div></div>` : ''}
      ${['sending', 'paused'].includes(c.status) ? html`<div class="card mb-3"><div class="card-body"><div class="d-flex justify-content-between small mb-1">
        <span>${c.status === 'sending' ? 'Sending… this page updates automatically' : 'Paused'}</span><span>${num(done)} of ${num(c.targeted)} processed · ${num(c.pending)} waiting</span></div>
        <div class="hbar" role="progressbar" aria-valuenow="${Math.round(progress)}" aria-valuemin="0" aria-valuemax="100"><span data-w="${progress}"></span></div></div></div>` : ''}
      ${c.sent ? html`<div class="card mb-3 report-summary"><div class="card-header">Summary</div><div class="card-body">
        <div class="row g-3"><div class="col-lg-7">${summary(c, data).map((t) => html`<p class="mb-2">${t}</p>`)}</div>
          <div class="col-lg-5">${healthList(healthChecks(c.rates))}</div></div></div></div>
      <div class="row g-3 mb-3">
        <div class="col-xl-6"><div class="card h-100"><div class="card-header">From sent to clicked <span class="small fw-normal text-muted-2">· click a bar for the people</span></div><div class="card-body">
          <div class="chart-box sm"><canvas id="funnel" role="img" aria-label="Recipients ${num(c.targeted)}, sent ${num(c.sent)}, delivered ${num(c.delivered)}, opened ${num(c.unique_opens)}, clicked ${num(c.unique_clicks)}"></canvas></div></div></div></div>
        <div class="col-xl-6"><div class="card h-100"><div class="card-header">${b ? `Compared with your previous ${b.campaigns === 1 ? 'campaign' : `${b.campaigns} campaigns`}` : 'Rates'}</div>
          <div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>Measure</th><th class="num">This campaign</th>${b ? html`<th class="num">Previous average</th><th class="num">Difference</th>` : ''}</tr></thead><tbody>
          ${RATE_ROWS.map(([k, l, hint]) => html`<tr><td>${l}<div class="small text-muted-2">${hint}</div></td><td class="num fw-semibold">${pct(c.rates[k])}</td>
            ${b ? html`<td class="num">${pct(b.rates[k])}</td><td class="num">${diffBadge(k, c.rates[k], b.rates[k])}</td>` : ''}</tr>`)}</tbody></table></div>
          ${b ? '' : html`<div class="card-body small text-muted-2 pt-2">Comparisons appear once you have sent more than one campaign.</div>`}</div></div>
      </div>` : ''}
      <h2 class="h6 fw-bold text-primary mt-2">All numbers <span class="small fw-normal text-muted-2">· click any number for the people behind it</span></h2>
      <div class="row g-3 mb-3">${tiles.map(([l, v, icon, rate, outcome]) => html`<div class="col-6 col-md-4 col-xl"><a class="card kpi kpi-link" href="${outcome.startsWith('#') ? outcome : detail(outcome)}" aria-label="${l}: ${num(v)}. ${outcome.startsWith('#') ? 'Open them in the Inbox' : 'Show the recipients'}">
        <div class="label"><i class="bi bi-${icon}"></i>${l}</div><div class="value">${num(v)}</div><div class="sub">${rate !== null && rate !== undefined ? `${pct(rate)} of sent` : outcome.startsWith('#') ? 'Read and answer' : 'Show recipients'}</div></a></div>`)}</div>
      ${cum ? html`<div class="row g-3 mb-3">
        <div class="col-xl-7"><div class="card h-100"><div class="card-header">Opens and clicks over time <span class="small fw-normal text-muted-2">· running total of people, ${cum.daily ? 'by day' : 'by hour'}</span></div><div class="card-body">
          <div class="chart-box"><canvas id="cum" role="img" aria-label="Running total of people who opened and clicked: ${num(c.unique_opens)} opened and ${num(c.unique_clicks)} clicked"></canvas></div></div></div></div>
        <div class="col-xl-5"><div class="card h-100"><div class="card-header">How soon people responded <span class="small fw-normal text-muted-2">· after delivery</span></div>
          <div class="card-body pb-0"><div class="chart-box sm"><canvas id="timing" role="img" aria-label="First opens and first clicks by time after delivery"></canvas></div></div>
          <div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>After delivery</th><th class="num">First opens</th><th class="num" title="Share of all first opens up to this point">Cumulative</th><th class="num">First clicks</th></tr></thead><tbody>
          ${(() => { let run = 0; return TIMING.map(([k, l]) => { run += tOpen[k] || 0; return html`<tr><td>${l}</td><td class="num">${num(tOpen[k] || 0)}</td><td class="num">${firstOpens ? pct(share(run, firstOpens)) : '–'}</td><td class="num">${num(tClick[k] || 0)}</td></tr>`; }); })()}
          <tr class="fw-semibold"><td>Total</td><td class="num">${num(firstOpens)}</td><td class="num"></td><td class="num">${num(firstClicks)}</td></tr></tbody></table></div></div></div>
      </div>` : ''}
      <div class="row g-3">
        <div class="col-xl-7"><div class="card h-100"><div class="card-header">Activity by hour</div><div class="card-body">
          ${data.timeline.length ? html`<div class="chart-box"><canvas id="tl" role="img" aria-label="Emails sent, opens, clicks and bounces by hour"></canvas></div>` : html`<div class="text-muted-2">No activity yet.</div>`}</div></div></div>
        <div class="col-xl-5"><div class="card h-100"><div class="card-header">Links clicked</div>
          ${data.links.length ? html`<div class="table-responsive"><table class="table table-sm"><thead><tr><th>Link</th><th class="num">Clicks</th><th class="num">People</th><th class="col-share">Share of clickers</th></tr></thead><tbody>
            ${data.links.map((l) => html`<tr><td class="small text-truncate mono link-cell" title="${l.url}">${l.url}</td><td class="num">${num(l.clicks)}</td>
              <td class="num">${l.unique_clicks ? html`<a class="num-link" href="${detail('clicked', `&link=${l.id}`)}" aria-label="${num(l.unique_clicks)} people clicked ${l.url}">${num(l.unique_clicks)}</a>` : '0'}</td>
              <td><div class="d-flex align-items-center gap-2"><div class="hbar flex-grow-1"><span data-w="${share(l.unique_clicks, c.unique_clicks)}"></span></div><span class="small text-muted-2 num">${pct(share(l.unique_clicks, c.unique_clicks))}</span></div></td></tr>`)}</tbody></table></div>`
            : html`<div class="card-body text-muted-2">No tracked links in this email.</div>`}</div></div>
      </div>
      ${data.domains.length ? html`<div class="card mt-3"><div class="card-header">Results by email provider <span class="small fw-normal text-muted-2">· top ${data.domains.length} recipient domains</span></div>
        <div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>Domain</th><th class="num">Sent</th><th class="num">Bounced</th><th class="num">Bounce rate</th><th class="num">Opened</th><th class="num">Open rate</th><th class="num">Clicked</th><th class="num">Click rate</th></tr></thead><tbody>
        ${data.domains.map((d) => html`<tr><td>${d.domain}</td><td class="num">${domainLink('sent', d.domain, d.sent)}</td>
          <td class="num">${domainLink('bounced', d.domain, d.bounced)}</td><td class="num ${d.rates.bounce >= 5 ? 'text-danger fw-semibold' : ''}">${pct(d.rates.bounce)}</td>
          <td class="num">${domainLink('opened', d.domain, d.opened)}</td><td class="num">${pct(d.rates.open)}</td>
          <td class="num">${domainLink('clicked', d.domain, d.clicked)}</td><td class="num">${pct(d.rates.click)}</td></tr>`)}</tbody></table></div>
        <div class="card-body small text-muted-2 py-2">A provider with a much higher bounce rate or a much lower open rate than the rest may be filtering your mail.</div></div>` : ''}
      <div class="card mt-3"><div class="card-header d-flex justify-content-between">Bounced recipients ${data.bounces.length ? html`<a class="small fw-normal" href="#/details?kind=bounces&campaign=${id}">View all</a>` : ''}</div>
        ${data.bounces.length ? html`<div class="table-responsive"><table class="table table-sm table-hover"><thead><tr><th>Contact</th><th>Type</th><th>Reason</th><th>Action</th><th>When</th></tr></thead><tbody>
          ${data.bounces.slice(0, 10).map((b) => html`<tr class="row-link" data-href="#/contacts/${b.contact_id}"><td class="cell-email">${b.email || '[deleted]'}</td><td>${bounceBadge(b.classification)}</td>
            <td class="small">${b.reason}${b.enhanced_code ? html` <span class="mono">${b.enhanced_code}</span>` : ''}<div class="text-muted-2">via ${b.source}</div></td>
            <td class="small">${String(b.action_taken).replace(/_/g, ' ')}</td><td class="small text-nowrap">${datetime(b.bounced_at)}</td></tr>`)}</tbody></table></div>`
          : html`<div class="card-body text-muted-2">No bounces.</div>`}</div>
      ${data.failures.length ? html`<div class="card mt-3"><div class="card-header d-flex justify-content-between">Not delivered or skipped <a class="small fw-normal" href="${detail(c.failed ? 'failed' : 'skipped')}">View all</a></div><div class="table-responsive"><table class="table table-sm"><thead><tr><th>Recipient</th><th>Status</th><th>Detail</th><th>When</th></tr></thead><tbody>
        ${data.failures.map((f) => html`<tr><td class="cell-email">${f.email || '[deleted]'}</td><td class="text-capitalize">${f.status}</td><td class="small">${f.error || ''}</td><td class="small text-nowrap">${datetime(f.updated_at)}</td></tr>`)}</tbody></table></div></div>` : ''}`);

    const go = (href) => { location.hash = href; };
    if (c.sent) {
      const steps = [['Recipients', c.targeted, 'all', null], ['Sent', c.sent, 'sent', c.targeted ? share(c.sent, c.targeted) : null],
        ['Delivered', c.delivered, 'delivered', c.rates.delivered], ['Opened', c.unique_opens, 'opened', c.rates.open], ['Clicked', c.unique_clicks, 'clicked', c.rates.click]];
      charts.push(hbar($('#funnel', el), steps.map(([l, , , r]) => (r === null ? l : `${l} · ${pct(r)}`)), steps.map(([, v]) => v), 'delivered',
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
      charts.push(stackedBars($('#tl', el), hours.map((h) => new Date(h).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit' })), [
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
    if (row) { location.hash = row.dataset.href; return; }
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
