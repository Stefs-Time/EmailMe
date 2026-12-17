# Changelog

Framework versions follow semantic versioning. The current one is in `SHELL_VERSION`.

## 3.0.0

Licensing under the Axiom Licence Validation Spec v1 (`axiom-licensing/1`). A major version: the licence settings
change and a lapsed licence now locks the app instead of making it read-only.

* **`licensing/`**: the spec, its OpenAPI contract, the test vectors and the Node.js and .NET reference clients,
  as unchanged copies from the Axiom website repository, with a manifest of where they came from. Every app made
  from the framework now carries them. `npm run sync-licensing -- ../axiom-website` takes a newer version;
  `test/licensing-vendor.test.js` fails if a copy was edited or a vector stops passing.
* **The check** is now `POST /api/licensing/v1/check` through the unmodified reference client: signed answers
  verified against pinned public keys, bound to the installation and the licence key. No API key any more.
* **Built-in settings** in `src/content/licensing.js`: the app code (each app sets its own), the issuer and the
  pinned public keys (kept in the framework for every app). No key is pinned yet: the back office has no signing
  key yet. See docs/LICENSING.md.
* **Variables**: `LICENCE_KEY`, `LICENCE_REQUIRED` and the new `LICENCE_LOCK_MINUTES`. No longer read (a warning is
  logged while they are set): `AXIOM_LICENCE_API_URL`, `AXIOM_LICENCE_API_KEY`, `PRODUCT_CODE`,
  `LICENCE_CHECK_MINUTES`, `LICENCE_GRACE_DAYS`, `LICENCE_TIMEOUT_MS`.
* **Behaviour**: the licence is decided before the app listens. `run: false` shows the licence screen on every page
  (`/licence`, with a public Try again) and `403 LICENCE_BLOCKED` from the API; a licence withdrawn while the app
  runs gives people up to 15 minutes to save first (mode `locking`). The audit log export stays open.
  Offline time now comes from the signed answer (7 days by default, set per app in the back office).
* **Migration `004_licensing_v1.sql`**: `licence_installation` keeps the installation ID and the last signed answer
  in the database, so a deploy takes no new seat. `licence_state` is left in place, unused.
* "Check now" on `/admin/licence` is open to administrators as well as support. `/api/v1/licence` also returns
  `modules`, `offline` and `lockAt`.

Taking this into an app: follow "Coming from framework 2.x" in docs/LICENSING.md. The app needs to be registered
in the back office and its customers need licences under the new scheme before the new version is deployed.

## 2.0.0

The design system. One reference, live in every app at `/design`, for how Axiom screens are built and how they move.
Existing class names still work; the version is a major one because the look of every screen changes with it.

* **Pages**: `/design` (overview and foundations), `components`, `charts`, `patterns`, `motion`, `parallax`,
  `construct`, `destroy`, `explode`. Each shows the thing working, the markup to copy, and when to use it and when
  not to. A "Design system" menu in the navigation bar.
* **Tokens** in `public/css/app.css`: spacing, corners, timing, easing, light, layers, a field colour and six chart
  series colours. `src/content/design.js` holds the same tables in words; `test/design.test.js` fails if they drift.
* **Components**: the full button set (quiet, accent outline, confirm removal, positive, link, icon-only, busy
  state, three sizes), restyled forms with valid and invalid states, card variants (link with pointer light,
  featured, live, header, well), figure tiles, chips, avatars, counts, messages, toasts (`Axiom.toast`), dialogs,
  tabs, pills, breadcrumbs, pages, steps, lists, accordions, progress meters, loading shapes, empty states.
  A fluid type scale (`.ax-display`, `.ax-title`, `.ax-heading`). A glass navigation bar and a section menu.
* **Charts** (`public/js/charts.js`, no new dependency): line, area, bar, stacked, ranked and donut charts drawn
  from an HTML table, plus trend lines and gauges. Keyboard and pointer read-outs, a legend, and "Show the numbers".
  Glass styling: `.ax-glass` cards over `.ax-ambient` light, gradient fills, glowing lines and a blurred read-out.
  Hovering a legend name picks that series out.
* **Motion** (`public/js/motion.js`, no new dependency): reveal on scroll, stagger, count-up, parallax by scroll
  and by pointer, pinned scenes, tilt; seven construct flows, five destroy flows, burst, explode and exploded
  views. Everything is one attribute or one call, works with scripts off, and stops for "reduce motion".
* A form with `data-ax-busy` shows its button as busy and can't be sent twice.
* `docs/DESIGN_SYSTEM.md`. The brand guide's motion rules now name the four flows.
* The service worker cache is now `axiom-static-v2` and includes the new files.
* Fixed: section padding no longer removes a container's side padding; pages no longer scroll sideways on phones.

Taking this into an app: merge as usual. If the app replaced `src/views/partials/head.ejs` or `nav.ejs`, add the
new stylesheet and script lines from the framework's `head.ejs`, and the "Design system" menu from `nav.ejs`.

## 1.3.0

Email.

* Sending through any SMTP server (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`,
  `MAIL_REPLY_TO`), with nodemailer. Off while `SMTP_HOST` is empty. STARTTLS or TLS with verified certificates;
  production refuses unencrypted email and needs `BASE_URL`.
* An outbox (`003_email_outbox.sql`): emails are written in the same transaction as the change they report, then sent
  in the background with retries after 1, 5, 15, 60 and 240 minutes. After 6 attempts a message is given up and
  audited (`email.failed`). Safe with several app instances. Bodies are cleared once sent; rows go after 30 days.
* Branded HTML and plain-text emails with the email emblem (`/img/email/axiom-emblem-v1.jpg`, the website's file) and
  the legal line.
* Emails: welcome when an administrator adds a person, and notices when a password is reset or changed. None
  contains a password.
* `/admin/email`: whether email is on, the mail server (never the password), counts, the latest 25 emails, a
  connection check and a test email.
* `docs/EMAIL.md`, including Railway's rule that outbound SMTP needs the Pro plan. Privacy notice updated.

## 1.2.0

Brought in line with the Axiom website's brand guide (`docs/BRAND_AND_ENGINEERING.md`, as of 2026-12-17):

* The animated circuit background (`circuit-pulse.svg`) on wide screens, as on the website. Phones and reduced motion
  keep the still version.
* Link previews: every page carries `og:` tags with the Axiom preview picture (`og-default.jpg`) and absolute
  addresses from `BASE_URL`, so a link shared in WhatsApp, Teams or email shows the brand. Pages stay `noindex`.
* Voice rules updated: services are quoted (only the website shows a few starting prices), no VAT wording, and no
  wording about food manufacturing plants, cold store management or yield management until the end of August 2027.
* `test/brand-assets.test.js` holds the website's checksums for every brand file, so a changed, missing or extra file
  fails the tests. `docs/NEW_APP.md` explains how to take new artwork from the website.

## 1.1.0

* Per-account sign-in limit. The per-address limit alone let guesses spread over many addresses try one account
  without end. Now each email gets `LOGIN_MAX_ATTEMPTS` tries (5) per `LOGIN_LOCK_MINUTES` (15), then a lock of the
  same length. Attempts are counted in PostgreSQL before the password is checked, so parallel guesses can't slip past,
  and the count works across app instances. Unknown emails are limited too, so the lock reveals nothing. A successful
  sign-in resets the count; an admin password reset lifts a lock. The lock is audited as `auth.login_locked`.
* New migration `002_login_throttle.sql`. Rows are pruned a day after their last attempt; the privacy notice says so.

## 1.0.1

Fixes:

* While the app was read-only, Axiom support's **Check now** on `/admin/licence` was itself refused, so a restored
  licence only unlocked the app at the next scheduled check. It now works while blocked (still support only).
* `npm run migrate` ignored `DATABASE_SSL`, so on a database that needs verified TLS the pre-deploy migrations did not
  use it while the app did. Migrations now follow the same setting.

## 1.0.0

First release:

* Brand guide page in plain words, with live components and the Axiom palette, type, logo, voice and accessibility rules.
* Sign-in, password change, temporary passwords, four roles and user management.
* Append-only audit log with CSV export.
* Licence checks against the Axiom website with notice, grace period and read-only mode.
* `/healthz`, `/readyz`, `/version`; JSON logs; graceful shutdown; migrations under an advisory lock.
* Strict security headers, CSRF, rate limits, Zod validation.
* Optional installable app (off by default).
* Tests, ESLint, lockfile check, GitHub Actions CI and Dependabot.
