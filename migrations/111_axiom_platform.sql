-- Axiom Mail on the Axiom framework: people, sessions and the audit log move to the framework's tables.
--
-- Before: portal.users (UUID ids; roles admin, manager, viewer), portal.sessions and portal.audit_log.
-- After:  users (BIGINT ids; roles support, admin, staff, viewer), session and the append-only audit_log.
--
-- On a new database the old tables are empty and are simply replaced. On a database from version 0.9 or earlier every
-- person keeps their email, name, password and history: "manager" becomes "staff", and the support account that was
-- managed through ADMIN_EMAIL becomes an Axiom support account. Everyone signs in again, because sessions are new.
-- This cannot be undone by deploying the old version: take a backup first (docs/UPGRADING.md).

-- 1. People.
INSERT INTO users (email, full_name, password_hash, role, is_active, must_change_password, last_login_at, created_at, updated_at)
SELECT lower(trim(pu.email)),
       COALESCE(NULLIF(left(trim(pu.name), 120), ''), left(lower(trim(pu.email)), 120)),
       pu.password_hash,
       CASE WHEN pu.managed_by_env THEN 'support' WHEN pu.role = 'manager' THEN 'staff' ELSE pu.role END,
       pu.status = 'active', false, pu.last_login_at, pu.created_at, pu.updated_at
  FROM portal.users pu
 ORDER BY pu.created_at, pu.id
ON CONFLICT (email) DO NOTHING;

CREATE TEMPORARY TABLE user_id_map ON COMMIT DROP AS
SELECT pu.id AS old_id, u.id AS new_id FROM portal.users pu JOIN users u ON u.email = lower(trim(pu.email));
CREATE UNIQUE INDEX ON user_id_map (old_id);

-- 2. Every column that pointed at portal.users now points at users.
CREATE FUNCTION pg_temp.repoint_user_column(tbl regclass, col text, with_fk boolean DEFAULT true) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ADD COLUMN %I BIGINT', tbl, col || '_new');
  EXECUTE format('UPDATE %s t SET %I = m.new_id FROM user_id_map m WHERE t.%I = m.old_id', tbl, col || '_new', col);
  EXECUTE format('ALTER TABLE %s DROP COLUMN %I', tbl, col);
  EXECUTE format('ALTER TABLE %s RENAME COLUMN %I TO %I', tbl, col || '_new', col);
  IF with_fk THEN
    EXECUTE format('ALTER TABLE %s ADD FOREIGN KEY (%I) REFERENCES users(id) ON DELETE SET NULL', tbl, col);
  END IF;
END
$$;

SELECT pg_temp.repoint_user_column('portal.settings', 'updated_by', false);
SELECT pg_temp.repoint_user_column('portal.campaigns', 'created_by');
SELECT pg_temp.repoint_user_column('portal.suppressions', 'created_by');
SELECT pg_temp.repoint_user_column('portal.suppressions', 'lifted_by');
SELECT pg_temp.repoint_user_column('portal.review_queue', 'resolved_by');
SELECT pg_temp.repoint_user_column('portal.consent_records', 'recorded_by');
SELECT pg_temp.repoint_user_column('portal.recipient_events', 'actor_id');
SELECT pg_temp.repoint_user_column('portal.imports', 'created_by');
SELECT pg_temp.repoint_user_column('portal.images', 'created_by');
SELECT pg_temp.repoint_user_column('portal.segments', 'created_by');
SELECT pg_temp.repoint_user_column('portal.forms', 'created_by');
SELECT pg_temp.repoint_user_column('portal.conversations', 'assigned_to');
SELECT pg_temp.repoint_user_column('portal.inbox_messages', 'sent_by');
SELECT pg_temp.repoint_user_column('portal.automations', 'created_by');
-- Dropping the old column dropped this index with it.
CREATE INDEX conversations_assigned_idx ON portal.conversations (assigned_to) WHERE status = 'open';

-- 3. The audit log. Old rows keep their time, action and details. An address that is not a valid network address is
--    left empty, and a user target is given the person's new id.
CREATE FUNCTION pg_temp.safe_inet(value text) RETURNS inet LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN value::inet;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END
$$;

INSERT INTO audit_log (occurred_at, actor_id, actor_email, action, target_type, target_id, details, ip)
SELECT a.created_at, m.new_id, a.actor_email,
       CASE WHEN a.action ~ '^[a-z][a-z0-9_.]{1,63}$' THEN a.action ELSE 'legacy.action' END,
       a.target_type,
       CASE WHEN a.target_type = 'user' THEN COALESCE(tm.new_id::text, a.target_id) ELSE a.target_id END,
       CASE WHEN a.action ~ '^[a-z][a-z0-9_.]{1,63}$' THEN a.details ELSE a.details || jsonb_build_object('legacy_action', a.action) END,
       pg_temp.safe_inet(a.ip)
  FROM portal.audit_log a
  LEFT JOIN user_id_map m ON m.old_id = a.actor_id
  LEFT JOIN user_id_map tm ON a.target_type = 'user' AND tm.old_id::text = a.target_id
 ORDER BY a.created_at, a.id;

-- 4. The old tables and the secrets that only the old sign-in used.
DROP TABLE portal.audit_log;
DROP TABLE portal.sessions;
DROP TABLE portal.users;
DELETE FROM portal.app_secrets WHERE key IN ('session_secret', 'setup_code');
