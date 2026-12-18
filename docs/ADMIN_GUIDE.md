# Axiom Mail administrator guide

This guide is for the administrators of your organisation's Axiom Mail. It covers settings, users, the licence, DNS,
bounces and monitoring. For day-to-day use (contacts, campaigns, reports), see the [user guide](USER_GUIDE.md). If you're new, start
with [Getting started](GETTING_STARTED.md).

## 1. Your service

Axiom Mail is a **hosted service**. Your organisation has its own private Axiom Mail, with its own database and web
address, that no other customer shares. Axiom IT Solution runs the service; **you manage the whole application from
its screens**. Emails go out through **your own mail server** (SMTP), so your sending reputation and provider
agreements stay yours.

| Managed by Axiom IT Solution (hosting) | Managed by you (in the app) |
|---|---|
| Hosting, security updates and new versions | **Your mail server** (Email settings → Sending), sender, sending speed |
| Your database and daily backups | Users and roles (Admin → Users) |
| Monitoring and uptime | Replies and bounce mailboxes, webhook |
| Your web address (e.g. `https://mail.yourcompany.co.za`) | Email design (logo, colours, footer), sign-up forms, images, Google Analytics tags |
| Your licence | Compliance options, contacts, lists, campaigns and the Inbox |

Where things are, in the **Admin** menu:

| Menu entry | What it is for |
|---|---|
| System health | Whether everything works: mail server, mailboxes, DNS, queue, backups (§7) |
| Email settings | Everything in §3: organisation, email design, sending, replies, bounces, compliance |
| Users | Who can sign in and in which role (§4) |
| Audit log | Every sign-in and change, with who and when; can be downloaded as CSV |
| Licence | The state of your Axiom Mail licence (§6) |
| Administration | One page that links to Users, Licence, Audit log, the check of the app's own notice emails, and the product overview (also under Help → About Axiom Mail) |

Contact Axiom support to:
- change your web address;
- restore access if every administrator is locked out;
- ask about your licence;
- request a restore from backup, or a full data export.

## 2. What you need

| Item | Details |
|---|---|
| Replies mailbox | A **dedicated** mailbox with IMAP, e.g. `replies@yourcompany.co.za`, so replies to campaigns arrive in the Inbox |
| Mail server (SMTP) | A sending service or relay that permits marketing email: host, port (587 or 465), username, password. You enter it in Email settings → Sending |
| Sending domain | A domain you control, to set SPF, DKIM and DMARC (§5) |
| Bounce mailbox | A **dedicated** mailbox with IMAP over TLS (port 993), e.g. `bounces@yourcompany.co.za`, **or** your provider's bounce webhooks |
| Users | Who needs access, and in which role (viewer / staff / administrator) |

> Use a dedicated bounce mailbox. Axiom Mail moves every processed message to an `Axiom-Mail-Processed` folder (or
> deletes it, if you choose that), so it must not be anyone's normal inbox.

## 3. Configure (Admin → Email settings, administrators only)

The screen has six tabs: General, Email design, Sending, Replies, Bounces, and Compliance & backups. Each tab is saved
with **Save settings**.

### General
- **Organisation name:** shown in the app, on public pages and in email footers.
- **Postal address** (required): included in every email footer to identify the sender.
- **Public web address:** the `https://` address of your Axiom Mail. All unsubscribe, tracking and view-online links
  use it. Axiom IT Solution normally sets it for your service, and the field is then locked; contact Axiom support to
  change it.

### Email design
Every email uses one layout: header (your logo, or your organisation name), the campaign's content in a white card, and
a footer with your organisation name and postal address, an optional footer line, and the Unsubscribe, Manage
preferences and View in browser links. There are no per-campaign templates.
- **Logo**, its width and position; **brand colour** (buttons and links), **heading colour**, **background** and
  **font**; the **footer line**; whether to show *Manage preferences*.
- Content blocks follow these colours unless someone picks a colour for a block.
- The preview updates as you type; changes apply when you press **Save settings**.
- Campaigns already sent keep the design they were sent with, including on their *View in browser* page.

### Sending
- **Your mail server (SMTP):** server name, port, security (automatic: TLS on port 465, STARTTLS otherwise), username
  and password.
  - **Check connection** connects and signs in with the details on screen, before you save them.
  - **Save settings** switches sending to that server straight away, including for campaigns in progress.
  - The password is stored encrypted and never shown again; changing the server name clears it, so it is never sent
    to a different server.
  - Only public server names are accepted (not internal or private network addresses).
  - If Axiom IT Solution set up a default server for you, it is used until you save your own; clear the server name
    to go back to it.
- **From name / From address:** use an address on your authenticated sending domain. New campaigns use it unless
  someone sets a different sender in the campaign.
- **Reply-to:** optional; where replies go.
- **Emails per second / Maximum per hour:** stay within your provider's limits. On a new domain start at 2–5 per second
  and increase gradually over a few weeks (warm-up).
- **Tracking defaults:** opens and clicks; each campaign can switch them off.
- **Send test email** sends one real email through the saved mail server.
- **Google Analytics (UTM) tags:** on by default.
  - **Values:** `utm_source` (default `axiom-mail`), `utm_medium` (default `email`); `utm_campaign` is the campaign's
    name, or the name set on the campaign.
  - **Only for these websites:** limits tagging to your own domains. Leave it empty to tag every web link.
  - **Frozen at send:** tags are fixed when a campaign starts sending, so changing these settings never breaks the
    tracked links of a campaign in progress.

### Replies
- **Reply-To address:** where replies to campaigns go. Set it to the address of the replies mailbox. Empty means replies
  go to the From address, outside Axiom Mail.
- **Replies mailbox:** IMAP host, port 993 with TLS, username, password (stored encrypted), folder, check interval and
  what to do after collecting. **Test connection** reports the exact IMAP error; **Check now** collects immediately.
- Every email in that folder is collected: replies become Inbox conversations (linked to the contact and the campaign by
  the email's reply headers, or by the sender's address), out-of-office messages are filed as auto-replies, and delivery
  reports are recorded as bounces. Use a mailbox dedicated to campaign replies, not someone's personal inbox.
- Emails from people that reach the **bounce** mailbox are also put in the Inbox instead of being discarded.
- Attachments up to 10 MB each are kept for download; larger ones are listed by name only.
- **Answers with attachments:** staff can attach up to 10 files (10 MB each, 20 MB together) to an answer. Programs
  and scripts (.exe, .bat, .js, .vbs and similar) are refused, because mail servers block them. Attachments are sent
  through your mail server and kept with the conversation.
- **Handle unsubscribe requests automatically** (on by default): when a reply clearly asks to be removed ("unsubscribe",
  "opt out", "remove me", "stop sending"; English wording only) and comes from the contact's own address, Axiom Mail
  unsubscribes the contact straight away, using the unsubscribe scope under Compliance & backups, closes the conversation and
  adds a note saying so. It does not act when:
  - the request is negated ("I don't want to unsubscribe");
  - the email is long and the request is buried in it (more than about 600 characters of new text and no request in
    the subject);
  - the reply comes from a different address than the contact's (for example a forwarded email);
  - no contact matches the sender.

  Those stay under *Unsubscribe requests* for a person to check. Every automatic unsubscribe is in the audit log
  (`inbox.auto_unsubscribed`). Switch it off if you want a person to confirm each one.
- **Keep closed conversations for:** months (0 = keep them until deleted). Once an hour, conversations that are closed
  and have had no activity for longer than that are deleted with their messages, notes and attachments. Open
  conversations are never deleted. Each run is recorded in the audit log (`inbox.retention_purged`, with the number
  deleted). Unsubscribes, suppressions and the contact remain; only the conversation goes. POPIA expects you to keep
  personal information no longer than needed: 12–24 months suits most organisations.

### Sign-up forms on your website
*Sign-up forms* gives each form a link and an embed code: an iframe pointing to `https://<your address>/f/<id>?embed=1`.
- **Embedding:** form pages may be embedded on any website. Every other Axiom Mail page refuses to be framed.
- **Spam protection:**
  - a hidden spam-trap field;
  - a signed token that rejects submissions made under 2.5 seconds after the page loaded, or without a token;
  - a limit of 20 sign-ups per 10 minutes per network.
- **Rejected submissions** are counted on the form ("blocked as spam") and store no personal data.
- **Unsubscribed or bounced addresses** are never re-subscribed through a form. Reactivation stays an administrator
  action with recorded consent.

### Image storage
Images uploaded to **Images** are compressed (usually 50–300 KB each) and stored in your database, so they're included
in every backup. They're served publicly at `/img/<random id>.jpg`, because inboxes must be able to load them. Don't
upload anything confidential.

### Bounces
- **Bounce address (Return-Path):** the dedicated bounce mailbox address. Delivery failures that occur after sending
  are returned there.
- **Soft-bounce limit:** after this many soft bounces (default 3) the contact is suppressed with reason *soft limit*.
- **Bounce mailbox:** IMAP host, port 993 with TLS, username, password (stored encrypted), folder, check interval and
  what to do after processing. **Test connection** reports the exact IMAP error. **Check now** polls immediately.
- **Provider webhook:** copy the URL into your provider's bounce/complaint notifications. Expected JSON (one object or an array):
  ```json
  {"email":"x@example.com","type":"hard|soft|complaint","reason":"550 5.1.1 user unknown","message_id":"<X-Axiom-Mail-ID>","id":"provider-event-id"}
  ```
  `message_id` is the value of the `X-Axiom-Mail-ID` header that every campaign email carries; `id` de-duplicates
  retries. Map your provider's event fields to this shape (most providers allow a transform, or a small relay
  function). Press **New token** if the address may have leaked, and update it at your provider.

### Compliance & backups
- **Unsubscribe scope:** *all marketing* (global, the POPIA-safe default) or *only the lists of that campaign*. Choose
  the second only if you deliberately run preference-based lists and have documented that.
- **Alert when no successful backup in (hours):** Axiom IT Solution runs the daily backup; this only controls when a
  missing backup is flagged on System health and the dashboard (26 is a good value, 0 switches the alert off).

Then open **System health**. Everything marked critical must be green before the first campaign:
- mail server reachable;
- sender set;
- HTTPS public URL;
- postal address;
- bounce mailbox;
- SPF;
- DMARC.

## 4. Users and roles

**Admin → Users → Add a person.** Enter the name, email address, role and a temporary password (at least 12
characters), and give the password to the person privately. They must choose their own password the first time they
sign in. Give each person the least role they need:

| Role | Can |
|---|---|
| Viewer | Read dashboards, contacts, lists, campaigns, reports and the Inbox. No exports, no changes |
| Staff | Everything a viewer can, plus: contacts, lists, segments, sign-up forms, imports, exports, campaigns (write, test, send, choose the A/B winner), automations (build, start, pause), Inbox answers (with attachments), images, suppress, review queue, System health |
| Administrator | Everything staff can, plus: Email settings, users, reactivation, erasure, list deletion, audit log, the licence page |
| Axiom support | Axiom IT Solution's own account (see below) |

- On the Users page you can change a person's role, **Deactivate** or **Reactivate** them, and **Reset password**
  (you set a new temporary password and they choose their own at the next sign-in). A deactivated person is signed
  out at once. You cannot change your own role, and the last administrator cannot be removed.
- After too many wrong passwords in a short time an email address is locked for a while (by default more than 5 tries
  within 15 minutes lock it for 15 minutes). The lock ends by itself, and a password reset by an administrator lifts
  it straight away.
- Everyone changes their own password from the menu under their name (**Change password**).
- Keep **at least two administrators**, so one can always help the other.
- An account with the role **Axiom support** belongs to Axiom IT Solution. It is used to restore access or for support
  work you have asked for, and every action it takes appears in your **Audit log**. Only Axiom support can create or
  change such an account.
- **Admin → Audit log** shows sign-ins, user changes, settings changes, exports, campaign sends and the other
  recorded actions, and can be downloaded as CSV.

## 5. DNS and deliverability

| Record | Example | Notes |
|---|---|---|
| SPF | `v=spf1 include:<your-smtp-provider> -all` | One SPF record per domain; checked on System health |
| DKIM | `selector._domainkey` TXT/CNAME from your provider | Axiom Mail does not sign. Your SMTP provider must sign with **your** domain |
| DMARC | `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:dmarc@yourcompany.co.za` | Required by Gmail/Yahoo for bulk senders. Move to `quarantine`/`reject` once reports are clean |
| MX | Normal mail routing for the bounce address's domain | Checked on System health |
| PTR | Sending IP → hostname | Set by whoever owns the sending IP (your provider) |

Good practice:
- Keep complaints under 0.1% and bounces under 2%.
- Never import bought or scraped lists.
- Remove long-term non-engagers periodically.

SMTP acceptance is not mailbox verification. The delivery outcome is the source of truth for whether an address is
valid, and Axiom Mail records exactly that.

## 6. Licence, backups, updates and availability

- **Licence:** **Admin → Licence** shows the state of your licence, who it is issued to, when it expires and when it
  was last confirmed with Axiom IT Solution. **Check the licence now** asks straight away. The app keeps working
  through short interruptions of that check. If a licence is withdrawn or lapses:
  - people who are signed in get a few minutes' notice to finish and save, then every screen shows the licence
    screen until the licence is restored (its **Try again** button unlocks the app at once);
  - campaigns, schedules and automations stop sending until then; nothing is lost, and bounces and replies are still
    collected;
  - links in emails that were already sent keep working: unsubscribe, preferences, view in browser, tracking, sign-up
    forms and hosted images;
  - an administrator can still sign in, open the licence page, and download the audit log;
  - your records stay available as CSV downloads, so you can always take your data with you. The Exports screen
    itself is behind the licence screen, so sign in and open the address directly:
    `https://<your address>/api/v1/exports/contacts.csv`, and the same with `suppressions.csv`, `consent.csv`,
    `events.csv` (status history) and `bounces.csv`.

  Contact Axiom support about anything on the licence page.
- **Backups:** your database is backed up daily by Axiom IT Solution. A backup includes contacts, campaigns,
  suppressions, settings, images and the history needed to keep existing unsubscribe links working. System health shows
  the last backup. To request a restore, contact Axiom support.
- **Updates:** Axiom IT Solution installs security updates and new versions for you. Updates are safe while a campaign is
  sending:
  - the email in progress is finished;
  - sending continues where it stopped;
  - an email whose outcome can't be confirmed is marked *unknown* instead of being sent twice.
- **Your data:** at any time you can export contacts, the suppression list, consent and unsubscribe history, status
  history and bounces (Insights → Exports), and per-contact data (POPIA access requests). A full export is available
  from Axiom support, for example at the end of your contract.

## 7. Monitoring

Dashboard and System health alerts:

| Alert | Trigger | What to do |
|---|---|---|
| Emails cannot be sent (critical) | Mail server connection or sign-in failed during sending, or no mail server set up; campaigns auto-paused | Email settings → Sending → Your mail server: correct the details, **Check connection**, save. Then **Resume** the campaign |
| Bounce mailbox error (critical) | IMAP connection, login or folder error, or incomplete settings | Email settings → Bounces → **Test connection** |
| Bounce processing off (warning) | No bounce mailbox enabled | Set up a bounce mailbox (§3) |
| Replies mailbox error (critical) / not collected (warning) | The replies mailbox can't be read, or isn't set up | Email settings → Replies → **Test connection** |
| Public URL missing (critical) | No public address, so emails cannot contain working unsubscribe links | Email settings → General → Public web address, or contact Axiom support |
| Backup failed / stale | The last backup failed, or none completed within the hours set under Compliance & backups | Contact Axiom support if it does not clear within a day |

System health also shows:
- worker heartbeat;
- queue size;
- last mailbox check;
- mail server status (re-checked every 5 minutes, or on demand);
- DNS checks.

## 8. Common tasks

| Task | How |
|---|---|
| Add a colleague | Admin → Users → *Add a person* |
| Reset a user's password, or lift a sign-in lock | Admin → Users → **Reset password** |
| Remove someone's access | Admin → Users → **Deactivate** |
| Every administrator locked out | Contact Axiom support |
| Resume a paused campaign | Fix the cause (System health), then campaign → **Resume** |
| Reactivate a suppressed contact | Contacts → Suppression list → find the address → *Lift…* (admin; needs a reason and the new permission basis). The contact page links there |
| POPIA access / erasure | Contact → *Data export* / *Erase* |
| See who did what | Admin → Audit log |
| Check your licence | Admin → Licence |
| Handle unsubscribe requests sent by email | Clear requests are processed automatically (Email settings → Replies). The rest: Inbox → *Unsubscribe requests* → **Unsubscribe** (recorded on the contact) |
| Change how long conversations are kept | Email settings → Replies → *Keep closed conversations for* |
| Stop an email series | Automations → open it → **Pause** (nothing more is queued; already queued emails still go) |
| Decide an A/B test early | Campaign → *A/B test* → **Choose A now** / **Choose B now** |
| Rotate the webhook token | Email settings → Bounces → *New token*; update the URL at your provider |
| Change your mail server or its password | Email settings → Sending → Your mail server |
| Change your web address | Contact Axiom support |

## 9. Troubleshooting

| Symptom | Check |
|---|---|
| Mail server check: timeout or authentication failed | Email settings → Sending → Your mail server: check the server name, port and security, and the username and password (some providers need an SMTP-specific password). Your provider must accept connections from Axiom Mail |
| No bounces recorded | Bounce address set? Bounce mailbox green? Some providers rewrite the Return-Path, so use their webhook |
| Many contacts in the review queue at one domain | Your domain or IP is being blocked there: check SPF/DKIM/DMARC, complaint rate and the provider's postmaster tools before releasing them |
| Contacts imported but not on a list | Row report: suppressed, previously unsubscribed, or no consent basis |
| An unsubscribe request was not processed automatically | Email settings → Replies → automatic handling on? Long emails, negated wording, a different sender address or an unknown sender are left for a person on purpose |
| An automation sends nothing | Is it active? Only people who join the list (or confirm) after it was started are enrolled; earlier members are not. The first email waits its delay after joining |
| A/B campaign shows "waiting for the winner" | The rest of the audience is held until the test time is up. Choose a winner on the campaign page to send now |
| Opens look unrealistically high | Apple Mail Privacy Protection and security scanners pre-load images. Rely on clicks |
| Someone cannot sign in | Wrong password too often: wait, or reset their password (Admin → Users). A deactivated account cannot sign in until it is reactivated |
| Every screen shows the licence screen | Admin → Licence shows why; press **Try again** on the licence screen, then contact Axiom support |
| Anything else | Contact Axiom support, with the time it happened and what you saw. An error message shows a reference; include it |
