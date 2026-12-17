# Deploying to Railway

One Railway project per customer: a service for the app and a PostgreSQL database.

1. **Create** a project, add **PostgreSQL**, then add a service from this app's GitHub repository.
2. **Variables** on the app service:
   * `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   * `NODE_ENV` = `production`
   * `SESSION_SECRET` = the output of `openssl rand -hex 32`
   * `BASE_URL` = the public address
   * `STATUS_TOKEN` = another random value
   * Licensing for customer deployments: `LICENCE_KEY` = the customer's key and `LICENCE_REQUIRED=true`
     (see [LICENSING.md](LICENSING.md)). The service must be able to reach `web.axiom-it.co.za` over HTTPS.
   * Email: `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM` (see [EMAIL.md](EMAIL.md)). Railway allows
     outbound SMTP only on the Pro plan and above.
3. **Deploy.** `railway.json` runs `npm run migrate` before each deploy, starts with `npm start`, and waits for
   `/readyz` to answer before switching traffic. A failed migration stops the deploy and the old version keeps running.
4. **First administrator**, once: `railway run` with `ADMIN_PASSWORD` set only for that command:
   `ADMIN_PASSWORD='…' railway run npm run create-admin -- --email … --name "…"`
5. **Domain**: add the custom domain in Railway's networking settings and set `BASE_URL` to match. With email on,
   open `/admin/email`, press **Check now**, then send yourself a test email.
6. **Backups**: turn on backups for the PostgreSQL service, and do a restore into a scratch database before go-live.

Railway sets `PORT`; the app binds `0.0.0.0`. On a redeploy Railway sends `SIGTERM`; the app stops taking new requests,
finishes the ones in progress (up to 10 seconds) and closes its database connections.

Nothing deploys automatically from a pull request. Merge to `main`, then deploy deliberately.
