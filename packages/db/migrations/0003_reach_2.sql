-- Reach, part 2: newsletter deliveries per channel, so an issue can also go out as a short
-- Telegram or Discord digest to people subscribed there. Still one delivery per person, issue and channel.
ALTER TABLE newsletter_deliveries ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'email';
ALTER TABLE newsletter_deliveries DROP CONSTRAINT IF EXISTS newsletter_deliveries_channel_check;
ALTER TABLE newsletter_deliveries ADD CONSTRAINT newsletter_deliveries_channel_check CHECK (channel IN ('email', 'telegram', 'discord'));
ALTER TABLE newsletter_deliveries DROP CONSTRAINT IF EXISTS newsletter_deliveries_issue_id_contact_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS newsletter_deliveries_issue_contact_channel_key ON newsletter_deliveries (issue_id, contact_id, channel);
DROP INDEX IF EXISTS newsletter_deliveries_queue_idx;
CREATE INDEX IF NOT EXISTS newsletter_deliveries_queue_idx ON newsletter_deliveries (issue_id, channel, status, next_attempt_at);
