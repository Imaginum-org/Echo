-- v1 phase 2 (Reach): contacts with consent records, opt-in channels and an email newsletter.

-- People who agreed to hear from you. Email is stored lower-cased and trimmed.
CREATE TABLE IF NOT EXISTS contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL DEFAULT '',
  email text,
  telegram_user_id text,
  telegram_chat_id text,
  discord_user_id text,
  -- How the contact first reached the app: manual | import | form | telegram | discord.
  source text NOT NULL DEFAULT 'manual',
  tags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS contacts_email_key ON contacts (email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS contacts_telegram_key ON contacts (telegram_user_id) WHERE telegram_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS contacts_discord_key ON contacts (discord_user_id) WHERE discord_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS contacts_created_idx ON contacts (created_at DESC);

-- The current consent per person and channel. The full history is in consent_events.
CREATE TABLE IF NOT EXISTS consents (
  contact_id uuid NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'telegram', 'discord')),
  status text NOT NULL CHECK (status IN ('pending', 'subscribed', 'unsubscribed')),
  source text NOT NULL,
  -- A plain note on how they agreed, such as "Telegram /subscribe in private chat".
  evidence text NOT NULL,
  ip_hash text,
  -- When the last double opt-in email went out, to limit resends.
  confirm_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (contact_id, channel)
);
CREATE INDEX IF NOT EXISTS consents_channel_status_idx ON consents (channel, status);

-- Append-only log of every consent change. Rows are never updated.
CREATE TABLE IF NOT EXISTS consent_events (
  id bigserial PRIMARY KEY,
  contact_id uuid NOT NULL REFERENCES contacts (id) ON DELETE CASCADE,
  channel text NOT NULL,
  status text NOT NULL,
  source text NOT NULL,
  evidence text NOT NULL,
  ip_hash text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS consent_events_contact_idx ON consent_events (contact_id, at);
CREATE OR REPLACE RULE consent_events_no_update AS ON UPDATE TO consent_events DO INSTEAD NOTHING;

-- SHA-256 hashes of email addresses that must never get newsletter mail again (unsubscribed or
-- deleted). They hold no personal details, so they stay after a contact is deleted.
CREATE TABLE IF NOT EXISTS suppressions (
  email_hash text PRIMARY KEY,
  reason text NOT NULL CHECK (reason IN ('unsubscribed', 'deleted', 'bounced', 'complained')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS newsletter_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'drafting' CHECK (
    status IN ('drafting', 'needs_attention', 'pending_review', 'approved', 'sending', 'sent', 'rejected', 'failed')
  ),
  subject text NOT NULL DEFAULT '',
  preheader text NOT NULL DEFAULT '',
  -- Markdown. Rendered to HTML and plain text when sent.
  body text NOT NULL DEFAULT '',
  check_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- The cadence slot this issue was made for (null for an extra issue drafted by hand).
  slot_at timestamptz,
  -- When it goes out. The owner can change it.
  scheduled_at timestamptz,
  -- The posts it covers: published after covers_from and up to covers_to.
  covers_from timestamptz,
  covers_to timestamptz,
  recipients integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  skipped_count integer NOT NULL DEFAULT 0,
  error text,
  started_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS newsletter_issues_slot_key ON newsletter_issues (slot_at) WHERE slot_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS newsletter_issues_created_idx ON newsletter_issues (created_at DESC);

-- One row per issue and contact; the unique key is what stops a second send to the same person.
-- A deleted contact's rows keep their outcome but lose the link to the person.
CREATE TABLE IF NOT EXISTS newsletter_deliveries (
  id bigserial PRIMARY KEY,
  issue_id uuid NOT NULL REFERENCES newsletter_issues (id) ON DELETE CASCADE,
  contact_id uuid REFERENCES contacts (id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  message_id text,
  error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issue_id, contact_id)
);
CREATE INDEX IF NOT EXISTS newsletter_deliveries_queue_idx ON newsletter_deliveries (issue_id, status, next_attempt_at);
