'use strict';
// Shared test set-up: a real, disposable PostgreSQL database. Each test file starts from an empty schema, because the
// audit log is append-only (its trigger refuses TRUNCATE and DELETE, which is exactly what we want in production).
process.env.NODE_ENV = 'test';
const request = require('supertest');
const { Pool } = require('pg');
const { loadConfig } = require('../src/config');
const { createPool } = require('../src/db');
const { createApp } = require('../src/app');
const { createLogger } = require('../src/logger');
const { migrate } = require('../scripts/migrate');
const { createUserService } = require('../src/services/users');

const TEST_DB = process.env.TEST_DATABASE_URL;
if (!TEST_DB) throw new Error('Set TEST_DATABASE_URL to a disposable PostgreSQL database to run the tests (it is wiped).');

const PASSWORD = 'correct horse battery staple';

async function resetDatabase() {
  const pool = new Pool({ connectionString: TEST_DB });
  try {
    await pool.query('DROP SCHEMA IF EXISTS portal CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } finally {
    await pool.end();
  }
  await migrate(TEST_DB, { log: () => {} });
}

/**
 * A fresh database and app. env overrides config; fetchImpl stands in for the Axiom back office in licence tests
 * (with licensing for the app's built-in licensing settings and now for the clock) and mailTransport for the mail
 * server in email tests.
 */
async function setup({ env = {}, fetchImpl, mailTransport, licensing, now } = {}) {
  await resetDatabase();
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DB, SESSION_SECRET: 'test-secret-test-secret-test-secret', ...env }, { licensing });
  const pool = createPool(config);
  const app = createApp({ config, pool, logger: createLogger({ quiet: true }), ...(fetchImpl ? { fetchImpl } : {}), ...(mailTransport ? { mailTransport } : {}), ...(now ? { now } : {}) });
  return { app, pool, config, users: createUserService(pool), services: app.locals.services };
}

function csrfFrom(html) {
  const m = /name="_csrf" value="([^"]+)"/.exec(html);
  if (!m) throw new Error('No CSRF token on the page');
  return m[1];
}

/** A cookie-keeping client that can post a form with a fresh CSRF token from the page that holds the form. */
function client(app) {
  const agent = request.agent(app);
  agent.postForm = async (formPage, url, fields) => {
    const page = await agent.get(formPage);
    return agent.post(url).type('form').send({ _csrf: csrfFrom(page.text), ...fields });
  };
  return agent;
}

async function makeUser(users, { email, role = 'staff', name = 'Test Person', mustChangePassword = false }) {
  return users.create({ email, fullName: name, password: PASSWORD, role, mustChangePassword });
}

async function signedIn(app, users, opts) {
  const user = await makeUser(users, opts);
  const c = client(app);
  const res = await c.postForm('/login', '/login', { email: opts.email, password: PASSWORD });
  if (res.status !== 303) throw new Error(`sign-in failed with ${res.status}`);
  c.user = user;
  return c;
}

module.exports = { setup, client, csrfFrom, makeUser, signedIn, PASSWORD };
