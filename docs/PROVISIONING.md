# Customer provisioning checklist (internal)

> **Internal.** One checklist per customer company. Every customer gets a **dedicated instance and database**. Nothing
> is shared between customers: not the database, the service, the backups, the secrets, the licence key or the domain.
> Railway steps: [DEPLOY_RAILWAY.md](DEPLOY_RAILWAY.md). Running instances, backups and accounts:
> [OPERATIONS.md](OPERATIONS.md). Licence: [LICENSING.md](LICENSING.md).

Copy this list into the customer's onboarding ticket and tick it off.

## 0. Collect from the customer

Send them [Getting started](GETTING_STARTED.md), which lists what we need:

- [ ] Organisation name, postal address, first administrator's name and email
- [ ] Web address they want, e.g. `mail.customer.co.za`, and who manages their DNS
- [ ] Which mail server (SMTP) provider they use. **They enter the server and password themselves** in
  Email settings → Sending after first sign-in; we don't need their password
- [ ] Sending domain, so they can set SPF / DKIM / DMARC
- [ ] Bounce mailbox (IMAP) or provider webhook (they enter the mailbox password themselves in Email settings → Bounces)
- [ ] Replies mailbox (IMAP, e.g. `replies@`), and its address as Reply-To (Email settings → Replies), so replies
  reach the Inbox
- [ ] Signed agreement, including the POPIA operator agreement (we process personal information on their behalf)

Check the SMTP provider allows marketing/bulk email. A normal Microsoft 365 or Google Workspace mailbox is **not**
suitable, so stop and advise the customer.

## 1. Licence

- [ ] Issue the customer's licence key for Axiom Mail in the Axiom back office ([LICENSING.md](LICENSING.md))
- [ ] Keep the key in the password manager; it goes only into the instance's variables

## 2. Create the instance

On Railway (Pro workspace; outbound SMTP is blocked on lower plans). Details: [DEPLOY_RAILWAY.md](DEPLOY_RAILWAY.md).

- [ ] New project for this customer. One project per customer, never a shared one
- [ ] **PostgreSQL** service
- [ ] **App** service from this repository (root directory empty: Railway builds the root `Dockerfile` and reads
  `railway.json`)
- [ ] Variables on the app service ([`.env.example`](../.env.example) is the full list):

  | Variable | Value |
  |---|---|
  | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
  | `NODE_ENV` | `production` |
  | `SESSION_SECRET` | `openssl rand -hex 32`, unique to this customer |
  | `STATUS_TOKEN` | another random value, 24+ characters |
  | `LICENCE_KEY`, `LICENCE_REQUIRED` | the customer's key, and `true` |
  | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` | the mail server for the app's own notices (welcome, password reset). It is also the default for campaigns until the customer saves their own under Email settings → Sending |
  | `BASE_URL` | set in step 3, once the domain works |

- [ ] Deploy. The pre-deploy step applies the migrations; `/readyz` returns 200 on the generated domain
- [ ] **Backups** cron service with `BACKUP_S3_PREFIX=axiom-mail/<customer>/`
  ([OPERATIONS.md §5](OPERATIONS.md#5-backups-and-restore)). Run it once and confirm the dump in the bucket.
  **Mandatory:** the customer documentation promises daily backups

## 3. Domain

- [ ] Add the custom domain to the app service; give the customer the CNAME record
- [ ] Certificate active and `https://mail.customer.co.za/readyz` returns 200
- [ ] Set `BASE_URL=https://mail.customer.co.za` and redeploy. Every link in every email uses it, and it locks the
  *Public web address* field for the customer
- [ ] With the notices mail server set: open `/admin/email` (after step 4), press **Check now** and send a test

## 4. Accounts

There is no set-up screen or set-up code: accounts are created from the command line
([OPERATIONS.md §4](OPERATIONS.md#4-accounts-the-first-administrator-and-axiom-support)). `ADMIN_PASSWORD` is set only
for that one command and never saved on the service.

- [ ] Axiom support account, with a unique generated password kept in the password manager:
  `ADMIN_PASSWORD='…' railway run npm run create-admin -- --email support+<customer>@… --name "Axiom Support" --role support`
- [ ] The customer's first administrator, with a generated password of at least 12 characters:
  `ADMIN_PASSWORD='…' railway run npm run create-admin -- --email <their email> --name "<their name>"`
- [ ] Send the web address in one message (email is fine). Send the password **separately**, by phone, SMS or the
  password manager's share
- [ ] Customer signs in at the web address and changes the password straight away (menu under their name → Change
  password). An account made with `create-admin` is not asked to do so by the app, so ask them
- [ ] Tell the customer the *Axiom support* account exists, and that it's used only for recovery or on request (it's
  in their audit log)

## 5. Verify with the customer

- [ ] Admin → Licence shows a confirmed licence, with the customer under *Licensed to*
- [ ] Email settings → General: postal address. Email settings → Sending: **their mail server** (*Check connection*,
  save), From address on their domain, speed set to their provider's limit (2–5/s on a new domain)
- [ ] **Send test email** arrives; check the headers for SPF/DKIM pass
- [ ] Email settings → Bounces: mailbox **Test connection** green, or webhook URL configured at the provider
- [ ] Email settings → Replies: Reply-To address and replies mailbox, **Test connection** green
- [ ] Email settings → Compliance & backups → backup alert = `26` hours
- [ ] **System health:** every critical item green (mail server, sender, HTTPS URL, postal address, bounce mailbox,
  SPF, DMARC), and the Backups card shows the last backup
- [ ] Admin → Users: the customer has added their colleagues and has at least two administrators
- [ ] Add the instance to uptime monitoring (`/readyz`) and the fleet register (customer, project, domain, bucket
  prefix, licence reference, go-live date)

## 6. Onboarding

- [ ] Walkthrough: import, consent fields, a test campaign to their own team, reports
- [ ] Point them to the in-app **Help → Guides**, the [user guide](USER_GUIDE.md) and the
  [administrator guide](ADMIN_GUIDE.md)
- [ ] First real campaign: check for bounces and complaints in the first 24 hours

## Offboarding (end of contract)

1. [ ] Confirm in writing the end date and what the customer wants returned
2. [ ] Final full backup. Give the customer:
   - the exports from the app (Insights → Exports): contacts, the suppression list, consent and unsubscribe history,
     status history and bounces; and the audit log (Admin → Audit log). If the licence has already been blocked,
     these files are still served at their direct addresses ([administrator guide §6](ADMIN_GUIDE.md#6-licence-backups-updates-and-availability));
   - on request, the database dump.

   Share them through an expiring secure link
3. [ ] Keep the suppression list in the export, so they can keep honouring opt-outs on their next platform
4. [ ] End the licence in the Axiom back office
5. [ ] Delete the Railway project (database, app service and cron) and the customer's backup prefix after the agreed
   retention period. Record the deletion date (POPIA: no longer than necessary)
6. [ ] Remove the support account's password from the password manager, the uptime check and the fleet register
7. [ ] Ask the customer to remove the CNAME record

## Capacity notes

- Each instance is small: one app service (one instance, because sending and mailbox reading run inside it), plus
  PostgreSQL and a daily cron.
- Sending speed is limited by the customer's mail server, not by Axiom Mail.
- Fleet upgrades: see [OPERATIONS.md §6](OPERATIONS.md#6-upgrades). Upgrade a staging instance first.
