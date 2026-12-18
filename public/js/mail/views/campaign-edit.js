// Campaign editor: 1 Audience → 2 Email (subject, sender, content, optional A/B test) → 3 Review & send.
// The header and footer of every email come from Email settings → Email design; a campaign is only its content.
// The same editor edits the emails of an automation (c.automation set): no audience, no sending from here.
import { get, put, post, del } from '../api.js';
import { html, raw, mount, $, $$, num, loading, toast, errorToast, formModal, confirmModal } from '../ui.js';
import { createBuilder } from '../builder.js';
import { tagBar, enableTagChips, readableTags } from '../tags.js';
import { pickSample, getSample } from '../samples.js';

/** Mirrors the server's default utm_campaign (slug of the campaign name). */
const delayText = (h) => (!h ? 'straight away' : h % 24 === 0 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h} hour${h === 1 ? '' : 's'}`);
const slug = (str) => String(str || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'campaign';

export async function render(el, ctx, [id]) {
  mount(el, loading());
  const [{ data: c }, { data: facets }, { data: segments }] = await Promise.all([
    get(`/campaigns/${id}`), get('/contacts/facets'), get('/segments'),
  ]);
  if (c.status !== 'draft' && c.status !== 'scheduled') { location.hash = `#/campaigns/${id}`; return undefined; }
  const step = c.automation;
  let dirty = false;
  let saving = null;
  let timer;
  const selected = new Set(c.lists.map((l) => l.id));
  const d = c.defaults || {};
  const customSender = Boolean(c.from_name || c.from_email || c.reply_to);
  const advancedNonDefault = !c.track_opens || !c.track_clicks || c.utm_enabled === false || c.utm_campaign;

  mount(el, html`
    <nav aria-label="breadcrumb"><ol class="breadcrumb small">${step
      ? html`<li class="breadcrumb-item"><a href="#/automations">Automations</a></li><li class="breadcrumb-item"><a href="#/automations/${step.id}">${step.name}</a></li><li class="breadcrumb-item active">Email ${step.position}</li>`
      : html`<li class="breadcrumb-item"><a href="#/campaigns">Campaigns</a></li><li class="breadcrumb-item active">${c.name}</li>`}</ol></nav>
    <div class="page-head">
      <div><h1>${step ? `Email ${step.position} of “${step.name}”` : c.status === 'scheduled' ? 'Scheduled campaign' : 'Edit campaign'}</h1><p id="save-state" aria-live="polite">All changes saved</p></div>
      <div class="d-flex gap-2 flex-wrap">
        ${step ? html`<a class="btn btn-outline-light" href="#/automations/${step.id}"><i class="bi bi-arrow-left me-1"></i>Back to the automation</a>` : html`<button class="btn btn-outline-light" id="delete" ${c.status !== 'draft' ? raw('hidden') : ''}><i class="bi bi-trash3 me-1"></i>Delete</button>`}
        <button class="btn btn-outline-primary" id="test"><i class="bi bi-envelope-check me-1"></i>Send test</button>
        ${ctx.can('campaigns:send') && !step ? html`${c.status === 'scheduled'
          ? html`<button class="btn btn-outline-primary" id="unschedule"><i class="bi bi-calendar-x me-1"></i>Unschedule</button>`
          : html`<button class="btn btn-outline-primary" id="schedule"><i class="bi bi-calendar-event me-1"></i>Schedule</button>`}
          <button class="btn btn-outline-primary" id="send"><i class="bi bi-send me-1"></i>Send now</button>` : ''}
      </div>
    </div>
    <form id="cform" novalidate>
    <div class="row g-3">
      <div class="col-xl-7">
        ${step ? html`<div class="card mb-3"><div class="card-header">1 · Who gets it</div><div class="card-body">
          <p class="mb-1">Everyone who joins <strong>${step.list_name || 'the automation\'s list'}</strong> after the automation starts,
            ${step.position === 1 ? html`<strong>${delayText(step.delay_hours)}</strong> after joining` : html`<strong>${delayText(step.delay_hours)}</strong> after email ${step.position - 1}`}.</p>
          <div class="small text-body-secondary">Unsubscribed, suppressed and held contacts, and anyone who left the list, are skipped. Change the list and timing on the <a href="#/automations/${step.id}">automation</a>.</div>
        </div></div>` : html`<div class="card mb-3"><div class="card-header">1 · Audience</div><div class="card-body">
          <div class="list-pick" role="group" aria-label="Lists">
            ${facets.lists.length ? facets.lists.map((l) => html`<div class="form-check">
              <input class="form-check-input" type="checkbox" id="l${l.id}" value="${l.id}" data-list ${selected.has(l.id) ? raw('checked') : ''}>
              <label class="form-check-label" for="l${l.id}">${l.name}${l.optin === 'double' ? html` <span class="badge badge-neutral">double opt-in</span>` : ''}</label></div>`)
              : html`<div class="text-body-secondary">No lists yet. <a href="#/lists">Create a list</a> and add contacts first.</div>`}
          </div>
          <div class="mt-3"><label class="form-label" for="seg">Narrow to a segment <span class="text-body-secondary small">(optional)</span></label>
            <select class="form-select" id="seg" name="segment_id">
              <option value="">Everyone on the selected lists</option>
              ${segments.map((g) => html`<option value="${g.id}" ${c.segment_id === g.id ? raw('selected') : ''}>${g.name} (${g.counts.eligible} eligible)</option>`)}
            </select>
            <div class="form-text">Only people on the selected lists <strong>and</strong> in the segment receive it. <a href="#/segments">Manage segments</a></div></div>
          <div class="mt-2 small" id="estimate"></div>
        </div></div>`}
        <div class="card mb-3"><div class="card-header">2 · Email</div><div class="card-body"><div class="row g-2">
          <div class="col-12"><label class="form-label" for="f-subject">Subject line</label><input class="form-control" id="f-subject" name="subject" data-taggable maxlength="300" value="${c.subject}" placeholder="e.g. Thandi, our November specials"></div>
          <div class="col-12"><label class="form-label" for="f-pre">Preview text <span class="text-body-secondary small">(shown after the subject in most inboxes)</span></label><input class="form-control" id="f-pre" name="preheader" data-taggable maxlength="300" value="${c.preheader}"></div>
          <div class="col-12">${tagBar({ custom: facets.attributes || [], label: 'Personalise subject or preview text:', compact: true })}</div>
          ${step ? '' : html`<div class="col-12">
            <details class="mh-details" id="ab-details" ${c.ab_enabled ? raw('open') : ''}>
              <summary><span class="fw-semibold">A/B test the subject line</span> <span id="ab-summary" class="text-body-secondary"></span></summary>
              <div class="mt-2">
                <div class="form-check form-switch mb-2"><input class="form-check-input" type="checkbox" role="switch" id="ab-on" name="ab_enabled" ${c.ab_enabled ? raw('checked') : ''}>
                  <label class="form-check-label" for="ab-on">Test a second subject line first</label></div>
                <div id="ab-fields" class="row g-2">
                  <div class="col-12"><label class="form-label" for="f-subject-b">Subject B</label><input class="form-control" id="f-subject-b" name="ab_subject_b" data-taggable maxlength="300" value="${c.ab_subject_b || ''}" placeholder="Another way to say it"></div>
                  <div class="col-sm-4"><label class="form-label" for="ab-pct">Test on</label><select class="form-select" id="ab-pct" name="ab_test_percent">
                    ${[10, 20, 30, 40, 50].map((n) => html`<option value="${n}" ${c.ab_test_percent === n ? raw('selected') : ''}>${n} % (${n / 2} % each)</option>`)}
                    <option value="100" ${c.ab_test_percent === 100 ? raw('selected') : ''}>Everyone (half each, no winner send)</option></select></div>
                  <div class="col-sm-4"><label class="form-label" for="ab-metric">Winner</label><select class="form-select" id="ab-metric" name="ab_metric">
                    <option value="opens" ${c.ab_metric !== 'clicks' ? raw('selected') : ''}>More opens</option>
                    <option value="clicks" ${c.ab_metric === 'clicks' ? raw('selected') : ''}>More clicks</option></select></div>
                  <div class="col-sm-4"><label class="form-label" for="ab-wait">Then send the winner after</label><select class="form-select" id="ab-wait" name="ab_wait_hours">
                    ${[1, 2, 4, 8, 12, 24, 48, 72].map((n) => html`<option value="${n}" ${c.ab_wait_hours === n ? raw('selected') : ''}>${n < 24 ? `${n} hour${n === 1 ? '' : 's'}` : `${n / 24} day${n === 24 ? '' : 's'}`}</option>`)}</select></div>
                  <div class="col-12 form-text">Axiom Mail sends subject A and subject B to two equal random groups, waits, then sends the subject with the higher open or click rate (your choice) to everyone else.
                    Opens are indicative (some mail apps block or pre-load images); choose clicks when the email has a clear button. With small lists a difference is often chance:
                    the test works best from about 1 000 recipients.</div>
                </div>
              </div>
            </details></div>`}
          <div class="col-12"><label class="form-label" for="f-name">Campaign name <span class="text-body-secondary small">(internal, used in reports)</span></label><input class="form-control" id="f-name" name="name" maxlength="200" value="${c.name}" required></div>
          <div class="col-12">
            <details class="mh-details" ${customSender ? raw('open') : ''}>
              <summary><span class="fw-semibold">From:</span> <span id="sender-summary"></span> <span class="small text-body-secondary">· change</span></summary>
              <div class="row g-2 mt-1">
                <div class="col-md-6"><label class="form-label" for="f-fn">From name</label><input class="form-control" id="f-fn" name="from_name" maxlength="120" value="${c.from_name}" placeholder="${d.from_name || ''}"></div>
                <div class="col-md-6"><label class="form-label" for="f-fe">From address</label><input class="form-control" id="f-fe" name="from_email" type="email" value="${c.from_email}" placeholder="${d.from_email || ''}"></div>
                <div class="col-md-6"><label class="form-label" for="f-rt">Reply-to <span class="text-body-secondary small">(optional)</span></label><input class="form-control" id="f-rt" name="reply_to" type="email" value="${c.reply_to}" placeholder="${d.reply_to || ''}"></div>
                <div class="col-12 form-text">Leave empty to use the sender from Email settings → Sending.</div>
              </div>
            </details>
            <div class="small text-body-secondary mt-1" id="reply-summary"></div>
          </div>
          <div class="col-12">
            <details class="mh-details" ${advancedNonDefault ? raw('open') : ''}>
              <summary><span class="fw-semibold">Tracking</span> <span id="tracking-summary" class="text-body-secondary"></span></summary>
              <div class="d-flex gap-4 flex-wrap mt-2">
                <div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="to" name="track_opens" ${c.track_opens ? raw('checked') : ''}><label class="form-check-label" for="to">Track opens</label></div>
                <div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="tc" name="track_clicks" ${c.track_clicks ? raw('checked') : ''}><label class="form-check-label" for="tc">Track link clicks</label></div>
                <div class="form-check form-switch"><input class="form-check-input" type="checkbox" role="switch" id="tu" name="utm_enabled" ${c.utm_enabled !== false ? raw('checked') : ''}><label class="form-check-label" for="tu">Google Analytics (UTM) tags</label></div>
              </div>
              <div class="mt-2" id="utm-wrap"><label class="form-label" for="f-utm">Campaign name in Google Analytics <span class="text-body-secondary small">(utm_campaign)</span></label>
                <input class="form-control" id="f-utm" name="utm_campaign" maxlength="80" value="${c.utm_campaign || ''}" placeholder="${slug(c.name)}">
                <div class="form-text">Leave empty to use the campaign name. Applies only if UTM tags are on in Email settings → Sending.</div></div>
            </details>
          </div>
        </div></div></div>
      </div>
      <div class="col-xl-5">
        <div class="card mb-3" id="ready"></div>
        <div class="card preview-card"><div class="card-header d-flex align-items-center">Preview <span class="small text-body-secondary ms-2">as a recipient sees it, with sample data</span>
          <div class="btn-group btn-group-sm ms-auto" role="group" aria-label="Preview width">
            <button type="button" class="btn btn-outline-light active" data-width="100%">Desktop</button>
            <button type="button" class="btn btn-outline-light" data-width="375px">Mobile</button></div></div>
          <div class="preview-frame-wrap"><iframe id="preview" title="Email preview" sandbox="allow-popups"></iframe></div></div>
      </div>
      <div class="col-12">
        <div class="card mb-3"><div class="card-header d-flex align-items-center gap-2 flex-wrap">Content
          <button type="button" class="btn btn-sm btn-outline-light ms-auto" id="use-sample"><i class="bi bi-collection me-1"></i>Start from a sample</button></div>
          <div id="builder"></div>
          <div class="card-footer small text-body-secondary"><i class="bi bi-layout-text-window me-1"></i>Your logo, colours and the footer (address, unsubscribe and preferences links) are added to every email from
            ${ctx.can('settings:manage') ? html`<a href="#/settings/design">Email settings → Email design</a>` : 'Email settings → Email design'}.</div>
        </div>
      </div>
    </div>
    </form>`);

  const form = $('#cform', el);
  const builder = createBuilder($('#builder', el), c.body_json || { version: 1, blocks: [] },
    { onChange: () => changed(), customTags: facets.attributes || [], theme: d.design || {} });
  // Personalisation chips: insert at the cursor of the field last clicked into.
  const stopTags = enableTagChips(el, { fallback: () => builder.selectedEditable() });

  function summaries() {
    const name = form.from_name.value.trim() || d.from_name || '';
    const email = form.from_email.value.trim() || d.from_email || '(no sender set)';
    $('#sender-summary', el).textContent = `${name} <${email}>`;
    const replyTo = form.reply_to.value.trim() || d.reply_to || form.from_email.value.trim() || d.from_email || '';
    const collected = d.replies_collected && (!form.reply_to.value.trim() || form.reply_to.value.trim().toLowerCase() === String(d.reply_to || '').toLowerCase());
    mount($('#reply-summary', el), collected
      ? html`<i class="bi bi-inbox me-1"></i>Replies go to ${replyTo} and arrive in the <a href="#/inbox">Inbox</a>.`
      : html`<i class="bi bi-exclamation-circle me-1"></i>Replies go to ${replyTo || 'the From address'}${d.replies_collected ? ', not the replies mailbox, so they won\'t reach the Inbox.' : ', outside Axiom Mail (Email settings → Replies).'}`);
    if (form.ab_enabled) {
      $('#ab-fields', el).classList.toggle('d-none', !form.ab_enabled.checked);
      $('#ab-summary', el).textContent = form.ab_enabled.checked
        ? `· on: ${form.ab_test_percent.value === '100' ? 'everyone, half each' : `${form.ab_test_percent.value} %`}, winner by ${form.ab_metric.value}` : '· off';
    }
    const t = [form.track_opens.checked && 'opens', form.track_clicks.checked && 'clicks', form.utm_enabled.checked && 'Google Analytics tags'].filter(Boolean);
    $('#tracking-summary', el).textContent = t.length ? `· ${t.join(', ')}` : '· off';
    $('#utm-wrap', el).classList.toggle('d-none', !form.utm_enabled.checked);
  }

  const collect = () => ({
    name: form.name.value, subject: form.subject.value, preheader: form.preheader.value,
    from_name: form.from_name.value, from_email: form.from_email.value, reply_to: form.reply_to.value,
    body_json: builder.getDoc(),
    track_opens: form.track_opens.checked, track_clicks: form.track_clicks.checked, list_ids: [...selected],
    segment_id: form.segment_id ? Number(form.segment_id.value) || null : null, utm_enabled: form.utm_enabled.checked, utm_campaign: form.utm_campaign.value.trim(),
    ...(form.ab_enabled ? { ab_enabled: form.ab_enabled.checked, ab_subject_b: form.ab_subject_b.value, ab_test_percent: Number(form.ab_test_percent.value),
      ab_metric: form.ab_metric.value, ab_wait_hours: Number(form.ab_wait_hours.value) } : {}),
  });

  async function save() {
    clearTimeout(timer);
    if (saving) await saving;
    if (!dirty) return true;
    dirty = false;
    $('#save-state', el).textContent = 'Saving…';
    saving = put(`/campaigns/${id}`, collect()).then((r) => {
      $('#save-state', el).textContent = 'All changes saved';
      renderReady(r.data);
      refreshPreview();
      return true;
    }).catch((err) => {
      dirty = true;
      $('#save-state', el).textContent = 'Not saved';
      errorToast(err);
      return false;
    }).finally(() => { saving = null; });
    return saving;
  }
  const changed = () => { dirty = true; summaries(); $('#save-state', el).textContent = 'Unsaved changes…'; clearTimeout(timer); timer = setTimeout(save, 1200); };

  function refreshPreview() {
    $('#preview', el).src = `/api/v1/campaigns/${id}/preview?ts=${Date.now()}`;
  }

  async function renderReady(data) {
    const info = data?.problems ? data : (await get(`/campaigns/${id}`)).data;
    const abNote = info.ab_enabled && !info.problems.length
      ? (info.ab_test_percent >= 100 ? ' Subject A and B each go to half of them.'
        : ` First ${info.ab_test_percent} % get subject A or B; the winner goes to the rest after ${info.ab_wait_hours < 24 ? `${info.ab_wait_hours} hour(s)` : `${info.ab_wait_hours / 24} day(s)`}.`) : '';
    mount($('#ready', el), html`<div class="card-header">${step ? '3 · Ready?' : '3 · Review & send'}</div>
      ${info.problems.length
        ? html`<ul class="list-group list-group-flush">${info.problems.map((p) => html`<li class="list-group-item small"><i class="bi bi-circle me-2 text-warning"></i>${p}</li>`)}</ul>`
        : step ? html`<div class="card-body d-flex gap-2 align-items-center"><i class="bi bi-check-circle-fill text-success fs-4"></i><div><div class="fw-semibold">This email is ready</div><div class="small text-body-secondary">Send yourself a test, then start or resume the automation from its page.</div></div></div>`
          : html`<div class="card-body d-flex gap-2 align-items-center"><i class="bi bi-check-circle-fill text-success fs-4"></i><div><div class="fw-semibold">Ready to send</div><div class="small text-body-secondary">${num(info.eligible)} recipient(s).${abNote} Send yourself a test first.</div></div></div>`}`);
    // Consent requests: POPIA s69 allows one request to a non-customer, and silence is not consent.
    if (/\{\{\s*consent_url\s*\}\}/.test(info.body_html || '')) {
      $('#ready', el).insertAdjacentHTML('beforeend', String(html`<div class="card-body border-top small" id="consent-note">
        <div class="fw-semibold mb-1"><i class="bi bi-person-check me-1 text-teal"></i>This email asks for permission</div>
        <ul class="mb-0 ps-3">
          <li>POPIA lets you ask someone who isn't a customer <strong>only once</strong>, so Axiom Mail leaves out everyone an earlier permission request reached${info.already_asked ? html` (<strong>${num(info.already_asked)}</strong> on these lists)` : ''}.</li>
          <li>"Yes" is recorded on the contact as consent (with the campaign, time and IP address) and counted in the report as <em>Gave permission</em>.</li>
          <li>Afterwards, email only people who said yes: create a segment with <em>Consent method</em> = <em>Permission email</em>.</li>
        </ul></div>`));
    }
    if ($('#estimate', el)) mount($('#estimate', el), html`<i class="bi bi-people me-1"></i><strong>${num(info.eligible)}</strong> contact(s) will receive this campaign <span class="text-body-secondary">(suppressed, unsubscribed, unconfirmed and held contacts are excluded${info.already_asked ? html`, and ${num(info.already_asked)} already asked for permission` : ''})</span>`);
  }

  form.addEventListener('input', (e) => { if (!e.target.matches('[data-list]') && !e.target.closest('#builder')) changed(); });
  form.addEventListener('change', (e) => {
    if (e.target.matches('[data-list]')) {
      selected[e.target.checked ? 'add' : 'delete'](Number(e.target.value));
      changed();
    }
  });
  form.addEventListener('submit', (e) => e.preventDefault());

  // Replace the content with a ready-made sample (Undo above the email restores it).
  $('#use-sample', el).addEventListener('click', () => pickSample({
    title: 'Start from a sample', submitLabel: 'Use this design',
    intro: 'This replaces the current content. Changed your mind? Press Undo above the email.',
    onPick: async (sampleId) => {
      const s = await getSample(sampleId);
      builder.setDoc(s.doc);
      if (!form.subject.value.trim() && s.subject) form.subject.value = s.subject;
      if (!form.preheader.value.trim() && s.preheader) form.preheader.value = s.preheader;
      changed();
      toast('Sample loaded. Replace the [bracketed] text and add your images and links.');
    },
  }));

  el.addEventListener('click', (e) => {
    const w = e.target.closest('[data-width]');
    if (!w) return;
    $('#preview', el).style.width = w.dataset.width;
    $$('[data-width]', el).forEach((x) => x.classList.toggle('active', x === w));
  });

  // ---- Actions ---------------------------------------------------------------
  $('#test', el).addEventListener('click', async () => {
    if (!(await save())) return;
    formModal({
      title: 'Send a test email', submitLabel: 'Send test',
      body: html`<label class="form-label" for="t-emails">Send to (up to 5 addresses, comma separated)</label>
        <input class="form-control" id="t-emails" name="emails" required value="${ctx.user.email}">
        <div class="form-text">Tests use sample data (e.g. "Thandi"), have "[TEST]" in the subject and are not tracked or counted.${form.ab_enabled?.checked ? ' With an A/B test you get one email per subject.' : ''}</div>`,
      onSubmit: async (fd) => {
        const emails = String(fd.get('emails')).split(/[\s,;]+/).filter(Boolean);
        const r = await post(`/campaigns/${id}/test`, { emails });
        toast(`${r.data.variants > 1 ? 'Tests (subject A and B) sent' : 'Test sent'} to ${emails.join(', ')}. ${r.data.variants > 1 ? 'They' : 'It'} should arrive within a minute.`);
      },
    });
  });
  $('#schedule', el)?.addEventListener('click', async () => {
    if (!(await save())) return;
    const at = new Date(Date.now() + 3600000);
    at.setMinutes(0, 0, 0);
    const local = new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    formModal({
      title: 'Schedule campaign', submitLabel: 'Schedule',
      body: html`<label class="form-label" for="s-at">Send at (your local time)</label><input class="form-control" id="s-at" type="datetime-local" name="at" required value="${local}" min="${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}">`,
      onSubmit: async (fd) => {
        await post(`/campaigns/${id}/schedule`, { send_at: new Date(String(fd.get('at'))).toISOString() });
        toast('Campaign scheduled');
        location.hash = `#/campaigns/${id}`;
      },
    });
  });
  $('#unschedule', el)?.addEventListener('click', async () => {
    try { await post(`/campaigns/${id}/unschedule`); toast('Campaign moved back to draft'); ctx.navigate(`#/campaigns/${id}/edit`); } catch (err) { errorToast(err); }
  });
  $('#send', el)?.addEventListener('click', async () => {
    if (!(await save())) return;
    const info = (await get(`/campaigns/${id}`)).data;
    if (info.problems.length) { toast(info.problems[0], 'warning'); return; }
    const ok = await confirmModal({ title: 'Send this campaign now?', confirmLabel: `Send to ${num(info.eligible)} recipient(s)`,
      message: info.ab_enabled
        ? `A/B test: "${readableTags(info.subject)}" and "${readableTags(info.ab_subject_b)}" go to ${info.ab_test_percent >= 100 ? 'half each' : `${info.ab_test_percent} %`} of ${num(info.eligible)} recipient(s) on ${info.lists.map((l) => l.name).join(', ')}${info.ab_test_percent >= 100 ? '' : '; the winner goes to the rest'}. You can pause it while it is sending, but sent emails cannot be recalled.`
        : `"${readableTags(info.subject)}" will be sent to ${num(info.eligible)} recipient(s) on ${info.lists.map((l) => l.name).join(', ')}. You can pause it while it is sending, but sent emails cannot be recalled.` });
    if (!ok) return;
    try {
      const r = await post(`/campaigns/${id}/send`);
      toast(`Sending started to ${num(r.data.recipients)} recipient(s)`);
      location.hash = `#/campaigns/${id}`;
    } catch (err) { errorToast(err); }
  });
  $('#delete', el)?.addEventListener('click', async () => {
    const ok = await confirmModal({ title: 'Delete this draft?', danger: true, confirmLabel: 'Delete', message: 'The draft is removed permanently.' });
    if (!ok) return;
    try { await del(`/campaigns/${id}`); toast('Draft deleted'); location.hash = '#/campaigns'; } catch (err) { errorToast(err); }
  });

  const beforeUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);
  summaries();
  renderReady(c);
  refreshPreview();
  return () => { window.removeEventListener('beforeunload', beforeUnload); stopTags(); if (dirty) save(); };
}
