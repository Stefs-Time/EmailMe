# Axiom Mail

Email marketing for a business, from Axiom IT Solution: contacts with consent on record, campaigns and automations,
bounce handling, a shared inbox for replies, and reports. One instance per customer, on the customer's own mail
server and sender domain.

Axiom Mail is an Axiom app: it is built on the [Axiom framework](docs/NEW_APP.md) (version in `SHELL_VERSION`) and
takes sign-in, roles, the audit log, licensing, the design system and operations from it. It was MailHarbor up to
version 0.9; see [docs/UPGRADING.md](docs/UPGRADING.md) for existing instances and [RELEASES.md](RELEASES.md) for
what changed.

## What it does

* **Contacts**: one record per address, lists, segments by rule, CSV import with column mapping and a review queue,
  sign-up forms with double opt-in, consent records, and erasure on request.
* **Campaigns**: a drag-and-drop email builder with a shared design, test sends, scheduling, A/B tests of the
  subject line, and automations (a series of emails for everyone who joins a list).
* **Deliverability**: paced sending through the customer's SMTP server, a bounce mailbox read over IMAP, hard and
  soft bounce rules, complaints, one-click unsubscribe (RFC 8058), and a suppression list that every send obeys.
* **Inbox**: replies to campaigns in one shared place, with assignment, notes, answers with attachments, and
  automatic handling of emailed unsubscribe requests.
* **Reports**: per-campaign results with a PDF report, campaign performance over time, audience and bounce
  reports, mail usage, and CSV exports.
* **From the framework**: sign-in with Argon2id passwords and PostgreSQL sessions, four roles, user management, an
  append-only audit log, licensing, health endpoints, and the Axiom brand on every screen.

| | |
|---|---|
| Runtime | Node.js 22 LTS, Express 5, EJS, Bootstrap 5.3; working screens are plain ES modules (no build step) |
| Database | PostgreSQL 14 or later |
| Hosting | Railway (built from the `Dockerfile`); Docker Compose for self-hosting |
| Tests | `node:test` and `supertest` against a real PostgreSQL |

## Run it locally

You need Node.js 22 and PostgreSQL.

```bash
cp .env.example .env              # then edit DATABASE_URL and TEST_DATABASE_URL
npm ci
npm run migrate
ADMIN_PASSWORD='a long passphrase of your own' npm run create-admin -- --email you@company.co.za --name "Your Name"
npm run smtp-sink                 # optional, in a second terminal: a local mail server on port 2525 that prints emails
npm run dev                       # http://localhost:3000
```

Sign in at `/login`. The working screens are at `/app`. To send locally, set `SMTP_HOST=localhost`, `SMTP_PORT=2525`,
`SMTP_REQUIRE_TLS=false` and `MAIL_FROM` in `.env`, or enter a mail server under **Admin → Email settings**.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Start with auto-reload, reading `.env` |
| `npm start` | Start for production |
| `npm run migrate` | Apply new files in `migrations/` (safe to run any time) |
| `npm run create-admin -- --email … --name … [--role support]` | Create an administrator or an Axiom support account; password from `ADMIN_PASSWORD` |
| `npm run backup` | One verified `pg_dump` to `BACKUP_DIR` and/or S3 (`-- --loop` runs daily at `BACKUP_HOUR`) |
| `npm run smtp-sink` | A local SMTP server for development |
| `npm test` | Run the tests (needs `TEST_DATABASE_URL`, which is wiped on every run) |
| `npm run lint` | ESLint |
| `npm run verify` | Lockfile check, lint and tests: run before every pull request |

## Settings

Every variable is listed with safe placeholders in [.env.example](.env.example). The app checks them at start-up and
refuses to start with a clear message when something required is missing or wrong. Secrets live only in the
environment (Railway variables); none are committed.

| Variable | Needed | Notes |
|---|---|---|
| `DATABASE_URL` | Always | Railway provides it from the PostgreSQL service |
| `SESSION_SECRET` | Production | 32+ characters: `openssl rand -hex 32` |
| `BASE_URL` | Production | The public address. Every link in every email uses it, so keep it stable |
| `STATUS_TOKEN` | Recommended | Protects `/version` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `MAIL_REPLY_TO` | For the app's own notices | Also the default for campaigns until the customer enters their mail server in the app |
| `WORKERS` | Optional | Background sending and mailbox loops, on by default. Only one running instance may have it on |
| `SMTP_POOL_MAX`, `IMPORT_MAX_ROWS`, `IMPORT_MAX_MB`, `MAIL_ALLOW_PRIVATE_HOSTS`, `DB_STATEMENT_TIMEOUT_MS` | Optional | Limits; see `.env.example` |
| `LICENCE_KEY`, `LICENCE_REQUIRED`, `LICENCE_LOCK_MINUTES` | Customer deployments | See [docs/LICENSING.md](docs/LICENSING.md). The app code `axiom-mail` is built in (`src/content/licensing.js`) |
| `BACKUP_*` | Backup job | See [docs/OPERATIONS.md](docs/OPERATIONS.md) |
| `PORT` | Set by Railway | Defaults to 3000 locally |

Everything about the customer's sending (organisation, sender, mail server, bounce and replies mailboxes, sending
speed, compliance texts) is set in the app under **Admin → Email settings** and stored in the database; saved
passwords are encrypted.

## Where things are

| Path | What |
|---|---|
| `src/app.js`, `src/server.js`, `src/config.js`, `src/middleware/`, `src/routes/*.js`, `src/services/*.js` | The framework: shell, sign-in, admin, licence, health |
| `src/content/` | This app's identity, menu (`nav.js`), licensing code and About page |
| `src/routes/mail/` | The product's routes: the `/app` page, the JSON API under `/api/v1`, and the recipient pages |
| `src/services/mail/`, `src/engine/` | Product logic: contacts, imports, settings, reports; rendering, sending, bounces, inbox, automations |
| `src/views/mail/app.ejs`, `public/js/mail/`, `public/css/mail.css` | The working screens |
| `migrations/` | `001`–`099` framework, `100` and up this app. Product tables are in schema `portal` |
| `test/` | Framework tests, `acceptance.test.js` (the product end to end), `upgrade.test.js`, `unit/` |

## Endpoints

| Path | Who | Purpose |
|---|---|---|
| `/` | Everyone | Landing page (signed-in people go to `/app`) |
| `/app` | Signed-in people | The working screens |
| `/api/v1/*` | Signed-in people | JSON for the working screens: session cookie, CSRF token on writes |
| `/u`, `/p`, `/s`, `/v`, `/t`, `/f`, `/img`, `/webhooks` | Recipients and mail systems | Unsubscribe, preferences, sign-up confirmation, view online, tracking, forms, hosted images. Signed tokens, rate limited, open while a licence is blocked |
| `/login`, `/logout`, `/account/password` | People | Sign in, sign out, change password |
| `/admin`, `/admin/users`, `/admin/audit`, `/admin/licence`, `/admin/email`, `/admin/pitch` | Admin and support | Administration |
| `/brand`, `/design`, `/privacy` | Everyone | Brand guide, design system, privacy notice |
| `/healthz`, `/readyz`, `/version` | Probes | Process up; database ready (Railway health check); versions |

## Deploying

Railway, one project per customer: [docs/DEPLOY_RAILWAY.md](docs/DEPLOY_RAILWAY.md) for the steps, and
[docs/OPERATIONS.md](docs/OPERATIONS.md) for what this app adds (the backup job, restores, upgrades, monitoring).
In short:

* Railway builds the root `Dockerfile` (it carries `pg_dump` for the backup job). `railway.json` runs
  `npm run migrate` before each deploy, starts `npm start` and waits for `/readyz`.
* Set `DATABASE_URL`, `NODE_ENV=production`, `SESSION_SECRET`, `BASE_URL`, `STATUS_TOKEN`, and the SMTP and licence
  variables. Railway supplies `PORT` and `RAILWAY_PUBLIC_DOMAIN`.
* Run **one** instance. Sending, schedules and mailbox reading run inside the web process (`WORKERS`).
* Railway allows outbound SMTP only on the Pro plan and above.
* Create the first administrator once with `railway run` and `npm run create-admin`.

Self-hosting: `docker-compose.yml` with `.env.compose.example` (PostgreSQL, the app, Caddy for HTTPS, a nightly
backup job).

## Documents

For customers: [Getting started](docs/GETTING_STARTED.md), [User guide](docs/USER_GUIDE.md),
[Administrator guide](docs/ADMIN_GUIDE.md), [Security and POPIA](docs/MAIL_SECURITY.md).
The same guidance is in the app under **Help → Guides**.

For Axiom: [Upgrading from 0.9](docs/UPGRADING.md), [Operations](docs/OPERATIONS.md),
[Provisioning checklist](docs/PROVISIONING.md), [Product architecture](docs/MAIL_ARCHITECTURE.md),
[Acceptance tests](docs/ACCEPTANCE_TESTS.md), [Releases](RELEASES.md).

From the framework: [Architecture](docs/ARCHITECTURE.md), [Security](docs/SECURITY.md),
[Licensing](docs/LICENSING.md), [Email](docs/EMAIL.md), [Design system](docs/DESIGN_SYSTEM.md),
[Making and updating an app](docs/NEW_APP.md), [framework changelog](CHANGELOG.md).

## Taking a framework update

```bash
git remote add framework <the framework repository>   # once
git fetch framework --tags
git merge <framework tag>
npm ci && npm run verify
```

This app changed a few framework files, so expect to resolve them by hand: `src/app.js`, `src/server.js`,
`src/config.js`, `src/db.js`, `scripts/migrate.js`, `src/routes/public.js`, `src/routes/auth.js`,
`src/views/partials/nav.ejs`, `head.ejs`, `foot.ejs`, `src/views/pages/privacy.ejs`, `eslint.config.js`,
`README.md`, `.env.example` and some framework tests. `/design` and its files are untouched.

## Known limits

* **Licensing cannot be switched on yet**: the framework has no licence public key pinned, and `axiom-mail` must be
  registered in the Axiom back office first. Until then run with `LICENCE_KEY` empty. See [docs/LICENSING.md](docs/LICENSING.md).
* One instance only: the background loops are not built to run in several processes at once.
* No self-service "forgot password" and no two-step sign-in yet (framework limits). An administrator resets passwords.
* Opens are an estimate, as with every email tool: image blocking hides some and privacy proxies add some.
* The Docker image and the Compose stack have not been built end to end since the move to the framework; the
  Railway deployment has not been run yet either. Rehearse both before the first customer.
* MailHarbor sales material is archived under `docs/archive/mailharbor-0.9/` and has not been redone for Axiom Mail.

&copy; Axiom IT Solution (Pty) Ltd. All rights reserved.
