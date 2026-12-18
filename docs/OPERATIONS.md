# Axiom Mail operations guide (internal)

> **Internal.** For Axiom IT Solution's operations team. Customers never see hosting, environment variables, logs or
> backups. Customer-facing documentation: the [user guide](USER_GUIDE.md), [administrator guide](ADMIN_GUIDE.md),
> [getting started](GETTING_STARTED.md) and [security overview](MAIL_SECURITY.md).

Axiom Mail is sold as a **hosted, single-tenant service**. Every customer company gets:
- its own Axiom Mail instance;
- its own PostgreSQL database;
- its own web address;
- its own backups;
- its own licence key;
- its own mail server (SMTP), which the customer manages in the app under Admin → Email settings → Sending.

No database, process or secret is shared between customers. To set up a new customer, follow
[PROVISIONING.md](PROVISIONING.md). The generic Railway steps (project, variables, deploy, first administrator, domain)
are in [DEPLOY_RAILWAY.md](DEPLOY_RAILWAY.md) and are not repeated here. This guide covers what Axiom Mail adds and
how to run instances: the backup job, restores, upgrades, monitoring and troubleshooting. Upgrading an instance from
MailHarbor 0.9 is described in [UPGRADING.md](UPGRADING.md).

## 1. Platform options

| Option | Use when | Notes |
|---|---|---|
| **Railway** | Default for customer instances | One Railway project per customer: PostgreSQL + the app service + a backup cron service. Railway builds the root `Dockerfile` (it includes `pg_dump` for the backup job); `railway.json` runs `npm run migrate` before each deploy, starts `npm start` and uses `/readyz` as the health check. Outbound SMTP needs the **Pro plan** or above |
| Ubuntu Server + Docker Compose | A customer needs a dedicated VM or in-country hosting | `docker-compose.yml` in the repository: Caddy (HTTPS), the app, PostgreSQL and a nightly backup job (§3) |

Run **one** instance of the app per customer. Sending, schedules, automations and mailbox reading run inside the web
process (`WORKERS`, on by default); only one running instance may have it on.

**Split of responsibilities:** we host and operate (instance, database, backups, updates, monitoring, licence, domain
and certificates); the customer manages the whole application from its screens, including their mail server,
mailboxes, users, design and compliance settings.

## 2. Environment variables (per instance)

[`.env.example`](../.env.example) is the authoritative list, with a comment on every variable. The app checks them at
start-up and refuses to start, naming the problem, when one is missing or wrong.

| Variable | Notes |
|---|---|
| `DATABASE_URL` | Required. On Railway: `${{Postgres.DATABASE_URL}}` |
| `NODE_ENV` | `production` (the Docker image sets it) |
| `SESSION_SECRET` | Required in production, 32+ characters, unique per customer: `openssl rand -hex 32` |
| `BASE_URL` | The customer's public address, e.g. `https://mail.customer.co.za`. Every link in every email uses it, and it locks the *Public web address* field in the app, so the customer cannot change it by mistake. Required in production when `SMTP_HOST` is set. Without it, the address in the app's settings is used, then Railway's own domain |
| `STATUS_TOKEN` | Recommended, 24+ characters: `/version` then needs it as a bearer token |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`, `MAIL_REPLY_TO` | The mail server for the app's own notices (welcome, password reset; see [EMAIL.md](EMAIL.md)). It is also the **default for campaigns** until the customer saves their own under Email settings → Sending, which then takes over. `MAIL_FROM` is required when `SMTP_HOST` is set |
| `LICENCE_KEY`, `LICENCE_REQUIRED`, `LICENCE_LOCK_MINUTES` | The customer's licence key and `LICENCE_REQUIRED=true` on every customer deployment ([LICENSING.md](LICENSING.md)). The instance must reach the Axiom licence service over HTTPS |
| `WORKERS` | Leave on for the one service that runs the app |
| `SMTP_POOL_MAX`, `IMPORT_MAX_ROWS`, `IMPORT_MAX_MB`, `DB_STATEMENT_TIMEOUT_MS` | Limits; the defaults suit normal instances |
| `MAIL_ALLOW_PRIVATE_HOSTS` | Off in production. Only for a mail relay on our own private network |
| `LOGIN_MAX_ATTEMPTS`, `LOGIN_LOCK_MINUTES`, `SESSION_HOURS` | Sign-in limit and session length (framework defaults: 5 tries, 15 minutes, 8 hours) |
| `AUTO_MIGRATE` | On by default: migrations also run at start, as well as in Railway's pre-deploy step. Safe to run twice |
| `BACKUP_*` | For the backup job only (§5) |
| `ADMIN_PASSWORD` | Only for the one `npm run create-admin` command (§4). Never leave it set on a service |

Railway sets `PORT` and `RAILWAY_PUBLIC_DOMAIN` itself.

## 3. Install with Docker Compose

The stack is `db` (PostgreSQL), `app` (Axiom Mail), `caddy` (HTTPS with automatic certificates) and `backup` (nightly
dump). The Compose project is called `axiom-mail`; the database and its user inside Compose are both `axiom_mail`.

```bash
sudo apt update && sudo apt install -y git
curl -fsSL https://get.docker.com | sudo sh          # Docker Engine + Compose plugin
sudo usermod -aG docker $USER && newgrp docker

git clone <repo-url> axiom-mail && cd axiom-mail
cp .env.compose.example .env
nano .env        # DOMAIN, ACME_EMAIL, POSTGRES_PASSWORD, SESSION_SECRET (openssl rand -hex 32), SMTP_*, MAIL_FROM, LICENCE_*
docker compose up -d --build

# First administrator, once. The password is read from the environment, not the command line:
export ADMIN_PASSWORD='a long passphrase'
docker compose run --rm -e ADMIN_PASSWORD app node scripts/create-admin.js --email admin@customer.co.za --name "Full Name"
unset ADMIN_PASSWORD
```

The app applies its migrations when it starts. `DOMAIN` must point at the server before the first start, so Caddy can
obtain the certificate; Compose sets `BASE_URL` to `https://$DOMAIN`.

### Firewall

Inbound, only 80/tcp, 443/tcp (and 443/udp for HTTP/3). PostgreSQL and the app sit on an internal Docker network and are
never published.

```bash
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443 && sudo ufw enable
```

Outbound, the instance must reach the customer's SMTP host (587/465), the IMAP bounce and replies mailboxes (993) and
the Axiom licence service (443).

## 4. Accounts: the first administrator and Axiom support

There is no set-up screen and no set-up code. Accounts are the framework's (`users` table, Argon2id passwords); people
sign in at `/login`.

**The customer's first administrator** is created once from the command line. The password comes from the
`ADMIN_PASSWORD` environment variable for that one command, never from the command line itself:

```bash
ADMIN_PASSWORD='…' npm run create-admin -- --email admin@customer.co.za --name "Full Name"
# on Railway:
ADMIN_PASSWORD='…' railway run npm run create-admin -- --email admin@customer.co.za --name "Full Name"
```

The password must be at least 12 characters. The command refuses an email address that already has an account. An
account made this way is not forced to change its password at first sign-in, so ask the customer to change it
straight away (menu under their name → Change password). People the customer adds under Admin → Users get a temporary
password and must choose their own.

**Our own access** is an ordinary account with the role `support` (shown to the customer as *Axiom support*):

```bash
ADMIN_PASSWORD='…' npm run create-admin -- --email support+customer@axiom-it.co.za --name "Axiom Support" --role support
```

A support account can do everything an administrator can. The customer sees it under Admin → Users but cannot change,
deactivate or reset it; only a support account can. Nothing re-creates or repairs it at start-up: it is a normal row
in `users`.

**Rules:**
- **One per customer:** a unique address and password per customer, kept in the password manager, never in tickets or
  chat.
- **Customer approval:** only sign in when the customer asks. Every action is in the customer's audit log under that
  account.
- **Rotation:** change the password at `/account/password` after signing in. Rotate when staff leave.
- **Lost access:** if the customer's administrators are all locked out, sign in with the support account and reset
  one of them under Admin → Users (a reset also lifts a sign-in lock). If the support account itself is unusable,
  create another with `create-admin` under a new address.

## 5. Backups and restore

Every customer instance **must** have the daily backup job; the customer documentation says their service is backed up
daily. Railway's own PostgreSQL backups are a useful first line, but keep our off-site copy too.

`npm run backup` (`node scripts/backup.js`) makes one backup and exits; with `--loop` it stays running and makes one a
day at `BACKUP_HOUR`. Each run:
- dumps the whole database (the framework's tables and the `portal` schema) with `pg_dump` in custom format, as
  `axiom-mail-YYYYMMDD-HHMMSS.dump`;
- checks the archive is readable with `pg_restore --list` before it is stored;
- copies it to `BACKUP_DIR` and/or uploads it to an S3-compatible bucket under `BACKUP_S3_PREFIX` (default
  `axiom-mail/`);
- deletes dumps older than `BACKUP_RETENTION_DAYS` (default 14) in the same place. Files made under the earlier name,
  `mailharbor-*.dump`, are still recognised and pruned, but only where the job looks: an instance upgraded from 0.9
  that changes its prefix leaves its old copies under the old prefix;
- records a heartbeat in the database (`portal.sync_state`, key `backup_heartbeat`), also when it fails. The app shows
  it on System health and raises *backup failed* (critical) or *no successful backup* (warning) alerts.

| Variable | Value |
|---|---|
| `BACKUP_DATABASE_URL` | The database to back up; defaults to `DATABASE_URL` |
| `BACKUP_DIR` | A local folder (Compose: the `./backups` volume) |
| `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | The bucket and a key limited to it |
| `BACKUP_S3_ENDPOINT` | e.g. `https://<account>.r2.cloudflarestorage.com`; omit for AWS S3 |
| `BACKUP_S3_REGION` | `auto` (the default) or the AWS region |
| `BACKUP_S3_PREFIX` | One prefix per customer, e.g. `axiom-mail/<customer>/` |
| `BACKUP_S3_FORCE_PATH_STYLE` | `true` for stores that need path-style addresses (e.g. MinIO) |
| `BACKUP_RETENTION_DAYS` | Default 14 |
| `BACKUP_HOUR` | Hour of the day for `--loop` (default 2, server time) |

At least one of `BACKUP_DIR` and `BACKUP_S3_BUCKET` must be set.

### Railway: a cron service

1. Create a bucket on any S3-compatible store and an access key limited to that bucket.
2. In the customer's project, add a second service from this repository and name it **Backups**. It uses the same
   Docker image as the app, which carries `pg_dump`.
3. In the Backups service's settings, set the config file path to `/railway.backup.json`. That file gives the
   service its own start command (`node scripts/backup.js`), a cron schedule of `0 0 * * *` and no health check or
   pre-deploy step. Railway's cron runs in UTC, so this is 02:00 in South Africa. The job runs once and exits.
4. Without that setting the service would take the root `railway.json`, which is written for the app (`npm start`,
   `npm run migrate` before deploy, the `/readyz` health check) and does not suit a job that exits. This set-up has
   not been run on Railway since 1.0: confirm in the first run's log that it ran `scripts/backup.js` (a line
   `"component":"backup"`, `"msg":"backup complete"`) and did not start the web app.
5. Variables: `BACKUP_DATABASE_URL=${{Postgres.DATABASE_URL}}` and the `BACKUP_S3_*` values above. The app's other
   variables are not needed.
6. Run it once. Check the dump is in the bucket and that the app's System health shows the backup.
7. In the app, set **Email settings → Compliance & backups → Alert when no successful backup in** to `26` hours, so a
   missed run shows on the customer's System health and dashboard.

### Docker Compose

- The `backup` service runs `node scripts/backup.js --loop` and writes `backups/axiom-mail-YYYYMMDD-HHMMSS.dump` every
  day at `BACKUP_HOUR`. Add the `BACKUP_S3_*` variables to `.env` for an off-site copy; a backup on the same disk is
  not a backup.
- Run a backup now: `docker compose run --rm backup node scripts/backup.js`.

### Restore

A dump contains everything: accounts, the audit log, settings, contacts, campaigns, images and the generated
encryption key, so saved mailbox passwords and existing unsubscribe links keep working after a restore.

- **Railway:** download the `.dump` from the bucket. From a machine with PostgreSQL client tools of the server's major
  version or newer:

  ```bash
  pg_restore --clean --if-exists --no-owner --dbname "<Postgres public connection URL>" axiom-mail-YYYYMMDD-HHMMSS.dump
  ```

  Then redeploy the app service. Stop the app (or remove its deployment) while restoring a production database, so
  nothing is sent from half-restored data.
- **Docker Compose** (destructive, asks you to type `RESTORE`): `./deploy/backup/restore.sh backups/<file>.dump`. It
  stops `app` and `backup`, restores into `db`, and starts them again.
- A dump taken before an upgrade is restored the same way; the migrations it lacks are applied at the next deploy or
  start. For dumps from 0.9, follow [UPGRADING.md](UPGRADING.md).

Treat backups as the customer's personal data: restricted bucket and keys, and deletion at offboarding (see
PROVISIONING.md). Test a restore at least quarterly, on a separate environment, and once before go-live.

## 6. Upgrades

- **Migrations** are forward-only SQL files in `/migrations` (001 to 099 the framework, 100 and up this app), applied
  by `npm run migrate`. Railway runs it before each deploy: a failed migration stops the deploy and the old version
  keeps running. With `AUTO_MIGRATE` on, the app also applies them when it starts. The app refuses to start, and
  `/readyz` answers 503, while a migration is pending.
- **Railway:** deploy the release to an internal staging instance first, then to customers.
- **Docker Compose:** `git pull && docker compose up -d --build app backup`.
- **From MailHarbor 0.9:** a one-way upgrade with its own steps: [UPGRADING.md](UPGRADING.md). Back up first.

Upgrades are safe while a campaign is sending:
- on `SIGTERM` the app stops taking requests, finishes the email in hand and an import that is being saved, and stops;
- after the restart, sending continues where it stopped;
- an email that was interrupted mid-send by a hard crash is marked *unknown* instead of being sent twice, and is listed
  on the campaign report.

Also keep these current:
- **Host OS / Docker (Compose):** `sudo apt upgrade` monthly; `docker compose pull caddy db && docker compose up -d`
  for patches.
- **Dependencies:** `npm run verify` before each release (lockfile check, lint, tests); CI also runs `npm audit`.
- **PostgreSQL:** don't jump major versions without a dump and restore. `pg_dump` in the image must be at least the
  server's major version (build argument `PG_CLIENT_VERSION` in the `Dockerfile`).

## 7. Monitoring

| Address | Answers | Use |
|---|---|---|
| `/healthz` | 200 while the process is up; no database call | Liveness; the Docker image's own health check |
| `/readyz` | 200 when the database answers and every migration is applied, else 503. Also reports the licence mode | Railway's health check; uptime probes |
| `/version` | App and shell version, commit, Node version. With `STATUS_TOKEN` set it needs `Authorization: Bearer <token>` | Fleet overview |

- **Uptime:** probe `https://<customer address>/readyz` for each instance.
- **Customer-visible alerts**, on their dashboard and System health:
  - mail server unavailable (campaigns pause themselves);
  - bounce or replies mailbox error;
  - public URL missing;
  - backup failed or stale.

  A backup alert is always ours to fix; mail server and mailbox alerts usually need the customer's own details.
- **System health** (Admin menu, staff and above) also shows the worker heartbeat, the queue, the last mailbox checks
  and the DNS checks for the sending domain.
- **Licence:** Admin → Licence shows the state and the last check. While a licence is blocked, people cannot work in
  the app and nothing is sent, but recipient links, bounce and reply collection and the data exports carry on
  ([LICENSING.md](LICENSING.md)).
- **The app's own notices:** `/admin/email` (Administration → Email) checks the environment's mail server and sends a
  test.
- **Logs:** JSON lines with no bodies, cookies, passwords or tokens. On Railway: Deploy Logs. On Compose:
  `docker compose logs -f app`.

## 8. Customer requests that need us

| Request | How |
|---|---|
| New mail server or SMTP password | The customer does it in Email settings → Sending (*Check connection*, save). If they ask for help, sign in with the support account (§4) at their request |
| Change of web address | Add the new domain, set `BASE_URL`, redeploy. Keep the old address working for a few months: links in emails already sent keep pointing at it |
| Locked out | A single person: another administrator resets their password. Every administrator: sign in with the support account (§4) and reset one |
| Licence questions, or the licence screen | Admin → Licence and [LICENSING.md](LICENSING.md); a different key is set as `LICENCE_KEY` |
| Restore from backup | §5 |
| Data export at contract end | See PROVISIONING.md → Offboarding |

## 9. Troubleshooting

| Symptom | Check |
|---|---|
| App does not start, or restarts in a loop | Logs: `startup failed` names the missing or invalid variable, the unreachable database or the pending migration |
| Deploy fails in the pre-deploy step | A migration failed; its name and the database error are in the log. The old version is still running |
| `/readyz` answers 503 | `DB_UNAVAILABLE`: the database. `MIGRATIONS_PENDING`: run `npm run migrate` |
| Every page shows the licence screen | Admin → Licence, the log line `licensing on`, and outbound HTTPS to the licence service. See [LICENSING.md](LICENSING.md) |
| Nothing is being sent | System health: mail server check, worker heartbeat, queue. Log `WORKERS=false` means this instance sends nothing. A blocked licence also stops sending |
| Mail server check: timeout | Outbound SMTP blocked (Railway plan below Pro, or a VM provider's block) or wrong host/port |
| Mail server check: authentication failed | The customer's SMTP username/password (Email settings → Sending), or `SMTP_USER`/`SMTP_PASSWORD` for the default server; some providers need an SMTP-specific credential |
| *Greeting never received* on port 465/587 | Port and TLS mode mismatch: 465 is TLS from the start, 587 is STARTTLS |
| "private or internal address" on a mail server | The customer entered an internal host; mail servers must be public (SSRF protection). `MAIL_ALLOW_PRIVATE_HOSTS=true` is only for a relay on our own private network |
| Campaign **paused** by itself | The mail server stopped accepting mail. Fix the cause (System health), then **Resume** on the campaign |
| Welcome and password emails don't arrive | `SMTP_HOST` and `MAIL_FROM` set? `/admin/email` → check and send a test |
| Unsubscribe links point to the wrong address | `BASE_URL`, or Email settings → General → Public web address when `BASE_URL` is not set |
| Certificates not issued (Compose) | DNS not pointing at the server yet, or port 80 blocked |
| No bounces recorded | Bounce address and mailbox in the customer's Email settings → Bounces; providers that rewrite the Return-Path need their webhook |
| Bounce or replies mailbox alert | Email settings → Bounces / Replies → *Test connection* shows the IMAP error (wrong password, IMAP disabled, app password needed) |
| Backup job fails: `pg_dump … server version mismatch` | Build with a matching `PG_CLIENT_VERSION` in the `Dockerfile` |
| Backup job: "could not record heartbeat" | The job could not write to the database it backed up, or that database has no migrations yet; the dump itself was made |

## 10. Commands

```bash
npm run dev            # start with auto-reload, reading .env
npm start              # start for production
npm run migrate        # apply new files in migrations/ (safe to run any time)
ADMIN_PASSWORD='…' npm run create-admin -- --email … --name "…" [--role support]
npm run backup         # one verified backup; add "-- --loop" to run daily at BACKUP_HOUR
npm run smtp-sink      # a local SMTP server on port 2525, for development only
npm test               # the tests; needs TEST_DATABASE_URL, which is wiped on every run
npm run lint
npm run verify         # lockfile check, lint and tests
```
