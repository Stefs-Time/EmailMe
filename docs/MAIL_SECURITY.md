# Security & POPIA

Axiom Mail is a hosted service from Axiom IT Solution. This page describes how your organisation's Axiom Mail protects
your data and helps you meet POPIA. Sign-in, sessions, CSRF protection, the audit log and licensing come from the
Axiom framework the app is built on; their details are in the framework's [security page](SECURITY.md). This page
covers the email product itself and summarises the rest.

## Controls implemented

| Area | Control |
|---|---|
| Isolation | **Dedicated instance and database per customer.** No database, application process, secret, backup or web address is shared with other customers |
| Hosting | Run, monitored and updated by Axiom IT Solution; security updates applied regularly; daily database backups, with an off-site copy and restricted access |
| Transport | HTTPS only; HSTS; `upgrade-insecure-requests`. The connection to your mail server uses TLS or STARTTLS before authentication (an unencrypted connection is refused in production), with TLS 1.2 minimum |
| First administrator | There is no open set-up screen: the first administrator's account is created by Axiom IT Solution from the command line when your service is set up, so nobody who finds the address first can claim it |
| Authentication | **Argon2id** password hashes; at least 12 characters (length matters, no composition rules); the same response and timing for unknown email addresses. People added by an administrator get a temporary password and must choose their own at first sign-in. Details: [framework security](SECURITY.md) |
| Sign-in limits | Each network address gets 10 sign-in or password-change attempts per 15 minutes. Separately, each email address is locked for 15 minutes after more than 5 attempts within 15 minutes (both numbers are set per deployment by Axiom IT Solution); a password reset by an administrator lifts the lock, and the lock is audited |
| Sessions | Server-side, in PostgreSQL; the `axiom.sid` cookie is `HttpOnly`, `SameSite=Lax`, and `Secure` in production; a new session id at sign-in; 8 hours rolling by default; ended when the password changes or is reset, or the user is deactivated |
| CSRF | Per-session token, required on every form and, as `X-CSRF-Token`, on every change through the API; compared in constant time. Pages for recipients (unsubscribe, confirm, preferences, sign-up forms) need no session and act only on the unguessable token in their address |
| Authorisation | Role and permission checked on the server for every request; roles viewer / staff / administrator / Axiom support; nobody changes their own role; the last administrator cannot be removed; customer administrators cannot create or change Axiom support accounts |
| API | The screens talk to `/api/v1` on the same address, with the signed-in session cookie. It is not a public integration API: there are no API keys, and it is rate-limited per network address |
| Input | zod validation of bodies, queries and parameters; size limits (API JSON 1 MB, CSV imports 25 MB / 100 000 rows by default) |
| Image uploads | Type allow-list; 15 MB upload limit, 50-megapixel decode limit (decompression bombs); re-encoded by sharp (no original bytes kept); EXIF/GPS metadata stripped; served with `nosniff` and `default-src 'none'` CSP. sharp ≥ 0.35.5 (fixes CVEs in its bundled libvips/libheif/librsvg) |
| Segments | Rules validated against a fixed field/operator catalogue; compiled SQL contains only bound parameters (an injection attempt is matched as plain text) |
| Inbox (replies) | Incoming HTML sanitised when stored and shown only in a sandboxed frame (no scripts, no same-origin access); remote images removed until the reader asks for them (tracking pixels); attachments ≤ 10 MB stored and only ever downloaded (`application/octet-stream`, `Content-Disposition: attachment`); answering needs the staff or administrator role; attachments on answers: at most 10 files, 10 MB each and 20 MB together, programs and scripts refused by extension, file names stripped of control characters; replies, notes, assignments, attachment downloads and unsubscribes (manual and automatic) are audited; automatic unsubscribe only acts when the sender is the contact's own address and the request is short and not negated; closed conversations can be deleted automatically after a retention period; conversations are included in POPIA data exports and deleted on erasure |
| Sign-up forms | Honeypot, HMAC-signed render time (submissions under 2.5 s or without a token discarded), 20 POSTs per 10 min per IP; identical response for new, existing and suppressed addresses (no enumeration); suppressed addresses never re-subscribed; consent evidence recorded; only form pages may be framed (`frame-ancestors *`), with a nonce-based CSP |
| SQL | Parameterised queries only; sort columns whitelisted; `LIKE` wildcards escaped |
| Email content | Campaign content validated and rendered on the server, and sanitised (sanitize-html allowlist: no scripts, event handlers or `javascript:` URLs); personalisation values HTML-escaped; tags are lookups only, with no expression language (no template injection) |
| Previews | Rendered email previews and "view in browser" pages are served with a sandbox CSP (no scripts, no same-origin) |
| Links | Click tracking redirects only to URLs stored for that campaign (no open redirect). Recipient tokens are random UUIDs |
| Webhook | Secret token in the URL or the `X-Webhook-Token` header, constant-time comparison; can be rotated in Email settings → Bounces |
| Output | Auto-escaping HTML in the screens and in the server-rendered pages; strict CSP (`script-src 'self'`, no inline script or style, no CDNs); `frame-ancestors 'none'` everywhere except sign-up forms; every page marked `noindex` |
| Exports | CSV formula-injection protection; `Cache-Control: no-store`; every export audited; viewers cannot export |
| Secrets | Your mail server, bounce-mailbox and replies-mailbox passwords are encrypted at rest with **AES-256-GCM**, write-only (never returned by the API or shown again) and never logged; changing a server name clears its saved password. The encryption key is generated for each installation and kept in its own database; the session secret is set separately for each customer's service |
| Mail server addresses | Servers entered in Email settings (SMTP and IMAP) must be public: private, internal, loopback and link-local addresses are refused, and the checked address is the one connected to (protection against server-side request forgery). TLS 1.2 minimum |
| Errors | People see a plain message and a reference; details stay in the service's logs, which exclude passwords, cookies and tokens |
| Network | Only HTTPS is public; the database is reachable only from your Axiom Mail instance |
| Support access | Axiom IT Solution's staff use an ordinary account with the role *Axiom support*, shown under Admin → Users. It is used only to restore access or at your request; every action appears in your audit log |
| Audit | One append-only log (database triggers refuse changes and deletions), under Admin → Audit log, downloadable as CSV: sign-ins, failures and locks, user changes, settings changes, contact/list changes, imports, exports, campaign sends/pauses/cancels, A/B winners (chosen or automatic), automation starts/pauses/changes, Inbox unsubscribes (manual and automatic), retention deletions, suppressions, reactivations, erasures |
| Licensing | The app confirms its licence with Axiom IT Solution over HTTPS; the answers are signed and verified against keys built into the app. When a licence is blocked, people cannot work in the app and campaign sending pauses, but recipient links (unsubscribe, preferences, view in browser, tracking, sign-up forms, images) keep working, bounces and replies are still collected, and the contact, suppression, consent, status-history and bounce exports and the audit log export stay available. See [LICENSING.md](LICENSING.md) |
| Dependencies | Lockfile checked (public registry, integrity hashes); `npm audit` runs in CI. The email editor is a small in-house component, not a third-party rich-text editor |

## Your responsibilities

- Give each person their own account. Restrict the **administrator** role and give most people **staff** or **viewer**.
- Remove access when people leave (Admin → Users → **Deactivate**).
- Keep at least two administrators, and never share an account or a password.
- Use **dedicated** bounce and replies mailboxes with app-specific passwords, not a person's mailbox.
- Rotate the webhook token if it may have leaked (Email settings → Bounces).
- Keep your mail server credentials private. If they may have leaked, change the password at your provider and in Email settings → Sending.
- Treat exports as personal information: store them securely and delete them when no longer needed.

## POPIA support

| Requirement | How Axiom Mail supports it |
|---|---|
| Store consent date and source | Consent record per contact (method, purpose, date, source, evidence, recorded by) |
| How and why permission was obtained | `method`, `purpose` and `evidence` fields; required on manual add and import |
| Double opt-in | Double opt-in lists with a confirmation email; a GET never confirms (link scanners), the person clicks *Confirm* |
| Unsubscribe in every email | Every email's footer has the unsubscribe link (one is added if it would ever be missing) and RFC 8058 one-click headers. This includes A/B test variants and automation emails |
| Unsubscribe requests sent by email | Clear requests from the contact's own address are processed automatically (switchable in Email settings → Replies); the rest wait in the Inbox for a person. Automation emails stop for anyone who unsubscribes or is suppressed |
| Retention | Email settings → Replies → *Keep closed conversations for* deletes closed, inactive conversations after the chosen number of months |
| Identify the sender | Organisation name and postal address in every footer; sending is blocked until they are set |
| Suppression record | Permanent `portal.suppressions` register, checked at campaign start and again before every send |
| No re-import of suppressed contacts | Import preview and commit exclude suppressed addresses |
| Export consent and unsubscribe history | Insights → Exports → *Consent & unsubscribe history* |
| Restrict access | Roles; viewers cannot export personal data; audit log |
| Access requests | Contact → *Data export* (JSON of everything held, including emails sent and events) |
| Remove / anonymise | Erase: deletes the contact and personal rows, keeps only a SHA-256 hash on the suppression list |
| Possession ≠ consent | Imports reject rows with no consent basis; UI wording reinforces this |

Axiom Mail supports compliance but does not by itself make an organisation compliant. Your information officer should
review:
- marketing practices;
- the use of the existing-customer exception (s69(3));
- retention periods (set the Inbox retention period in Email settings → Replies to match);
- the privacy notice.

Open and click tracking processes personal information about behaviour. Mention it in the privacy notice, or switch it
off in Email settings → Sending.
