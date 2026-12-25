import { z } from "zod";
import type { Db } from "./client";
import type { Platform } from "./settings";
import { getState, setState } from "./settings";

// ── Engagement snapshots ───────────────────────────────────────────────────

/** Counts read from a platform. Leave a count out (or null) when the platform doesn't report it. */
export interface MetricValues {
  likes?: number | null;
  reposts?: number | null;
  replies?: number | null;
  quotes?: number | null;
  views?: number | null;
  clicks?: number | null;
  raw?: Record<string, unknown>;
}

export interface PostMetrics {
  id: string;
  post_id: string;
  at: Date;
  likes: number | null;
  reposts: number | null;
  replies: number | null;
  quotes: number | null;
  views: number | null;
  clicks: number | null;
  raw: Record<string, unknown>;
}

const COUNT_MAX = 2_147_483_647;
const count = (v: number | null | undefined) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(COUNT_MAX, Math.max(0, Math.round(v))) : null;

export async function insertPostMetrics(db: Db, postId: string, m: MetricValues, at = new Date()): Promise<void> {
  await db.query(
    `INSERT INTO post_metrics (post_id, at, likes, reposts, replies, quotes, views, clicks, raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      postId,
      at.toISOString(),
      count(m.likes),
      count(m.reposts),
      count(m.replies),
      count(m.quotes),
      count(m.views),
      count(m.clicks),
      JSON.stringify(m.raw ?? {}),
    ],
  );
}

/** Every snapshot of one post, oldest first. */
export async function metricsHistory(db: Db, postId: string): Promise<PostMetrics[]> {
  const { rows } = await db.query<PostMetrics>("SELECT * FROM post_metrics WHERE post_id = $1 ORDER BY at ASC", [postId]);
  return rows;
}

/** A published post with its newest snapshot (the counts are null when it hasn't been read yet). */
export interface PublishedPost {
  id: string;
  platform: Platform;
  theme: string;
  body: string;
  slot_at: Date;
  published_at: Date;
  external_id: string | null;
  external_url: string | null;
  metrics_at: Date | null;
  likes: number | null;
  reposts: number | null;
  replies: number | null;
  quotes: number | null;
  views: number | null;
  clicks: number | null;
  raw: Record<string, unknown> | null;
}

/** Published posts in [from, to), newest first, each with its newest snapshot. */
export async function listPublishedPosts(db: Db, opts: { from: Date; to?: Date }): Promise<PublishedPost[]> {
  const { rows } = await db.query<PublishedPost>(
    `SELECT p.id, p.platform, p.theme, p.body, p.slot_at, p.published_at, p.external_id, p.external_url,
            m.at AS metrics_at, m.likes, m.reposts, m.replies, m.quotes, m.views, m.clicks, m.raw
     FROM posts p LEFT JOIN post_metrics_latest m ON m.post_id = p.id
     WHERE p.status = 'published' AND p.published_at IS NOT NULL
       AND p.published_at >= $1 AND p.published_at < $2
     ORDER BY p.published_at DESC`,
    [opts.from.toISOString(), (opts.to ?? new Date(Date.now() + 60_000)).toISOString()],
  );
  return rows;
}

/**
 * The bodies of the best-performing published posts on one platform in the last `days` days, best
 * first (likes + 2 × reposts and quotes + 3 × replies, the same weights as the learning loop). For
 * giving the writer examples of what has worked.
 */
export async function topPostBodies(db: Db, platform: Platform, n = 3, days = 90): Promise<string[]> {
  const { rows } = await db.query<{ body: string }>(
    `SELECT p.body FROM posts p JOIN post_metrics_latest m ON m.post_id = p.id
     WHERE p.platform = $1 AND p.status = 'published' AND p.body <> ''
       AND p.published_at > now() - make_interval(days => $3)
     ORDER BY COALESCE(m.likes, 0) + 2 * (COALESCE(m.reposts, 0) + COALESCE(m.quotes, 0)) + 3 * COALESCE(m.replies, 0) DESC,
              p.published_at DESC
     LIMIT $2`,
    [platform, n, days],
  );
  return rows.map((r) => r.body);
}

export interface DuePost {
  id: string;
  platform: Platform;
  external_id: string;
  external_url: string | null;
  published_at: Date;
  last_at: Date | null;
}

/** How often a post's counts are read: often while it's new, daily for two weeks, then never. */
export const METRICS_SCHEDULE = {
  freshHours: 48,
  freshEveryMinutes: 110, // about every 2 hours with an hourly job
  dailyForDays: 14,
  dailyEveryMinutes: 23 * 60,
} as const;

/**
 * Published posts whose counts should be read now. With `all`, every post inside the two-week
 * window is due (the dashboard's "Sync now").
 */
export async function postsDueForMetrics(db: Db, now = new Date(), all = false): Promise<DuePost[]> {
  const s = METRICS_SCHEDULE;
  const { rows } = await db.query<DuePost>(
    `SELECT p.id, p.platform, p.external_id, p.external_url, p.published_at, l.at AS last_at
     FROM posts p
     LEFT JOIN LATERAL (SELECT at FROM post_metrics m WHERE m.post_id = p.id ORDER BY at DESC LIMIT 1) l ON true
     WHERE p.status = 'published' AND p.external_id IS NOT NULL AND p.published_at IS NOT NULL
       AND p.published_at > $1::timestamptz - make_interval(days => $3)
       AND (
         $2::boolean OR l.at IS NULL
         OR (p.published_at > $1::timestamptz - make_interval(hours => $4)
             AND l.at <= $1::timestamptz - make_interval(mins => $5))
         OR l.at <= $1::timestamptz - make_interval(mins => $6)
       )
     ORDER BY p.published_at DESC`,
    [now.toISOString(), all, s.dailyForDays, s.freshHours, s.freshEveryMinutes, s.dailyEveryMinutes],
  );
  return rows;
}

// ── Sync status per platform ───────────────────────────────────────────────

export interface MetricsSyncStatus {
  /** When the platform was last tried. */
  at: string;
  ok: boolean;
  /** Posts read in that run. */
  synced: number;
  error?: string;
  /** Things that worked only partly, such as insights the token isn't allowed to read. */
  warnings?: string[];
  lastOkAt?: string;
}

const SYNC_KEY = "learn:sync";

export async function getMetricsSyncStatus(db: Db): Promise<Partial<Record<Platform, MetricsSyncStatus>>> {
  return (await getState<Partial<Record<Platform, MetricsSyncStatus>>>(db, SYNC_KEY)) ?? {};
}

export async function setMetricsSyncStatus(
  db: Db,
  updates: Partial<Record<Platform, MetricsSyncStatus>>,
): Promise<Partial<Record<Platform, MetricsSyncStatus>>> {
  const current = await getMetricsSyncStatus(db);
  const next = { ...current };
  for (const [platform, status] of Object.entries(updates) as [Platform, MetricsSyncStatus][]) {
    const prev = current[platform];
    next[platform] = { ...status, lastOkAt: status.ok ? status.at : prev?.lastOkAt };
  }
  await setState(db, SYNC_KEY, next);
  return next;
}

// ── Learning settings (their own row, key "learning") ──────────────────────

export const LearningSettingsSchema = z
  .object({
    /** Off: counts are still read and shown, but the planner ignores them and no suggestions are made. */
    enabled: z.boolean().default(true),
    /** Scored posts a theme or posting time needs before it counts. */
    minSamples: z.number().int().min(2).max(100).default(5),
    /** Bounds of the learned theme multiplier. */
    minMultiplier: z.number().min(0.1).max(1).default(0.5),
    maxMultiplier: z.number().min(1).max(10).default(2),
    /** On full auto only: apply slot suggestions without asking (at most one a week). */
    autoApplySlots: z.boolean().default(false),
  })
  .refine((s) => s.minMultiplier <= s.maxMultiplier, { message: "The lowest multiplier must not be above the highest." });
export type LearningSettings = z.infer<typeof LearningSettingsSchema>;

const LEARNING_KEY = "learning";

export async function getLearningSettings(db: Db): Promise<LearningSettings> {
  const { rows } = await db.query<{ value: unknown }>("SELECT value FROM settings WHERE key = $1", [LEARNING_KEY]);
  const parsed = LearningSettingsSchema.safeParse(rows[0]?.value ?? {});
  return parsed.success ? parsed.data : LearningSettingsSchema.parse({});
}

export async function saveLearningSettings(db: Db, settings: LearningSettings): Promise<LearningSettings> {
  const value = LearningSettingsSchema.parse(settings);
  await db.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [LEARNING_KEY, JSON.stringify(value)],
  );
  return value;
}

// ── Suggestions ────────────────────────────────────────────────────────────

export const SUGGESTION_STATUSES = ["pending", "applied", "dismissed", "expired"] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

export interface Suggestion<P = Record<string, unknown>> {
  id: string;
  kind: string;
  key: string;
  title: string;
  detail: string;
  payload: P;
  status: SuggestionStatus;
  decided_by: string | null;
  decided_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface NewSuggestion {
  kind: string;
  key: string;
  title: string;
  detail: string;
  payload: Record<string, unknown>;
}

/**
 * Saves the suggestions the learning loop made this run. A new key becomes pending; a pending or
 * expired one is refreshed (and pending again); an applied or dismissed one is left alone. Pending
 * suggestions of the same kinds that weren't made again are marked expired. Returns the ones that are new.
 */
export async function syncSuggestions(db: Db, kinds: string[], items: NewSuggestion[]): Promise<Suggestion[]> {
  const fresh: Suggestion[] = [];
  for (const s of items) {
    const { rows } = await db.query<Suggestion & { inserted: boolean }>(
      `INSERT INTO learn_suggestions (kind, key, title, detail, payload) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (key) DO UPDATE SET title = EXCLUDED.title, detail = EXCLUDED.detail, payload = EXCLUDED.payload,
         status = 'pending', updated_at = now()
       WHERE learn_suggestions.status IN ('pending', 'expired')
       RETURNING *, (xmax = 0) AS inserted`,
      [s.kind, s.key, s.title, s.detail, JSON.stringify(s.payload)],
    );
    const row = rows[0];
    if (row?.inserted) {
      const { inserted: _, ...rest } = row;
      fresh.push(rest);
    }
  }
  await db.query(
    `UPDATE learn_suggestions SET status = 'expired', updated_at = now()
     WHERE status = 'pending' AND kind = ANY($1) AND NOT (key = ANY($2))`,
    [kinds, items.map((i) => i.key)],
  );
  return fresh;
}

export async function listSuggestions(
  db: Db,
  opts: { statuses?: SuggestionStatus[]; limit?: number } = {},
): Promise<Suggestion[]> {
  const { rows } = await db.query<Suggestion>(
    `SELECT * FROM learn_suggestions WHERE status = ANY($1) ORDER BY COALESCE(decided_at, created_at) DESC LIMIT $2`,
    [opts.statuses ?? ["pending"], opts.limit ?? 50],
  );
  return rows;
}

export async function getSuggestion(db: Db, id: string): Promise<Suggestion | null> {
  const { rows } = await db.query<Suggestion>("SELECT * FROM learn_suggestions WHERE id = $1", [id]);
  return rows[0] ?? null;
}

/** Changes a suggestion's status, only while it is pending. Returns it, or null if it wasn't pending. */
export async function decideSuggestion(
  db: Db,
  id: string,
  status: Exclude<SuggestionStatus, "pending">,
  by: string,
): Promise<Suggestion | null> {
  const { rows } = await db.query<Suggestion>(
    `UPDATE learn_suggestions SET status = $2, decided_by = $3, decided_at = now(), updated_at = now()
     WHERE id = $1 AND status = 'pending' RETURNING *`,
    [id, status, by],
  );
  return rows[0] ?? null;
}
