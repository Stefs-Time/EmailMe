-- Outgoing email. A message is written here, in the same transaction as the change it is about, and sent afterwards by
-- the app, with retries. Bodies are cleared once sent; rows are deleted 30 days after they are sent or given up on.
CREATE TABLE email_outbox (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_.]{1,63}$'),
  to_address       TEXT NOT NULL CHECK (length(to_address) BETWEEN 3 AND 254),
  subject          TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
  text_body        TEXT,
  html_body        TEXT,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at          TIMESTAMPTZ,
  CHECK (status <> 'pending' OR text_body IS NOT NULL),
  CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);
-- The sender's query: due messages, oldest first.
CREATE INDEX email_outbox_due_idx ON email_outbox (next_attempt_at, id) WHERE status = 'pending';
-- Pruning finished messages.
CREATE INDEX email_outbox_finished_idx ON email_outbox (created_at) WHERE status <> 'pending';
