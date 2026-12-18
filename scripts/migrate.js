'use strict';
// Minimal forward-only migration runner. Applies migrations/*.sql in name order,
// each in its own transaction, guarded by an advisory lock so parallel deploys are safe.
const fs = require('node:fs/promises');
const path = require('node:path');
const { Pool } = require('pg');
const { parseBool } = require('../src/config');

const LOCK_KEY = 72_620_001;

/** The runner's own pool. ssl: true requires TLS with a verified certificate, like the app's DATABASE_SSL setting. */
const migrationPool = (databaseUrl, ssl = false) =>
  new Pool({ connectionString: databaseUrl, max: 1, ...(ssl ? { ssl: { rejectUnauthorized: true } } : {}) });

async function migrate(databaseUrl, { log = console.log, ssl = false } = {}) {
  const pool = migrationPool(databaseUrl, ssl);
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const dir = path.join(__dirname, '..', 'migrations');
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      // Asked for each file, not once up front: a migration may mark later ones as applied (migrations/100).
      const { rowCount } = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
      if (rowCount) continue;
      const sql = await fs.readFile(path.join(dir, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        log(`applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${err.message}`, { cause: err });
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.release();
    await pool.end();
  }
}

/** Lists migration files that have not been applied yet (used by the server at startup). */
async function pendingMigrations(pool) {
  const dir = path.join(__dirname, '..', 'migrations');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const { rows } = await pool.query('SELECT name FROM schema_migrations')
    .catch((err) => (err.code === '42P01' ? { rows: [] } : Promise.reject(err))); // table missing: nothing applied
  const applied = new Set(rows.map((r) => r.name));
  return files.filter((f) => !applied.has(f));
}

if (require.main === module) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  let ssl;
  try {
    ssl = parseBool(process.env, 'DATABASE_SSL', false);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  migrate(url, { ssl }).then(() => console.log('migrations up to date')).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { migrate, migrationPool, pendingMigrations };
