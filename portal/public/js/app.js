import { api, setCsrf, setUnauthorizedHandler } from './api.js';
import { html, raw, mount, $, $$, errorBox, toast, errorToast } from './ui.js';
import { renderLogin } from './views/login.js';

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
  { path: /^\/users\/?$/, view: 'users', title: 'Users', perm: 'users:manage' },
  { path: /^\/audit\/?$/, view: 'audit', title: 'Audit log', perm: 'audit:read' },
  { path: /^\/account\/?$/, view: 'account', title: 'My account' },
];

const NAV = [
  { section: 'Overview' },
  { href: '#/', icon: 'speedometer2', label: 'Dashboard', match: 'dashboard' },
  { section: 'Contacts' },
  { href: '#/contacts', icon: 'people', label: 'Contacts', match: 'contact' },
  { href: '#/import', icon: 'cloud-arrow-up', label: 'Import', match: 'import', perm: 'imports:write' },
  // Viewers cannot import, but may still review what was imported.
  { href: '#/imports', icon: 'clock-history', label: 'Import history', match: 'imports', notPerm: 'imports:write' },
  { href: '#/lists', icon: 'card-list', label: 'Lists', match: 'lists' },
  { href: '#/segments', icon: 'funnel', label: 'Segments', match: 'segments' },
  { href: '#/forms', icon: 'ui-checks', label: 'Sign-up forms', match: 'forms' },
  { href: '#/review', icon: 'hourglass-split', label: 'Review queue', match: 'review', badge: 'review' },
  { href: '#/suppression', icon: 'slash-circle', label: 'Suppression list', match: 'suppression' },
  { section: 'Email' },
  { href: '#/inbox', icon: 'inbox', label: 'Inbox', match: 'inbox', badge: 'inbox', perm: 'inbox:read' },
  { href: '#/campaigns', icon: 'send', label: 'Campaigns', match: 'campaign' },
  { href: '#/automations', icon: 'diagram-3', label: 'Automations', match: 'automations' },
  { href: '#/images', icon: 'images', label: 'Images', match: 'images' },
  { section: 'Insights' },
  { href: '#/performance', icon: 'graph-up', label: 'Campaign performance', match: 'performance' },
  { href: '#/reports', icon: 'bar-chart-line', label: 'Audience & bounces', match: 'reports' },
  { href: '#/usage', icon: 'envelope-paper', label: 'Mail usage', match: 'usage' },
  { href: '#/exports', icon: 'download', label: 'Exports', match: 'exports', perm: 'exports:read' },
  { section: 'Help & admin' },
  { href: '#/guides', icon: 'journal-text', label: 'Guides', match: 'guides' },
  { href: '#/overview', icon: 'file-earmark-richtext', label: 'Product overview', match: 'overview' },
  { href: '#/system', icon: 'heart-pulse', label: 'System health', match: 'system', perm: 'system:read' },
  { href: '#/settings', icon: 'gear', label: 'Settings', match: 'settings', perm: 'settings:manage' },
  { href: '#/users', icon: 'person-gear', label: 'Users', match: 'users', perm: 'users:manage' },
  { href: '#/audit', icon: 'shield-check', label: 'Audit log', match: 'audit', perm: 'audit:read' },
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
  const r = await api('GET', '/auth/session');
  state.session = r.data;
  setCsrf(r.data.csrfToken);
}

function renderShell() {
  const u = state.session.user;
  mount($('#root'), html`<div class="app-shell">
    <nav class="sidebar" id="sidebar" aria-label="Main">
      <div class="brand"><a href="#/"><img src="/img/logo.svg" alt="MailHarbor"></a>
        <div class="org">${state.session.orgName}</div></div>
      <div class="side-nav flex-grow-1 pb-3">
        ${NAV.filter((n) => (!n.perm || ctx.can(n.perm)) && (!n.notPerm || !ctx.can(n.notPerm))).map((n) => (n.section
          ? html`<div class="nav-section">${n.section}</div>`
          : html`<a href="${n.href}" data-match="${n.match}"><i class="bi bi-${n.icon}"></i><span>${n.label}</span>${n.badge ? html`<span class="badge rounded-pill text-bg-warning d-none" data-badge="${n.badge}"></span>` : ''}</a>`))}
      </div>
      ${ctx.can('campaigns:write') ? html`<div class="sidebar-footer">
        <a class="btn btn-sm btn-primary w-100" href="#/campaigns?new=1"><i class="bi bi-plus-lg me-1"></i>New campaign</a>
      </div>` : ''}
    </nav>
    <div class="sidebar-backdrop" id="backdrop"></div>
    <div class="main">
      <header class="topbar">
        <button class="btn btn-light d-lg-none" id="menu-btn" aria-label="Menu" aria-controls="sidebar" aria-expanded="false"><i class="bi bi-list"></i></button>
        <span class="page-title d-lg-none" id="page-title"></span>
        <form class="quick-search d-none d-md-flex flex-grow-1" id="quick-search" role="search" aria-label="Quick contact search">
          <div class="input-group input-group-sm"><span class="input-group-text bg-white"><i class="bi bi-search"></i></span>
            <input class="form-control" name="q" type="search" placeholder="Find a contact by email, name or company" aria-label="Find a contact"></div>
        </form>
        <div class="ms-auto dropdown">
          <button class="btn btn-light dropdown-toggle d-flex align-items-center gap-2" data-bs-toggle="dropdown" aria-expanded="false">
            <span class="rounded-circle bg-primary text-white d-inline-flex align-items-center justify-content-center fw-semibold" aria-hidden="true" id="avatar"></span>
            <span class="d-none d-sm-inline">${u.name}</span><span class="visually-hidden d-sm-none">Account menu for ${u.name}</span></button>
          <ul class="dropdown-menu dropdown-menu-end">
            <li><span class="dropdown-item-text small text-muted-2">${u.email}<br>Role: <strong>${u.role}</strong>${u.managedByEnv ? html`<br>Managed by MailHarbor` : ''}${state.session.version ? html`<br>MailHarbor ${state.session.version}` : ''}</span></li>
            <li><hr class="dropdown-divider"></li>
            <li><a class="dropdown-item" href="#/account"><i class="bi bi-person me-2"></i>My account</a></li>
            <li><a class="dropdown-item" href="#/guides"><i class="bi bi-journal-text me-2"></i>Guides</a></li>
            <li><button class="dropdown-item" id="logout"><i class="bi bi-box-arrow-right me-2"></i>Sign out</button></li>
          </ul>
        </div>
      </header>
      <main class="content" id="main" tabindex="-1"></main>
    </div>
  </div>`);
  const av = $('#avatar');
  av.textContent = (u.name || u.email).trim().charAt(0).toUpperCase();
  av.style.width = '2rem'; av.style.height = '2rem';
  $('#menu-btn').addEventListener('click', () => setMenu(!$('#sidebar').classList.contains('open')));
  $('#backdrop').addEventListener('click', () => setMenu(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
  $('#quick-search').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = e.target.q.value.trim();
    e.target.q.value = '';
    ctx.navigate(`#/contacts${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  });
  $('#logout').addEventListener('click', async () => {
    await api('POST', '/auth/logout').catch(() => {});
    location.hash = '#/';
    location.reload();
  });
}

async function refreshBadges() {
  try {
    const r = await api('GET', '/system/review');
    const b = $('[data-badge="review"]');
    if (b) { b.textContent = r.data.length; b.classList.toggle('d-none', !r.data.length); }
  } catch { /* non-critical */ }
  try {
    if (!ctx.can('inbox:read')) return;
    const r = await api('GET', '/inbox/counts');
    const b = $('[data-badge="inbox"]');
    // Unread conversations that still need a reply.
    if (b) { b.textContent = r.data.unread; b.classList.toggle('d-none', !r.data.unread); b.setAttribute('aria-label', `${r.data.unread} unread`); }
  } catch { /* non-critical */ }
}

const viewCache = {};
// Phone menu: keep the button's aria-expanded in step with the sidebar.
function setMenu(open) {
  $('#sidebar')?.classList.toggle('open', open);
  $('#menu-btn')?.setAttribute('aria-expanded', String(open));
}

async function route() {
  if (!state.session?.user) return;
  const path = location.hash.replace(/^#/, '').split('?')[0] || '/';
  state.nav = (state.nav || 0) + 1;
  const navId = state.nav;
  let match;
  const r = ROUTES.find((x) => (match = x.path.exec(path)));
  const main = $('#main');
  if (typeof state.cleanup === 'function') { try { state.cleanup(); } catch { /* ignore */ } }
  state.cleanup = null;
  setMenu(false);
  if (!r) { mount(main, html`<h1 class="visually-hidden">Page not found</h1><div class="empty"><i class="bi bi-signpost"></i>Page not found. <a href="#/">Go to the dashboard</a></div>`); return; }
  if (r.perm && !ctx.can(r.perm)) {
    mount(main, html`<div class="page-head"><div><h1>${r.title}</h1></div></div>${errorBox({ message: 'Your role does not include this page. Ask an administrator if you need access.' })}`);
    return;
  }
  $('#page-title').textContent = r.title;
  document.title = `${r.title} · MailHarbor`;
  $$('.side-nav a').forEach((a) => a.classList.toggle('active', r.view === a.dataset.match || (r.view.startsWith(a.dataset.match) && !$$('.side-nav a').some((x) => x.dataset.match === r.view))));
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
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

/** A page's code failed to load: usually a new version was deployed while this tab held parts of the old one. */
function isStaleCode(err) {
  return err instanceof SyntaxError || /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(err?.message || '');
}

function staleCodeBox() {
  const box = html`<div class="alert-item warning" role="alert"><i class="bi bi-arrow-clockwise"></i><div><strong>MailHarbor has been updated.</strong>
    Reload the page to load the latest version. <button class="btn btn-sm btn-primary ms-2" data-reload>Reload now</button>
    <div class="small mt-1">If this message comes back, press Ctrl+Shift+R (Cmd+Shift+R on a Mac).</div></div></div>`;
  return box;
}

document.addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) location.reload(); });

async function start() {
  setUnauthorizedHandler(() => {
    if (state.session?.user) { toast('Your session has ended. Please sign in again.', 'warning'); }
    state.session = { ...(state.session || {}), user: null };
    boot();
  });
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
    mount($('#root'), html`<div class="container py-5">${errorBox(err)}<button class="btn btn-primary" id="retry">Retry</button></div>`);
    $('#retry').addEventListener('click', boot);
    return;
  }
  if (!state.session.user && state.session.setupNeeded) {
    const { renderSetup } = await import('./views/setup.js');
    renderSetup($('#root'), async () => {
      await loadSession(); // picks up the organisation name just saved
      renderShell();
      if (location.hash === '#/settings') await route();
      else location.hash = '#/settings';
    });
    return;
  }
  if (!state.session.user) {
    renderLogin($('#root'), state.session, async (session) => {
      state.session = { ...state.session, ...session };
      setCsrf(session.csrfToken);
      renderShell();
      await route();
      refreshBadges();
    });
    return;
  }
  renderShell();
  await route();
  refreshBadges();
}

// New replies arrive in the background: keep the menu badges current.
setInterval(() => { if (state.session?.user && !document.hidden) refreshBadges(); }, 60000);

export { raw };
start();
