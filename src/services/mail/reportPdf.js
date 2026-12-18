'use strict';

/**
 * Campaign report as a PDF (A4), drawn with PDFKit: summary, deliverability checks, key numbers, charts and tables.
 * Totals only; no email addresses, so the file can be forwarded to people without access to Axiom Mail.
 *
 * Uses the PDF standard fonts (Helvetica), which cover Western European text (WinAnsi). Characters outside it, such
 * as emoji in a subject line, are left out rather than shown as broken glyphs.
 */
const PDFDocument = require('pdfkit');
const { num, pct } = require('./reportInsights');
const { readableTags } = require('../../engine/render');

const C = {
  navy: '#16365f', navy2: '#1f4e8c', teal: '#0f8f82', ink: '#1b2430', muted: '#5f6b7a', line: '#e2e7ee', bg: '#f4f6f9',
  opens: '#2f6fb5', clicks: '#0f8f82', red: '#c4302b', amber: '#b8860b', good: '#0b7a6e', goodBg: '#e8f6f3', warnBg: '#fdf3dc', badBg: '#fde8e7',
};
const PAGE = { w: 595.28, h: 841.89, m: 40 };
const W = PAGE.w - PAGE.m * 2;
const BOTTOM = PAGE.h - 56; // keep clear of the footer

// WinAnsi (the standard fonts' encoding): ASCII, Latin-1 and these extra characters.
const WINANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const REPLACE = new Map([[0x202f, ' '], [0x2009, ' '], [0x2007, ' '], [0x2212, '-'], [0x2192, '->'], [0x2190, '<-'], [0x2264, '<='], [0x2265, '>=']]);
const INVISIBLE = new Set([0x200d, 0xfe0e, 0xfe0f]); // zero-width joiner and emoji variation selectors

/** Text the standard fonts can draw: known substitutes, emoji removed, anything else as "?". */
function clean(value) {
  const s = String(value ?? '').normalize('NFC').replace(/\p{Extended_Pictographic}/gu, '');
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (INVISIBLE.has(cp)) continue;
    if (REPLACE.has(cp)) { out += REPLACE.get(cp); continue; }
    out +=(cp >= 32 && cp <= 126) || (cp >= 160 && cp <= 255) || WINANSI_EXTRA.has(ch) ? ch : (cp === 10 ? '\n' : '?');
  }
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

const when = (d) => (d ? new Date(d).toLocaleString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Johannesburg' }) : '–');

const TIMING = [['1h', 'Within 1 hour'], ['6h', '1 to 6 hours'], ['24h', '6 to 24 hours'], ['3d', '1 to 3 days'], ['7d', '3 to 7 days'], ['later', 'After 7 days']];
const RATE_ROWS = [
  ['delivered', 'Delivered', true], ['open', 'Open rate', true], ['click', 'Click rate', true], ['ctor', 'Click-to-open', true],
  ['bounce', 'Bounce rate', false], ['unsubscribe', 'Unsubscribe rate', false], ['complaint', 'Complaint rate', false],
];

function renderCampaignPdf(data, { orgName = 'Axiom Mail', generatedBy = '' } = {}) {
  const c = data.campaign;
  const doc = new PDFDocument({
    size: 'A4', margin: PAGE.m, bufferPages: true,
    info: { Title: clean(`Campaign report: ${c.name}`), Author: clean(orgName), Creator: 'Axiom Mail', Producer: 'Axiom Mail' },
  });
  const chunks = [];
  doc.on('data', (b) => chunks.push(b));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });

  let y = PAGE.m;
  const font = (bold, size, color = C.ink) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  const text = (s, x, yy, opts = {}) => doc.text(clean(s), x, yy, { lineBreak: opts.width !== undefined, ...opts });
  const room = (h) => { if (y + h > BOTTOM) { doc.addPage(); y = PAGE.m; } };
  /** Shortens a string with "…" until it fits the width at the current font. */
  const fit = (s, width) => {
    let t = clean(s);
    if (doc.widthOfString(t) <= width) return t;
    while (t.length > 1 && doc.widthOfString(`${t}…`) > width) t = t.slice(0, -1);
    return `${t}…`;
  };
  const section = (title, need = 60) => {
    room(need + 26);
    y += 8;
    font(true, 11.5, C.navy); text(title, PAGE.m, y);
    y += 17;
    doc.moveTo(PAGE.m, y).lineTo(PAGE.m + W, y).lineWidth(0.8).strokeColor(C.line).stroke();
    y += 8;
  };
  const paragraph = (s, size = 9.5, color = C.ink, x = PAGE.m, width = W) => {
    font(false, size, color);
    const t = clean(s);
    const h = doc.heightOfString(t, { width, lineGap: 1.5 });
    room(h);
    doc.text(t, x, y, { width, lineGap: 1.5 });
    y += h + 4;
  };

  /**
   * Table. cols: [{ label, w, align }]; rows: arrays of cells, each a string or { text, color, bold, bar }
   * (bar: 0–100 draws a share bar instead of text).
   */
  const table = (cols, rows, { rowH = 17, size = 8.6 } = {}) => {
    const header = () => {
      font(true, 7, C.muted);
      let x = PAGE.m;
      for (const col of cols) { text(col.label.toUpperCase(), x + 4, y + 4, { width: col.w - 8, align: col.align || 'left', characterSpacing: 0.4 }); x += col.w; }
      y += rowH;
      doc.moveTo(PAGE.m, y).lineTo(PAGE.m + W, y).lineWidth(0.8).strokeColor(C.line).stroke();
    };
    room(rowH * 2);
    header();
    rows.forEach((row) => {
      if (y + rowH > BOTTOM) { doc.addPage(); y = PAGE.m; header(); }
      let x = PAGE.m;
      row.forEach((cell, i) => {
        const col = cols[i];
        const v = cell !== null && typeof cell === 'object' ? cell : { text: cell };
        if (v.bar !== undefined) {
          const bw = col.w - 44;
          doc.roundedRect(x + 4, y + rowH / 2 - 3, bw, 6, 3).fill(C.bg);
          if (v.bar > 0) doc.roundedRect(x + 4, y + rowH / 2 - 3, Math.max(3, (bw * Math.min(v.bar, 100)) / 100), 6, 3).fill(C.navy2);
          font(false, 7.6, C.muted); text(pct(v.bar), x + bw + 8, y + rowH / 2 - 4, { width: 34, align: 'right' });
        } else {
          font(Boolean(v.bold), size, v.color || C.ink);
          text(fit(v.text ?? '', col.w - 8), x + 4, y + (rowH - size) / 2, { width: col.w - 8, align: col.align || 'left' });
        }
        x += col.w;
      });
      y += rowH;
      doc.moveTo(PAGE.m, y).lineTo(PAGE.m + W, y).lineWidth(0.5).strokeColor(C.line).stroke();
    });
    y += 6;
  };

  // ---- Header band
  doc.rect(0, 0, PAGE.w, 92).fill(C.navy);
  doc.rect(0, 92, PAGE.w, 3).fill(C.teal);
  font(false, 9, '#cbd8ea'); text(orgName, PAGE.m, 24);
  font(true, 20, '#ffffff'); text('Campaign report', PAGE.m, 38);
  font(false, 8.5, '#cbd8ea');
  text(`Generated ${when(new Date())}${generatedBy ? ` by ${generatedBy}` : ''}`, PAGE.m, 64, { width: W, align: 'left' });
  y = 112;

  // ---- Campaign identity
  font(true, 15, C.navy);
  const nameH = doc.heightOfString(clean(c.name), { width: W });
  doc.text(clean(c.name), PAGE.m, y, { width: W });
  y += nameH + 3;
  font(false, 9.5, C.muted);
  const meta = [`Subject: ${c.subject ? readableTags(c.subject) : '–'}${c.ab_enabled ? `  ·  Subject B: ${readableTags(c.ab_subject_b)}` : ''}`,
    `Lists: ${(c.lists || []).join(', ') || '–'}`,
    `Status: ${c.status}  ·  Started ${when(c.started_at)}${c.finished_at ? `  ·  Finished ${when(c.finished_at)}` : ''}`];
  for (const line of meta) { const t = clean(line); const h = doc.heightOfString(t, { width: W }); doc.text(t, PAGE.m, y, { width: W }); y += h + 1; }
  y += 8;

  // ---- Key numbers (2 rows of 5)
  const tiles = [
    ['Recipients', num(c.targeted), ''], ['Sent', num(c.sent), ''], ['Delivered', num(c.delivered), pct(c.rates.delivered)],
    ['Opened', num(c.unique_opens), pct(c.rates.open)], ['Clicked', num(c.unique_clicks), pct(c.rates.click)],
    ['Click-to-open', pct(c.rates.ctor), 'of openers'], ['Bounced', num(c.delivery_failures), pct(c.rates.bounce)],
    ['Unsubscribed', num(c.unsubscribes), pct(c.rates.unsubscribe)], ['Complaints', num(c.complaints), pct(c.rates.complaint)],
    ['Replies', num(c.replies), ''],
  ];
  const tw = (W - 4 * 8) / 5;
  tiles.forEach(([label, value, sub], i) => {
    const x = PAGE.m + (i % 5) * (tw + 8);
    const ty = y + Math.floor(i / 5) * 58;
    doc.roundedRect(x, ty, tw, 50, 6).fill(C.bg);
    font(false, 7.6, C.muted); text(label, x + 8, ty + 7);
    font(true, 15, C.navy); text(value, x + 8, ty + 18);
    if (sub) { font(false, 7.6, C.muted); text(sub, x + 8, ty + 37); }
  });
  y += 2 * 58 + 4;

  // ---- Summary and checks
  section('Summary', 80);
  for (const line of data.summary) paragraph(line);
  if (data.health.length) {
    y += 2;
    for (const [level, msg] of data.health) {
      font(false, 9, C.ink);
      const t = clean(msg);
      const h = doc.heightOfString(t, { width: W - 26 }) + 10;
      room(h + 4);
      doc.roundedRect(PAGE.m, y, W, h, 5).fill({ good: C.goodBg, warn: C.warnBg, bad: C.badBg }[level]);
      doc.circle(PAGE.m + 11, y + 10, 3.5).fill({ good: C.good, warn: C.amber, bad: C.red }[level]);
      font(false, 9, C.ink); doc.text(t, PAGE.m + 22, y + 5, { width: W - 30 });
      y += h + 4;
    }
  }

  if (!c.sent) {
    paragraph('Results appear once the campaign has started sending.', 9.5, C.muted);
  } else {
    // ---- Funnel
    section('From sent to clicked', 130);
    const steps = [['Recipients', c.targeted, null], ['Sent', c.sent, c.targeted ? (c.sent / c.targeted) * 100 : null],
      ['Delivered', c.delivered, c.rates.delivered], ['Opened', c.unique_opens, c.rates.open], ['Clicked', c.unique_clicks, c.rates.click]];
    const max = Math.max(1, ...steps.map((s) => s[1]));
    const barW = W - 90 - 110;
    for (const [label, n, rate] of steps) {
      font(false, 9, C.ink); text(label, PAGE.m, y + 3);
      doc.roundedRect(PAGE.m + 90, y + 1, barW, 13, 3).fill(C.bg);
      if (n > 0) doc.roundedRect(PAGE.m + 90, y + 1, Math.max(3, (barW * n) / max), 13, 3).fill(C.teal);
      font(true, 9, C.ink); text(num(n), PAGE.m + 90 + barW + 8, y + 3, { width: 50, align: 'right' });
      font(false, 8.5, C.muted); text(rate === null ? '' : pct(rate), PAGE.m + 90 + barW + 60, y + 3.5, { width: 50, align: 'right' });
      y += 21;
    }
    y += 4;

    // ---- A/B test
    if (data.ab) {
      const ab = data.ab;
      section(`A/B test of the subject line (winner by ${c.ab_metric === 'clicks' ? 'click rate' : 'open rate'})`, 110);
      const row = (v, subject, r) => [{ text: `${v.toUpperCase()}${c.ab_winner === v ? '  (winner)' : ''}`, bold: c.ab_winner === v, color: c.ab_winner === v ? C.good : C.ink },
        readableTags(subject || ''), num(r.sent), `${num(r.opened)}  ${pct(r.open_rate)}`, `${num(r.clicked)}  ${pct(r.click_rate)}`];
      const rows = [row('a', c.subject, ab.a), row('b', c.ab_subject_b, ab.b)];
      if (ab.rest.recipients) {
        rows.push([{ text: 'Rest', color: C.muted }, c.ab_winner ? `Received subject ${c.ab_winner.toUpperCase()}` : 'Waiting for the result',
          num(ab.rest.sent), `${num(ab.rest.opened)}  ${pct(ab.rest.open_rate)}`, `${num(ab.rest.clicked)}  ${pct(ab.rest.click_rate)}`]);
      }
      table([{ label: 'Subject', w: 70 }, { label: '', w: 215 }, { label: 'Sent', w: 70, align: 'right' }, { label: 'Opened', w: 80, align: 'right' },
        { label: 'Clicked', w: 80, align: 'right' }], rows);
      const reason = c.ab_decision?.reason;
      paragraph(c.ab_winner
        ? `${reason === 'chosen' ? `Subject ${c.ab_winner.toUpperCase()} was chosen by a user` : reason === 'tie' ? 'The test was a tie, so subject A was used' : `Subject ${c.ab_winner.toUpperCase()} had the higher rate`} on ${when(c.ab_decided_at)}.${ab.a.sent + ab.b.sent < 200 ? ` With ${num(ab.a.sent + ab.b.sent)} people in the test, a small difference may be chance.` : ''}`
        : 'The winner had not been chosen when this report was made.', 8.4, C.muted);
    }

    // ---- Comparison
    const b = data.benchmark;
    section(b ? `Compared with your previous ${b.campaigns === 1 ? 'campaign' : `${b.campaigns} campaigns`}` : 'Rates', 150);
    const diff = (k, better) => {
      if (!b || c.rates[k] === null || b.rates[k] === null) return '–';
      const d = Math.round((c.rates[k] - b.rates[k]) * 10) / 10;
      if (Math.abs(d) < 0.1) return { text: 'same', color: C.muted };
      return { text: `${d > 0 ? '+' : '-'}${Math.abs(d).toFixed(1)} pts`, color: (d > 0) === better ? C.good : C.red, bold: true };
    };
    table(b
      ? [{ label: 'Measure', w: 215 }, { label: 'This campaign', w: 100, align: 'right' }, { label: 'Previous average', w: 100, align: 'right' }, { label: 'Difference', w: 100, align: 'right' }]
      : [{ label: 'Measure', w: 315 }, { label: 'This campaign', w: 200, align: 'right' }],
    RATE_ROWS.map(([k, l, better]) => (b ? [l, { text: pct(c.rates[k]), bold: true }, pct(b.rates[k]), diff(k, better)] : [l, { text: pct(c.rates[k]), bold: true }])));
    paragraph('Rates are percentages of emails sent; click-to-open is people who clicked as a percentage of people who opened. Differences are in percentage points.', 7.8, C.muted);

    // ---- Over time (cumulative line)
    const cum = cumulative(data.firsts);
    if (cum) {
      section(`Opens and clicks over time (running total of people, ${cum.daily ? 'by day' : 'by hour'})`, 170);
      lineChart(doc, PAGE.m, y, W, 150, cum, font, text);
      y += 162;
    }

    // ---- Timing
    const tOpen = Object.fromEntries(data.timing.filter((t) => t.kind === 'open').map((t) => [t.bucket, t.n]));
    const tClick = Object.fromEntries(data.timing.filter((t) => t.kind === 'click').map((t) => [t.bucket, t.n]));
    const firstOpens = Object.values(tOpen).reduce((a, v) => a + v, 0);
    if (firstOpens || Object.keys(tClick).length) {
      section('How soon people responded after delivery', 150);
      let run = 0;
      const rows = TIMING.map(([k, l]) => { run += tOpen[k] || 0; return [l, num(tOpen[k] || 0), firstOpens ? pct((run / firstOpens) * 100) : '–', num(tClick[k] || 0)]; });
      rows.push([{ text: 'Total', bold: true }, { text: num(firstOpens), bold: true }, '', { text: num(Object.values(tClick).reduce((a, v) => a + v, 0)), bold: true }]);
      table([{ label: 'Time after delivery', w: 215 }, { label: 'First opens', w: 100, align: 'right' }, { label: 'Cumulative', w: 100, align: 'right' }, { label: 'First clicks', w: 100, align: 'right' }], rows);
    }

    // ---- Links
    if (data.links.length) {
      section('Links clicked', 80);
      table([{ label: 'Link', w: 255 }, { label: 'Clicks', w: 60, align: 'right' }, { label: 'People', w: 60, align: 'right' }, { label: 'Share of clickers', w: 140 }],
        data.links.map((l) => [l.url, num(l.clicks), num(l.unique_clicks), { bar: c.unique_clicks ? (l.unique_clicks / c.unique_clicks) * 100 : 0 }]));
    }

    // ---- Domains
    if (data.domains.length) {
      section('Results by email provider', 80);
      table([{ label: 'Domain', w: 135 }, { label: 'Sent', w: 60, align: 'right' }, { label: 'Bounced', w: 60, align: 'right' }, { label: 'Bounce rate', w: 65, align: 'right' },
        { label: 'Open rate', w: 65, align: 'right' }, { label: 'Clicked', w: 60, align: 'right' }, { label: 'Click rate', w: 70, align: 'right' }],
      data.domains.map((d) => [d.domain, num(d.sent), num(d.bounced), { text: pct(d.rates.bounce), color: d.rates.bounce >= 5 ? C.red : C.ink, bold: d.rates.bounce >= 5 },
        pct(d.rates.open), num(d.clicked), pct(d.rates.click)]));
      paragraph('A provider with a much higher bounce rate or a much lower open rate than the rest may be filtering your mail.', 7.8, C.muted);
    }

    // ---- Bounces
    if (data.bounceCodes.length) {
      section('Delivery problems by type and response', 80);
      const label = { hard: 'Hard bounce', soft: 'Soft bounce', review: 'Held for review', complaint: 'Complaint' };
      table([{ label: 'Type', w: 100 }, { label: 'Code', w: 60 }, { label: 'Server response', w: 295 }, { label: 'Count', w: 60, align: 'right' }],
        data.bounceCodes.map((r) => [label[r.classification] || r.classification, r.code || '–', (r.reason || '').replace(/^[\d.]+:\s*/, ''), num(r.n)]));
    }
  }

  // ---- Notes
  section('About these numbers', 60);
  paragraph('Opens are indicative: image blocking and privacy protection (such as Apple Mail) hide some opens, and security scanners add others. '
    + 'Clicks, unsubscribes and bounces are exact. Delivered = emails sent minus delivery failures (hard, soft and held bounces). '
    + 'This report contains totals only; the people behind each number are listed in Axiom Mail.', 8.4, C.muted);

  // ---- Footer on every page
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // the footer sits below the text area; without this PDFKit would start a new page
    const fy = PAGE.h - 34;
    doc.moveTo(PAGE.m, fy - 6).lineTo(PAGE.m + W, fy - 6).lineWidth(0.6).strokeColor(C.line).stroke();
    font(false, 7.6, C.muted);
    doc.text(fit(`${orgName}  ·  Campaign report  ·  ${c.name}`, W - 80), PAGE.m, fy, { lineBreak: false });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, PAGE.m + W - 80, fy, { width: 80, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

/** Running totals of first opens and first clicks: hourly for up to 4 days, otherwise daily. */
function cumulative(firsts) {
  if (!firsts.length) return null;
  const times = firsts.map((f) => new Date(f.at).getTime());
  const start = Math.min(...times);
  const end = Math.max(...times);
  const daily = end - start > 96 * 3600e3;
  const step = daily ? 24 * 3600e3 : 3600e3;
  const from = daily ? Math.floor(start / step) * step : start;
  const n = Math.floor((end - from) / step) + 1;
  const open = new Array(n).fill(0);
  const click = new Array(n).fill(0);
  for (const f of firsts) (f.kind === 'open' ? open : click)[Math.floor((new Date(f.at).getTime() - from) / step)] += f.n;
  const run = (a) => { let t = 0; return a.map((v) => { t += v; return t; }); };
  const label = (i) => {
    const d = new Date(from + i * step);
    const day = d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', timeZone: 'Africa/Johannesburg' });
    return daily ? day : `${day} ${d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Johannesburg' })}`;
  };
  return { open: run(open), click: run(click), label, n, daily };
}

/** A two-series line chart with a y axis, gridlines and a few x labels. */
function lineChart(doc, x, y, w, h, cum, font, text) {
  const left = 38;
  const bottom = 16;
  const pw = w - left;
  const ph = h - bottom - 14;
  const top = y + 14;
  const max = Math.max(1, ...cum.open, ...cum.click);
  const stepV = niceStep(max / 4);
  const yMax = Math.ceil(max / stepV) * stepV;
  for (let v = 0; v <= yMax; v += stepV) {
    const yy = top + ph - (v / yMax) * ph;
    doc.moveTo(x + left, yy).lineTo(x + w, yy).lineWidth(0.5).strokeColor(C.line).stroke();
    font(false, 7, C.muted); text(num(v), x, yy - 3.5, { width: left - 6, align: 'right' });
  }
  const px = (i) => x + left + (cum.n === 1 ? pw / 2 : (i / (cum.n - 1)) * pw);
  const py = (v) => top + ph - (v / yMax) * ph;
  for (const [series, color] of [[cum.open, C.opens], [cum.click, C.clicks]]) {
    doc.moveTo(px(0), py(series[0]));
    series.forEach((v, i) => { if (i) doc.lineTo(px(i), py(v)); });
    doc.lineWidth(1.6).strokeColor(color).stroke();
  }
  const ticks = Math.min(cum.n, 6);
  for (let k = 0; k < ticks; k += 1) {
    const i = ticks === 1 ? 0 : Math.round((k / (ticks - 1)) * (cum.n - 1));
    const lx = Math.min(Math.max(px(i) - 32, x + left - 10), x + w - 64);
    font(false, 7, C.muted); text(cum.label(i), lx, top + ph + 5, { width: 64, align: 'center' });
  }
  // legend
  doc.rect(x + left, y, 8, 8).fill(C.opens); font(false, 8, C.ink); text(`People who opened (${num(cum.open[cum.n - 1])})`, x + left + 12, y);
  doc.rect(x + left + 170, y, 8, 8).fill(C.clicks); font(false, 8, C.ink); text(`People who clicked (${num(cum.click[cum.n - 1])})`, x + left + 182, y);
}

function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

module.exports = { renderCampaignPdf, clean };
