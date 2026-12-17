# Architecture

A modular monolith: one Node.js process, one PostgreSQL database, one Railway service per customer deployment.
No microservices, queues or caches until a measured need appears.

```
src/
  server.js        start-up: config, database check, migrations, licence decision, email sender, listen, graceful shutdown
  app.js           Express wiring: security headers, static files, sessions, CSRF, user, licence gate, routes, errors
  config.js        every environment variable, checked once; the app won't start on a bad value
  db.js            the connection pool and a transaction helper
  logger.js        JSON log lines
  validation.js    Zod schemas for every form and API body
  content/         words, not logic: app.js (identity), licensing.js (app code and pinned keys), brand.js (the brand), design.js (the design system), pitch.js (About this app), emails.js
  middleware/      request id, CSRF, auth and roles, licence gate, errors
  services/        business rules and parameterised SQL: users, audit, licence, sign-in limit, mail (outbox)
  routes/          validate input, check the role, call a service, render or answer JSON
  views/           EJS templates; partials/ holds the layout
migrations/        forward-only SQL, applied in name order under an advisory lock
public/            CSS, browser scripts and brand images
licensing/         the Licence Validation Spec v1, test vectors and reference clients: unchanged copies from the Axiom website
scripts/           migrate, create-admin, check-lockfile, sync-licensing
test/              node:test + supertest against a real PostgreSQL
```

## Request flow

1. `requestContext` gives the request an id and logs one line when it finishes.
2. `helmet` sets the security headers, including a CSP that allows only this site's own files.
3. `/healthz`, `/readyz` and `/version` answer here, before sessions, so probes never create session rows.
4. Static files: `public/`, plus Bootstrap, Bootstrap Icons and Montserrat served from `node_modules`.
5. Body parsers (64 KB limit), the PostgreSQL session, CSRF check on every change.
6. `loadUser` reloads the user each request, so a role change or deactivation takes effect at once.
7. `requirePasswordChange` holds a person on the password page until they replace a temporary password.
8. `licenceGate` answers with the licence screen while the licence is blocked (sign-in, the licence page and export carry on).
9. Routes, then the 404 and error handlers (HTML for pages, the JSON envelope for `/api/`).

## Data

| Table | Purpose |
|---|---|
| `session` | Signed-in sessions (connect-pg-simple) |
| `users` | People, their role, whether they're active and whether they must change their password |
| `audit_log` | Append-only record of sign-ins and changes; triggers refuse UPDATE, DELETE and TRUNCATE |
| `licence_installation` | The installation ID and the last signed licence answer, so deploys take no new seat and short outages change nothing |
| `licence_state` | Unused since 3.0.0 (the older licence check); kept so a rollback needs no database change |
| `schema_migrations` | Which migration files have run |

Rules for new tables: `TIMESTAMPTZ` for moments in time, `NUMERIC` for money, `CHECK` constraints for every fixed list
and length, foreign keys with an explicit `ON DELETE`, indexes from real queries, and a transaction (with its audit
record inside it) for anything that must succeed together.

## Roles

| Role | Rank | Can |
|---|---|---|
| `support` | 4 | Everything, including support accounts. Axiom staff only. |
| `admin` | 3 | Administration for the customer: users (except support accounts), audit log, licence page |
| `staff` | 2 | Day-to-day work in the app (each app defines this) |
| `viewer` | 1 | Read only |

`requireRole('admin')` lets that role and every role above it through. Check roles in routes, never only in views.

## Adding a feature

1. A migration in `migrations/NNN_name.sql` (never edit one that has shipped).
2. A service in `src/services/` with parameterised SQL; record changes with `audit.record(…, client)` inside the
   same transaction.
3. Zod schemas in `src/validation.js`.
4. Routes in `src/routes/`, mounted in `src/app.js`, with `requireRole(...)`.
5. Views in `src/views/` using the layout partials and the design system's classes (`ax-card`, `ax-eyebrow`,
   `btn-primary`…). `/design` shows every one, live; [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) lists them.
6. Tests in `test/`, then `npm run verify`.
