import { z } from "zod";
import type { Db } from "./client";
import { DAYS } from "./settings";

// ── Settings (their own row, key "newsletter") ─────────────────────────────

export const CADENCES = ["weekly", "fortnightly", "monthly"] as const;
export type Cadence = (typeof CADENCES)[number];

export const NewsletterSettingsSchema = z.object({
  /** Off: no issue is drafted on a schedule. You can still draft one by hand. */
  enabled: z.boolean().default(false),
  cadence: z.enum(CADENCES).default("weekly"),
  /** Weekly and fortnightly: the day it goes out. */
  day: z.enum(DAYS).default("tue"),
  /** Monthly: the day of the month, 1 to 28. */
  monthDay: z.number().int().min(1).max(28).default(1),
  /** 24-hour HH:MM in the main settings' time zone. */
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM")
    .default("10:00"),
  /** Shown as the sender's name. Empty: the name in MAIL_FROM. */
  fromName: z.string().max(100).default(""),
  replyTo: z.string().max(254).default(""),
  /** Anti-spam laws (CAN-SPAM, CASL and others) require a postal address in every email. */
  postalAddress: z.string().max(500).default(""),
  /** Notes on voice for the intro, such as "start with one line about the week". */
  voiceNotes: z.string().max(2000).default(""),
  /** Emails per batch, and the pause between batches. The default is about 20 a minute. */
  batchSize: z.number().int().min(1).max(500).default(20),
  batchPauseSeconds: z.number().int().min(1).max(3600).default(60),
  /** How many hours before the send time the issue is drafted, so there's time to review it. */
  draftLeadHours: z.number().int().min(1).max(168).default(24),
  /** Also send a short digest as a direct message to people subscribed on these channels. */
  digest: z
    .object({
      telegram: z.boolean().default(false),
      discord: z.boolean().default(false),
    })
    .prefault({}),
});
export type NewsletterSettings = z.infer<typeof NewsletterSettingsSchema>;

const KEY = "newsletter";

export async function getNewsletterSettings(db: Db): Promise<NewsletterSettings> {
  const { rows } = await db.query<{ value: unknown }>("SELECT value FROM settings WHERE key = $1", [KEY]);
  return NewsletterSettingsSchema.parse(rows[0]?.value ?? {});
}

export async function saveNewsletterSettings(db: Db, settings: NewsletterSettings): Promise<NewsletterSettings> {
  const value = NewsletterSettingsSchema.parse(settings);
  await db.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [KEY, JSON.stringify(value)],
  );
  return value;
}

// ── Issues ─────────────────────────────────────────────────────────────────

export const ISSUE_STATUSES = [
  "drafting",
  "needs_attention",
  "pending_review",
  "approved",
  "sending",
  "sent",
  "rejected",
  "failed",
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export interface NewsletterIssue {
  id: string;
  status: IssueStatus;
  subject: string;
  preheader: string;
  body: string;
  check_notes: string[];
  slot_at: Date | null;
  scheduled_at: Date | null;
  covers_from: Date | null;
  covers_to: Date | null;
  recipients: number;
  sent_count: number;
  failed_count: number;
  skipped_count: number;
  error: string | null;
  started_at: Date | null;
  sent_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** Creates an issue in "drafting". Returns null when its cadence slot already has one. */
export async function insertIssue(
  db: Db,
  i: { slotAt?: Date | null; scheduledAt?: Date | null; coversFrom?: Date | null },
): Promise<NewsletterIssue | null> {
  const { rows } = await db.query<NewsletterIssue>(
    `INSERT INTO newsletter_issues (slot_at, scheduled_at, covers_from) VALUES ($1, $2, $3)
     ON CONFLICT (slot_at) WHERE slot_at IS NOT NULL DO NOTHING RETURNING *`,
    [i.slotAt?.toISOString() ?? null, i.scheduledAt?.toISOString() ?? null, i.coversFrom?.toISOString() ?? null],
  );
  return rows[0] ?? null;
}

export async function getIssue(db: Db, id: string): Promise<NewsletterIssue | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { rows } = await db.query<NewsletterIssue>("SELECT * FROM newsletter_issues WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function getIssueForSlot(db: Db, slotAt: Date): Promise<NewsletterIssue | null> {
  const { rows } = await db.query<NewsletterIssue>("SELECT * FROM newsletter_issues WHERE slot_at = $1", [slotAt.toISOString()]);
  return rows[0] ?? null;
}

const ISSUE_PATCHABLE = [
  "status",
  "subject",
  "preheader",
  "body",
  "check_notes",
  "scheduled_at",
  "covers_from",
  "covers_to",
  "recipients",
  "sent_count",
  "failed_count",
  "skipped_count",
  "error",
  "started_at",
  "sent_at",
] as const;
export type IssuePatch = Partial<Pick<NewsletterIssue, (typeof ISSUE_PATCHABLE)[number]>>;

/** Updates an issue; with `onlyFrom`, only while it's in one of those statuses. Returns it, or null. */
export async function updateIssue(
  db: Db,
  id: string,
  patch: IssuePatch,
  onlyFrom?: IssueStatus[],
): Promise<NewsletterIssue | null> {
  const keys = ISSUE_PATCHABLE.filter((k) => k in patch);
  if (!keys.length) return getIssue(db, id);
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
  const { rows } = await db.query<NewsletterIssue>(
    `UPDATE newsletter_issues SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now()
     WHERE ${where} RETURNING *`,
    params,
  );
  return rows[0] ?? null;
}

export async function listIssues(db: Db, limit = 50): Promise<NewsletterIssue[]> {
  const { rows } = await db.query<NewsletterIssue>(
    "SELECT * FROM newsletter_issues ORDER BY COALESCE(scheduled_at, created_at) DESC, created_at DESC LIMIT $1",
    [limit],
  );
  return rows;
}

/** Issues that should go out at some point but haven't (used to re-queue a lost send job). */
export async function listDueIssues(db: Db, now = new Date()): Promise<NewsletterIssue[]> {
  const { rows } = await db.query<NewsletterIssue>(
    `SELECT * FROM newsletter_issues
     WHERE (status IN ('approved', 'pending_review') AND scheduled_at <= $1) OR status = 'sending'
     ORDER BY scheduled_at`,
    [now.toISOString()],
  );
  return rows;
}

/** The newest issue made for a cadence slot (any status), which sets when the next one is due. */
export async function lastSlotIssue(db: Db): Promise<NewsletterIssue | null> {
  const { rows } = await db.query<NewsletterIssue>(
    "SELECT * FROM newsletter_issues WHERE slot_at IS NOT NULL ORDER BY slot_at DESC LIMIT 1",
  );
  return rows[0] ?? null;
}

/** The newest issue that went out, which sets where the next one's posts start. */
export async function lastSentIssue(db: Db): Promise<NewsletterIssue | null> {
  const { rows } = await db.query<NewsletterIssue>(
    "SELECT * FROM newsletter_issues WHERE status = 'sent' ORDER BY sent_at DESC NULLS LAST LIMIT 1",
  );
  return rows[0] ?? null;
}

export async function deleteIssue(db: Db, id: string): Promise<void> {
  await db.query("DELETE FROM newsletter_issues WHERE id = $1 AND status IN ('drafting', 'needs_attention', 'rejected', 'failed') AND sent_count = 0", [id]);
}

/** Published posts in a time window, oldest first: what an issue can cover. */
export async function publishedPostsBetween(
  db: Db,
  from: Date,
  to: Date,
  limit = 40,
): Promise<{ id: string; platform: string; body: string; external_url: string | null; published_at: Date }[]> {
  const { rows } = await db.query<{ id: string; platform: string; body: string; external_url: string | null; published_at: Date }>(
    `SELECT id, platform, body, external_url, published_at FROM posts
     WHERE status = 'published' AND published_at > $1 AND published_at <= $2
     ORDER BY published_at ASC LIMIT $3`,
    [from.toISOString(), to.toISOString(), limit],
  );
  return rows;
}

// ── Deliveries ─────────────────────────────────────────────────────────────

export const DELIVERY_STATUSES = ["queued", "sending", "sent", "failed", "skipped"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export type DeliveryChannel = "email" | "telegram" | "discord";

export interface NewsletterDelivery {
  id: string;
  issue_id: string;
  contact_id: string | null;
  channel: DeliveryChannel;
  status: DeliveryStatus;
  attempts: number;
  next_attempt_at: Date | null;
  message_id: string | null;
  error: string | null;
  sent_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * Adds a queued delivery for every confirmed email subscriber who doesn't have one for this issue
 * yet. Running it again never adds a second row for the same person. Returns how many were added.
 */
export async function seedDeliveries(db: Db, issueId: string, contactIds: string[], channel: DeliveryChannel = "email"): Promise<number> {
  if (!contactIds.length) return 0;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO newsletter_deliveries (issue_id, contact_id, channel)
     SELECT $1, unnest($2::uuid[]), $3 ON CONFLICT (issue_id, contact_id, channel) DO NOTHING RETURNING id`,
    [issueId, contactIds, channel],
  );
  return rows.length;
}

/**
 * Claims up to `n` queued deliveries that are due, marking them "sending" and counting the
 * attempt. A claimed row is never handed out again unless it's put back in the queue.
 */
export async function claimDeliveries(
  db: Db,
  issueId: string,
  n: number,
  now = new Date(),
  channel: DeliveryChannel = "email",
): Promise<NewsletterDelivery[]> {
  const { rows } = await db.query<NewsletterDelivery>(
    `UPDATE newsletter_deliveries SET status = 'sending', attempts = attempts + 1, updated_at = now()
     WHERE id IN (
       SELECT id FROM newsletter_deliveries
       WHERE issue_id = $1 AND channel = $4 AND status = 'queued' AND (next_attempt_at IS NULL OR next_attempt_at <= $2)
       ORDER BY id LIMIT $3 FOR UPDATE SKIP LOCKED
     ) RETURNING *`,
    [issueId, now.toISOString(), n, channel],
  );
  return rows.sort((a, b) => Number(a.id) - Number(b.id));
}

export async function finishDelivery(
  db: Db,
  id: string,
  outcome:
    | { status: "sent"; messageId?: string }
    | { status: "failed" | "skipped"; error: string }
    | { status: "queued"; error: string; nextAttemptAt: Date; refundAttempt?: boolean },
): Promise<void> {
  if (outcome.status === "sent") {
    await db.query(
      `UPDATE newsletter_deliveries SET status = 'sent', message_id = $2, error = NULL, sent_at = now(), updated_at = now()
       WHERE id = $1 AND status = 'sending'`,
      [id, outcome.messageId ?? null],
    );
  } else if (outcome.status === "queued") {
    await db.query(
      `UPDATE newsletter_deliveries SET status = 'queued', error = $2, next_attempt_at = $3,
              attempts = attempts - $4, updated_at = now()
       WHERE id = $1 AND status = 'sending'`,
      [id, outcome.error.slice(0, 500), outcome.nextAttemptAt.toISOString(), outcome.refundAttempt ? 1 : 0],
    );
  } else {
    await db.query(
      `UPDATE newsletter_deliveries SET status = $2, error = $3, updated_at = now() WHERE id = $1 AND status = 'sending'`,
      [id, outcome.status, outcome.error.slice(0, 500)],
    );
  }
}

/**
 * Deliveries left in "sending" by a worker that stopped mid-send. Nobody knows whether those emails
 * went out, so they're marked failed rather than sent again.
 */
export async function failStaleDeliveries(db: Db, issueId: string, olderThan: Date): Promise<number> {
  // Any channel: a crash mid-digest is just as unknown as a crash mid-email.
  const { rows } = await db.query<{ id: string }>(
    `UPDATE newsletter_deliveries
     SET status = 'failed', error = 'The worker stopped while sending this one. It is not retried, so nobody gets the issue twice.',
         updated_at = now()
     WHERE issue_id = $1 AND status = 'sending' AND updated_at < $2 RETURNING id`,
    [issueId, olderThan.toISOString()],
  );
  return rows.length;
}

/** Delivery counts for an issue, on one channel or (without `channel`) all of them. */
export async function deliveryCounts(
  db: Db,
  issueId: string,
  channel?: DeliveryChannel,
): Promise<Record<DeliveryStatus, number> & { total: number; nextAttemptAt: Date | null }> {
  const { rows } = await db.query<{ status: DeliveryStatus; n: number; next: Date | null }>(
    `SELECT status, count(*)::int AS n, min(next_attempt_at) AS next FROM newsletter_deliveries
     WHERE issue_id = $1 ${channel ? "AND channel = $2" : ""} GROUP BY status`,
    channel ? [issueId, channel] : [issueId],
  );
  const out = { queued: 0, sending: 0, sent: 0, failed: 0, skipped: 0, total: 0, nextAttemptAt: null as Date | null };
  for (const r of rows) {
    out[r.status] = r.n;
    out.total += r.n;
    if (r.status === "queued" && r.next) out.nextAttemptAt = new Date(r.next);
  }
  return out;
}

export async function listDeliveries(
  db: Db,
  issueId: string,
  opts: { statuses?: DeliveryStatus[]; limit?: number } = {},
): Promise<(NewsletterDelivery & { name: string | null; email: string | null })[]> {
  const { rows } = await db.query<NewsletterDelivery & { name: string | null; email: string | null }>(
    `SELECT d.*, c.name, c.email FROM newsletter_deliveries d LEFT JOIN contacts c ON c.id = d.contact_id
     WHERE d.issue_id = $1 ${opts.statuses ? "AND d.status = ANY($3)" : ""}
     ORDER BY d.updated_at DESC LIMIT $2`,
    opts.statuses ? [issueId, opts.limit ?? 50, opts.statuses] : [issueId, opts.limit ?? 50],
  );
  return rows;
}

/** Puts failed deliveries back in the queue (after you fixed the mail settings, say). */
export async function requeueFailedDeliveries(db: Db, issueId: string): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `UPDATE newsletter_deliveries SET status = 'queued', attempts = 0, next_attempt_at = NULL, updated_at = now()
     WHERE issue_id = $1 AND status = 'failed' AND contact_id IS NOT NULL
       AND error NOT LIKE 'The worker stopped while sending%' RETURNING id`,
    [issueId],
  );
  return rows.length;
}
