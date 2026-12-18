// Charts for the working screens, drawn by the framework's chart script (public/js/charts.js, window.Axiom.charts).
// That script turns an ordinary table inside <figure class="ax-chart"> into a picture and keeps the table for
// screen readers and "Show the numbers". Each function here builds that figure from the data a view has, puts it
// where the view left a placeholder, and can make a bar, a row or a day open its details (onPick).
//
// Series take the framework's colours in the order they are given (docs/DESIGN_SYSTEM.md): at most six.

const shortDay = (d) => new Date(d).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' });

function node(tag, text) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  return n;
}

/**
 * Replaces the placeholder with a chart.
 *   type    line | bar | stacked | hbar
 *   labels  one per row
 *   series  [{ label, data: [numbers] }]
 *   opts    onPick(index): a click (or Enter) on a row, bar or day opens its details
 *           percent: the values are percentages
 */
function draw(placeholder, type, labels, series, { onPick = null, percent = false } = {}) {
  const figure = node('figure');
  figure.className = 'ax-chart';
  figure.dataset.axChart = type;
  figure.dataset.axLabel = placeholder.getAttribute('aria-label') || 'Chart';
  const box = placeholder.closest('.chart-box');
  figure.dataset.axHeight = box?.classList.contains('sm') ? '200' : '260';
  if (percent) figure.dataset.axSuffix = '%';

  const table = node('table');
  const headRow = table.createTHead().insertRow();
  headRow.append(node('th', ''), ...series.map((s) => node('th', s.label)));
  headRow.querySelectorAll('th').forEach((th) => { th.scope = 'col'; });
  const body = table.createTBody();
  labels.forEach((label, i) => {
    const row = body.insertRow();
    const th = node('th', label);
    th.scope = 'row';
    row.append(th, ...series.map((s) => {
      const v = s.data[i];
      const td = node('td', v === null || v === undefined ? '–' : `${percent ? Number(v).toFixed(1) : v}${percent ? '%' : ''}`);
      td.dataset.value = v === null || v === undefined ? 0 : v;
      td.className = 'num';
      return td;
    }));
  });
  figure.append(table);
  placeholder.replaceWith(figure);
  window.Axiom?.charts(figure.parentNode);

  if (onPick) {
    box?.classList.add('is-pick');
    const plot = figure.querySelector('.ax-chart-plot');
    // The framework marks what the pointer or the arrow keys are on; that is the thing to open.
    const active = () => {
      const bar = plot.querySelector('.ax-bar.is-active');
      if (bar) return Number(bar.dataset.i);
      const tip = plot.querySelector('.ax-chart-tip');
      return tip && !tip.hidden ? labels.indexOf(tip.querySelector('strong')?.textContent) : -1;
    };
    plot?.addEventListener('click', (e) => {
      const cell = e.target.closest('.ax-ranked > div');
      const i = cell ? Math.floor([...cell.parentNode.children].indexOf(cell) / 3) : active();
      if (i >= 0 && i < labels.length) onPick(i);
    });
    plot?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const i = active();
      if (i >= 0) onPick(i);
    });
  }
  return { destroy() { figure.remove(); } };
}

/** Line chart. Options: onPick(index) opens a point's details; percent formats the values as percentages. */
export function lineChart(placeholder, labels, series, opts = {}) {
  return draw(placeholder, 'line', labels, series, opts);
}

/** Side-by-side bars per label (one bar per series). */
export function groupedBars(placeholder, labels, series, onPick = null) {
  return draw(placeholder, 'bar', labels, series, { onPick });
}

export function stackedBars(placeholder, labels, series, onPick = null) {
  return draw(placeholder, 'stacked', labels, series, { onPick });
}

/** Ranked horizontal bars: one value per label. */
export function hbar(placeholder, labels, data, name = 'Total', onPick = null) {
  return draw(placeholder, 'hbar', labels, [{ label: name, data }], { onPick });
}

export { shortDay };
