'use strict';
// Everything the email product keeps running beside the framework's services: the settings kept in the database, the
// connection to the mail server, and the background loops that send, schedule and read mailboxes. src/app.js makes
// one of these per app; src/server.js starts and stops it.
const { Settings } = require('./settings');
const { engineLogger } = require('./log');
const { upgradeToEmailDesign } = require('./emailDesign');
const { recoverInterrupted } = require('./imports');
const { MailTransport } = require('../../engine/mailer');
const { Worker } = require('../../engine/worker');

function createMailRuntime({ pool, config, logger, licence }) {
  const log = engineLogger(logger);
  const settings = new Settings(pool, null, config);
  const transport = new MailTransport(config, settings, log);
  // While the licence is blocked nothing is sent and no campaign is started (docs/LICENSING.md).
  const maySend = () => licence.state().mode !== 'blocked';
  const worker = new Worker({ pool, settings, transport, logger: log, config, maySend });

  // Work that outlives its request (committing an import): shutdown waits for it.
  const background = new Set();
  const track = (promise) => {
    background.add(promise);
    promise.finally(() => background.delete(promise));
  };

  let started = false;

  /** Start-up steps that need the database, then the background loops (unless WORKERS=false). */
  async function start() {
    await settings.key();
    await upgradeToEmailDesign(pool, settings, log);
    await recoverInterrupted(pool);
    if (!config.mail.workers) return;
    await worker.start();
    started = true;
    transport.describe().then((d) => (d.configured
      ? transport.verify()
        .then(() => logger.info('campaign mail server verified', { host: d.host, source: d.source }))
        .catch((err) => logger.error('campaign mail server check failed: see Email settings → Sending → Your mail server', { host: d.host, detail: err.message }))
      : logger.warn('no campaign mail server yet: the customer adds it in Email settings → Sending'))).catch(() => {});
  }

  async function stop() {
    if (started) await worker.stop();
    await Promise.allSettled([...background]);
    transport.close();
  }

  return { settings, transport, worker, track, log, start, stop };
}

module.exports = { createMailRuntime };
