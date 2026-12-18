'use strict';
const { Pool } = require('pg');

function createPool(config) {
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: config.dbPoolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: config.dbStatementTimeoutMs ?? 15_000,
    application_name: 'axiom-mail',
    ...(config.dbSsl ? { ssl: { rejectUnauthorized: true } } : {}),
  });
  // An error on an idle client must not crash the process; the pool drops that client.
  pool.on('error', (err) => console.error('[db] idle client error:', err.message));
  return pool;
}

/** Runs fn(client) in a transaction and rolls back on any error. */
async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Runs fn(client) in a READ ONLY transaction: several queries that must see the same moment (list views, reports). */
async function readOnly(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Runs query functions one after another (a client handles one query at a time). */
async function sequential(thunks) {
  const out = [];
  for (const t of thunks) out.push(await t());
  return out;
}

module.exports = { createPool, withTransaction, readOnly, sequential };
