-- Images embedded in a reply (<img src="cid:...">) are attachments with a Content-ID.
-- Keeping it lets the Inbox show them in place instead of only listing them.
ALTER TABLE portal.inbox_attachments ADD COLUMN IF NOT EXISTS content_id TEXT;
