# Licensing

Each customer deployment checks its licence with the Axiom back office under the **Axiom Licence Validation Spec v1**.
The spec, its OpenAPI contract, the test vectors and the reference clients are in [`licensing/`](../licensing/README.md);
this page says how the framework applies them and what an app made from it has to do.

## What an app must do

1. **Register the app** in the back office (Admin → Licensing → Register an app). You get an app code, such as
   `gate-access`, and a development key (shown once).
2. **Set the app code** in [`src/content/licensing.js`](../src/content/licensing.js). It is built in and never changes.
3. **Local work:** put the development key in your own `.env` as `LICENCE_KEY`. Never commit it.
4. **Promote** the app in the back office when it is ready, and issue a licence for each customer.
5. **Each customer deployment** (Railway variables): `LICENCE_KEY` = that customer's key, and `LICENCE_REQUIRED=true`.
6. Deploy, then open `/admin/licence`: it should say **Active** and show who the app is licensed to.
7. Before the first customer release, tick the conformance checklist (§11 of the spec). The lines the framework
   already meets are listed under "Conformance" below.

That is all. There is no API key and no address to configure.

## Settings

| Setting | Where | Notes |
|---|---|---|
| App code | `src/content/licensing.js` | From the back office. Not secret. |
| Issuer | `src/content/licensing.js` | `https://web.axiom-it.co.za`. The same for every app. |
| Pinned public keys | `src/content/licensing.js` | From Admin → Licensing, by key ID. The same for every app, so they are kept in the framework and arrive with a framework update. Never downloaded at run time. |
| `LICENCE_KEY` | Variable | The licence key (`axl_` and 43 characters). The only credential. Empty = licensing off. |
| `LICENCE_REQUIRED` | Variable | `true` on every customer deployment: production then refuses to start without a key. |
| `LICENCE_LOCK_MINUTES` | Variable | Minutes people get to finish and save when a licence is withdrawn while the app runs. 10 by default, 15 at most. |

The app refuses to start, with a message that says what to fix, when `LICENCE_KEY` is set but the app code is
missing, no public key is pinned, or a pinned key is not an ECDSA P-256 key. In production it also refuses a key ID
that starts with `test`.

> **No public key is pinned yet.** When this version was made the back office had no signing key
> (`GET /api/licensing/v1/keys` answered with an empty list). Once the key exists (the website's
> `npm run licensing:keygen`), paste its public half into `publicKeys` in `src/content/licensing.js` and release a
> framework version. Until then an app can only be licensed by pinning the key in its own copy of that file.

## What the app does

| Answer | Mode | Effect |
|---|---|---|
| `LICENCE_KEY` not set | off | Nothing is restricted (the framework itself, local work without a key) |
| `run: true`, `active` | active | Normal |
| `run: true`, `notice` | notice | Normal, with a banner for administrators showing the message and when notice ends |
| `run: false`, having been running | locking | People get `LICENCE_LOCK_MINUTES` to finish and save; a banner says when the app locks |
| `run: false` (blocked, suspended, revoked, expired, retired, seat limit, unknown key, development key in production) | blocked | Every page is the licence screen; the API answers `403 LICENCE_BLOCKED` |
| Back office unreachable, or an answer that fails verification | unchanged | The app runs on its last signed answer until that answer expires (7 days by default, set per app in the back office), with a banner for administrators in its last 48 hours. After that: blocked, with "Licence could not be checked" |

The licence is decided at start-up before the app listens for requests, then re-checked in the background at the
interval the answer gives (6 hours by default), backing off from 1 to 60 minutes while the back office can't be
reached. Requests never wait for the back office: they read the state held in memory. Every change of mode is written
to the log and the audit trail.

**The licence screen** (`/licence`, and any page while blocked) shows the title and message from the answer,
info@axiom-it.co.za, the first 8 characters of the installation ID and a **Try again** button that needs no sign-in.
A different key is entered by Axiom support as `LICENCE_KEY` in the hosting settings.

**What stays open while blocked:** the licence screen and Try again; sign-in, sign-out and the password page;
`/admin/licence`; `/privacy`; and `/admin/audit.csv`, because a customer can always take their records with them.
Health checks and static files are never blocked. An app that holds its customers' own data keeps its export routes
open the same way:

```js
const { allowWhenBlocked } = require('../middleware/licence');
allowWhenBlocked('/visitors/export.csv');
```

Use this only for exports of the customer's own data, never for a working screen.

**Modules.** `licence.hasModule('name')` tells a feature whether the licence includes a module. `/api/v1/licence`
gives a signed-in client the mode, status, message and modules.

## How it is built

* `licensing/axiom-website/clients/node/axiom-licence.js` is the spec's reference client, unchanged. It does the
  check, verifies the signed answer against the pinned keys, keeps the last answer, runs on it offline, re-checks in
  the background, notices a clock set back and refuses development licences in a release build
  (`NODE_ENV=production`).
* `src/services/licence.js` fits it to a hosted app and turns its answer into the modes above.
* `src/middleware/licence.js` is the gate; `src/routes/licence.js` and `src/views/licence/blocked.ejs` are the screen.

**Where the installation's state lives.** The reference client keeps the installation ID, the last signed answer and
the latest issue time in a file. A Railway container has no disk that survives a deploy, and a new installation ID
would take another seat on the licence at every deploy. So the three values live in the `licence_installation`
table: at start-up they are written to a private temporary file for the client, and a newer answer is copied back to
the table within a minute. Every replica of the app shares the one installation ID, so it holds one seat.
A copy of the database (a restore, a staging copy) carries the installation ID with it.

This is the one place the framework reads the spec for a server: §5 says an app must not open its database before
the licence is decided, which is written for desktop apps. Here the database is where the licence state is, so it is
opened first; nothing else is served until the decision is made.

## Conformance

Lines of §11 that the framework meets for every app made from it, each with a test in `test/licence.test.js` or
`test/licensing-vendor.test.js`: unmodified reference client that passes every vector; check before any work;
no start without a valid answer or saved answer; acts on the signed `run`, never on the HTTP status; keys pinned,
never fetched; release builds refuse development licences; only the fields of §3 are sent, over HTTPS, without
following redirects; background re-checks with backoff; offline on the saved answer until it expires; locks within
15 minutes when withdrawn while running; the contact screen; the notice banner; modules from `lic.modules`.

Left to each app or to Axiom: registering the app and setting its code; keeping the licence key out of the
repository; the test round in §11 against the real back office; and the points under "Known differences".

## Known differences from the spec

* The notice banner cannot be dismissed (the spec asks for a dismissible one). It is shown to administrators only.
* "A way to enter a different licence key" is a sentence on the screen, not a form: on a hosted app the key is a
  deployment variable that Axiom support sets.
* The audit log export stays open while blocked (see above). The spec says there is no way past the screen; this is
  a deliberate exception for the customer's own records and should be confirmed when the spec is signed off.

## Coming from framework 2.x

Framework 2.x used the older check (`POST /api/v1/licences/validate` with an API key and an unsigned answer), which
the spec keeps only for existing integrations (§14). To move an app:

1. Register the app in the back office if it isn't, promote it, and issue a licence for the customer under the new
   scheme. The old `PRODUCT_CODE` is not the app code.
2. Set the app code in `src/content/licensing.js` and make sure a public key is pinned.
3. Set `LICENCE_KEY` to the new key. Remove `AXIOM_LICENCE_API_URL`, `AXIOM_LICENCE_API_KEY`, `PRODUCT_CODE`,
   `LICENCE_CHECK_MINUTES`, `LICENCE_GRACE_DAYS` and `LICENCE_TIMEOUT_MS`: they are no longer read (the app logs a
   warning while they are set). Revoke the API key on the Axiom website.
4. Deploy. Migration `004_licensing_v1.sql` adds `licence_installation`; the old `licence_state` table is left in
   place, unused, so rolling back to 2.x needs no database change.

What changes for people: a lapsed licence used to make the app read-only; it now locks the app behind the licence
screen, after up to 15 minutes to save work.
