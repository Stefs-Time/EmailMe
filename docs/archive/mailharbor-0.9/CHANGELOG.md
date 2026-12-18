# Changelog

All notable changes to MailHarbor. Versions follow [semantic versioning](https://semver.org/); before 1.0, minor
versions may change behaviour.

## Unreleased

### Added
- **A/B tests of the subject line:** send two subjects to a test group (10–50 % of the audience), then send the one
  with more opens or clicks to everyone else after 1 hour to 3 days, or choose the winner yourself. *Everyone* (100 %)
  splits the whole audience without a winner send. The campaign page, the PDF report and the campaign export show both
  subjects, each one's results and the winner.
- **Automations (email series):** a series of up to 20 emails sent to everyone who joins a list, each after a wait you
  set (for example welcome now, tips after 2 days, an offer after a week). Start, pause and edit; each email has its
  own report. Automation emails are kept out of campaign lists and totals. New *Automations* screen.
- **Attachments in Inbox answers:** up to 10 files, 10 MB each and 20 MB together; programs and scripts are refused.
- **Automatic handling of emailed unsubscribe requests** (Settings → Replies, on by default): a clear, short request
  from the contact's own address unsubscribes them straight away, closes the conversation and leaves a note marked
  *Processed automatically*. Unclear requests stay in *Unsubscribe requests* for a person.
- **Retention period for conversations** (Settings → Replies): closed conversations without activity for the chosen
  number of months are deleted automatically, hourly, and each run is recorded in the audit log. Off (keep) by default.
- **Detailed campaign reports:** a plain-language summary with bounce and complaint checks; a sent → delivered →
  opened → clicked chart; comparison with the previous 10 campaigns; opens and clicks over time; how soon people
  responded; results by email provider; each link's share of clickers; delivered and click-to-open rates; print or
  save as PDF.
- **Campaign performance** (Insights): every campaign in a period side by side, with totals, weighted averages, rate
  and volume charts, and a sortable table. Small sends (under 50 emails) are left out by default.
- Report details can filter recipients by email domain and show *Delivered* recipients.
- **Downloadable PDF report per campaign** (*Download PDF report* on the campaign page): numbers, summary,
  deliverability checks, funnel, comparison with previous campaigns, opens and clicks over time, links, email
  providers and delivery problems, on A4 with the organisation name on every page. Viewers can download it too; it
  contains totals only, no recipient addresses.

### Fixed
- After an update, an open browser could mix old and new app files and show *"does not provide an export named …"*.
  App files are now revalidated on every load, and if it still happens the page offers a **Reload** button instead
  of an error.
- **Review queue:** *Valid – release* and *Suppress* did nothing and the contact link was broken (the screen read a
  field the API no longer returns).
- **Test emails and sending without a mail server:** a test was reported as "sent" but could never leave, and a
  campaign could be started only to pause. Both now say *Set up your mail server* first.
- **Closed sign-up forms:** embedded copies on websites (and the editor preview) showed a browser "refused to connect"
  box instead of *"This sign-up form is closed"*. The editor now also says the form is closed.
- **Phones:** several screens scrolled sideways (Lists, Segments, Sign-up forms, Import history, Suppression list,
  Users); wide tables now scroll inside their card and keep readable columns.
- **Accessibility:** the account menu button had no name on phones; the menu button reports whether the menu is
  open; *Suppress* buttons met the contrast minimum.

- **Personalised subjects** show as readable placeholders in campaign lists, reports, the dashboard and the PDF
  (*"[First name], this month's specials"* instead of `{{ first_name | "Hi" }}`).
- **Permission requests are sent only once per person** (POPIA s69): a campaign with the *Give permission* link leaves
  out everyone an earlier permission request reached, and the editor shows how many.
- **Images embedded in Inbox replies** are shown in place (for replies collected from now on), and listed as
  "shown in the email".
- **Unfinished imports** can be cancelled from Import history; after 30 days, when their uploaded rows are deleted,
  they show as cancelled instead of offering *Continue*.
- The dashboard's configuration warnings update as soon as Settings are saved or setup completes, instead of up to a
  minute later.
- **Audience & deliverability** shows "No contacts yet" / "No bounces" instead of empty charts; months read "Jan 26".
- Erased contacts show as *[erased]* everywhere, without a link to a contact page that no longer exists.
- An invalid id in an API address returns "Not a valid id".

### Changed
- The audit log shows the user's email, or the campaign, list or contact name (with a link), instead of a bare id.

### Removed
- `GET /api/campaigns/:id/estimate`: unused; the editor reads the recipient count from the campaign.

### Upgrade notes (operators)
- Migration `010_ab_tests_automations` runs automatically on start. It only adds columns, tables and an index; take a
  backup first as usual. New dependency: `multer` (file uploads for Inbox answers).
- Automatic unsubscribe handling is **on** after the upgrade. Tell customers, and switch it off in Settings → Replies
  for any customer that wants to confirm each request by hand.
- Conversation retention is off (0 = keep) until a customer sets it.

## 0.9.0: soft release for testing (23 Nov 2026)

First version released to test customers. It replaces the internal development builds.

### Added
- **Customer-managed mail server:** the customer sets their SMTP server, port, security, username and password in
  Settings → Sending (password encrypted, write-only), checks the connection before saving, and switches sending
  instantly. The `SMTP_*` variables become an optional default. Mail servers typed in Settings (SMTP and IMAP) must be
  public addresses (SSRF protection).
- **Inbox:** replies to campaigns are collected from a replies mailbox (Settings → Replies), linked to the contact and
  the campaign, and read, answered, noted, assigned and closed inside MailHarbor. Out-of-office replies are filed
  separately; "please remove me" replies are flagged and turned into a recorded unsubscribe in one click.
- **Email design** (Settings → Email design): logo, brand and heading colours, background, font and footer line for
  every email, with a live preview.
- **Clickable reports:** every number on campaign reports, the dashboard, Mail usage and Audience & bounces opens the
  recipients, emails, bounces or contacts behind it, with search, paging and CSV download.
- **Introduction & permission request** sample and the *Give permission* page, recording consent evidence.
- Image library, sign-up forms, saved segments, Google Analytics (UTM) tags.
- Version shown on System health and in the user menu.

### Changed
- **Templates removed.** Campaigns contain only their content; the header and footer come from the email design.
  Campaigns already sent keep exactly what was sent.
- **Campaign editor** in three steps (Audience → Email → Review & send), one drag-and-drop builder (raw HTML through
  the HTML block); the sender comes from Settings unless a campaign sets its own; the plain-text part is generated.
- Reply-To moved from Settings → Sending to Settings → Replies.
- Customer documentation describes MailHarbor as a hosted service; operator material is in `docs/internal/`.

### Fixed
- Human emails that reached the bounce mailbox were discarded; they now reach the Inbox.
- The recipient pages' rate limit also counted staff API requests.
- Invalid settings returned a server error instead of naming the field.
- Broken contact links in "Recent bounce activity" and on the suppression list.
- The reason given when erasing a contact was not recorded in the audit log.

### Upgrade notes (operators)
- Migrations `007_email_design` and `008_inbox` run automatically on start. Both only add tables and columns.
- A one-time step on first start (recorded in `sync_state.email_design_upgrade`):
  - freezes the template of every campaign that already started;
  - copies the default template's look into the email design (settings not already set);
  - converts drafts written in the old visual/HTML editors into builder documents.
- `portal.templates` and `campaigns.template_id` stay in the database, unused, so the upgrade can be rolled back.
- **Take a backup before upgrading** (see `docs/internal/SOFT_RELEASE.md`).
- New optional variables `SUPPORT_EMAIL` and `MAIL_ALLOW_PRIVATE_HOSTS` (development only). `SMTP_HOST` is no longer
  required: existing instances keep using their `SMTP_*` values until the customer saves a server in Settings.
- Each customer needs a replies mailbox (IMAP) for the Inbox; without one, replies go to the Reply-To/From address
  as before and System health shows a warning.
