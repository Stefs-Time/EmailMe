-- Licensing under the Axiom Licence Validation Spec v1 (docs/LICENSING.md).
--
-- The spec's reference client keeps three things per installation: a random installation ID, the last signed answer
-- and the latest issue time it has accepted. On a desktop that is a file; a hosted app has no disk that survives a
-- deploy, so they are kept here. The installation ID must survive deploys and be shared by every replica: a new ID
-- would take another seat on the licence each time.
--
-- Nothing here is secret: the token is a signed answer that only this installation and licence key can use.
CREATE TABLE licence_installation (
  id           SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  instance_id  UUID NOT NULL,
  token        TEXT CHECK (token IS NULL OR length(token) <= 8192),
  last_seen    BIGINT NOT NULL DEFAULT 0 CHECK (last_seen >= 0),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- licence_state (001_core.sql) held the answers of the older, unsigned check. It is no longer read or written.
-- It stays for now so that rolling back to framework 2.x needs no database change; a later migration drops it.
COMMENT ON TABLE licence_state IS 'Unused since framework 3.0.0 (replaced by licence_installation). To be dropped.';
