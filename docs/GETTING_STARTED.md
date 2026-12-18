# Getting started with Axiom Mail

Axiom Mail is a hosted email marketing service from Axiom IT Solution. Your organisation gets its own private Axiom
Mail, with its own database and web address. We run, update, monitor and back it up. Your emails go out through
**your own mail server**, so your sending reputation stays yours.

## 1. What we need from you

| Item | Why | Notes |
|---|---|---|
| Organisation name and postal address | Shown in every email footer, as POPIA and anti-spam rules require | |
| First administrator's name and email | We create their account | They add colleagues afterwards |
| Web address | Where your team signs in, and the address in unsubscribe and tracking links | e.g. `mail.yourcompany.co.za`. Your IT team adds one DNS record (CNAME) we send them |
| Mail server (SMTP) details | Axiom Mail sends through it | Server, port, username, password. You enter them yourself in Email settings → Sending (never email a password to anyone). The service must allow marketing email (e.g. Amazon SES, Mailgun, SendGrid, Brevo, SMTP2GO, your own relay). A normal Microsoft 365 or Google Workspace mailbox isn't suitable for bulk sending |
| Sending domain | Lets inboxes trust your emails | Your IT team adds SPF, DKIM and DMARC records (see the [administrator guide §5](ADMIN_GUIDE.md#5-dns-and-deliverability)) |
| Replies mailbox | Replies to your campaigns arrive in the Inbox, where your team reads and answers them | A dedicated mailbox with IMAP, e.g. `replies@yourcompany.co.za`. You connect it in Email settings → Replies |
| Bounce mailbox | Removes invalid addresses automatically | A dedicated mailbox with IMAP, e.g. `bounces@yourcompany.co.za`, or your provider's bounce notifications. You enter it yourself in Email settings → Bounces |

## 2. First sign-in

1. We create the first administrator's account and send you your web address. The password reaches you separately,
   never in the same message.
2. Open the address and sign in with your email address and that password.
3. Change the password straight away: open the menu under your name and choose **Change password** (at least 12
   characters; a long phrase is best).
4. Add your colleagues under **Admin → Users**. Each gets a temporary password from you and must choose their own at
   their first sign-in.
5. Under Users you may also see an account with the role **Axiom support**. It is our own account, used only to
   restore access or when you ask us for help. Everything it does is in your audit log (Admin → Audit log).

## 3. Before your first campaign

Work through **Admin → Email settings**, then open **Admin → System health**. Every item marked critical must be
green:

- [ ] **Email settings → General:** postal address
- [ ] **Email settings → Email design:** your logo and brand colour
- [ ] **Email settings → Sending:** your mail server (**Check connection**, then save), From name and address (on your sending domain), then **Send test email**
- [ ] **Email settings → Bounces:** bounce mailbox, then **Test connection**
- [ ] **Email settings → Replies:** Reply-To address and replies mailbox, then **Test connection**
- [ ] **Email settings → Replies:** decide whether clear unsubscribe requests are handled automatically (on by default) and
  how long closed conversations are kept (your information officer can advise; 12–24 months suits most organisations)
- [ ] DNS: SPF and DMARC green on System health; DKIM set up at your mail provider
- [ ] **Admin → Users:** add colleagues with the lowest role they need, and keep at least two administrators

## 4. Your first campaign

1. **Contacts → Lists → New list**, then **Contacts → Import** a CSV. Record how and when people gave permission: having an address isn't
   consent.
2. **Email → Campaigns → New campaign**: choose the list, start from a sample design, build the email with drag and drop, and
   send a test to yourself.
3. Start on a small, engaged list. On a new domain, keep the sending speed low (2–5 emails per second) for the first
   few weeks.
4. Watch the campaign's report and the **Insights** menu for bounces and complaints, and answer replies in the
   **Inbox** (Email → Inbox).
5. Next: an **automation** to welcome new subscribers (Email → Automations → New automation), and an **A/B test** of the
   subject line on your larger sends. Both are explained under **Help → Guides**.

## Help

- In the app: **Help → Guides**.
- [User guide](USER_GUIDE.md): contacts, lists, campaigns, A/B tests, automations, the Inbox, email design, reports.
- [Administrator guide](ADMIN_GUIDE.md): settings, users, DNS, bounces, monitoring.
- [Security & POPIA](MAIL_SECURITY.md): how your data is protected.
- Anything about hosting, your licence, your web address or lost access: contact Axiom support.
