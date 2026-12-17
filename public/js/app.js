// Progressive enhancement only: every page works without this file.
(function () {
  'use strict';
  // "Copy" buttons next to colour values and tokens.
  document.addEventListener('click', function (event) {
    var button = event.target.closest('[data-copy]');
    if (!button || !navigator.clipboard) return;
    navigator.clipboard.writeText(button.getAttribute('data-copy')).then(function () {
      var label = button.querySelector('[data-copy-label]');
      if (!label) return;
      var before = label.textContent;
      label.textContent = 'Copied';
      setTimeout(function () { label.textContent = before; }, 1500);
    });
  });
  // Copy buttons stay hidden where copying can't work (no clipboard access, or JavaScript off).
  if (navigator.clipboard) {
    document.querySelectorAll('[data-copy]').forEach(function (b) { b.hidden = false; });
  }
  // The navigation bar gains a blue edge once the page has scrolled under it.
  var nav = document.querySelector('.ax-nav');
  if (nav) {
    var stuck = function () { nav.classList.toggle('is-stuck', window.scrollY > 8); };
    window.addEventListener('scroll', stuck, { passive: true });
    stuck();
  }
  // A form marked data-ax-busy shows its button as busy and can't be sent twice.
  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!form.matches || !form.matches('form[data-ax-busy]') || event.defaultPrevented) return;
    var button = form.querySelector('[type=submit]');
    if (!button) return;
    if (button.classList.contains('is-loading')) { event.preventDefault(); return; }
    button.classList.add('is-loading');
    button.setAttribute('aria-busy', 'true');
  });
  // Design system demo: a button that shows the busy state for two seconds.
  document.addEventListener('click', function (event) {
    var button = event.target.closest('[data-ax-busy-demo]');
    if (!button || button.classList.contains('is-loading')) return;
    button.classList.add('is-loading');
    button.setAttribute('aria-busy', 'true');
    setTimeout(function () { button.classList.remove('is-loading'); button.removeAttribute('aria-busy'); }, 2000);
  });
  // Toasts: Axiom.toast('Saved.') or a button with data-ax-toast="Saved." (data-ax-tone: success, warning, danger, info).
  var tones = { success: 'bi-check-circle', warning: 'bi-exclamation-triangle', danger: 'bi-x-octagon', info: 'bi-info-circle' };
  function toast(message, options) {
    var o = options || {};
    if (!window.bootstrap) return;
    var holder = document.querySelector('.toast-container');
    if (!holder) {
      holder = document.createElement('div');
      holder.className = 'toast-container position-fixed bottom-0 end-0 p-3';
      document.body.appendChild(holder);
    }
    var tone = tones[o.tone] ? o.tone : 'info';
    var el = document.createElement('div');
    el.className = 'toast align-items-center';
    el.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
    el.setAttribute('aria-live', tone === 'danger' ? 'assertive' : 'polite');
    el.setAttribute('aria-atomic', 'true');
    var row = document.createElement('div');
    row.className = 'd-flex align-items-center gap-2 p-3';
    var icon = document.createElement('i');
    icon.className = 'bi ' + tones[tone] + ' text-' + tone;
    icon.setAttribute('aria-hidden', 'true');
    var body = document.createElement('div');
    body.className = 'me-auto';
    body.textContent = message;
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn-close';
    close.setAttribute('data-bs-dismiss', 'toast');
    close.setAttribute('aria-label', 'Close');
    row.appendChild(icon); row.appendChild(body); row.appendChild(close);
    el.appendChild(row);
    holder.appendChild(el);
    el.addEventListener('hidden.bs.toast', function () { el.remove(); });
    new window.bootstrap.Toast(el, { delay: o.delay || 4500 }).show();
  }
  window.Axiom = Object.assign(window.Axiom || {}, { toast: toast });
  document.addEventListener('click', function (event) {
    var button = event.target.closest('[data-ax-toast]');
    if (button) toast(button.getAttribute('data-ax-toast'), { tone: button.getAttribute('data-ax-tone') });
  });
  // Bars sized from data: <div class="progress-bar" data-ax-value="64"> (per cent). Inline styles are not allowed.
  document.querySelectorAll('[data-ax-value]').forEach(function (bar) {
    bar.style.width = Math.max(0, Math.min(100, Number(bar.getAttribute('data-ax-value')) || 0)) + '%';
  });
  if (window.bootstrap) {
    document.querySelectorAll('[data-bs-toggle="tooltip"]').forEach(function (el) { new window.bootstrap.Tooltip(el); });
  }
  // Optional installable app (PWA_ENABLED=true): the page carries a marker; nothing registers otherwise.
  if ('serviceWorker' in navigator && document.querySelector('meta[name="ax-pwa"]')) {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  }
})();
