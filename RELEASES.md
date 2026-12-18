# Axiom Mail releases

App versions follow semantic versioning; the current one is `version` in `package.json`.
The framework's own history is in [CHANGELOG.md](CHANGELOG.md) and its version in `SHELL_VERSION`.
The history before 1.0 (MailHarbor) is in [docs/archive/mailharbor-0.9/CHANGELOG.md](docs/archive/mailharbor-0.9/CHANGELOG.md).

## 1.0.0

The product joins the Axiom line: MailHarbor 0.9 rebuilt on Axiom framework 3.0.0 and renamed Axiom Mail.
Upgrading an existing instance: [docs/UPGRADING.md](docs/UPGRADING.md). It is a one-way upgrade; back up first.

### Changed
- **Name and look.** Axiom Mail, in the Axiom design system: dark theme, Montserrat, the Axiom top navigation with
  grouped menus, Axiom cards, badges, buttons and forms on every working screen. Email previews and the email
  builder canvas stay light, because that is how recipients see the email.
- **Charts** are drawn by the framework's chart component from accessible tables (keyboard read-outs, "Show the
  numbers"). Chart.js is no longer shipped.
- **Sign-in, people and audit log are the framework's**: Argon2id passwords, PostgreSQL sessions, CSRF tokens on
  every write, per-account sign-in lock, forced password change after a reset, and an audit log the database refuses
  to change. Screens: `/login`, `/account/password`, `/admin/users`, `/admin/audit`.
- **Roles**: Axiom support, administrator, staff, viewer. *Manager* is now *Staff* with the same permissions.
- **API** moved from `/api/*` to `/api/v1/*`. It serves the app's own screens; it is not an integration API.
- **Variables**: `PUBLIC_URL` → `BASE_URL`, `SMTP_FROM` → `MAIL_FROM`, `SESSION_SECRET` required in production.
- **Layout**: one app at the repository root in the framework's structure; product tables stay in schema `portal`,
  framework tables in `public`; one migration runner (`npm run migrate`).
- A strict Content Security Policy with no inline scripts or styles now covers the working screens too.

### Added
- **Licensing** under the Axiom Licence Validation Spec v1 (app code `axiom-mail`). When a licence blocks the app,
  people cannot work in it and campaign sending pauses; unsubscribe, preferences, tracking, view-online, forms and
  hosted images keep answering, and the five data exports stay open.
- `/healthz`, `/readyz` and `/version`; Railway waits for `/readyz`.
- A public landing page at `/`, the brand guide at `/brand`, the design system at `/design`, **About Axiom Mail**
  for administrators (`/admin/pitch`), and a privacy notice written for this product.
- Welcome and password notices by email from the framework's outbox.
- `test/upgrade.test.js`: builds a 0.9 database and upgrades it on every test run.

### Removed
- The first-run setup screen and setup code: the first administrator is made with `npm run create-admin`.
- The support account managed through `ADMIN_EMAIL` at every start: it becomes a normal Axiom support account.
- The in-app product overview and the MailHarbor brochure and pricing sheets as current material. They are kept,
  unchanged, under `docs/archive/mailharbor-0.9/` and must not be sent to customers as they are.

### Kept compatible
- Links in emails already sent, bounce matching for emails sent by 0.9, saved mail-server and mailbox passwords,
  and old backup files in retention.
