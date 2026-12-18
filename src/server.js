'use strict';
const { loadConfig } = require('./config');
const { createPool } = require('./db');
const { createApp } = require('./app');
const { createLogger } = require('./logger');
const { describeSmtp } = require('./config');
const { migrate, pendingMigrations } = require('../scripts/migrate');

const logger = createLogger();

async function main() {
  const config = loadConfig();
  const pool = createPool(config);
  await pool.query('SELECT 1'); // fail fast if the database can't be reached

  // Railway's pre-deploy step runs migrations too; running them again is safe (advisory lock, applied ones skipped).
  if (config.autoMigrate) await migrate(config.databaseUrl, { ssl: config.dbSsl, log: (m) => logger.info('migrate', { detail: m }) });
  const pending = await pendingMigrations(pool);
  if (pending.length) throw new Error(`Database migrations not applied: ${pending.join(', ')}. Run "npm run migrate".`);

  const app = createApp({ config, pool, logger });
  const { licence } = app.locals.services;
  if (config.licence.enabled) {
    // The licence is decided before the app accepts any work (spec §5). An unreachable back office does not stop
    // the start: the app then runs on its saved answer, or shows the licence screen until a check succeeds.
    const state = await licence.start();
    logger.info('licensing on', { appCode: config.licence.appCode, mode: state.mode, status: state.status, offline: state.offline, developmentAllowed: config.licence.allowDevelopment });
  } else if (config.isProd) {
    logger.warn('licensing off: LICENCE_KEY is not set. Set it (and LICENCE_REQUIRED=true) for every customer deployment.');
  }
  if (config.licence.legacyVars.length) {
    logger.warn(`these variables belong to the older licence check and are no longer read: remove them (and revoke the API key on the Axiom website): ${config.licence.legacyVars.join(', ')}`);
  }
  const { mail } = app.locals.services;
  if (mail.enabled) {
    mail.start();
    logger.info('email on', { smtp: describeSmtp(config.smtp) });
  } else if (config.isProd) {
    logger.warn('email is off: SMTP_HOST is not set, so people get no welcome or password notices');
  }
  if (config.isProd && !config.statusToken) logger.warn('STATUS_TOKEN is not set: /version is public');

  // The email product: one-time data steps, then the loops that send, schedule and read the mailboxes.
  const { mailRuntime } = app.locals.services;
  await mailRuntime.start();
  if (!config.mail.workers) logger.warn('WORKERS=false: this instance serves pages only and sends nothing');

  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info('listening', { port: config.port, appVersion: config.appVersion, shellVersion: config.shellVersion });
  });
  server.requestTimeout = 10 * 60_000; // large exports and imports
  server.headersTimeout = 65_000;
  server.keepAliveTimeout = 65_000; // longer than the proxy's idle timeout, so the proxy closes idle connections first

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('shutting down', { signal });
    licence.stop();
    mail.stop();
    const force = setTimeout(() => process.exit(1), 25_000);
    force.unref();
    server.close(async () => {
      // Let the email in hand finish and an import that is being saved complete before the database closes.
      await mailRuntime.stop().catch((err) => logger.error('email runtime did not stop cleanly', { err }));
      await pool.end().catch(() => {});
      process.exit(0);
    });
    server.closeIdleConnections?.();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => logger.error('unhandled promise rejection', { err: reason instanceof Error ? reason : new Error(String(reason)) }));
process.on('uncaughtException', (err) => {
  logger.error('uncaught exception, exiting', { err });
  process.exit(1);
});

main().catch((err) => {
  logger.error('startup failed', { err });
  process.exit(1);
});
