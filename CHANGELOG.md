# Changelog

Framework versions follow semantic versioning. The current one is in `SHELL_VERSION`.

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
