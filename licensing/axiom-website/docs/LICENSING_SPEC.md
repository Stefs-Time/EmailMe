# Axiom Licence Validation Spec

| | |
|---|---|
| Spec | `axiom-licensing/1` (version 1.0) |
| Status | Draft for sign-off by Stef, 2026-12-17 |
| Applies to | Every app Axiom IT Solution builds, hosts or installs: Windows/desktop, web, server and mobile |
| Authority | The Axiom back office at `https://web.axiom-it.co.za` (Admin → Licensing) |
| Machine-readable contract | [`docs/api/licensing.openapi.yaml`](api/licensing.openapi.yaml) |
| Reference clients | Node/Electron: [`clients/node/axiom-licence.js`](../clients/node/axiom-licence.js) · .NET/Windows: [`clients/dotnet/AxiomLicence.cs`](../clients/dotnet/AxiomLicence.cs) |
| Test vectors | [`docs/licensing/test-vectors.json`](licensing/test-vectors.json) |

The words **MUST**, **MUST NOT**, **SHOULD** and **MAY** are used as in RFC 2119.

---

## 1. The rules on one page

If you build an Axiom app, this is all you need to remember. The rest of the document explains each rule.

1. **Register the app** in Admin → Licensing. You get an app code (e.g. `pos-liquor`) and a development key.
2. **Copy the reference client** into the app. Don't write your own unless you are porting it to a new language, and
   then your port MUST pass every test vector (§10).
3. **Pin the public key(s)** from Admin → Licensing in the build. Never download keys at run time.
4. **Check on every launch.** No valid answer and no valid saved answer means the app does not start.
5. **Run only when the answer says `run: true`.** Anything else shows the "Contact Axiom IT Solution" screen (§7).
6. **Offline is fine for a while.** The app keeps running on its last signed answer until that answer expires
   (7 days by default), re-checking quietly in the background.
7. **Release builds refuse development licences.** Only debug builds set `allowDevelopment`.
8. **Ship no secrets.** The only credential is the customer's licence key, entered at install time. Never put a
   licence key, API key or private key in source code or an installer.
9. **Send only what §3 lists.** No hardware serials, user names, emails or IP addresses.

Using the reference client, rules 4 to 9 come for free; the app supplies settings and draws the screens.

---

## 2. Lifecycle

### 2.1 Apps

| Phase | Meaning | Licences that work |
|---|---|---|
| `development` | Registered, being built. A first development key is created on registration. | Development licences only |
| `production` | Promoted by an admin (with a release note). Licences can be allocated to customers. | Development and production |
| `retired` | Withdrawn for good. | None: every licence answers `retired` |

Phases only move forward. Promotion and retirement are recorded in the audit trail with who did it and why.

The app code is 2 to 40 lowercase letters, digits and hyphens, is built into the app, and never changes.

### 2.2 Licences

| Kind | Belongs to | Created by | Purpose |
|---|---|---|---|
| Development | No customer (Axiom's developers) | Registering an app, or "New dev key" on the app page | Building and testing. One key per developer or test machine, so one can be revoked alone. |
| Production | A customer: **customer + app + key** | Admin → Licences → Issue a licence (only for apps in production, only for customers in good standing) | Customer installations. Optional modules, seat count, expiry date and invoice lines. |

Keys look like `axl_` followed by 43 characters (256 random bits). The back office stores only a SHA-256 hash and
shows the key **once**. A lost or leaked key is **replaced** (Admin → licence → Replace key): the old key stops working
on the next check, while the licence, its installations and its history stay.

**Debug and release builds.** A token carries `env: "development"` for development licences. Release builds MUST
refuse them (`development_not_allowed`), so a developer's key can never run a customer's installation. The
reference clients report this as status `development_not_allowed` with the contact screen ("This is a development
licence…"), not as a connection problem. Only debug
builds set the client's `allowDevelopment` option.

### 2.3 Statuses an app can receive

| `st` | `run` | When | What the app shows |
|---|---|---|---|
| `active` | `true` | All good | Nothing |
| `notice` | `true` | Annual account with an overdue invoice, inside its notice period (default 14 days) | A dismissible banner with the message and the notice end date |
| `blocked` | `false` | Monthly account more than 7 days overdue, or annual notice period over | Contact screen |
| `suspended` | `false` | Licence or customer suspended by an admin | Contact screen |
| `revoked` | `false` | Licence revoked by an admin (final) | Contact screen |
| `expired` | `false` | Licence past its expiry date | Contact screen |
| `retired` | `false` | The app was retired | Contact screen |
| `seat_limit` | `false` | Every seat on the licence is held by another installation | Contact screen |
| `unknown` | `false` | Key not recognised, replaced, or for another app | Contact screen, with a way to enter a different key |

Account standing comes from the invoicing system and is applied automatically: monthly accounts get **7 days'
grace, then blocked**; annual accounts get a **14-day notice, then blocked**. Paying up reinstates on the next check.
An admin can put an account on hold (at most 30 days) to keep it running during a dispute. These rules are in
[`docs/api/README.md`](api/README.md#account-standing-and-licence-rules); the licence check only reports the result.

---

## 3. The check

```
POST https://web.axiom-it.co.za/api/licensing/v1/check
Content-Type: application/json
```

| Field | Required | Rules |
|---|---|---|
| `licenceKey` | yes | The key entered at installation (up to 100 characters). |
| `appCode` | yes | The app's code, built in. |
| `instanceId` | yes | A random UUID the app creates **once per installation** and keeps in its state file. Not derived from hardware. |
| `nonce` | yes | 16 to 64 base64url characters, new for every request (the reference clients use 18 random bytes). |
| `appVersion` | no | Up to 40 characters: letters, digits, `.`, `+`, `-`, `_`. |
| `platform` | no | `windows`, `macos`, `linux`, `android`, `ios`, `web`, `server` or `other`. |

Any other field is refused (`400`). There is **no API key**: the licence key is the credential.

### 3.1 Responses

| HTTP | Body | Client action |
|---|---|---|
| `200` | `{"success": true, "data": {"token": "<JWS>"}}` | Verify the token (§4.3). If it verifies and the nonce matches, save it and act on it. |
| `400` | `{"success": false, "error": {"code": "VALIDATION_ERROR", ...}}` | A bug in the app: log it, treat as unreachable. |
| `429` | `error.code = "RATE_LIMITED"`, `Retry-After` header | Treat as unreachable; wait at least `Retry-After` seconds. |
| `503` | `error.code = "LICENSING_UNAVAILABLE"` | Treat as unreachable. |
| `5xx`, timeout, DNS or TLS failure | | Treat as unreachable (§6). |

**Every decision is a signed token, including refusals.** An unknown key, a revoked licence and a full licence all
come back as `200` with a token whose `run` is `false`. The app therefore has one path for answers, can trust them,
and keeps a refusal even when it later goes offline.

Timeouts: 5 seconds at launch when a saved token exists, 15 seconds on first run and for background checks.
Redirects MUST NOT be followed.

### 3.2 Public keys

`GET /api/licensing/v1/keys` returns the current (and, during a rotation, the next) public key as a JWK set. It is
for tooling and checking only. Apps MUST NOT fetch keys at run time; they use the keys pinned in their build.

---

## 4. The token

### 4.1 Format

A JWS in compact serialisation (`header.payload.signature`, each base64url without padding), signed with **ES256**:
ECDSA on curve P-256 with SHA-256, signature as the 64-byte `r || s` (IEEE P1363).

Header: `{"alg": "ES256", "typ": "axl+jwt", "kid": "<key id>"}`.

Why ES256 and not Ed25519: both are sound. ES256 is verified by built-in APIs on every platform Axiom ships
(`System.Security.Cryptography.ECDsa` on .NET and .NET Framework 4.7.2+, Windows CNG, Node `crypto`, Android and
iOS keystores, the browser Web Crypto API). .NET has no built-in Ed25519, so it would need a third-party package in
every Windows app. Easy wins.

### 4.2 Claims

| Claim | Type | Meaning |
|---|---|---|
| `ver` | integer | Spec version: `1`. |
| `iss` | string | Issuer: the back office's base URL, `https://web.axiom-it.co.za`. |
| `aud` | string | The app code the check was for. |
| `sub` | string | Licence ID (UUID). Absent for `unknown`. |
| `iat`, `nbf` | integer | Issued at (Unix seconds). |
| `exp` | integer | Expiry (Unix seconds). See §6.1. |
| `jti` | string | Unique token ID (for logs). |
| `nonce` | string | Echo of the request's nonce. |
| `kfp` | string | Key fingerprint: the first 22 characters of base64url(SHA-256(licence key)). Binds the token to the key. |
| `inst` | string | The installation's `instanceId`, lowercase. Binds the token to the installation. |
| `st` | string | Status, §2.3. |
| `run` | boolean | **The decision.** `true` only with `active` or `notice`. |
| `msg` | string or null | A short message for the user, written by Axiom. Show it as given. |
| `rfs` | integer | Seconds until the next background check (e.g. 21600 = 6 hours). |
| `env` | string | `production` or `development`. |
| `lic` | object or null | For runnable tokens: `id`, `kind`, `app` (name), `customer` (company name, or null for development), `modules` (array of codes), `seats` (number or null), `expiresAt`, `noticeEndsAt` (ISO 8601 or null). |

Apps MAY use `lic.modules` to switch features on and `lic.customer` for "Licensed to …". New claims MAY be added
within version 1; clients MUST ignore claims they don't know.

### 4.3 Verification (in this order)

A token is accepted only if **every** step passes. The first failure is the result (names match the test vectors).

1. Three dot-separated parts, each valid base64url; header and payload are JSON objects. Else `malformed`.
2. `alg` is exactly `ES256` and `typ` exactly `axl+jwt`. Else `unsupported_algorithm`. (This stops `none` and
   algorithm-confusion attacks: never let the token choose the algorithm.)
3. `kid` names a **pinned** key. Else `unknown_key`.
4. The signature is 64 bytes and verifies over the ASCII bytes of `header.payload`. Else `bad_signature`.
5. `ver` is `1`. Else `unsupported_version`.
6. `iss` equals the pinned issuer. Else `wrong_issuer`.
7. `aud` equals the app's code. Else `wrong_app`.
8. `inst` equals this installation's ID (case-insensitive). Else `wrong_instance`.
9. `kfp` equals the fingerprint of the configured licence key. Else `wrong_key`.
10. `iat`, `nbf`, `exp` are integers. `now + 300 ≥ nbf`, else `not_yet_valid`; `now − 300 < exp`, else `expired`.
11. `run` is a boolean, `st` a string, and `run` is `true` only with `active` or `notice`. Else `malformed`.
12. If `env` is `development` and the build does not allow development licences: `development_not_allowed`.
13. For an answer to a request just made (not a saved token): `nonce` equals the nonce sent. Else not trusted.

**Clock skew:** 300 seconds either way, enough for normal PC clock drift without making expired tokens useful.

---

## 5. On every launch

```
load state file (instanceId, last token, lastSeen); create instanceId if missing
if no licence key configured           → "Licence key needed" screen
try the check (§3) with a 5 s timeout (15 s if no saved token)
  answer verifies                      → save token, lastSeen = max(lastSeen, iat); decide from it
  unreachable / not trusted            → decide from the saved token (§6)
run == true                            → start the app; schedule the next check after rfs (±10 %)
run == false                           → show the screen for st (§7); do not start
```

The app MUST NOT start its main window, open its database or accept work before the decision. A splash screen during
the check is fine.

---

## 6. Offline, grace and background checks

### 6.1 How long an app runs without reaching Axiom

`exp` on a runnable token is the **offline grace period** from the moment it was issued: **7 days by default**,
set per app in Admin → Licensing (1 to 30 days). It is shortened so it never passes the licence's expiry date or the
end of an annual notice period, so an offline app still stops on time.

Why 7 days:

* It matches the 7 days' grace monthly customers get on overdue invoices, so offline use never outlasts the billing
  rules.
* It covers real outages (a long weekend, a fibre cut, load shedding taking out a router) without phoning support.
* It bounds the damage if a revoked installation is kept offline on purpose: at most 7 days after its last check.
* A connected installation learns about a revocation within hours (the background check), not days.

Use a longer grace (up to 30 days) only for sites with poor connectivity; it is a deliberate trade-off against how
quickly a revocation reaches an offline machine.

### 6.2 Deciding from the saved token

When the service can't be reached, the app verifies its saved token with steps 1 to 12 of §4.3, at the current time:

* verifies and `run` is `true` → run, **offline**;
* verifies and `run` is `false` → show that refusal (a revoked app stays refused offline);
* expired, missing or not verifiable → "Licence could not be checked" screen with **Try again**; do not run.

**Clock wound back:** the client keeps `lastSeen`, the latest `iat` it has accepted. If the computer's clock is
more than 300 seconds before `lastSeen`, the saved token is not trusted ("the computer's date and time look wrong").

### 6.3 Background re-checks

While running, the app checks again silently:

* after a good answer: in `rfs` seconds (default 6 hours), ±10 % jitter;
* after a failure: 1, 2, 4, 8, 16, 32, then every 60 minutes, ±20 % jitter, and never sooner than `Retry-After`.

No dialog, no notification, nothing in the user's way. When an answer changes from runnable to not runnable while the
app is open, the app MUST let the user finish or save the current transaction and MUST lock within 15 minutes,
then show the screen (§7). When the token is 48 hours from expiry and the app is still offline, show the "Licence
check needed" banner.

---

## 7. Screens

The reference clients return the text (`screenFor(state)` / `AxiomLicenceScreen.For(state)`); the app draws it in
its own style. Every blocking screen MUST show:

* the title **"Contact Axiom IT Solution"** (or the retry and set-up titles below);
* the message from the token (`msg`) when there is one;
* **info@axiom-it.co.za** as text the user can copy;
* the installation ID (first 8 characters are enough) so support can find it;
* a **Try again** button that re-checks, and a way to enter a different licence key;
* no way past it.

| Kind | Title | When |
|---|---|---|
| `blocked` | Contact Axiom IT Solution | `run: false` from a verified token |
| `retry` | Licence could not be checked | Unreachable and no usable saved token, or clock wound back |
| `setup` | Licence key needed | No key configured |
| `banner` | Account notice / Licence check needed | `notice`, or offline with under 48 hours left (the app runs) |

Don't show raw error codes, stack traces or the licence key.

---

## 8. Adding licensing to an app

1. **Admin → Licensing → Register an app.** Copy the development key (shown once) into your local settings, never
   into the repository.
2. **Copy the reference client** (one file) into the app. Settings to build in, from the app's page in the back
   office (none of them are secret):
   * `appCode`;
   * the pinned public key(s), PEM, keyed by `kid` (both current and next during a rotation);
   * the issuer `https://web.axiom-it.co.za` and check URL (both defaults in the clients);
   * `allowDevelopment: true` **only** in debug builds.
3. **Where things live on the customer's machine:**
   * the licence key: the app's settings, entered by the installer (Windows: per-machine settings protected with
     DPAPI, or the installer's licence page); never in the installer itself;
   * the state file (`instanceId`, last token, `lastSeen`): per installation, e.g.
     `%LOCALAPPDATA%\Axiom\<appCode>\licence.json` or Electron `userData/licence.json`. It holds no secrets.
4. **Call `start()` before anything else**, react to `onChange` / `Changed`, and draw the screens from §7.
5. **Promote** the app in Admin → Licensing when it is ready, then allocate licences to customers.
6. Before the first customer release, go through the conformance checklist (§11).

Node / Electron:

```js
const { createLicenceClient, screenFor } = require('./axiom-licence');
const licence = createLicenceClient({
  appCode: 'pos-liquor',
  licenceKey: settings.licenceKey,
  publicKeys: { 'axl-2026-12': PINNED_PUBLIC_KEY_PEM },
  stateFile: path.join(app.getPath('userData'), 'licence.json'),
  appVersion: app.getVersion(),
  allowDevelopment: !app.isPackaged,
  onChange: (state) => { if (!state.run) lockAndShow(screenFor(state)); },
});
const state = await licence.start();
if (!state.run) return showOnly(screenFor(state));
```

.NET / Windows:

```csharp
var licence = new AxiomLicenceClient(new AxiomLicenceOptions {
    AppCode = "pos-liquor",
    LicenceKey = settings.LicenceKey,
    PublicKeys = { ["axl-2026-12"] = PinnedPublicKeyPem },
    StateFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Axiom", "pos-liquor", "licence.json"),
    AppVersion = Application.ProductVersion,
#if DEBUG
    AllowDevelopment = true,
#endif
});
licence.Changed += (_, s) => { if (!s.Run) LockAndShow(AxiomLicenceScreen.For(s)); };
var state = await licence.StartAsync();
if (!state.Run) { ShowOnly(AxiomLicenceScreen.For(state)); return; }
```

Server-side apps that Axiom hosts (web apps on Railway) follow the same spec with `platform: "server"`: check on
start, keep checking, and answer users with the contact page when `run` is `false`.

---

## 9. Security

### 9.1 What protects what

| Threat | Control |
|---|---|
| Forged "you're licensed" answer | Tokens are signed with a private key that never leaves Railway; apps verify against pinned public keys. |
| Algorithm tricks (`alg: none`, HS256 with the public key) | Clients accept exactly `ES256` + `axl+jwt` and choose the key by pinned `kid`. |
| Replaying an old "active" answer over the network | TLS, plus the nonce echo on fresh answers. |
| Copying one installation's token to another machine | `inst` binding: the other machine's `instanceId` differs. |
| Using a token with a different key | `kfp` binding. |
| Customer's key shared across many machines | Seats: each new installation takes a seat; beyond the seats → `seat_limit`. Seats free up after 30 days without a check, or when an admin releases one. |
| Leaked key | Replace the key in the back office: the old one stops on the next check. |
| Leaked signing key | Rotate (§9.3). Apps pinning only the old key stop within the grace period, so keep the next key pinned in builds. |
| Clock wound back to stretch a token | `lastSeen` check (§6.2). |
| Developer key used in production | Release builds refuse `env: development`. |
| Guessing keys | 256-bit random keys; rate limit of 300 checks per 15 minutes per IP address. |
| Secrets in apps | None ship: public keys and the app code are not secret, and the licence key is the customer's. |

**What licensing can't do.** A determined person who controls a machine can patch an app's binary to skip the
check. Licensing on customer machines is a contract-enforcement tool, not copy protection. Code obfuscation and
signing (Authenticode) raise the bar and SHOULD be used for Windows releases, but no client-side scheme is
unbreakable.

### 9.2 Server side

* The check needs no API key and no cookie; it is rate limited per IP address and returns `Cache-Control: no-store`.
* Only key hashes are stored. Keys are shown once.
* Every app registration, promotion, retirement, setting change, licence issue, suspension, revocation, key
  replacement, development key, seat release, first check of an installation, change of an installation's answer and
  refused seat is written to `licence_events`, which the database makes append-only. Visible on each app's and
  licence's page.
* TLS is terminated by Railway; HSTS is on in production.

### 9.3 Signing keys and rotation

* Created with `npm run licensing:keygen -- <kid>` on a trusted machine. The private key goes only into the Railway
  variable `LICENSING_SIGNING_KEY` (and the password manager). Key IDs starting with `test`, and the published test
  key, are refused in production.
* Rotate yearly, or at once if the private key may have leaked (docs/RUNBOOK.md, "Licence signing keys"):
  1. create the next key; set `LICENSING_NEXT_KEY_ID` and `LICENSING_NEXT_PUBLIC_KEY` (public, not secret);
  2. pin both keys in every app's next release and roll it out;
  3. when installations run the new release, swap: the next key becomes `LICENSING_SIGNING_KEY`, clear the `NEXT`
     variables;
  4. remove the old key from builds after the grace period.
* An emergency rotation without step 2 stops apps that only know the old key once their grace runs out: they show the
  retry screen until updated. That is the safe failure.

---

## 10. Test vectors

[`docs/licensing/test-vectors.json`](licensing/test-vectors.json) holds tokens signed with a **published test-only
key**, the inputs (app code, installation ID, licence key, issuer, a fixed `now`) and the result a client must reach
for each: 23 cases covering valid, notice, refusals, expiry and skew, tampering, wrong key, `alg: none`, HS256
confusion, wrong issuer, app, installation and licence key, inconsistent claims and development licences.

* Node: `npm test` (test/licensing.test.js) runs them through `clients/node/axiom-licence.js`.
* .NET: `dotnet run --project clients/dotnet/vectors -- docs/licensing/test-vectors.json`.
* A new port MUST pass all of them. Regenerate with `node scripts/licensing-test-vectors.js` (the test key stays the
  same; signatures change because ECDSA is randomised; the expected results never do).

---

## 11. Conformance checklist

Tick every line before an app's first customer release. Keep the ticked list with the release notes.

- [ ] Uses an unmodified reference client, or a port that passes every test vector.
- [ ] Checks on every launch before the main window, database or any work.
- [ ] Refuses to start when there is no valid answer and no valid saved token.
- [ ] Runs only when `run` is `true`; acts on the token, never on HTTP status alone.
- [ ] Public keys pinned in the build (current and, during a rotation, next); never fetched at run time.
- [ ] Release build refuses development licences; `allowDevelopment` only in debug builds.
- [ ] No licence key, API key or private key in source code, installer or logs.
- [ ] Licence key entered at install time and stored in app settings; state file per installation.
- [ ] Sends only the fields in §3; HTTPS only; no redirects followed.
- [ ] Background re-checks at `rfs` with backoff and jitter on failure; silent.
- [ ] Runs offline on the saved token until it expires; shows the 48-hour banner.
- [ ] When revoked while running: lets the user save, locks within 15 minutes.
- [ ] Contact screen shows "Contact Axiom IT Solution", the message, info@axiom-it.co.za, the installation ID, Try
      again and change key; no way past it.
- [ ] Notice banner shown for `notice`.
- [ ] Uses `lic.modules` for module switches (if the app has modules).
- [ ] Tested: online, offline within grace, offline past grace, revoked, blocked, seat limit, unknown key, clock wound
      back, development key in a release build.
- [ ] Windows releases are code-signed.

---

## 12. Privacy (POPIA)

| Data | Why | Kept |
|---|---|---|
| Licence key (hash only) | To recognise the licence | Life of the licence |
| `instanceId` (random UUID) | Seats, support ("which till?") | Deleted 400 days after its last check (`LICENSING_INSTANCE_RETENTION_DAYS`) |
| `appVersion`, `platform` | Support, knowing which versions are still in use | Same as the installation |
| Last check time, check count, last answer | Seats, support, audit | Same as the installation |
| Audit events | Accountability for licence decisions | Indefinitely (business records) |

Not collected: hardware serials, MAC addresses, machine or user names, emails, locations, usage data. IP addresses
are used in memory for rate limiting only and are not stored by the back office. The customer's company name is
returned in the token so the app can show "Licensed to …". The customer agreement or terms should state that Axiom
apps check their licence online and what is sent. Questions go to the Information Officer (see the privacy notice).

---

## 13. Versioning of this spec

* Additive changes (new optional request fields, new claims, new statuses that are not runnable) stay in version 1;
  clients ignore unknown claims and treat unknown statuses with `run: false` as refusals.
* Breaking changes get a new path (`/api/licensing/v2`) and a new `ver`; the v1 endpoint keeps working for at least
  12 months after v2 is released.

## 14. Older endpoint

`POST /api/v1/licences/validate` (API key with `licences:validate`, unsigned answer) predates this spec and stays for
server-side integrations already using it. New apps MUST use `/api/licensing/v1/check`: it needs no shared secret
in the app and its answers can be verified offline.
