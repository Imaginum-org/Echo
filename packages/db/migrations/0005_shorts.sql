-- YouTube Shorts: the rendered video for each YouTube post. The script itself (title, on-screen
-- lines, description) is the post body, so edits and checks work as for any other post.
CREATE TABLE IF NOT EXISTS shorts (
  post_id uuid PRIMARY KEY REFERENCES posts (id) ON DELETE CASCADE,
  -- File names under data/media: <post id>.mp4 and its poster frame <post id>.jpg.
  video text,
  poster text,
  -- Hash of what the current video shows (on-screen lines and brand); a different hash means re-render.
  render_key text,
  duration_s real,
  rendered_at timestamptz,
  -- The last render that failed, so the same text isn't retried every minute.
  failed_key text,
  error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
