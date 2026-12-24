import type { Db } from "./client";

/** Platforms the inbox collects from: the community bots and the mention feeds. */
export const INBOX_PLATFORMS = ["discord", "telegram", "bluesky", "mastodon"] as const;
export type InboxPlatform = (typeof INBOX_PLATFORMS)[number];

export const INBOX_KINDS = ["mention", "reply", "dm", "question"] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];

export const INBOX_STATUSES = [
  "drafting",
  "pending_review",
  "needs_attention",
  "approved",
  "sending",
  "replied",
  "failed",
  "dismissed",
  "ignored",
] as const;
export type InboxStatus = (typeof INBOX_STATUSES)[number];

export interface InboxItem {
  id: string;
  platform: InboxPlatform;
  kind: InboxKind;
  external_id: string;
  author_id: string;
  author_name: string;
  place: string;
  text: string;
  url: string | null;
  reply_ref: Record<string, unknown>;
  received_at: Date;
  status: InboxStatus;
  reply: string;
  check_notes: string[];
  attempts: number;
  reply_external_id: string | null;
  reply_url: string | null;
  error: string | null;
  review_chat_id: string | null;
  review_message_id: string | null;
  replied_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface NewInboxItem {
  platform: InboxPlatform;
  kind: InboxKind;
  externalId: string;
  authorId: string;
  authorName: string;
  place: string;
  text: string;
  url?: string;
  replyRef: Record<string, unknown>;
  receivedAt?: Date;
  status?: InboxStatus;
  error?: string;
}

/** Saves an incoming message; returns null when it was already saved (platforms resend and polls overlap). */
export async function insertInboxItem(db: Db, m: NewInboxItem): Promise<InboxItem | null> {
  const { rows } = await db.query<InboxItem>(
    `INSERT INTO inbox (platform, kind, external_id, author_id, author_name, place, text, url, reply_ref, received_at, status, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (platform, external_id) DO NOTHING RETURNING *`,
    [
      m.platform,
      m.kind,
      m.externalId,
      m.authorId,
      m.authorName,
      m.place,
      m.text,
      m.url ?? null,
      JSON.stringify(m.replyRef),
      (m.receivedAt ?? new Date()).toISOString(),
      m.status ?? "drafting",
      m.error ?? null,
    ],
  );
  return rows[0] ?? null;
}

export async function getInboxItem(db: Db, id: string): Promise<InboxItem | null> {
  const { rows } = await db.query<InboxItem>("SELECT * FROM inbox WHERE id = $1", [id]);
  return rows[0] ?? null;
}

const PATCHABLE = [
  "status",
  "reply",
  "check_notes",
  "attempts",
  "reply_external_id",
  "reply_url",
  "error",
  "review_chat_id",
  "review_message_id",
  "replied_at",
] as const;
export type InboxPatch = Partial<Pick<InboxItem, (typeof PATCHABLE)[number]>>;

/** Updates an item; with `onlyFrom`, only while it is in one of those statuses. Returns the item or null. */
export async function updateInboxItem(
  db: Db,
  id: string,
  patch: InboxPatch,
  onlyFrom?: InboxStatus[],
): Promise<InboxItem | null> {
  const keys = PATCHABLE.filter((k) => k in patch);
  if (!keys.length) return getInboxItem(db, id);
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const params: unknown[] = [
    id,
    ...keys.map((k) => {
      const v = patch[k];
      if (k === "check_notes") return JSON.stringify(v);
      return v instanceof Date ? v.toISOString() : v;
    }),
  ];
  let where = "id = $1";
  if (onlyFrom) {
    params.push(onlyFrom);
    where += ` AND status = ANY($${params.length})`;
  }
  const { rows } = await db.query<InboxItem>(
    `UPDATE inbox SET ${sets.join(", ")}, updated_at = now() WHERE ${where} RETURNING *`,
    params,
  );
  return rows[0] ?? null;
}

export async function listInbox(db: Db, opts: { limit?: number; statuses?: InboxStatus[] } = {}): Promise<InboxItem[]> {
  const params: unknown[] = [opts.limit ?? 100];
  let where = "";
  if (opts.statuses) {
    params.push(opts.statuses);
    where = "WHERE status = ANY($2)";
  }
  const { rows } = await db.query<InboxItem>(`SELECT * FROM inbox ${where} ORDER BY received_at DESC LIMIT $1`, params);
  return rows;
}

/** How many messages one person sent on a platform since a time, for the per-person hourly limit. */
export async function countFromAuthor(db: Db, platform: InboxPlatform, authorId: string, since: Date): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM inbox WHERE platform = $1 AND author_id = $2 AND received_at >= $3",
    [platform, authorId, since.toISOString()],
  );
  return rows[0]?.n ?? 0;
}

export async function addInboxEvent(db: Db, itemId: string, kind: string, detail: object = {}): Promise<void> {
  await db.query("INSERT INTO inbox_events (item_id, kind, detail) VALUES ($1, $2, $3)", [
    itemId,
    kind,
    JSON.stringify(detail),
  ]);
}
