-- Per-account sign-in limit. One row per email address that has recently been tried, whether or not an account
-- exists for it, so the limit never reveals which emails have accounts. A successful sign-in or an admin password reset
-- removes the row; rows untouched for a day are pruned by the app.
CREATE TABLE login_throttle (
  email              TEXT PRIMARY KEY CHECK (length(email) BETWEEN 3 AND 254),
  attempts           INTEGER NOT NULL CHECK (attempts > 0),
  window_started_at  TIMESTAMPTZ NOT NULL,
  locked_until       TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX login_throttle_updated_at_idx ON login_throttle (updated_at);
