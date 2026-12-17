# Security

What the framework does for every app, and what each app must still do. Report a suspected problem to
info@axiom-it.co.za; don't open a public issue.

## Built in

| Area | Control |
|---|---|
| Passwords | Argon2id (19 MiB, 3 passes), at least 12 characters, rehash when settings change, equal timing for unknown emails |
| Sessions | Stored in PostgreSQL; new id on sign-in; `HttpOnly`, `SameSite=Lax`, `Secure` in production; 8 hours rolling; ended on password change, reset or deactivation |
| CSRF | Per-session token on every form (`_csrf`) and API change (`X-CSRF-Token`), compared in constant time |
| Authorisation | Roles checked on the server; customer admins can't create or change Axiom support accounts; nobody changes their own role; the last admin can't be removed |
| Input | Zod schemas; 64 KB body limit; ids validated before reaching SQL |
| SQL | Parameterised queries only |
| Headers | CSP `'self'` only (no inline scripts, styles or CDNs), `frame-ancestors 'none'`, HSTS in production, `noindex` everywhere |
| Abuse | Sign-in and password change limited to 10 attempts per 15 minutes per network address (held in memory, per app instance). Separately, each email address gets 5 sign-in attempts per 15 minutes (`LOGIN_MAX_ATTEMPTS`, `LOGIN_LOCK_MINUTES`), counted in PostgreSQL before the password is checked; then it is locked for 15 minutes, unknown emails included so the lock reveals nothing. The lock ends by itself or on an admin password reset, and is audited (`auth.login_locked`) |
| Errors | People see a plain message and a reference; stack traces stay in the log |
| Logs | JSON lines with no bodies, query strings, cookies or tokens |
| Audit | Append-only, enforced by database triggers; the change and its record commit together |
| Email | Never contains a password or secret; SMTP with STARTTLS or TLS and verified certificates (no plain text in production); `MAIL_FROM` and `MAIL_REPLY_TO` checked so they can't add mail headers; every value escaped in the HTML; bodies cleared once sent, rows deleted after 30 days; written in the same transaction as the change it reports |
| Licensing | Answers are ES256-signed tokens verified against public keys pinned in the build, bound to this installation and licence key; HTTPS only, timeouts, no redirects; no shared secret in the app (the licence key is the only credential); the public Try again button is CSRF-protected and rate limited |
| Supply chain | Lockfile check (public registry, sha512 integrity), `npm audit` in CI, Dependabot |
| Secrets | Only in environment variables; `.env` is ignored by git; config is checked at start-up |

## Each app must

* Check that people only see their own organisation's or site's data when the app holds more than one.
* Add two-step sign-in before holding sensitive personal or financial data.
* Add `CHECK` constraints and audit records for anything with money or access consequences.
* Set `STATUS_TOKEN`, `LICENCE_REQUIRED=true` and a unique `SESSION_SECRET` in production.
* Turn on Railway's PostgreSQL backups and run a restore drill before go-live.
* Update the privacy notice (`src/views/pages/privacy.ejs`) with the responsible party and what the app collects.
