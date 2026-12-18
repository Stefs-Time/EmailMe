-- Axiom Mail: where its own tables live, and taking over a database from before the move to the Axiom framework.
--
-- The app's tables are in the `portal` schema; the framework's (users, session, audit_log, licence, email outbox) are
-- in `public`. Migrations 001 to 099 belong to the framework, 100 and up to this app.
--
-- Versions up to 0.9 (MailHarbor) kept their own list of applied migrations in portal.schema_migrations, under the
-- names 001_init.sql to 010_ab_tests_automations.sql. Those files are 101 to 110 here, unchanged. On such a database
-- they are marked as applied, so they are not run a second time; 111 then moves its people and audit log across.
DO $$
BEGIN
  -- Checked first: CREATE SCHEMA IF NOT EXISTS needs the CREATE privilege on the database even when the schema exists.
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'portal') THEN
    CREATE SCHEMA portal;
  END IF;
  IF to_regclass('portal.schema_migrations') IS NOT NULL THEN
    INSERT INTO schema_migrations (name)
    SELECT '1' || substr(version, 2) FROM portal.schema_migrations WHERE version ~ '^0(0[1-9]|10)_.+\.sql$'
    ON CONFLICT (name) DO NOTHING;
  END IF;
END
$$;
