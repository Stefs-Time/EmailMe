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
  // Optional installable app (PWA_ENABLED=true): the page carries a marker; nothing registers otherwise.
  if ('serviceWorker' in navigator && document.querySelector('meta[name="ax-pwa"]')) {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  }
})();
