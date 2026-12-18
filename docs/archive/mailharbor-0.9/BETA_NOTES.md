# MailHarbor 0.9 beta: notes for test customers

Thank you for testing MailHarbor. This version is complete enough for real campaigns. We are releasing it to a few
organisations first so that we can find what still needs work before the general release.

## What's in this version

- **You manage everything in the app:** your mail server, mailboxes, users, design and compliance settings are all in
  Settings. We host, update, monitor and back up your service.
- **Contacts and lists:** import spreadsheets (with a preview before anything is saved), saved segments, sign-up forms
  for your website, consent records for POPIA, and a suppression list that nothing can bypass.
- **Campaigns** in three steps: choose the audience, write the email in the drag-and-drop builder (or start from one of
  nine sample designs), review and send. Your logo, colours and footer are added to every email from
  Settings → Email design. **A/B test the subject line**: two subjects go to a small share of your list, and the one
  that gets more opens (or clicks) goes to everyone else.
- **Automations:** an email series that sends itself to everyone who joins a list, for example a welcome email
  straight away and a follow-up three days later.
- **Inbox:** replies to your campaigns arrive in MailHarbor, linked to the contact and the campaign. Read them, answer
  them (with attachments), add notes for your team. Clear "please unsubscribe me" replies are processed
  automatically; old closed conversations can be deleted after a retention period you choose.
- **Reports:** every number opens the people behind it: who clicked, who bounced and why, who unsubscribed.
- **Deliverability and compliance:** bounce handling, complaint handling, one-click unsubscribe, a preference centre,
  and System health with a go-live checklist.

New? Start with [Getting started](GETTING_STARTED.md). Full guides: [user guide](USER_GUIDE.md),
[administrator guide](ADMIN_GUIDE.md), [security and POPIA](SECURITY.md), and **Guides** in the app.

## Please test especially

1. **Your first campaign end to end:** import a small list, send a test to yourself, send to a small group, then check
   the report. Click the numbers and check they match what you expect.
2. **Replies:** reply to a campaign from your own mailbox, answer the reply from the Inbox, and check it arrives
   threaded in your mail client, with an attachment. Try an out-of-office reply and a "please remove me" reply
   (it should be unsubscribed and closed by itself).
5. **An automation:** create a two-email welcome series on a test list, start it, then add yourself to the list.
6. **An A/B test:** on a list of a few hundred people, test two subject lines and check the result on the report.
3. **Email design:** your logo and colours on a phone and on a computer, in Gmail and Outlook if you can.
4. **Bounces:** include one address you know doesn't exist; it should show as *Hard bounced* within about ten minutes.

## Known limitations in this version

- **Answers from the Inbox** are plain text (with attachments up to 10 MB each, 20 MB together); no formatting yet.
- **Unsubscribe requests by email** are processed automatically only when they are clear, short and come from the
  contact's own address. Anything else (a forwarded email, a long message that mentions it, another sender) is
  flagged under *Inbox → Unsubscribe requests*: check it daily, POPIA requires you to honour them.
- **Replies arrive every few minutes** (the mailbox is checked on a schedule), not instantly.
- **Opens are approximate:** some email apps open images automatically, others block them. Clicks are more reliable,
  so choose *More clicks* for A/B tests of emails with a clear button.
- **A/B tests** compare subject lines only (not content or send times), and need at least 10 recipients; below about
  1 000 the difference is often chance.
- **Automations** start only when someone joins a list. Other triggers (a date such as a birthday, a click, a
  purchase) and branches ("if they opened…") are not available yet.
- The campaign editor works on a phone but is designed for a computer.

## Reporting a problem

Contact MailHarbor support and include:
- what you were doing and what you expected;
- the time it happened;
- the page's web address (it identifies the campaign, contact or conversation);
- the version (bottom of your user menu, or System health): **0.9.0**.

Screenshots help. Please don't send passwords or full contact lists by email.

## Your data during the beta

Your MailHarbor has its own private database, backed up daily. Everything you create in the beta carries over to the
general release. If you decide not to continue, we export your contacts, consent and unsubscribe history for you and
then delete your service and backups.
