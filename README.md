# Axiom framework

The starting point for every Axiom IT Solution app. Out of the box it runs as a small, complete app whose home page
is the **Axiom brand guide in plain words**: the colours, type, logo, voice and components, shown live. Behind it sit
the parts every Axiom product needs, so each new app starts secure, consistent and ready for Railway:

* **Sign-in** with Argon2id passwords, PostgreSQL sessions (new id on sign-in), CSRF tokens, rate limits per network
  address and per account, and "choose your own password" after an admin sets a temporary one.
* **Four roles**: Axiom support, administrator, staff and viewer, checked on the server for every protected route.
* **User management** for administrators: add people, change roles, deactivate, reset passwords. Nobody can lock
  everyone out (the last administrator can't be removed).
* **Email** through any SMTP server: welcomes and password notices in the Axiom style, sent from an outbox that
  retries, with an admin page to check the set-up. See [docs/EMAIL.md](docs/EMAIL.md).
* **Audit log** that can only be added to (a database trigger refuses changes and deletes), with CSV export.
* **Licensing** under the Axiom Licence Validation Spec v1: signed answers checked against pinned keys, a notice
  banner, running through outages on the last signed answer, and the licence screen when a licence lapses. The spec,
  reference clients and test vectors are in [licensing/](licensing/README.md), so every app made from the framework
  has them. See [docs/LICENSING.md](docs/LICENSING.md).
* **Operations**: `/healthz`, `/readyz` and `/version`, JSON logs with request ids, graceful shutdown, forward-only
  migrations under an advisory lock.
* **The Axiom brand** on every screen: dark theme, Montserrat and Bootstrap 5.3 served by the app itself, a strict
  Content Security Policy with no inline scripts or styles.
* An admin-only **About this app** page built from `src/content/pitch.js`, a POPIA privacy notice, and an optional
  installable app (PWA, off by default).

| | |
|---|---|
| Runtime | Node.js 22 LTS, Express 5, EJS, Bootstrap 5.3 |
| Database | PostgreSQL 14 or later |
| Hosting | Railway (any Linux container host works) |
| Tests | `node:test` and `supertest` against a real PostgreSQL |

## Run it locally

You need Node.js 22 and a PostgreSQL database.

```bash
cp .env.example .env              # then edit DATABASE_URL and TEST_DATABASE_URL
npm ci
npm run migrate
ADMIN_PASSWORD='a long passphrase of your own' npm run create-admin -- --email you@company.co.za --name "Your Name"
npm run dev                       # http://localhost:3000
```

Open `/` for the brand guide, `/design` for the design system and `/login` to sign in. Administrators see **Admin** in the menu.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Start with auto-reload, reading `.env` |
| `npm start` | Start for production (Railway runs this) |
| `npm run migrate` | Apply new files in `migrations/` (safe to run any time) |
| `npm run create-admin -- --email … --name … [--role support]` | Create an administrator; password from `ADMIN_PASSWORD` |
| `npm test` | Run the tests (needs `TEST_DATABASE_URL`, which is wiped on every run) |
| `npm run lint` | ESLint |
| `npm run verify` | Lockfile check, lint and tests: run before every pull request |

## Settings

Every variable is listed, with safe placeholders, in [.env.example](.env.example). The app checks them at start-up
and refuses to start with a clear message when something required is missing or wrong.

| Variable | Needed | Notes |
|---|---|---|
| `DATABASE_URL` | Always | Railway provides it from the PostgreSQL service |
| `SESSION_SECRET` | Production | 32+ characters: `openssl rand -hex 32` |
| `BASE_URL` | Production | The public address, used in links and link previews |
| `STATUS_TOKEN` | Recommended | Protects `/version` |
| `LICENCE_KEY`, `LICENCE_REQUIRED`, `LICENCE_LOCK_MINUTES` | Customer deployments | The licence key is the only credential. The app code and pinned keys are built in (`src/content/licensing.js`). See [docs/LICENSING.md](docs/LICENSING.md) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `MAIL_REPLY_TO` | To send email | Off while `SMTP_HOST` is empty. See [docs/EMAIL.md](docs/EMAIL.md) |
| `LOGIN_MAX_ATTEMPTS`, `LOGIN_LOCK_MINUTES` | Optional | Per-account sign-in limit: 5 tries per 15 minutes, then a 15-minute lock |
| `PORT` | Set by Railway | Defaults to 3000 locally |

## Endpoints

| Path | Who | Purpose |
|---|---|---|
| `/` | Everyone | The Axiom brand guide |
| `/design`, `/design/:page` | Everyone | The design system: components, charts, screen patterns and motion (parallax, construct, destroy, explode), live |
| `/privacy` | Everyone | Privacy notice |
| `/login`, `/logout`, `/account/password` | People | Sign in, sign out, change password |
| `/licence` | Everyone, only while the licence is blocked | The licence screen with Try again |
| `/admin`, `/admin/users`, `/admin/audit`, `/admin/audit.csv`, `/admin/licence`, `/admin/email`, `/admin/pitch` | Admin and support | Administration |
| `/healthz` | Probes | The process is up (no database call) |
| `/readyz` | Railway health check | Database answers and migrations are applied |
| `/version` | Axiom fleet view | App and framework versions (bearer `STATUS_TOKEN` when set) |
| `/api/v1/me`, `/api/v1/licence` | Signed-in people | JSON examples of the API envelope; see [docs/api/openapi.yaml](docs/api/openapi.yaml) |

## Documents

* [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md): the design system at `/design`: tokens, components, charts and motion.
* [docs/NEW_APP.md](docs/NEW_APP.md): making a new Axiom app from this framework, and keeping it up to date.
* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the code is laid out and why.
* [docs/SECURITY.md](docs/SECURITY.md): the security controls and what each app must add.
* [docs/LICENSING.md](docs/LICENSING.md): how the licence check works and what each app sets.
* [licensing/](licensing/README.md): the Licence Validation Spec v1, its contract, test vectors and reference clients.
* [docs/EMAIL.md](docs/EMAIL.md): turning email on, how sending works, and adding an email to an app.
* [docs/DEPLOY_RAILWAY.md](docs/DEPLOY_RAILWAY.md): deploying to Railway.
* [CHANGELOG.md](CHANGELOG.md): framework versions. The current version is in [SHELL_VERSION](SHELL_VERSION).

## Known limits

* No self-service "forgot password": an administrator resets passwords, and the person gets an email about it.
* Email is SMTP only. Railway allows outbound SMTP on its Pro plan and above; see [docs/EMAIL.md](docs/EMAIL.md).
* No two-step sign-in yet. Add it before an app holds sensitive personal or financial data.
* No licence public key is pinned yet, because the back office has no signing key yet: see [docs/LICENSING.md](docs/LICENSING.md).
* The logo files are web images repainted from the original artwork; a vector master is still wanted.

&copy; Axiom IT Solution (Pty) Ltd. All rights reserved.
