// Automations: an email series for everyone who joins a list (#/automations, #/automations/:id).
// Each email is edited in the campaign editor; timing, order and start/pause live here.
import { get, post, put, del, api } from '../api.js';
import { html, raw, mount, $, num, pct, datetime, loading, empty, toast, errorToast, formModal, confirmModal } from '../ui.js';
import { readableTags } from '../tags.js';

const STATUS = {
  draft: ['Draft', 'badge-neutral'],
  active: ['Active', 'badge-success'],
  paused: ['Paused', 'badge-warning'],
};
const badge = (s) => html`<span class="badge ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
const delayText = (h) => (!h ? 'straight away' : h % 24 === 0 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h} hour${h === 1 ? '' : 's'}`);

export async function render(el, ctx, [autoId]) {
  if (autoId) return renderOne(el, ctx, Number(autoId));
  const canWrite = ctx.can('campaigns:write');
  mount(el, html`<div class="page-head"><div><h1>Automations</h1>
      <p>Email series that send themselves: a welcome email when someone joins a list, a follow-up a few days later, and so on.</p></div>
      ${canWrite ? html`<button class="btn btn-primary" id="new"><i class="bi bi-plus-lg me-1"></i>New automation</button>` : ''}</div>
    <div class="card" id="t">${loading()}</div>`);
  const { data } = await get('/automations');
  if (!data.length) {
    mount($('#t', el), empty('diagram-3', 'No automations yet', 'Welcome new subscribers with a series of emails, sent automatically when they join a list.',
      canWrite ? html`<button class="btn btn-primary" data-new>New automation</button>` : ''));
  } else {
    mount($('#t', el), html`<div class="table-responsive"><table class="table table-hover align-middle mb-0">
      <thead><tr><th>Automation</th><th>Status</th><th>Starts when someone joins</th><th class="num">Emails</th><th class="num">People in it</th><th class="num">Emails sent</th></tr></thead><tbody>
      ${data.map((a) => html`<tr class="row-link" data-href="#/automations/${a.id}"><td><a class="fw-semibold text-decoration-none" href="#/automations/${a.id}">${a.name}</a>
          ${a.starts_from ? html`<div class="small text-body-secondary">Since ${datetime(a.starts_from)}</div>` : ''}</td>
        <td>${badge(a.status)}</td><td>${a.list_name || html`<span class="text-body-secondary">–</span>`}</td>
        <td class="num">${num(a.steps)}</td><td class="num">${num(a.enrolled)}</td><td class="num">${num(a.sent)}</td></tr>`)}
      </tbody></table></div>`);
  }
  const create = async () => {
    const { data: lists } = await get('/lists');
    if (!lists.length) { toast('Create a list first: an automation starts when someone joins a list.', 'warning'); return; }
    formModal({
      title: 'New automation', submitLabel: 'Create',
      body: html`<label class="form-label" for="a-name">Name</label><input class="form-control" id="a-name" name="name" required maxlength="200" placeholder="e.g. Welcome series">
        <label class="form-label mt-3" for="a-list">Start the series when someone joins</label>
        <select class="form-select" id="a-list" name="list_id" required>${lists.map((l) => html`<option value="${l.id}">${l.name}</option>`)}</select>
        <div class="form-text">Only people who join after you start the automation get it, once each. For double opt-in lists, “joins” means confirms.</div>`,
      onSubmit: async (fd) => {
        const r = await post('/automations', { name: String(fd.get('name')), list_id: Number(fd.get('list_id')) });
        toast('Automation created. Write the first email next.');
        ctx.navigate(`#/automations/${r.data.id}`);
      },
    });
  };
  el.addEventListener('click', (e) => {
    if (e.target.closest('#new, [data-new]')) { create().catch(errorToast); return; }
    const row = e.target.closest('[data-href]');
    if (row && !e.target.closest('a')) location.hash = row.dataset.href;
  });
  return undefined;
}

async function renderOne(el, ctx, id) {
  const canWrite = ctx.can('campaigns:write');
  const canSend = ctx.can('campaigns:send');
  mount(el, loading());
  let a;
  async function draw() {
    a = (await get(`/automations/${id}`)).data;
    const editable = a.status !== 'active';
    // Problems every email shares (settings such as the mail server) are shown once, at the top.
    const lists = a.steps.map((st) => a.problems[st.id] || []);
    const common = a.steps.length > 1 ? lists[0].filter((p) => lists.every((l) => l.includes(p))) : [];
    const own = (stepId) => (a.problems[stepId] || []).filter((p) => !common.includes(p));
    const problemCount = common.length + a.steps.reduce((n, st) => n + own(st.id).length, 0);
    mount(el, html`<nav aria-label="breadcrumb"><ol class="breadcrumb small"><li class="breadcrumb-item"><a href="#/automations">Automations</a></li><li class="breadcrumb-item active">${a.name}</li></ol></nav>
      <div class="page-head"><div><h1 class="d-flex gap-2 align-items-center flex-wrap">${a.name} ${badge(a.status)}</h1>
        <p>${a.status === 'active' ? html`Running since ${datetime(a.starts_from)}. ${num(a.enrolled)} ${a.enrolled === 1 ? 'person has' : 'people have'} started the series.`
          : a.status === 'paused' ? html`Paused: nobody new starts the series and nothing is sent. ${num(a.enrolled)} ${a.enrolled === 1 ? 'person is' : 'people are'} in it.`
            : 'Not started yet. Write the emails, send yourself a test of each, then start it.'}</p></div>
        <div class="d-flex gap-2 flex-wrap">
          ${canWrite ? html`<button class="btn btn-outline-light" data-act="rename"><i class="bi bi-pencil me-1"></i>Rename</button>` : ''}
          ${canWrite && editable && !a.steps.some((s) => s.campaign.sent) ? html`<button class="btn btn-outline-light" data-act="delete"><i class="bi bi-trash3 me-1"></i>Delete</button>` : ''}
          ${canSend && a.status === 'active' ? html`<button class="btn btn-outline-primary" data-act="pause"><i class="bi bi-pause-fill me-1"></i>Pause</button>` : ''}
          ${canSend && a.status !== 'active' ? html`<button class="btn btn-outline-primary" data-act="activate"><i class="bi bi-play-fill me-1"></i>${a.status === 'paused' ? 'Resume' : 'Start automation'}</button>` : ''}
        </div></div>
      ${a.status === 'active' ? html`<div class="alert-item info"><i class="bi bi-info-circle"></i><div>To change an email or the timing, pause the automation first. Emails that fall due while it is paused are sent when you resume.</div></div>` : ''}
      ${editable && problemCount ? html`<div class="alert-item warning" id="not-ready"><i class="bi bi-exclamation-triangle"></i><div>${problemCount} thing(s) to finish before the automation can ${a.status === 'paused' ? 'resume' : 'start'}${common.length ? ':' : ': see the emails below.'}
        ${common.length ? html`<ul class="mb-0 mt-1 ps-3">${common.map((p) => html`<li>${p}</li>`)}</ul>` : ''}</div></div>` : ''}
      <div class="card mb-3"><div class="card-header">Trigger</div><div class="card-body d-flex gap-3 align-items-center flex-wrap">
        <i class="bi bi-person-plus fs-4 text-teal" aria-hidden="true"></i>
        <div class="flex-grow-1">When someone joins <strong>${a.list_name || '–'}</strong>${a.list_optin === 'double' ? ' (after confirming)' : ''}
          <div class="small text-body-secondary">${a.starts_from ? `People who joined after ${datetime(a.starts_from)}. Each person gets the series once; anyone who unsubscribes, is suppressed or leaves the list gets nothing more.`
            : 'Only people who join after you start the automation. Each person gets the series once.'}</div></div>
        ${canWrite && !a.starts_from ? html`<button class="btn btn-sm btn-outline-light" data-act="list">Change list</button>` : ''}
      </div></div>
      <ol class="list-unstyled automation-steps mb-3">${a.steps.map((s, i) => {
        const c = s.campaign;
        const problems = own(s.id);
        return html`<li class="automation-step">
          <div class="automation-wait small text-body-secondary"><i class="bi bi-hourglass-split me-1"></i>${i === 0 ? (s.delay_hours ? `Wait ${delayText(s.delay_hours)} after joining` : 'Straight after joining') : `Wait ${delayText(s.delay_hours)} after email ${i}`}
            ${canWrite && editable ? html`<button type="button" class="btn btn-link btn-sm p-0 ms-2 align-baseline" data-delay="${s.id}">Change</button>` : ''}</div>
          <div class="card"><div class="card-body">
            <div class="d-flex gap-2 align-items-start flex-wrap">
              <div class="flex-grow-1 min-w-0"><div class="small text-body-secondary">Email ${s.position}</div>
                <div class="fw-semibold text-break">${c.subject ? readableTags(c.subject) : html`<span class="text-body-secondary">No subject yet</span>`}</div></div>
              <div class="d-flex gap-1 flex-wrap">
                ${canWrite && editable ? html`<a class="btn btn-sm btn-outline-primary" href="#/campaigns/${c.id}/edit"><i class="bi bi-pencil me-1"></i>Edit email</a>` : ''}
                <a class="btn btn-sm btn-outline-light" href="/api/v1/campaigns/${c.id}/preview" target="_blank" rel="noopener"><i class="bi bi-eye me-1"></i>View</a>
                ${c.targeted ? html`<a class="btn btn-sm btn-outline-light" href="#/campaigns/${c.id}"><i class="bi bi-bar-chart me-1"></i>Report</a>` : ''}
                ${canWrite && editable && a.steps.length > 1 && !c.targeted ? html`<button type="button" class="btn btn-sm btn-outline-light" data-remove="${s.id}" aria-label="Remove email ${s.position}"><i class="bi bi-trash3"></i></button>` : ''}
              </div></div>
            ${problems.length ? html`<ul class="small mb-0 mt-2 ps-3 text-warning">${problems.map((p) => html`<li>${p}</li>`)}</ul>` : ''}
            ${c.targeted || s.waiting ? html`<div class="row g-2 mt-2 small automation-stats">
              <div class="col-6 col-md"><div class="text-body-secondary">Sent</div><div class="fw-semibold">${num(c.sent)}</div></div>
              <div class="col-6 col-md"><div class="text-body-secondary">Opened</div><div class="fw-semibold">${num(c.unique_opens)} <span class="fw-normal text-body-secondary">${pct(c.rates.open)}</span></div></div>
              <div class="col-6 col-md"><div class="text-body-secondary">Clicked</div><div class="fw-semibold">${num(c.unique_clicks)} <span class="fw-normal text-body-secondary">${pct(c.rates.click)}</span></div></div>
              <div class="col-6 col-md"><div class="text-body-secondary">Unsubscribed</div><div class="fw-semibold">${num(c.unsubscribes)}</div></div>
              <div class="col-6 col-md"><div class="text-body-secondary">Not sent</div><div class="fw-semibold">${num(c.failed + c.skipped)}</div></div>
              <div class="col-6 col-md"><div class="text-body-secondary" title="In the series, not yet due or waiting to be sent">Still to come</div><div class="fw-semibold">${num(s.waiting + c.pending)}</div></div>
            </div>` : ''}
          </div></div></li>`;
      })}</ol>
      ${canWrite && editable ? html`<button class="btn btn-outline-primary" data-act="add"><i class="bi bi-plus-lg me-1"></i>Add an email</button>` : ''}
      ${canWrite && !editable ? html`<div class="small text-body-secondary">Pause the automation to add or change emails.</div>` : ''}`);
  }

  const delayModal = (title, current, submitLabel, onSave) => formModal({
    title, submitLabel,
    body: html`<div class="row g-2"><div class="col-6"><label class="form-label" for="d-n">Wait</label>
        <input class="form-control" id="d-n" name="n" type="number" min="0" max="${365 * 24}" required value="${current % 24 === 0 ? current / 24 : current}"></div>
      <div class="col-6"><label class="form-label" for="d-u">Unit</label><select class="form-select" id="d-u" name="unit">
        <option value="days" ${current % 24 === 0 ? raw('selected') : ''}>days</option><option value="hours" ${current % 24 !== 0 ? raw('selected') : ''}>hours</option></select></div></div>
      <div class="form-text">0 sends it straight away. The first email waits after joining; each later email waits after the previous one was sent.</div>`,
    onSubmit: async (fd) => {
      const n = Number(fd.get('n'));
      const hours = fd.get('unit') === 'days' ? n * 24 : n;
      if (!Number.isInteger(hours) || hours < 0 || hours > 8760) throw Object.assign(new Error('Choose up to 365 days'), { details: [] });
      await onSave(hours);
    },
  });

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act], [data-delay], [data-remove]');
    if (!b) return;
    try {
      if (b.dataset.delay) {
        const s = a.steps.find((x) => x.id === Number(b.dataset.delay));
        delayModal(`Timing of email ${s.position}`, s.delay_hours, 'Save', async (hours) => {
          await api('PATCH', `/automations/${id}/steps/${s.id}`, { delay_hours: hours });
          toast('Timing saved');
          await draw();
        });
        return;
      }
      if (b.dataset.remove) {
        const s = a.steps.find((x) => x.id === Number(b.dataset.remove));
        if (!(await confirmModal({ title: `Remove email ${s.position}?`, danger: true, confirmLabel: 'Remove', message: 'The email is deleted. The emails after it move up.' }))) return;
        await del(`/automations/${id}/steps/${s.id}`);
        toast('Email removed');
        await draw();
        return;
      }
      const act = b.dataset.act;
      if (act === 'add') {
        delayModal('Add an email', 72, 'Add and edit', async (hours) => {
          const r = await post(`/automations/${id}/steps`, { delay_hours: hours });
          toast('Email added. Write it now.');
          ctx.navigate(`#/campaigns/${r.data.new_campaign_id}/edit`);
        });
      } else if (act === 'rename' || act === 'list') {
        const { data: lists } = act === 'list' ? await get('/lists') : { data: [] };
        formModal({
          title: act === 'list' ? 'Change the list' : 'Rename automation', submitLabel: 'Save',
          body: act === 'list'
            ? html`<label class="form-label" for="a-list">Start the series when someone joins</label><select class="form-select" id="a-list" name="list_id">${lists.map((l) => html`<option value="${l.id}" ${l.id === a.list_id ? raw('selected') : ''}>${l.name}</option>`)}</select>`
            : html`<label class="form-label" for="a-name">Name</label><input class="form-control" id="a-name" name="name" required maxlength="200" value="${a.name}">`,
          onSubmit: async (fd) => {
            await put(`/automations/${id}`, { name: act === 'list' ? a.name : String(fd.get('name')), list_id: act === 'list' ? Number(fd.get('list_id')) : a.list_id });
            toast('Saved');
            await draw();
          },
        });
      } else if (act === 'delete') {
        if (!(await confirmModal({ title: 'Delete this automation?', danger: true, confirmLabel: 'Delete', message: `"${a.name}" and its emails are deleted.` }))) return;
        await del(`/automations/${id}`);
        toast('Automation deleted');
        ctx.navigate('#/automations');
      } else if (act === 'activate') {
        const first = !a.starts_from;
        const ok = await confirmModal({ title: first ? 'Start this automation?' : 'Resume this automation?', confirmLabel: first ? 'Start' : 'Resume',
          message: first ? `From now on, everyone who joins "${a.list_name}" gets these ${a.steps.length} email(s) in turn. People already on the list do not.`
            : 'Sending continues. Emails that fell due while it was paused are sent now; people who joined meanwhile start the series.' });
        if (!ok) return;
        try {
          await post(`/automations/${id}/activate`);
        } catch (err) {
          if (err.status !== 422) throw err;
          await draw();
          toast('Not ready yet: finish the items marked on this page first.', 'warning');
          $('#not-ready', el)?.scrollIntoView({ block: 'center' });
          return;
        }
        toast(first ? 'Automation started' : 'Automation resumed');
        await draw();
      } else if (act === 'pause') {
        await post(`/automations/${id}/pause`);
        toast('Automation paused');
        await draw();
      }
    } catch (err) { errorToast(err); }
  });
  await draw();
  return undefined;
}
