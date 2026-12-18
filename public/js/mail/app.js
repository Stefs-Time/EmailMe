// The working screens of Axiom Mail: one page (/app, src/views/mail/app.ejs) whose content changes with the part of
// the address after the #. The menu, sign-in, users and the audit log belong to the server-rendered pages.
import { api, setCsrf, setUnauthorizedHandler } from './api.js';
import { html, raw, mount, $, $$, errorBox, errorToast } from './ui.js';

const ROUTES = [
  { path: /^\/?$/, view: 'dashboard', title: 'Dashboard' },
  { path: /^\/contacts\/?$/, view: 'contacts', title: 'Contacts' },
  { path: /^\/contacts\/(\d+)$/, view: 'contact', title: 'Contact' },
  { path: /^\/import\/?$/, view: 'import', title: 'Import contacts', perm: 'imports:write' },
  { path: /^\/import\/([0-9a-f-]{36})$/, view: 'import', title: 'Import contacts', perm: 'imports:write' },
  { path: /^\/imports\/?$/, view: 'imports', title: 'Import history' },
  { path: /^\/lists\/?$/, view: 'lists', title: 'Lists' },
  { path: /^\/segments\/?$/, view: 'segments', title: 'Segments' },
  { path: /^\/segments\/(\d+|new)$/, view: 'segments', title: 'Segment', perm: 'contacts:write' },
  { path: /^\/forms\/?$/, view: 'forms', title: 'Sign-up forms' },
  { path: /^\/forms\/(\d+|new)$/, view: 'forms', title: 'Sign-up form' },
  { path: /^\/campaigns\/?$/, view: 'campaigns', title: 'Campaigns' },
  { path: /^\/campaigns\/(\d+)$/, view: 'campaign', title: 'Campaign' },
  { path: /^\/campaigns\/(\d+)\/edit$/, view: 'campaign-edit', title: 'Edit campaign', perm: 'campaigns:write' },
  { path: /^\/automations\/?$/, view: 'automations', title: 'Automations' },
  { path: /^\/automations\/(\d+)$/, view: 'automations', title: 'Automation' },
  { path: /^\/images\/?$/, view: 'images', title: 'Images' },
  { path: /^\/inbox\/?$/, view: 'inbox', title: 'Inbox' },
  { path: /^\/settings\/?([a-z]*)$/, view: 'settings', title: 'Settings', perm: 'settings:manage' },
  { path: /^\/performance\/?$/, view: 'performance', title: 'Campaign performance' },
  { path: /^\/reports\/?$/, view: 'reports', title: 'Audience & deliverability' },
  { path: /^\/usage\/?$/, view: 'usage', title: 'Mail usage' },
  { path: /^\/details\/?$/, view: 'details', title: 'Report details' },
  { path: /^\/suppression\/?$/, view: 'suppression', title: 'Suppression list' },
  { path: /^\/review\/?$/, view: 'review', title: 'Review queue' },
  { path: /^\/exports\/?$/, view: 'exports', title: 'Exports', perm: 'exports:read' },
  { path: /^\/guides\/?([a-z-]*)$/, view: 'guides', title: 'Guides' },
  { path: /^\/overview\/?$/, view: 'overview', title: 'Product overview' },
  { path: /^\/system\/?$/, view: 'system', title: 'System health', perm: 'system:read' },
];

const state = { session: null, cleanup: null };

export const ctx = {
  get user() { return state.session?.user; },
  get session() { return state.session; },
  can(p) { return Boolean(state.session?.user?.permissions?.includes(p)); },
  navigate(hash) { if (location.hash === hash) route(); else location.hash = hash; },
  query() { return new URLSearchParams(location.hash.split('?')[1] || ''); },
  /** Updates the query string without re-rendering the view. */
  setQuery(params) {
    const base = location.hash.split('?')[0];
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== '' && v !== undefined && v !== null) q.set(k, v);
    const s = q.toString();
    history.replaceState(null, '', `${base}${s ? `?${s}` : ''}`);
  },
  refreshBadges,
};

async function loadSession() {
  const r = await api('GET', '/session');
  state.session = r.data;
  setCsrf(r.data.csrfToken);
}

/** The menu is already on the page (src/views/partials/nav.ejs). This wires what only this page has. */
function wireShell() {
  $('#org-name').textContent = state.session.orgName || '';
  $('#quick-search').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = e.target.q.value.trim();
    e.target.q.value = '';
    ctx.navigate(`#/contacts${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  });
  // Choosing a screen on a phone closes the open menu, as following a link to another page would.
  $('#mainNav')?.addEventListener('click', (e) => {
    if (e.target.closest('a[data-match]') && $('#mainNav').classList.contains('show')) window.bootstrap?.Collapse.getOrCreateInstance($('#mainNav')).hide();
  });
}

async function refreshBadges() {
  const show = (name, n, label) => $$(`[data-badge="${name}"]`).forEach((b) => {
    b.textContent = n;
    b.classList.toggle('d-none', !n);
    b.setAttribute('aria-label', `${n} ${label}`);
  });
  try {
    const r = await api('GET', '/system/review');
    show('review', r.data.length, 'to review');
  } catch { /* non-critical */ }
  try {
    if (!ctx.can('inbox:read')) return;
    const r = await api('GET', '/inbox/counts');
    show('inbox', r.data.unread, 'unread'); // unread conversations that still need a reply
  } catch { /* non-critical */ }
}

/** Marks the menu entry of the screen that is open, and the group it sits in. */
function markMenu(view) {
  const links = $$('.ax-nav a[data-match]');
  const exact = links.some((a) => a.dataset.match === view);
  links.forEach((a) => {
    const on = a.dataset.match === view || (!exact && view.startsWith(a.dataset.match));
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  $$('.ax-nav .nav-item.dropdown').forEach((group) => {
    const toggle = group.querySelector('.dropdown-toggle');
    if (group.querySelector('a[data-match]')) toggle.classList.toggle('active', Boolean(group.querySelector('a[data-match].active')));
  });
}

const viewCache = {};
async function route() {
  if (!state.session?.user) return;
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/';
  state.nav = (state.nav || 0) + 1;
  const navId = state.nav;
  let match;
  const r = ROUTES.find((x) => (match = x.path.exec(path)));
  const main = $('#view');
  if (typeof state.cleanup === 'function') { try { state.cleanup(); } catch { /* ignore */ } }
  state.cleanup = null;
  if (!r) { mount(main, html`<h1 class="visually-hidden">Page not found</h1><div class="empty"><i class="bi bi-signpost"></i>Page not found. <a href="#/">Go to the dashboard</a></div>`); return; }
  if (r.perm && !ctx.can(r.perm)) {
    mount(main, html`<div class="page-head"><div><h1>${r.title}</h1></div></div>${errorBox({ message: 'Your role does not include this page. Ask an administrator if you need access.' })}`);
    return;
  }
  document.title = `${r.title} · Axiom Mail`;
  markMenu(r.view);
  try {
    const mod = viewCache[r.view] || (viewCache[r.view] = await import(`./views/${r.view}.js`));
    // Each navigation renders into its own container: if the user moves on
    // before a slow page finishes loading, its late output lands nowhere.
    if (navId !== state.nav) return; // a newer navigation started while this page's code loaded
    const view = document.createElement('div');
    main.replaceChildren(view);
    const cleanup = await mod.render(view, ctx, match.slice(1));
    if (view.isConnected) state.cleanup = cleanup;
    else if (typeof cleanup === 'function') cleanup();
  } catch (err) {
    console.error(err);
    if (err.status === 401) return;
    if (navId !== state.nav) return; // the user already moved on
    mount(main, isStaleCode(err) ? staleCodeBox() : errorBox(err));
  }
  $('#main')?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

/** A page's code failed to load: usually a new version was deployed while this tab held parts of the old one. */
function isStaleCode(err) {
  return err instanceof SyntaxError || /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(err?.message || '');
}

function staleCodeBox() {
  const box = html`<div class="alert-item warning" role="alert"><i class="bi bi-arrow-clockwise"></i><div><strong>Axiom Mail has been updated.</strong>
    Reload the page to load the latest version. <button class="btn btn-sm btn-primary ms-2" data-reload>Reload now</button>
    <div class="small mt-1">If this message comes back, press Ctrl+Shift+R (Cmd+Shift+R on a Mac).</div></div></div>`;
  return box;
}

document.addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) location.reload(); });

async function start() {
  // The session ended (or the account was switched off): the sign-in page takes over.
  setUnauthorizedHandler(() => { location.assign('/login'); });
  window.addEventListener('hashchange', route);
  // The skip link must move focus without changing the hash (the router owns it).
  document.querySelector('.skip-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('main')?.focus();
  });
  window.addEventListener('unhandledrejection', (e) => { if (e.reason?.status) errorToast(e.reason); });
  await boot();
}

async function boot() {
  try {
    await loadSession();
  } catch (err) {
    if (err.status === 401) return;
    mount($('#view'), html`<div class="py-5">${errorBox(err)}<button class="btn btn-primary" id="retry">Retry</button></div>`);
    $('#retry').addEventListener('click', boot);
    return;
  }
  wireShell();
  await route();
  refreshBadges();
}

// New replies arrive in the background: keep the menu badges current.
setInterval(() => { if (state.session?.user && !document.hidden) refreshBadges(); }, 60000);

export { raw };
start();
