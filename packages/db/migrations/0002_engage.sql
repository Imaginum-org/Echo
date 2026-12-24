-- v1 phase 1 (Engage): one inbox for mentions, replies, DMs and questions to the community bots.
CREATE TABLE IF NOT EXISTS inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('mention', 'reply', 'dm', 'question')),
  external_id text NOT NULL,
  author_id text NOT NULL,
  author_name text NOT NULL DEFAULT '',
  -- Where it was said: a group or server channel name, or "Direct message".
  place text NOT NULL DEFAULT '',
  text text NOT NULL,
  url text,
  -- What the platform needs to send a reply (chat and message IDs, post URIs and so on).
  reply_ref jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'drafting',
  reply text NOT NULL DEFAULT '',
  check_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  attempts integer NOT NULL DEFAULT 0,
  reply_external_id text,
  reply_url text,
  error text,
  review_chat_id text,
  review_message_id bigint,
  replied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, external_id)
);
CREATE INDEX IF NOT EXISTS inbox_received_idx ON inbox (received_at DESC);
CREATE INDEX IF NOT EXISTS inbox_author_idx ON inbox (platform, author_id, received_at);
CREATE INDEX IF NOT EXISTS inbox_status_idx ON inbox (status);

CREATE TABLE IF NOT EXISTS inbox_events (
  id bigserial PRIMARY KEY,
  item_id uuid NOT NULL REFERENCES inbox (id) ON DELETE CASCADE,
  kind text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inbox_events_item_idx ON inbox_events (item_id, at);

-- Instagram posts carry an image card, saved under data/media.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS image text;
