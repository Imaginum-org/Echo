-- v1 phase 3 (Learn): engagement snapshots for published posts, and suggestions from the learning loop.

-- One row per reading. A count is NULL when the platform doesn't report it (for example views on Bluesky).
CREATE TABLE IF NOT EXISTS post_metrics (
  id bigserial PRIMARY KEY,
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  likes integer,
  reposts integer,
  replies integer,
  quotes integer,
  views integer,
  clicks integer,
  -- Everything else the platform returned (reach, saves and so on), for later use.
  raw jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS post_metrics_post_at_idx ON post_metrics (post_id, at DESC);

-- The newest snapshot of each post.
CREATE OR REPLACE VIEW post_metrics_latest AS
  SELECT DISTINCT ON (post_id) id, post_id, at, likes, reposts, replies, quotes, views, clicks, raw
  FROM post_metrics
  ORDER BY post_id, at DESC;

-- Changes the learning loop proposes (such as moving a posting slot). Nothing changes until you apply one,
-- unless you allow automatic changes on full auto. `key` identifies the change, so a dismissed one stays dismissed.
CREATE TABLE IF NOT EXISTS learn_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  key text NOT NULL UNIQUE,
  title text NOT NULL,
  detail text NOT NULL DEFAULT '',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed', 'expired')),
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS learn_suggestions_status_idx ON learn_suggestions (status, created_at DESC);
