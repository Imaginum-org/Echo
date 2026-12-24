CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sources (
  id serial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('text', 'url')),
  title text NOT NULL,
  url text,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sources_url_idx ON sources (url) WHERE url IS NOT NULL;

-- 768 dimensions = nomic-embed-text. Changing the embedding model needs a new migration.
CREATE TABLE IF NOT EXISTS chunks (
  id serial PRIMARY KEY,
  source_id integer NOT NULL REFERENCES sources (id) ON DELETE CASCADE,
  position integer NOT NULL,
  content text NOT NULL,
  embedding vector(768) NOT NULL
);
CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL,
  slot_at timestamptz NOT NULL,
  theme text NOT NULL,
  body text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'drafting',
  check_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  attempts integer NOT NULL DEFAULT 0,
  external_id text,
  external_url text,
  error text,
  review_chat_id text,
  review_message_id bigint,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, slot_at)
);
CREATE INDEX IF NOT EXISTS posts_slot_idx ON posts (slot_at);
CREATE INDEX IF NOT EXISTS posts_status_idx ON posts (status);

CREATE TABLE IF NOT EXISTS post_events (
  id bigserial PRIMARY KEY,
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  kind text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS post_events_post_idx ON post_events (post_id, at);
