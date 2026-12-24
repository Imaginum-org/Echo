import type { Db } from "./client";
import type { Platform } from "./settings";

export const POST_STATUSES = [
  "drafting",
  "pending_review",
  "needs_attention",
  "approved",
  "rejected",
  "publishing",
  "published",
  "failed",
  "skipped",
] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export interface Post {
  id: string;
  platform: Platform;
  slot_at: Date;
  theme: string;
  body: string;
  status: PostStatus;
  check_notes: string[];
  attempts: number;
  external_id: string | null;
  external_url: string | null;
  error: string | null;
  review_chat_id: string | null;
  review_message_id: string | null;
  published_at: Date | null;
  /** File name of the image card under data/media (Instagram posts). */
  image: string | null;
  created_at: Date;
  updated_at: Date;
}

/** Creates a planned post for a slot; returns null when that slot already has one. */
export async function insertPlannedPost(
  db: Db,
  p: { platform: Platform; slotAt: Date; theme: string },
): Promise<Post | null> {
  const { rows } = await db.query<Post>(
    `INSERT INTO posts (platform, slot_at, theme) VALUES ($1, $2, $3)
     ON CONFLICT (platform, slot_at) DO NOTHING RETURNING *`,
    [p.platform, p.slotAt.toISOString(), p.theme],
  );
  return rows[0] ?? null;
}

export async function getPost(db: Db, id: string): Promise<Post | null> {
  const { rows } = await db.query<Post>("SELECT * FROM posts WHERE id = $1", [id]);
  return rows[0] ?? null;
}

const PATCHABLE = [
  "body",
  "status",
  "check_notes",
  "attempts",
  "external_id",
  "external_url",
  "error",
  "review_chat_id",
  "review_message_id",
  "published_at",
  "image",
] as const;
export type PostPatch = Partial<Pick<Post, (typeof PATCHABLE)[number]>>;

function toParam(key: string, v: unknown): unknown {
  if (key === "check_notes") return JSON.stringify(v);
  if (v instanceof Date) return v.toISOString();
  return v;
}

/**
 * Updates a post. With `onlyFrom`, the update happens only while the post is in one of those
 * statuses, which keeps a reject and a publish from racing. Returns the updated post, or null.
 */
export async function updatePost(
  db: Db,
  id: string,
  patch: PostPatch,
  onlyFrom?: PostStatus[],
): Promise<Post | null> {
  const keys = PATCHABLE.filter((k) => k in patch);
  if (!keys.length) return getPost(db, id);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const params: unknown[] = [id, ...keys.map((k) => toParam(k, patch[k]))];
  let where = "id = $1";
  if (onlyFrom) {
    params.push(onlyFrom);
    where += ` AND status = ANY($${params.length})`;
  }
  const { rows } = await db.query<Post>(
    `UPDATE posts SET ${sets.join(", ")}, updated_at = now() WHERE ${where} RETURNING *`,
    params,
  );
  return rows[0] ?? null;
}

export async function listPosts(db: Db, opts: { from?: Date; limit?: number } = {}): Promise<Post[]> {
  const { rows } = await db.query<Post>(
    "SELECT * FROM posts WHERE slot_at >= $1 ORDER BY slot_at ASC, platform ASC LIMIT $2",
    [(opts.from ?? new Date(Date.now() - 2 * 86400_000)).toISOString(), opts.limit ?? 100],
  );
  return rows;
}

/** The latest published or approved bodies on a platform, so the writer can avoid repeating itself. */
export async function recentBodies(db: Db, platform: Platform, n = 8): Promise<string[]> {
  const { rows } = await db.query<{ body: string }>(
    `SELECT body FROM posts WHERE platform = $1 AND body <> '' AND status IN ('published','approved','pending_review')
     ORDER BY slot_at DESC LIMIT $2`,
    [platform, n],
  );
  return rows.map((r) => r.body);
}

export async function addEvent(db: Db, postId: string, kind: string, detail: object = {}): Promise<void> {
  await db.query("INSERT INTO post_events (post_id, kind, detail) VALUES ($1, $2, $3)", [
    postId,
    kind,
    JSON.stringify(detail),
  ]);
}
