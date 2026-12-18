# Upgrading a MailHarbor 0.9 instance to Axiom Mail 1.0

Axiom Mail 1.0 is MailHarbor 0.9 moved onto the Axiom framework. The customer's data (contacts, consent records,
lists, campaigns, results, suppressions, inbox, settings) is kept as it is. Sign-in, people, the audit log and
licensing are now the framework's, so the upgrade moves people and the audit log across once.

**The upgrade cannot be undone by deploying 0.9 again.** Migration 111 drops the old sign-in tables. The only way
back is to restore the backup taken in step 1 and deploy the old version.

## What the migrations do

| Migration | On a 0.9 database |
|---|---|
| `001`–`004` (framework) | Create `users`, `session`, `audit_log`, the email outbox and the licence tables in schema `public`. |
| `100_adopt_portal_schema` | Marks the old `001_init` … `010_ab_tests_automations` as applied under their new names `101` … `110`. Nothing is run twice. |
| `111_axiom_platform` | Copies every person into `users` (same email, name and password; `manager` becomes `staff`; the account that was managed through `ADMIN_EMAIL` becomes an Axiom `support` account). Repoints every "created by" style column at the new ids. Copies the audit log with its original times. Drops `portal.users`, `portal.sessions`, `portal.audit_log` and deletes the old `session_secret` and `setup_code`. |

Everything runs in one transaction per file: a failure leaves the database as it was before that file.
The key that protects saved mail-server and mailbox passwords is kept, so nothing has to be entered again.

`test/upgrade.test.js` builds a 0.9 database and runs this upgrade on every test run.

## Steps

1. **Back up, and check the backup restores.** Run the backup job (or `pg_dump -Fc`) and restore it into a scratch
   database. Do not continue without this.
2. **Rehearse on the copy.** Point a local checkout at the restored copy and run `npm run migrate`, then start the
   app and sign in. This shows how long the migration takes on this customer's data: the "created by" columns of
   large tables (recipient events) are rewritten, so allow for it on a large instance. Not measured on production-size
   data yet.
3. **Change the variables** on the service (see the table below). `SESSION_SECRET` and `BASE_URL` must be set
   before the new version starts in production, or it refuses to start with a message that says which one is missing.
4. **Deploy.** Railway runs `npm run migrate` before the new version takes traffic. If the migration fails, the
   deploy stops and 0.9 keeps running.
5. **Check**: `/readyz` answers 200; sign in with an existing account; open **Admin → System health**; send a test
   email from a draft campaign; open an unsubscribe link from an email sent before the upgrade.
6. **Tell the customer**: everyone signs in again (sessions are new), at the same address with the same password.

## Variables

| 0.9 | 1.0 | Notes |
|---|---|---|
| `PUBLIC_URL` | `BASE_URL` | Same value. Links in emails already sent keep working only while the address stays the same. |
| `SMTP_FROM` | `MAIL_FROM` | Required when `SMTP_HOST` is set. |
| (generated and kept in the database) | `SESSION_SECRET` | Required in production, 32+ characters: `openssl rand -hex 32`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` at every start | removed | The managed account was moved across as a `support` account with its password. New accounts: `ADMIN_PASSWORD='…' npm run create-admin -- --email … --name "…" [--role support]`, then remove `ADMIN_PASSWORD`. |
| `SUPPORT_EMAIL` | removed | No longer read. |
| setup code in the log | removed | There is no first-run setup screen. The first administrator of a new instance is made with `npm run create-admin`. |
| | `STATUS_TOKEN` | Recommended: protects `/version`. |
| | `LICENCE_KEY`, `LICENCE_REQUIRED` | See [LICENSING.md](LICENSING.md). Leave empty until the app is registered in the back office. |
| `BACKUP_S3_PREFIX` default `mailharbor/` | default `axiom-mail/` | Set `BACKUP_S3_PREFIX=mailharbor/` to keep old and new copies in one folder. Retention only prunes the folder it writes to. |

Unchanged: `DATABASE_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `WORKERS`, `BACKUP_*`.

## What people will notice

* A new look and a top menu in place of the side menu. The working screens do the same things.
* **Manager** is now called **Staff**. Permissions are the same.
* Users, the audit log and "change password" are under **Admin** and the account menu.
* New people must choose their own password at first sign-in.
* New campaigns use `axiom-mail` as the default `utm_source` when the setting was never saved. A saved value is kept.
* Backup files are now named `axiom-mail-<time>.dump`. Old `mailharbor-*.dump` files are still pruned by age.

## Unchanged on purpose

* Recipient addresses: `/u`, `/p`, `/s`, `/v`, `/t`, `/f`, `/img`, `/webhooks`. Links in emails already sent work.
* Bounces for emails sent by 0.9 are still matched (the old `X-MailHarbor-ID` header is still read).

## Self-hosted (Docker Compose)

The service `portal` is now `app` and the Compose project is `axiom-mail`. An existing stack keeps its database
volume only if the project name stays the same, and its database is still named `mailharbor`:

* either keep running it with `docker compose -p mailharbor …` and set the database name and user back to
  `mailharbor` in `docker-compose.yml`,
* or (cleaner) take a backup with the old stack, start the new stack empty, and restore into it with
  `deploy/backup/restore.sh`.

The Compose files were updated for 1.0 but have not been run end to end yet: rehearse before using them for a customer.
