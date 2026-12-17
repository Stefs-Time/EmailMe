// Axiom charts: small, dependency-free SVG charts drawn from an ordinary HTML table.
// The table is the source of truth and stays in the page (for screen readers, for "Show the numbers", and for
// anyone without scripts); this file draws the picture above it.
//
//   <figure class="ax-chart" data-ax-chart="line|area|bar|stacked|hbar|donut" data-ax-prefix="R " data-ax-suffix="%"
//           data-ax-target="80" data-ax-target-label="Target" data-ax-height="280">
//     <figcaption>…</figcaption>
//     <table> first column = labels, one more column per series, <thead> names the series </table>
//   </figure>
//   <span data-ax-spark="4,6,5,9,12" aria-label="…"></span>          a trend line with no axes
//   <div data-ax-gauge="72" data-ax-max="100" data-ax-suffix="%"></div>   one value against its limit
//
// Rules the drawing follows (docs/DESIGN_SYSTEM.md): at most six series, always in the same colour order; one axis;
// 2 px lines; bars at most 24 px wide with the data end rounded; text never takes a series colour.
(function () {
  'use strict';

  const NS = 'http://www.w3.org/2000/svg';
  const MAX_SERIES = 6;
  let uid = 0; // gradients need an id that is unique in the page
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  function svg(tag, attrs, parent) {
    const node = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach((k) => node.setAttribute(k, attrs[k]));
    if (parent) parent.appendChild(node);
    return node;
  }
  function html(tag, className, parent, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }

  // South African style: 12 400 with a space, a full stop for decimals. Axis ticks go compact from 10 000.
  function format(n, decimals) {
    const parts = Math.abs(n).toFixed(decimals === undefined ? (Number.isInteger(n) ? 0 : 1) : decimals).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return (n < 0 ? '-' : '') + parts.join('.');
  }
  function compact(n, max) {
    if (n === 0) return '0';
    if (max >= 1e6) return format(n / 1e6, n % 1e6 ? 1 : 0) + 'M';
    if (max >= 1e4) return format(n / 1e3, n % 1e3 ? 1 : 0) + 'K';
    return format(n);
  }

  function niceScale(max, count) {
    if (max <= 0) return { max: 1, ticks: [0, 1] };
    const rough = max / count;
    const pow = Math.pow(10, Math.floor(Math.log10(rough)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough);
    const top = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = 0; v <= top + step / 2; v += step) ticks.push(Number(v.toFixed(10)));
    return { max: top, ticks };
  }

  function readTable(table) {
    const head = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim());
    const rows = Array.from(table.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children));
    const labels = rows.map((cells) => cells[0].textContent.trim());
    const series = head.slice(1, 1 + MAX_SERIES).map((name, i) => ({
      name,
      index: i + 1,
      values: rows.map((cells) => {
        const cell = cells[i + 1];
        const raw = cell ? (cell.getAttribute('data-value') || cell.textContent) : '';
        const value = Number(String(raw).replace(/[^0-9.-]/g, ''));
        return Number.isFinite(value) ? value : 0;
      }),
    }));
    return { labels, series };
  }

  function Chart(figure) {
    const table = figure.querySelector('table');
    if (!table) return;
    const type = figure.getAttribute('data-ax-chart');
    const data = readTable(table);
    if (!data.series.length || !data.labels.length) return;
    const prefix = figure.getAttribute('data-ax-prefix') || '';
    const suffix = figure.getAttribute('data-ax-suffix') || '';
    const value = (n) => prefix + format(n) + suffix;
    const caption = figure.querySelector('figcaption');
    const title = figure.getAttribute('data-ax-label') || (caption ? caption.textContent.trim().replace(/\s+/g, ' ') : 'Chart');

    // Frame: plot, legend, tooltip, and the numbers behind a button.
    const plot = html('div', 'ax-chart-plot');
    const tip = html('div', 'ax-chart-tip', plot);
    tip.hidden = true;
    const tableWrap = html('div', 'ax-chart-table visually-hidden');
    table.parentNode.insertBefore(plot, table);
    table.parentNode.insertBefore(tableWrap, table);
    tableWrap.appendChild(table);
    table.classList.add('table', 'table-sm', 'mb-0');

    const footer = html('div', 'ax-chart-foot');
    figure.appendChild(footer);
    const legend = html('ul', 'ax-chart-legend', footer);
    const legendItems = type === 'donut' || type === 'hbar' ? data.labels.slice(0, MAX_SERIES).map((name, i) => ({ name, index: i + 1 })) : data.series;
    if (legendItems.length > 1 && type !== 'hbar') {
      legendItems.forEach((s) => {
        const li = html('li', '', legend);
        html('span', 'ax-key ax-bg-' + s.index + (type === 'line' || type === 'area' ? ' ax-key-line' : ''), li);
        html('span', '', li, s.name);
      });
    }
    // Pointing at a name in the legend picks that series out and fades the others.
    if (type !== 'donut' && type !== 'hbar') {
      Array.from(legend.children).forEach((li, i) => {
        const focus = (on) => plot.querySelectorAll('[data-s]').forEach((mark) => mark.classList.toggle('is-dim', on && mark.getAttribute('data-s') !== String(i + 1)));
        li.tabIndex = 0;
        li.addEventListener('pointerenter', () => focus(true));
        li.addEventListener('pointerleave', () => focus(false));
        li.addEventListener('focus', () => focus(true));
        li.addEventListener('blur', () => focus(false));
      });
    }
    const hint = html('span', 'ax-chart-hint', footer);
    html('i', 'bi bi-cursor', hint).setAttribute('aria-hidden', 'true');
    html('span', '', hint, type === 'donut' || type === 'hbar' ? 'Hover a part for its value' : 'Hover, or use the arrow keys');
    const toggle = html('button', 'btn btn-ghost btn-sm ax-chart-toggle', footer);
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    const toggleIcon = html('i', 'bi bi-table', toggle);
    toggleIcon.setAttribute('aria-hidden', 'true');
    const toggleLabel = html('span', '', toggle, 'Show the numbers');
    toggle.addEventListener('click', () => {
      const open = tableWrap.classList.toggle('visually-hidden') === false;
      toggle.setAttribute('aria-expanded', String(open));
      toggleLabel.textContent = open ? 'Hide the numbers' : 'Show the numbers';
    });
    figure.appendChild(tableWrap);

    function showTip(x, y, heading, lines) {
      tip.textContent = '';
      html('strong', '', tip, heading);
      lines.forEach((line) => {
        const row = html('div', 'ax-chart-tip-row', tip);
        if (line.index) html('span', 'ax-key ax-bg-' + line.index, row);
        html('span', 'ax-chart-tip-name', row, line.name);
        html('span', 'ax-chart-tip-value', row, line.value);
      });
      tip.hidden = false;
      const w = plot.clientWidth;
      const tw = tip.offsetWidth;
      tip.style.left = clamp(x + 14 + tw > w ? x - tw - 14 : x + 14, 0, Math.max(0, w - tw)) + 'px';
      tip.style.top = Math.max(0, y - tip.offsetHeight / 2) + 'px';
    }
    const hideTip = () => { tip.hidden = true; };

    /* ---- Cartesian charts: line, area, bar, stacked */
    function drawCartesian(width) {
      const height = Number(figure.getAttribute('data-ax-height')) || 280;
      const stacked = type === 'stacked';
      const isBar = type === 'bar' || stacked;
      const target = figure.hasAttribute('data-ax-target') ? Number(figure.getAttribute('data-ax-target')) : null;
      const totals = data.labels.map((_, i) => data.series.reduce((sum, s) => sum + s.values[i], 0));
      const peak = Math.max(target || 0, stacked ? Math.max.apply(null, totals) : Math.max.apply(null, data.series.map((s) => Math.max.apply(null, s.values))));
      const scale = niceScale(peak, 4);
      const tickText = scale.ticks.map((t) => prefix + compact(t, scale.max) + suffix);
      const m = { top: 14, right: 16, bottom: 30, left: Math.max.apply(null, tickText.map((t) => t.length)) * 7.2 + 14 };
      const iw = Math.max(40, width - m.left - m.right);
      const ih = height - m.top - m.bottom;
      const n = data.labels.length;
      const band = iw / n;
      const xAt = (i) => (isBar ? m.left + band * (i + 0.5) : m.left + (n === 1 ? iw / 2 : (iw * i) / (n - 1)));
      const yAt = (v) => m.top + ih - (v / scale.max) * ih;

      const root = svg('svg', { class: 'ax-chart-svg', width, height, viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-label': title + '. The numbers are in the table below.', tabindex: 0 });
      // Glass fills: each series fades from its colour to nearly clear, so the card shows through.
      const id = 'axg' + (uid += 1);
      const defs = svg('defs', {}, root);
      data.series.forEach((s) => {
        const g = svg('linearGradient', { id: id + '-' + s.index, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
        svg('stop', { offset: '0%', class: 'ax-stop-' + s.index + ' ax-stop-top' + (isBar ? '' : ' ax-stop-area') }, g);
        svg('stop', { offset: '100%', class: 'ax-stop-' + s.index + ' ax-stop-end' + (isBar ? '' : ' ax-stop-area') }, g);
      });
      scale.ticks.forEach((t, i) => {
        svg('line', { class: i === 0 ? 'ax-axis' : 'ax-grid', x1: m.left, x2: width - m.right, y1: yAt(t), y2: yAt(t) }, root);
        svg('text', { class: 'ax-tick', x: m.left - 8, y: yAt(t), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, root).textContent = tickText[i];
      });
      // X labels: skip some when they would collide.
      const every = Math.ceil((Math.max.apply(null, data.labels.map((l) => l.length)) * 7 + 12) / (isBar ? band : iw / Math.max(1, n - 1)));
      data.labels.forEach((label, i) => {
        if (i % every && i !== n - 1) return;
        if (i === n - 1 && (n - 1) % every && (n - 1) % every < every / 2 && !isBar) return;
        svg('text', { class: 'ax-tick', x: xAt(i), y: height - 8, 'text-anchor': isBar ? 'middle' : (i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle') }, root).textContent = label;
      });

      const marks = svg('g', { class: 'ax-marks' }, root);
      if (isBar) {
        const groups = stacked ? 1 : data.series.length;
        const bw = clamp((band * 0.7 - (groups - 1) * 2) / groups, 3, 24);
        const groupWidth = bw * groups + (groups - 1) * 2;
        data.labels.forEach((_, i) => {
          let base = 0;
          data.series.forEach((s, si) => {
            const v = s.values[i];
            if (v <= 0) return;
            const x = xAt(i) - groupWidth / 2 + (stacked ? 0 : si * (bw + 2));
            const y0 = yAt(stacked ? base : 0);
            const y1 = yAt(stacked ? base + v : v);
            base += v;
            const isTop = !stacked || data.series.slice(si + 1).every((later) => later.values[i] <= 0);
            const gap = stacked && si > 0 ? 2 : 0; // surface gap between stacked parts
            const h = Math.max(1, y0 - y1 - gap);
            const r = isTop ? Math.min(4, bw / 2, h) : 0;
            const d = 'M' + x + ',' + (y1 + h) + 'V' + (y1 + r) + 'Q' + x + ',' + y1 + ' ' + (x + r) + ',' + y1 + 'H' + (x + bw - r) + 'Q' + (x + bw) + ',' + y1 + ' ' + (x + bw) + ',' + (y1 + r) + 'V' + (y1 + h) + 'Z';
            const bar = svg('path', { class: 'ax-bar ax-stroke-' + s.index, d, fill: 'url(#' + id + '-' + s.index + ')', 'data-s': s.index, 'data-i': i }, marks);
            bar.style.setProperty('--ax-i', i);
          });
        });
      } else {
        data.series.forEach((s) => {
          const pts = s.values.map((v, i) => [xAt(i), yAt(v)]);
          const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
          if (type === 'area') svg('path', { class: 'ax-area', fill: 'url(#' + id + '-' + s.index + ')', 'data-s': s.index, d: d + 'L' + pts[pts.length - 1][0] + ',' + yAt(0) + 'L' + pts[0][0] + ',' + yAt(0) + 'Z' }, marks);
          svg('path', { class: 'ax-line ax-stroke-' + s.index, d, pathLength: 1, 'data-s': s.index }, marks);
          const last = pts[pts.length - 1];
          svg('circle', { class: 'ax-dot ax-end ax-fill-' + s.index, cx: last[0], cy: last[1], r: 4, 'data-s': s.index }, marks);
        });
      }
      if (target !== null) {
        svg('line', { class: 'ax-target', x1: m.left, x2: width - m.right, y1: yAt(target), y2: yAt(target) }, root);
        const label = (figure.getAttribute('data-ax-target-label') || 'Target') + ' ' + value(target);
        svg('text', { class: 'ax-tick ax-target-label', x: width - m.right, y: yAt(target) - 6, 'text-anchor': 'end' }, root).textContent = label;
      }

      // Hover and keyboard: one position at a time, every series listed.
      const cursor = svg('g', { class: 'ax-cursor' });
      if (isBar) root.insertBefore(cursor, marks); else root.appendChild(cursor); // the hover band sits behind bars; the crosshair sits over lines
      let active = -1;
      function select(i) {
        active = i;
        cursor.textContent = '';
        marks.querySelectorAll('.ax-bar').forEach((bar) => bar.classList.toggle('is-active', bar.getAttribute('data-i') === String(i)));
        if (i < 0) { hideTip(); return; }
        if (isBar) svg('rect', { class: 'ax-hover-band', x: xAt(i) - band / 2, y: m.top, width: band, height: ih }, cursor);
        else {
          svg('line', { class: 'ax-crosshair', x1: xAt(i), x2: xAt(i), y1: m.top, y2: m.top + ih }, cursor);
          data.series.forEach((s) => svg('circle', { class: 'ax-dot ax-fill-' + s.index, cx: xAt(i), cy: yAt(s.values[i]), r: 4.5 }, cursor));
        }
        const lines = data.series.map((s) => ({ index: data.series.length > 1 ? s.index : 0, name: s.name, value: value(s.values[i]) }));
        if (stacked && data.series.length > 1) lines.push({ name: 'Total', value: value(totals[i]) });
        const anchorY = isBar ? yAt(stacked ? totals[i] : Math.max.apply(null, data.series.map((s) => s.values[i]))) : yAt(data.series[0].values[i]);
        showTip(xAt(i), clamp(anchorY, m.top + 20, m.top + ih - 20), data.labels[i], lines);
      }
      const nearest = (clientX) => {
        const x = clientX - root.getBoundingClientRect().left;
        return clamp(isBar ? Math.floor((x - m.left) / band) : Math.round(((x - m.left) / iw) * (n - 1)), 0, n - 1);
      };
      root.addEventListener('pointermove', (e) => { const i = nearest(e.clientX); if (i !== active) select(i); });
      root.addEventListener('pointerleave', () => select(-1));
      root.addEventListener('blur', () => select(-1));
      root.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight') { select(clamp(active + 1, 0, n - 1)); e.preventDefault(); }
        else if (e.key === 'ArrowLeft') { select(clamp(active < 0 ? n - 1 : active - 1, 0, n - 1)); e.preventDefault(); }
        else if (e.key === 'Escape') select(-1);
      });
      return root;
    }

    /* ---- Donut: parts of one whole. At most six parts; the rest belong in "Other" before they get here. */
    function drawDonut(width) {
      const size = clamp(Math.min(width, Number(figure.getAttribute('data-ax-height')) || 240), 140, 300);
      const s = data.series[0];
      const parts = data.labels.slice(0, MAX_SERIES).map((name, i) => ({ name, value: Math.max(0, s.values[i]), index: i + 1 }));
      const total = parts.reduce((sum, p) => sum + p.value, 0) || 1;
      const r = size / 2 - 16;
      const c = 2 * Math.PI * r;
      const root = svg('svg', { class: 'ax-chart-svg ax-donut', width: size, height: size, viewBox: '0 0 ' + size + ' ' + size, role: 'img', 'aria-label': title + '. The numbers are in the table below.', tabindex: 0 });
      svg('circle', { class: 'ax-donut-track', cx: size / 2, cy: size / 2, r }, root);
      const centreValue = svg('text', { class: 'ax-donut-value', x: size / 2, y: size / 2 - 2, 'text-anchor': 'middle' }, root);
      const centreLabel = svg('text', { class: 'ax-tick', x: size / 2, y: size / 2 + 20, 'text-anchor': 'middle' }, root);
      const rest = () => { centreValue.textContent = value(total); centreLabel.textContent = s.name || 'Total'; root.classList.remove('has-active'); };
      let offset = 0;
      const arcs = parts.map((p, i) => {
        const len = (p.value / total) * c;
        const arc = svg('circle', { class: 'ax-arc ax-stroke-' + p.index, cx: size / 2, cy: size / 2, r, 'stroke-dasharray': Math.max(0, len - 3) + ' ' + (c - Math.max(0, len - 3)),
          'stroke-dashoffset': -offset, transform: 'rotate(-90 ' + size / 2 + ' ' + size / 2 + ')' }, root);
        arc.style.setProperty('--ax-i', i);
        offset += len;
        return arc;
      });
      let active = -1;
      function select(i) {
        active = i;
        arcs.forEach((a, j) => a.classList.toggle('is-active', i === j));
        if (i < 0) { rest(); return; }
        root.classList.add('has-active');
        centreValue.textContent = value(parts[i].value);
        centreLabel.textContent = parts[i].name + ' · ' + format((parts[i].value / total) * 100, 0) + '%';
      }
      arcs.forEach((a, i) => {
        a.addEventListener('pointerenter', () => select(i));
        a.addEventListener('pointermove', (e) => {
          const box = plot.getBoundingClientRect();
          showTip(e.clientX - box.left, e.clientY - box.top, parts[i].name, [{ index: parts[i].index, name: 'Share', value: format((parts[i].value / total) * 100, 0) + '%' }, { name: s.name || 'Value', value: value(parts[i].value) }]);
        });
      });
      root.addEventListener('pointerleave', () => { select(-1); hideTip(); });
      root.addEventListener('blur', () => select(-1));
      root.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { select((active + 1) % parts.length); e.preventDefault(); }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { select((active - 1 + parts.length) % parts.length); e.preventDefault(); }
        else if (e.key === 'Escape') select(-1);
      });
      rest();
      return root;
    }

    /* ---- Horizontal bars: ranking a handful of named things. One series, one colour, the value at the tip. */
    function drawRanked() {
      const s = data.series[0];
      const max = Math.max.apply(null, s.values) || 1;
      const list = html('div', 'ax-ranked');
      list.setAttribute('role', 'img');
      list.setAttribute('aria-label', title + '. The numbers are in the table below.');
      data.labels.forEach((label, i) => {
        const total = s.values.reduce((sum, v) => sum + v, 0) || 1;
        const cells = [html('div', 'ax-ranked-label', list, label)];
        const track = html('div', 'ax-ranked-track', list);
        const bar = html('div', 'ax-ranked-bar', track);
        bar.style.setProperty('--ax-w', ((s.values[i] / max) * 100).toFixed(2) + '%');
        bar.style.setProperty('--ax-i', i);
        cells.push(track, html('div', 'ax-ranked-value', list, value(s.values[i])));
        cells.forEach((cell) => {
          cell.addEventListener('pointermove', (e) => {
            const box = plot.getBoundingClientRect();
            cells.forEach((c) => c.classList.add('is-active'));
            showTip(e.clientX - box.left, e.clientY - box.top, label, [{ index: 1, name: s.name, value: value(s.values[i]) }, { name: 'Share of all', value: format((s.values[i] / total) * 100, 0) + '%' }]);
          });
          cell.addEventListener('pointerleave', () => { cells.forEach((c) => c.classList.remove('is-active')); hideTip(); });
        });
      });
      return list;
    }

    let drawnWidth = 0;
    function render() {
      const width = Math.floor(plot.clientWidth);
      if (!width || width === drawnWidth) return;
      if (drawnWidth) figure.classList.add('is-settled'); // a redraw after a resize appears at once, with no second entrance
      drawnWidth = width;
      Array.from(plot.children).forEach((child) => { if (child !== tip) child.remove(); });
      hideTip();
      const node = type === 'donut' ? drawDonut(width) : type === 'hbar' ? drawRanked() : drawCartesian(width);
      plot.insertBefore(node, tip);
    }

    figure.classList.add('is-ready', 'ax-chart-' + type);
    render();
    if ('ResizeObserver' in window) new ResizeObserver(render).observe(plot);
    appear(figure);
  }

  // Marks grow in the first time the chart is scrolled into view, then never again.
  function appear(el) {
    if (mq.matches || !('IntersectionObserver' in window)) { el.classList.add('is-drawn', 'is-settled'); return; }
    const io = new IntersectionObserver((entries) => {
      if (!entries[0].isIntersecting) return;
      io.disconnect();
      el.classList.add('is-drawn');
    }, { threshold: 0.25 });
    io.observe(el);
  }

  function Spark(el) {
    const values = (el.getAttribute('data-ax-spark') || '').split(',').map(Number).filter(Number.isFinite);
    if (values.length < 2) return;
    const w = Number(el.getAttribute('data-ax-width')) || 120;
    const h = Number(el.getAttribute('data-ax-height')) || 36;
    const min = Math.min.apply(null, values);
    const span = (Math.max.apply(null, values) - min) || 1;
    const pts = values.map((v, i) => [4 + ((w - 8) * i) / (values.length - 1), 5 + (h - 10) * (1 - (v - min) / span)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
    const root = svg('svg', { class: 'ax-spark-svg', width: w, height: h, viewBox: '0 0 ' + w + ' ' + h, 'aria-hidden': 'true' });
    svg('title', {}, root).textContent = 'Trend: ' + format(values[0]) + ' to ' + format(values[values.length - 1]);
    svg('path', { class: 'ax-area', d: d + 'L' + pts[pts.length - 1][0] + ',' + h + 'L' + pts[0][0] + ',' + h + 'Z' }, root);
    svg('path', { class: 'ax-line', d, pathLength: 1 }, root);
    svg('circle', { class: 'ax-dot ax-end', cx: pts[pts.length - 1][0], cy: pts[pts.length - 1][1], r: 3 }, root);
    el.textContent = '';
    el.appendChild(root);
    el.classList.add('ax-spark');
    appear(el);
  }

  function Gauge(el) {
    const amount = Number(el.getAttribute('data-ax-gauge'));
    const max = Number(el.getAttribute('data-ax-max')) || 100;
    if (!Number.isFinite(amount)) return;
    const size = Number(el.getAttribute('data-ax-size')) || 148;
    const r = size / 2 - 12;
    const sweep = 0.75; // three quarters of a circle, open at the bottom
    const c = 2 * Math.PI * r;
    const share = clamp(amount / max, 0, 1);
    const label = el.getAttribute('data-ax-label') || el.textContent.trim();
    const text = (el.getAttribute('data-ax-prefix') || '') + format(amount) + (el.getAttribute('data-ax-suffix') || '');
    const root = svg('svg', { class: 'ax-gauge-svg', width: size, height: size, viewBox: '0 0 ' + size + ' ' + size, role: 'img', 'aria-label': label + ': ' + text + ' of ' + format(max) });
    svg('title', {}, root).textContent = label + ': ' + text + ' of ' + format(max) + (el.getAttribute('data-ax-suffix') || '');
    const turn = 'rotate(135 ' + size / 2 + ' ' + size / 2 + ')';
    svg('circle', { class: 'ax-gauge-track', cx: size / 2, cy: size / 2, r, 'stroke-dasharray': c * sweep + ' ' + c, transform: turn }, root);
    const fill = svg('circle', { class: 'ax-gauge-fill', cx: size / 2, cy: size / 2, r, 'stroke-dasharray': c * sweep * share + ' ' + c, transform: turn }, root);
    fill.style.setProperty('--ax-len', c * sweep * share);
    svg('text', { class: 'ax-donut-value', x: size / 2, y: size / 2 + 4, 'text-anchor': 'middle' }, root).textContent = text;
    svg('text', { class: 'ax-tick', x: size / 2, y: size / 2 + 26, 'text-anchor': 'middle' }, root).textContent = label;
    el.textContent = '';
    el.appendChild(root);
    el.classList.add('ax-gauge');
    appear(el);
  }

  function init(scope) {
    const within = scope || document;
    within.querySelectorAll('[data-ax-chart]:not(.is-ready)').forEach(Chart);
    within.querySelectorAll('[data-ax-spark]:not(.ax-spark)').forEach(Spark);
    within.querySelectorAll('[data-ax-gauge]:not(.ax-gauge)').forEach(Gauge);
  }

  window.Axiom = Object.assign(window.Axiom || {}, { charts: init });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init()); else init();
})();
