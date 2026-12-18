# Axiom Mail architecture (internal)

Axiom Mail 1.0 is the email product (formerly MailHarbor 0.9) running on the Axiom framework. The framework supplies
the shell: start-up, configuration, sign-in and sessions, users and roles, CSRF, the audit log, licensing, the top
navigation and the design system. That part is described in [ARCHITECTURE.md](ARCHITECTURE.md) and is not repeated
here. This page covers what the email product adds.

## Principles

- **One deployable, one database.** A modular monolith: Node.js 22, Express 5 and PostgreSQL. The web app and the
  background worker run in the same process. There is no queue server, cache or second service: PostgreSQL is the
  queue (`FOR UPDATE SKIP LOCKED`), and advisory locks coordinate the worker loops.
- **Two schemas.** The framework's tables (`users`, `session`, `audit_log`, licence, email outbox, `schema_migrations`)
  are in `public`. Everything of the email product is in the `portal` schema.
- **Environment holds only what belongs to the hosting.** `DATABASE_URL`, `SESSION_SECRET`, `BASE_URL`, the licence
  key and a default mail server are environment variables (`.env.example` is the authoritative list). Everything an
  administrator might change is stored in `portal.settings`. The key that encrypts passwords saved in Settings is
  generated on first start and kept in `portal.app_secrets`.
- **Two mail paths.** The framework's own notices (welcome, password reset) go through the framework's outbox and the
  mail server in the environment ([EMAIL.md](EMAIL.md)). Campaigns go through the email product's own pooled transport
  (`src/engine/mailer.js`): the server the customer saved under Email settings → Sending, or the environment's server
  as the default until they have.
- **Suppression is a register, not a flag.** `portal.suppressions` is keyed on the SHA-256 of the lower-cased email. It
  survives erasure, re-import and list changes, and it is checked twice: when a campaign takes its recipient snapshot,
  and again just before each individual send.
- **Every recipient email is a row.** `portal.messages` holds one row per recipient per campaign, with a random UUID
  token. Unsubscribe, view-online, tracking and bounce matching all use that token, so public URLs never contain an
  email address or a sequential ID.
- **Evidence over inference.** Status changes are written to `portal.recipient_events` (who, what, from → to, which
  campaign). Administrative actions are written to the framework's append-only `audit_log`
  (`src/services/mail/records.js`).

## Components

| Path | Responsibility |
|---|---|
| `src/server.js`, `src/app.js`, `src/config.js` | The framework's start-up, wiring and configuration ([ARCHITECTURE.md](ARCHITECTURE.md)). `app.js` mounts the recipient routes before sessions and the licence gate, and the working screens and API after them. `config.js` also reads the email product's variables (`WORKERS`, `SMTP_POOL_MAX`, `IMPORT_MAX_ROWS`, `IMPORT_MAX_MB`, `MAIL_ALLOW_PRIVATE_HOSTS`) |
| `src/services/mail/runtime.js` | What the email product keeps running: settings, the campaign transport and the worker. Start order: encryption key → one-time email-design upgrade (`emailDesign.js`) → recover interrupted imports → worker loops (unless `WORKERS=false`) → verify the campaign mail server. `stop()` lets the email in hand and a committing import finish. Passes `maySend` (false while the licence is blocked) to the worker |
| `src/routes/mail/index.js` | Two routers: `recipientRoutes` (no sign-in) and `mailRoutes` (`GET /app` and the JSON API under `/api/v1`, signed-in people only, 600 requests a minute per address). Registers the five exports that stay open while the licence is blocked |
| `src/routes/mail/*.js` | The API per feature: contacts, lists, imports, exports, suppression, reports, system, campaigns, automations, images, segments, forms, settings, inbox. `recipient.js` holds the recipient-facing pages and the webhook |
| `src/services/mail/permissions.js` | What each framework role may do in the email product (`viewer`, `staff`, `admin`; `support` can do what `admin` can) |
| `src/services/mail/settings.js` | Typed settings with defaults, 5 s cache, partial updates, encrypted mail-server and mailbox passwords; `publicUrl()` (`BASE_URL`, else the address in Settings, else Railway's domain) |
| `src/services/mail/secrets.js` | The generated key; AES-256-GCM encrypt/decrypt with an HKDF-derived key |
| `src/services/mail/*.js` | Contacts and their read model (`contactsRepo.js`), consent, suppression, CSV, imports, forms, images, segment rules, report details, insights and PDF, host checks (SSRF), records (audit, recipient events, alerts) |
| `src/engine/blocks.js` | Drag-and-drop builder documents for campaigns: validation (zod), cleaning, and rendering to table-based, inline-styled email HTML with phone stacking |
| `src/engine/layout.js` | The one email layout (header, content card, footer) built from Email settings → Email design; brand theme for blocks |
| `src/engine/render.js` | Layout + content merge (`emailParts`: live for drafts, frozen once started), personalisation tags (HTML-escaped, no logic), link rewriting, open pixel, compliance footer, `List-Unsubscribe` headers, plain-text part, HTML sanitising |
| `src/engine/sender.js` | Campaign start (recipient snapshot + link table), rate-limited sending, retries, error handling, completion, opt-in confirmation emails |
| `src/engine/mailer.js` | Pooled nodemailer transport for campaigns (TLS 1.2+, `SMTP_POOL_MAX` connections), SMTP error classification |
| `src/engine/bounces.js`, `bounceRules.js` | DSN/ARF parsing, classification, bounce processing and suppression |
| `src/engine/mailbox.js`, `inbox.js` | IMAP polling of the bounce and replies mailboxes (imapflow); replies into the Inbox |
| `src/engine/abtest.js` | A/B subject tests: per-variant stats, winner choice, release of held recipients |
| `src/engine/automations.js` | Automations: enrolment from list joins, queueing due steps, activate/pause |
| `src/engine/audience.js`, `utm.js`, `samples.js` | Campaign eligibility; UTM tagging; the ready-made sample designs |
| `src/engine/worker.js` | Worker loops and health/upkeep |
| `src/views/mail/app.ejs` | The one server-rendered page that hosts the working screens, under the framework's top navigation |
| `src/content/nav.js` | The main menu, filtered by role on the server |
| `public/js/mail/` | The working screens: vanilla ES modules, hash routes (`/app#/contacts`), no build step, no inline script (strict CSP). `app.js` is the router, `api.js` the `/api/v1` client (sends the CSRF token), `views/` one module per screen, `builder.js` the email builder, `charts.js` a thin layer over the framework's chart component (`public/js/charts.js`) |

## The working screens and the API

- `GET /app` needs a signed-in person (otherwise the framework redirects to `/login`). The page is EJS; the menu is
  rendered on the server from `src/content/nav.js` for the person's role.
- `public/js/mail/app.js` first calls `GET /api/v1/session`: the person, their permissions
  (`permissionsFor(role)`), the CSRF token, organisation name and version. Every change then sends `X-CSRF-Token`.
- A 401 from the API sends the browser to `/login`. Sign-in, sign-out, password change, users, the audit log and the
  licence page are the framework's server-rendered pages (`/login`, `/account/password`, `/admin/users`,
  `/admin/audit`, `/admin/licence`, `/admin`).
- The API is same-origin and session-cookie authenticated. It is not a public integration API; the
  unversioned addresses that 0.9 used answer 404.
- Screens hide what a role cannot use, but the control is `requirePermission()` on every route.
- **Licence.** While the licence is blocked, `licenceGate` answers `/app` with the licence screen and the API with
  `403 LICENCE_BLOCKED`. The recipient routes are mounted before the gate and keep working. The sender and scheduler
  loops do nothing while `maySend()` is false, so nothing is sent and no campaign, A/B decision or automation step is
  started; the mailbox and upkeep loops carry on, so bounces are recorded and unsubscribe requests honoured. Five
  exports stay open (`/api/v1/exports/contacts.csv`, `suppressions.csv`, `consent.csv`, `events.csv`, `bounces.csv`),
  as does the framework's `/admin/audit.csv`. See [LICENSING.md](LICENSING.md).

## Email builder

New campaigns use a block builder (`public/js/mail/builder.js`). The browser only edits a JSON document:

```json
{ "version": 1, "blocks": [ { "id": "b1", "type": "heading", "props": { "text": "Hi {{ first_name | \"there\" }}", "level": 2 } },
                             { "id": "b2", "type": "columns", "props": { "ratio": "50-50", "columns": [[ ... ], [ ... ]] } } ] }
```

On every save the server:
1. validates the document. Colours must be `#rrggbb`; URLs must be http(s), mailto, tel or a `{{ tag }}`; sizes are
   bounded; columns cannot be nested; there are at most 200 blocks;
2. cleans rich text (inline formatting, links, lists only) and HTML blocks, and stores the **cleaned** document;
3. renders table-based HTML with inline styles (what email clients support), plus a small `@media` rule that stacks
   columns on phones.

**Email design replaces templates** (migration 107):
- Every email uses one layout from `renderLayout(settings)`: header (logo or `{{ org_name }}`), the content card and a
  footer with the compliance links. The `email_*` settings (logo, colours, font, footer line, preferences link) are
  validated like any setting, so the layout only ever contains checked values.
- Builder blocks with no colour (`''`), or the old stored defaults `#16365f` / `#1f4e8c`, follow the brand theme.
- Drafts render live from `body_json` with the current design. `startCampaign()` freezes `body_html` and
  `layout_html` on the campaign, so sends, reports and "view in browser" never change afterwards.
- `upgradeToEmailDesign()` (`src/services/mail/emailDesign.js`) runs once (`sync_state.email_design_upgrade`): freezes the template HTML of campaigns that
  already started, copies the default template's look into the `email_*` settings that are not yet set, and converts
  visual/HTML drafts into builder documents with one HTML block. `portal.templates` and `campaigns.template_id` are left
  in place but unused, so the change can be rolled back; a later migration can drop them.

**Inbox** (migration 108; `engine/inbox.js`, `routes/mail/inbox.js`):
- `engine/mailbox.js` reads the bounce and the replies mailbox the same way: DSN/ARF → `processBounce`; any other email
  → `ingestReply`. A message that fails to store stays in the folder and is retried.
- Campaign emails are sent with `Message-ID: <message uuid@sender domain>`. A reply's In-Reply-To/References find the
  `portal.messages` row (or, for older sends, `smtp_message_id`), hence contact and campaign; an earlier conversation
  message (including our own answers, `<reply.uuid@domain>`) finds the conversation. Fallback: the sender's address and
  their latest campaign email (30 days), recorded as `matched_by = 'sender'`.
- Classification: RFC 3834 `Auto-Submitted` and vendor headers/subjects → `auto_reply` (stored closed); "unsubscribe /
  remove me…" in the new (unquoted) text → `unsubscribe_request`. Duplicates are prevented by a unique index on the
  inbound Message-ID.
- HTML is sanitised on storage and served only from `/api/v1/inbox/messages/:id/html` with a sandbox CSP; remote `img`
  sources are stripped unless `?images=1`. Attachments ≤ 10 MB are stored (`bytea`) and served as downloads. Images
  embedded in the email itself (`src="cid:…"`; Content-ID stored since migration 109) are PNG/JPEG/GIF/WebP
  attachments ≤ 2 MB, put back in place as `data:` URIs when the HTML is served; they are not remote content, so they
  show even while remote images are blocked.
- Answers go out directly through the SMTP transport with In-Reply-To/References and are stored as `direction = 'out'`
  with their send status; notes are `direction = 'note'`. Erasure deletes a contact's conversations; data exports
  include them.
- **Attachments on answers:** `POST /api/v1/inbox/:id/reply` (`inbox:reply`) accepts `multipart/form-data` (multer, memory
  storage: ≤ 10 files, ≤ 10 MB each, ≤ 20 MB together, 4 fields of ≤ 200 KB; UTF-8 file names). Program/script
  extensions are refused (400); file names are stripped of control characters. The files go to nodemailer, and the
  outgoing message and its `inbox_attachments` rows are inserted in one transaction after the SMTP send succeeds.
  JSON bodies still work for answers without files.
- **Automatic unsubscribe** (`settings.inbox_auto_unsubscribe`, default on): in `ingestReply`, an
  `unsubscribe_request` is honoured at once only if a contact is linked, the sender address equals the contact's
  email, the request is not negated (`NEGATED` strips "don't / didn't / never … unsubscribe" before matching) and
  either the subject asks or the new text is ≤ 600 characters. `honourUnsubscribe()` is shared with the manual
  *Unsubscribe* button: it applies the Compliance scope (global, or the campaign's lists), records the reason, adds a
  note (`source = 'automatic'` for the automatic path), closes the conversation and audits `inbox.auto_unsubscribed`
  or `inbox.unsubscribed`. Anything else stays in the queue for a person.
- **Retention** (`settings.inbox_retention_months`, 0–120, default 0 = keep): the worker's hourly housekeeping calls
  `purgeOldConversations()`, which deletes closed conversations whose `last_message_at` and `updated_at` are older
  than N months, in batches of 500 (messages, notes and attachments cascade), and audits `inbox.retention_purged`
  with the count.

**A/B subject tests** (migration 110; `engine/abtest.js`): `campaigns.ab_enabled`, `ab_subject_b`, `ab_test_percent`
(10–50, or 100 = split everyone without a winner send), `ab_metric` (`opens`/`clicks`), `ab_wait_hours` (1–72),
`ab_winner`, `ab_decided_at`, `ab_decision`. At start, `assignVariants()` marks `floor(n·pct/200)` (at least 1)
random recipients each as `messages.variant` `a` and `b`; everyone else is queued with `next_attempt_at = 'infinity'`
so the sender never claims them. `sendOne` uses subject B for variant `b`, for held recipients once `ab_winner = 'b'`,
and for test sends that ask for it. The scheduler's `decideDueTests()` picks the winner when `started_at +
ab_wait_hours` has passed (higher open or click rate among sent test messages; tie → A), sets `ab_winner`, releases
the held messages (`next_attempt_at = NOW()`) and audits `campaign.ab_decided`. `POST /api/v1/campaigns/:id/ab-winner`
(campaigns:send) does the same on demand. Readiness requires subject B, a different subject and ≥ 10 recipients.
Reports, the CSV export and the PDF show both subjects and per-variant results.

**Automations** (migration 110; `engine/automations.js`, `routes/mail/automations.js`): `automations` (trigger
`list_joined`, `list_id` RESTRICT, status `draft/active/paused`, `starts_from`), `automation_steps` (one campaign each,
`position`, `delay_hours` 0–8760) and `automation_enrolments` (automation × contact, `joined_at`). Each step is a
normal campaign row with `automation_id` set, so the editor, rendering, tracking and per-email report are reused;
these campaigns are excluded from the campaign list, campaign totals, benchmark and performance (`NOT_AUTOMATION`),
and cannot be sent, scheduled, duplicated or deleted as campaigns (`STEP_CONFLICT`). Activating checks every step's
readiness, freezes each step's content (`freezeContent`: links, UTM, `layout_html`), targets the automation's list
and sets `starts_from` the first time. The scheduler (advisory lock 74219044) runs `runAutomations()`:
- `enrol`: list members that are `subscribed` and joined (or confirmed) at or after `starts_from`;
- `queueDue`: one `messages` row per due step and contact. Step 1 is due at `joined_at + delay`; later steps at the
  previous step's `sent_at + delay`. A step is never due before it was created (adding a step later does not
  back-fill), and only for contacts still subscribed and not suppressed; an existing message for that (campaign, contact)
  prevents repeats.

Pausing returns the steps to `draft` so they can be edited; already-queued messages still go. The list cannot change
after the first start; an automation can be deleted only before it has sent anything; a list used by an automation
cannot be deleted (409).

**Report details** (`services/mail/reportDetails.js`, `GET /api/v1/reports/details`) back every clickable number: `kind`
`recipients` (per campaign, by outcome or clicked link), `bounces`, `events` (recipient actions) and `messages`. Filters
are whitelisted and bound; `format=csv` needs `exports:read`.

**Campaign reports** (`routes/mail/reports.js`). `GET /api/v1/reports/campaigns/:id` returns the campaign metrics
(`CAMPAIGN_METRICS`, shaped by `shapeCampaign`: delivered, rates incl. click-to-open) plus links, an hourly timeline,
results by recipient domain (top 10), each recipient's first open/click per hour (`firsts`), time-to-first-response
buckets (`timing`) and `benchmark`: the summed totals and weighted rates of the 10 campaigns started before it
(`sumCampaigns`). Domain bounces use the same attribution as the recipient details, so every table number matches
the detail page it opens. `GET /api/v1/reports/performance?days=&min_sent=` lists campaigns that started in the period
(max 200), with totals over exactly the campaigns returned; `min_sent` leaves out small sends only when at least one
campaign reaches it. Device and mail-client breakdowns are not available: user agents are not stored.

The route builds its data in `campaignReport(id)`, which the screen (`GET /api/v1/reports/campaigns/:id`) and the PDF
(`GET /api/v1/reports/campaigns/:id/report.pdf`, `Content-Disposition: attachment`, `Cache-Control: no-store`) share,
so both always show the same numbers. `services/mail/reportInsights.js` writes the plain-language summary and the
bounce/complaint checks (complaints 0.1% / 0.3%, bounces 2% / 5%) once, on the server, for the screen and the PDF.
`services/mail/reportPdf.js` draws the A4 PDF with pdfkit and its built-in Helvetica (no font files): `clean()` maps text
to WinAnsi, drops emoji and shows other characters as "?". The PDF holds totals and domains only, never addresses, so
viewers may download it.

**Charts** are drawn by the framework's own chart component (`public/js/charts.js`, `window.Axiom.charts`): it turns
a table inside `<figure class="ax-chart">` into a picture and keeps the table for screen readers.
`public/js/mail/charts.js` builds those figures from report data and makes bars, rows and days open their details.
There is no third-party chart library.

**Static files and updates.** The screens load ES modules without a build step or versioned file names. Everything
under `/js/mail` (and `/downloads`) is served with `Cache-Control: no-cache` (revalidated on every load, so a deploy
never leaves a browser mixing old and new modules); other static files keep a cache lifetime in production. If a
module still fails to load, the router shows *Axiom Mail has been updated* with a Reload button instead of the raw
error.

The browser's own rendering is never stored or sent. The canvas styles elements through the CSSOM, because the app's
CSP blocks inline style attributes. Switching a design to the HTML editor uses the server-rendered HTML. Switching
back wraps it as one HTML block.

## Worker loops

| Loop | Interval | Work |
|---|---|---|
| sender | 1 s | Token bucket at *emails per second*, plus the optional *maximum per hour*. Claims due `queued` messages with `FOR UPDATE SKIP LOCKED`, renders and sends them, records the result |
| scheduler | 15 s | Under advisory lock: `scheduled` campaigns whose `send_at` has passed → start; due A/B tests → winner; automations → enrol and queue due emails |
| mailbox, replies | 30 s check, each runs every *N* minutes | IMAP poll of the bounce mailbox and of the replies mailbox, each under its own advisory lock; at most 200 messages per run; processed mail moved to `Axiom-Mail-Processed` or deleted |
| upkeep | 60 s | Worker heartbeat, recovery of interrupted sends, configuration alerts (public URL, bounce mailbox, replies mailbox), backup freshness; hourly housekeeping: old import rows and Inbox retention |

The sender and scheduler loops skip their work while the licence is blocked (`maySend`). Run only one instance with
`WORKERS` on; a second instance that only serves pages sets `WORKERS=false`.

### Message lifecycle

```
queued ──claim──► sending ──250 OK──────────────► sent
   ▲                 ├─4xx──► queued again after 5 / 30 / 120 min; 4th failure ──► failed + soft bounce
   │                 ├─5xx──► failed + bounce_event (source=smtp) → classification (hard / policy)
   └─────────────────┼─connection error──► queued, campaign auto-paused, critical alert
                     └─suppressed or unsubscribed since snapshot──► skipped
   restart while "sending" ──► unknown   (never re-sent automatically: avoids duplicates)
   campaign cancelled ──► cancelled
```

## Bounce processing

There are three sources, and all of them go through `processBounce()`:

| Source | How the message is identified | Dedupe key |
|---|---|---|
| SMTP rejection at send time | The message row being sent | `msg:<message id>` |
| IMAP mailbox | `X-Axiom-Mail-ID` header in the returned original (`X-MailHarbor-ID` is still recognised for emails sent before 1.0), else the `Final-Recipient` email | DSN `Message-ID`, or the mailbox UID |
| Webhook `POST /webhooks/bounce?token=…` | `message_id` (the X-Axiom-Mail-ID), else `email` | provider event `id` |

The parser reads:
- **ARF** (`message/feedback-report`) as a complaint;
- **DSN** (`message/delivery-status`) per recipient, using Action, Status and Diagnostic-Code;
- anything else with a heuristic, which ignores auto-replies, and also ignores DSNs whose recipients were all delivered.

Classification (`bounceRules.js`):

| Signal | Class | Action |
|---|---|---|
| Complaint / ARF | complaint | Suppress (reason `complaint`) |
| 5.7.x, or policy/spam/blocked wording | policy | **Review queue**; no suppression |
| 5.1.x, 550/551/553, "user unknown", "no such user" | hard | Suppress (`hard_bounce`) |
| 4.x.x, mailbox full, greylisting, timeouts | soft | `contacts.soft_bounces += 1`; at the *soft-bounce limit* → suppress (`soft_limit`) |
| Unrecognised | unknown | Recorded, no action |

## Recipient status

Each contact has one status, derived in SQL (`services/mail/contactsRepo.js`) in this priority order:

| # | Condition | Status | Eligible |
|---|---|---|---|
| 1 | Active suppression, reason complaint | `complaint` | No |
| 2 | Active suppression, reason hard_bounce / soft_limit | `hard_bounced` | No |
| 3 | Active suppression, reason unsubscribe | `unsubscribed` | No |
| 4 | Any other active suppression | `blocklisted` | No |
| 5 | Open review item | `pending_review` | No |
| 6 | No list memberships | `no_lists` | No |
| 7 | Every membership unsubscribed | `unsubscribed` | No |
| 8 | No confirmed membership | `unconfirmed` | No |
| 9 | Soft bounces > 0 | `soft_bounced` | Yes |
| 10 | Otherwise | `active` | Yes |

Eligibility for a campaign (`engine/audience.js`) requires all of the following:
- a `subscribed` membership in one of the campaign's lists;
- no active suppression for the contact's email hash;
- no open review item;
- for a **permission request** (content containing `{{ consent_url }}`, `asksPermission`): no earlier permission
  request queued or sent to the contact (`NOT_ASKED_BEFORE`, POPIA s69 "ask once"). Drafts don't count: only
  campaigns that started. `audienceCounts` returns the count and how many were left out (`already_asked`), so the
  editor and readiness show the same number `startCampaign` uses.

Staff screens and reports show personalisation tags in subjects as placeholders (`readableTags`, e.g.
`[First name]`); CSV exports keep the stored subject.

## Suppression guarantees

| Rule | Mechanism |
|---|---|
| Hard bounce → excluded | Suppression row; excluded at snapshot and re-checked before send |
| Unsubscribe stays suppressed | Global by default (Email settings → Compliance & backups): suppression row plus all memberships set to `unsubscribed` |
| Complaint → immediate suppression | ARF / webhook → suppression |
| Soft bounces tracked | Counter plus a configurable limit |
| No duplicate records | Unique index on `LOWER(email)`; imports match case-insensitively |
| Import cannot override suppression | Preview and commit both check `suppressions`; memberships are only inserted (`ON CONFLICT DO NOTHING`), never flipped from `unsubscribed` |
| "Add to list" cannot resubscribe | Same insert-only rule |
| Late suppression respected | `stillEligible()` is evaluated for each message immediately before it is handed to SMTP |
| Reactivation is authorised | Admin role + reason + new consent basis; restores memberships; audited |
| Erasure | Contact and personal rows deleted; suppression kept as hash only (reason `erased`) |

## Public endpoints

| Route | Purpose |
|---|---|
| `GET /u/:token` | Unsubscribe confirmation page (GET never changes state, so link scanners are harmless) |
| `POST /u/:token` | Unsubscribe. Also serves as the RFC 8058 one-click target (`List-Unsubscribe-Post: List-Unsubscribe=One-Click`) |
| `GET /v/:token` | View in browser (sandboxed CSP) |
| `GET /t/o/:token.gif` | Open pixel |
| `GET /t/c/:token/:linkId` | Click redirect, **only** to URLs stored for that campaign (no open redirect) |
| `GET`/`POST /s/confirm/:token` | Double opt-in confirm page / confirm |
| `GET`/`POST /s/consent/:token` | Permission request page / confirm: inserts a `consent_records` row (`granted`, method `permission_email`, purpose, campaign, evidence with time and IP), once per contact and campaign; records `consent_given`; never re-consents a suppressed address |
| `GET`/`POST /s/stay/:token` | "Stay subscribed" page / confirm: records `stayed_subscribed`, refreshes engagement, never re-activates a suppressed address |
| `GET`/`POST /p/:token` | Preference centre: the contact's lists; POST unsubscribes from unticked lists (list level) or from everything (global suppression). It can only opt out, never re-subscribe |
| `POST /webhooks/bounce` | Provider bounce/complaint events (token, constant-time compare) |
| `GET /img/:token.(jpg\|png\|gif)` | Image library file from PostgreSQL. `Cache-Control: immutable`, `Cross-Origin-Resource-Policy: cross-origin` (webmail loads it from other origins), `default-src 'none'` CSP. Other `/img/*` paths fall through to static assets |
| `GET`/`POST /f/:token` | Sign-up form page (`?embed=1` for iframes) / sign-up. Per-response CSP with a style nonce and `frame-ancestors *` (embeddable). Spam protection: honeypot field, an HMAC-signed render time that rejects submissions made in under 2.5 s, and 20 POSTs per 10 min per IP. Same response whatever the outcome |

These routes are mounted before sessions and before the licence gate (`recipientRoutes` in `src/app.js`): they need
no sign-in or CSRF token, and a blocked licence never stops an unsubscribe or breaks a link in an email already sent.
The recipient pages and the webhook are rate-limited (300/min per IP). Links in **test** emails open a "this is a test
email" page.

**Image library** (`routes/mail/images.js`, `services/mail/images.js`): uploads go through sharp:
- limited to 50 megapixels against decompression bombs;
- EXIF rotation applied;
- resized to at most 1200px wide (animated GIFs: 600px);
- re-encoded as mozjpeg JPEG (opaque images) or palette PNG (transparency);
- all metadata dropped, and anything over 3 MB after compression rejected.

Results are de-duplicated by SHA-256 and stored as `bytea` in `portal.images`. Deleting an image is refused while any
campaign (content or frozen layout) or the email design's logo references it.

**Saved segments** (`routes/mail/segments.js`, `services/mail/segmentRules.js`): rules (`{ match: all|any, conditions[] }`) are validated against a fixed
catalogue of fields and operators. They compile to a SQL boolean over the contact read model, with every value a bound
parameter. They are used by the contact list, ids and exports (`segment_id` filter), and by campaigns (`segment_id`):
`countEligible` and `startCampaign` add `AND c.id IN (SELECT … FROM BASE WHERE <segment>)`, so segments only narrow a
list audience. The segment name is snapshotted on the campaign at send time.

**Sign-up forms** (`routes/mail/forms.js`, `services/mail/forms.js`): a sign-up checks the suppression register first (no change, outcome `suppressed`).
Otherwise it creates or updates the contact (blank fields only) and adds memberships insert-only, so an unsubscribed
list row is never revived. It records a consent record with the statement, form URL, IP and time, and queues the double
opt-in email. Outcomes are logged in `form_submissions`.

**UTM tagging** (`engine/utm.js`): `utmParamsFor(campaign, settings)` and `addUtm(html)` tag `http(s)` links. They skip
`{{ }}` links, links already carrying `utm_*`, Axiom Mail's own public URL and, with a domain list, other sites. The
parameters are frozen in `campaigns.utm_params` when sending starts, and links are extracted from the tagged HTML so
click tracking matches.

**Platform-managed links.** Builder buttons have a `link` destination (`url`, `unsubscribe`, `preferences`, `stay`,
`view`). Text links can use the same destinations. Everything except `url` is stored as a tag (`{{ unsubscribe_url }}`,
`{{ preferences_url }}`, `{{ stay_url }}`, `{{ view_url }}`), which the renderer turns into the recipient's own tokenised
link at send time. These links are not click-tracked as campaign links; the pages record their own events in
`recipient_events`, which feed the campaign report (`stayed`, `preference_changes`, `unsubscribes`) and the mail usage
report (`GET /api/v1/reports/usage`).

## Data model (`portal` schema)

People, sessions and the audit log are the framework's tables in `public` (`users`, `session`, `audit_log`; see
[ARCHITECTURE.md](ARCHITECTURE.md)). Columns such as `campaigns.created_by` point at `public.users`.

| Table | Purpose |
|---|---|
| `settings`, `app_secrets`, `sync_state` | Configuration, the generated encryption key, worker state and heartbeats (including `backup_heartbeat`) |
| `contacts` | Email, hash, names, company, source, attributes (jsonb), consent (jsonb), soft-bounce count, last sent/open/click/bounce |
| `lists`, `list_members` | Lists (single/double opt-in) and memberships (`subscribed`/`unconfirmed`/`unsubscribed`) |
| `segments` | Saved rule sets (`rules` jsonb); `campaigns.segment_id` / `segment_name` |
| `forms`, `form_submissions` | Sign-up forms (lists, settings jsonb, public token) and their outcomes |
| `images` | Image library: compressed bytes (`bytea`), dimensions, sizes, SHA-256, public token |
| `campaigns`, `campaign_lists` | Content and targeting; content is a builder document in `body_json` (`editor = 'builder'`), with the server-rendered result in `body_html` and, once started, the frozen `layout_html`. (`templates` is unused since migration 107); campaign status `draft → scheduled → sending ⇄ paused → sent` or `cancelled` |
| `messages` | One row per recipient email (campaign, opt-in, test); token, status, attempts, timestamps, error; `variant` (A/B) |
| `automations`, `automation_steps`, `automation_enrolments` | Email series: trigger list and status; ordered steps (one campaign each, delay); who joined when |
| `conversations`, `inbox_messages`, `inbox_attachments` | Inbox: conversations, incoming/outgoing messages and notes, stored attachments |
| `links`, `tracking_events` | Campaign links; opens and clicks |
| `bounce_events` | Every bounce with source, codes, classification, action taken |
| `suppressions` | The suppression register (email hash, reason, evidence, lifted by/at) |
| `review_queue` | Policy rejections awaiting a decision |
| `consent_records`, `recipient_events` | Consent evidence and status history |
| `imports`, `import_rows` | Import jobs and the per-row outcome |
| `alerts` | Operational alerts shown on the dashboard and System health |

Migrations are plain SQL in `/migrations`, forward-only, applied in name order by `npm run migrate`
(`scripts/migrate.js`), each in its own transaction under an advisory lock, and recorded in `public.schema_migrations`.
Files 001 to 099 belong to the framework; 100 and up to this app (101 to 110 are the 0.9 migrations 001 to 010,
unchanged; 100 takes over a 0.9 database's migration list and 111 moves its people and audit log to the framework's
tables). Railway runs `npm run migrate` before each deploy, and with `AUTO_MIGRATE=true` (the default) the app also
runs them at start; running twice is safe. The app refuses to start, and `/readyz` answers 503, while a migration is
pending. Upgrading a 0.9 database is described in [UPGRADING.md](UPGRADING.md).

## Scaling notes

- **Throughput:** sending is bounded by the configured rate and by the SMTP provider, not by Axiom Mail. At 5 emails per
  second a 10 000-contact campaign takes about 35 minutes. Raise the rate only within the provider's limits and once the
  domain has a sending reputation.
- **Size:** the contact list, reports and exports stream or paginate. Indexes cover status filtering, list membership,
  email hash and message tokens. The design comfortably targets hundreds of thousands of contacts on a small Postgres
  instance. Measure before tuning.
- **Replicas:** keep one instance with `WORKERS` on. The loops take row locks and advisory locks, but the sending rate
  limit is counted per process, so a second sending instance would exceed the configured speed. If more web capacity
  is ever needed, add instances with `WORKERS=false`.
