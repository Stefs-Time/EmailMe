-- Axiom framework core schema: sessions, users, the append-only audit log and the cached licence state.

-- Sessions for express-session (connect-pg-simple's table, created here so the app never needs DDL rights at runtime).
CREATE TABLE session (
  sid    VARCHAR NOT NULL PRIMARY KEY,
  sess   JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);
CREATE INDEX session_expire_idx ON session (expire);

-- Roles: support = Axiom support staff, admin = the customer's administrator, staff = day-to-day users,
-- viewer = read only. Keep this list in step with ROLES in src/config.js.
CREATE TABLE users (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email                 TEXT NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  full_name             TEXT NOT NULL CHECK (length(full_name) BETWEEN 1 AND 120),
  password_hash         TEXT NOT NULL,
  role                  TEXT NOT NULL CHECK (role IN ('support', 'admin', 'staff', 'viewer')),
  is_active             BOOLEAN NOT NULL DEFAULT true,
  must_change_password  BOOLEAN NOT NULL DEFAULT false,
  last_login_at         TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (email);

-- Who did what and when. Rows are never changed or removed: the triggers below refuse UPDATE, DELETE and TRUNCATE.
-- The actor is stored by id and email (no foreign key), so the record survives whatever happens to the user.
CREATE TABLE audit_log (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id      BIGINT,
  actor_email   TEXT,
  action        TEXT NOT NULL CHECK (action ~ '^[a-z][a-z0-9_.]{1,63}$'),
  target_type   TEXT,
  target_id     TEXT,
  details       JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip            INET,
  request_id    TEXT
);
CREATE INDEX audit_log_occurred_at_idx ON audit_log (occurred_at DESC);
CREATE INDEX audit_log_actor_idx ON audit_log (actor_id, occurred_at DESC);

CREATE FUNCTION audit_log_is_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: % is not allowed', TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;
CREATE TRIGGER audit_log_no_update_delete BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_is_append_only();

-- The last licence answer from the Axiom website, kept so the app keeps working through a short outage (grace period).
CREATE TABLE licence_state (
  id               SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  status           TEXT NOT NULL CHECK (status IN ('active', 'notice', 'suspended', 'revoked', 'expired', 'unknown')),
  valid            BOOLEAN NOT NULL,
  reason           TEXT,
  licence_id       TEXT,
  product_code     TEXT,
  modules          JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at       TIMESTAMPTZ,
  notice_ends_at   TIMESTAMPTZ,
  checked_at       TIMESTAMPTZ,
  last_success_at  TIMESTAMPTZ NOT NULL,
  last_attempt_at  TIMESTAMPTZ NOT NULL,
  last_error       TEXT
);
