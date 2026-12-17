# Email

The framework sends a few emails of its own and gives apps one way to send theirs.

| Email | When | Contains |
|---|---|---|
| Welcome | An administrator adds a person | Who added them, their role, a sign-in link |
| Password reset | An administrator sets a temporary password | Who did it and when, a sign-in link |
| Password changed | A person changes their own password | When, a sign-in link |
| Test | An administrator presses **Send a test email** on `/admin/email` | A short confirmation |

**No email ever contains a password or any other secret.** Temporary passwords are passed on separately by the
administrator.

Every email has a plain-text and a branded HTML version: the email emblem (`/img/email/axiom-emblem-v1.jpg`, loaded from
`BASE_URL`), Axiom colours, the email font stack and the legal line (registered name and number) from
`src/content/app.js`.

## Turning it on

Set these on the Railway service, then redeploy:

| Variable | Notes |
|---|---|
| `SMTP_HOST` | The mail server, e.g. `smtp.example.com`. Empty means email is off. |
| `SMTP_PORT` | 587 by default (STARTTLS). 465 means TLS from the start. |
| `SMTP_USER`, `SMTP_PASSWORD` | Both, or neither for a relay that needs no sign-in. The password only ever goes in Railway's variables. |
| `MAIL_FROM` | Required, e.g. `Gate Access <no-reply@customer.co.za>`. The domain's SPF and DKIM records must allow the mail server, or mail lands in spam. |
| `MAIL_REPLY_TO` | Optional: where replies go. |
| `SMTP_SECURE`, `SMTP_REQUIRE_TLS` | Rarely needed. In production, email always travels encrypted and certificates are always checked. |

`BASE_URL` must be set in production when email is on: emails link to the app and show its emblem.

Then open `/admin/email`: **Check now** connects and signs in without sending, and **Send a test email** sends one to
you.

**Railway: SMTP needs the Pro plan.** Railway blocks outbound SMTP on its Free, Trial and Hobby plans and recommends
email services with HTTPS APIs on every plan
([Railway: outbound networking](https://docs.railway.com/reference/outbound-networking)). On a lower plan, email stays
queued and **Check now** fails to connect. The framework speaks SMTP only, which most providers (Resend, Postmark,
SendGrid, Mailgun, Microsoft 365, Google Workspace) offer; an HTTPS API sender would be a new transport in
`src/services/mail.js`.

With email off, the app runs normally: in development each email is written to the log instead, and in production it
is skipped with a warning. Nothing is queued.

## How it works

1. A route calls `mail.queue(message, client)`. The message is written to the `email_outbox` table **inside the same
   transaction** as the change it reports, so an email exists only if the change was saved, and a failed email write
   rolls the change back.
2. The app sends due messages every 30 seconds, and about a second after something is queued. Several app instances
   can share the work: each claims messages with `FOR UPDATE SKIP LOCKED` and a 10-minute lease.
3. A failed send is retried after 1, 5, 15, 60 and 240 minutes. After 6 attempts the message is marked **Gave up**,
   logged as an error and recorded in the audit log (`email.failed`).
4. Once sent or given up, a message's body is cleared. Rows are deleted 30 days later. The admin page shows the address,
   subject and status, never the body.

Delivery is **at least once**: if the app stops in the moment between the mail server accepting a message and the
row being marked sent, that message goes again after the lease ends. Don't put anything in an email that would be
harmful to receive twice.

## Adding an email to an app

1. Add a builder to `src/content/emails.js` returning `{ kind, to, subject, heading, paragraphs, action }`. `kind` is
   lower case with dots, e.g. `visit.approved`. `action` is an optional `{ label, url }` button; build the URL from
   `config.baseUrl`.
2. In the route, inside the transaction that makes the change:
   `await mail.queue(emails.visitApproved({ … }), client);`
3. Test it: `setup({ env: { SMTP_HOST: …, MAIL_FROM: … }, mailTransport })` with a stand-in transport, as in
   `test/mail.test.js`.

Follow the voice rules in `src/content/brand.js`: plain South African English, no prices for services, no VAT wording.
