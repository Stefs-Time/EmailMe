-- A/B tests (subject line) and automations (email series).
--
-- A/B test: a share of the audience is split evenly between subject A
-- (campaigns.subject) and subject B; after the wait, the subject with more
-- unique opens (or clicks) goes to everyone else. The rest of the audience is
-- frozen with the campaign like any recipient, but held (next_attempt_at =
-- infinity) until the winner is known.
ALTER TABLE portal.campaigns
  ADD COLUMN ab_enabled      BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN ab_subject_b    TEXT NOT NULL DEFAULT '',
  ADD COLUMN ab_test_percent INTEGER NOT NULL DEFAULT 20 CHECK (ab_test_percent BETWEEN 10 AND 100),
  ADD COLUMN ab_metric       TEXT NOT NULL DEFAULT 'opens' CHECK (ab_metric IN ('opens', 'clicks')),
  ADD COLUMN ab_wait_hours   INTEGER NOT NULL DEFAULT 4 CHECK (ab_wait_hours BETWEEN 1 AND 72),
  ADD COLUMN ab_winner       CHAR(1) CHECK (ab_winner IN ('a', 'b')),
  ADD COLUMN ab_decided_at   TIMESTAMPTZ,
  ADD COLUMN ab_decision     JSONB;

-- Which subject a recipient got: 'a' / 'b' in the test, the winner afterwards; NULL without a test.
ALTER TABLE portal.messages ADD COLUMN variant CHAR(1) CHECK (variant IN ('a', 'b'));

-- Automations: a series of emails sent to everyone who joins a list, each a
-- set time after the previous one. Each email is stored as a campaign row
-- (automation_id set) so the editor, rendering, tracking, unsubscribe links
-- and reports are the same as for campaigns. Its campaign_lists row is the
-- automation's list, so the usual send-time checks apply: someone who leaves
-- the list, unsubscribes or is suppressed gets nothing more.
CREATE TABLE portal.automations (
    id              SERIAL PRIMARY KEY,
    name            TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused')),
    trigger         TEXT NOT NULL DEFAULT 'list_joined' CHECK (trigger IN ('list_joined')),
    list_id         INTEGER REFERENCES portal.lists(id) ON DELETE RESTRICT,
    -- Only people who join after this moment start the series (set on first activation).
    starts_from     TIMESTAMPTZ,
    created_by      UUID REFERENCES portal.users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE portal.campaigns ADD COLUMN automation_id INTEGER REFERENCES portal.automations(id) ON DELETE CASCADE;
CREATE INDEX campaigns_automation_idx ON portal.campaigns (automation_id) WHERE automation_id IS NOT NULL;

CREATE TABLE portal.automation_steps (
    id              SERIAL PRIMARY KEY,
    automation_id   INTEGER NOT NULL REFERENCES portal.automations(id) ON DELETE CASCADE,
    campaign_id     INTEGER NOT NULL UNIQUE REFERENCES portal.campaigns(id) ON DELETE CASCADE,
    position        INTEGER NOT NULL,
    -- Hours after joining (first email) or after the previous email was sent.
    delay_hours     INTEGER NOT NULL DEFAULT 0 CHECK (delay_hours BETWEEN 0 AND 8760),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (automation_id, position) DEFERRABLE INITIALLY DEFERRED
);

-- One row per person per automation: the series runs once per person.
CREATE TABLE portal.automation_enrolments (
    automation_id   INTEGER NOT NULL REFERENCES portal.automations(id) ON DELETE CASCADE,
    contact_id      INTEGER NOT NULL REFERENCES portal.contacts(id) ON DELETE CASCADE,
    joined_at       TIMESTAMPTZ NOT NULL,
    enrolled_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (automation_id, contact_id)
);
CREATE INDEX automation_enrolments_joined_idx ON portal.automation_enrolments (automation_id, joined_at);

-- A/B decisions and step scheduling look up recipients by campaign and contact.
CREATE INDEX IF NOT EXISTS tracking_message_idx ON portal.tracking_events (message_id, kind);
