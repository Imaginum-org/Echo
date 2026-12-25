import { createHash } from "node:crypto";
import type { Db } from "./client";

export const CONSENT_CHANNELS = ["email", "telegram", "discord"] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];

export const CONSENT_STATUSES = ["pending", "subscribed", "unsubscribed"] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export const CONTACT_SOURCES = ["manual", "import", "form", "telegram", "discord"] as const;
export type ContactSource = (typeof CONTACT_SOURCES)[number];

export const SUPPRESSION_REASONS = ["unsubscribed", "deleted", "bounced", "complained"] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

export interface Contact {
  id: string;
  name: string;
  email: string | null;
  telegram_user_id: string | null;
  telegram_chat_id: string | null;
  discord_user_id: string | null;
  source: string;
  tags: string[];
  created_at: Date;
  updated_at: Date;
}

export interface Consent {
  contact_id: string;
  channel: ConsentChannel;
  status: ConsentStatus;
  source: string;
  evidence: string;
  ip_hash: string | null;
  confirm_sent_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface ConsentEvent {
  id: string;
  contact_id: string;
  channel: ConsentChannel;
  status: ConsentStatus;
  source: string;
  evidence: string;
  ip_hash: string | null;
  at: Date;
}

export type ContactWithConsents = Contact & { consents: Pick<Consent, "channel" | "status" | "source" | "updated_at">[] };

// ── Email helpers ──────────────────────────────────────────────────────────

/** Trimmed and lower-cased, so the same address always matches. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** A practical check: one @, a dot in the domain, no spaces, at most 254 characters. */
export function isValidEmail(email: string): boolean {
  const e = email.trim();
  return e.length <= 254 && /^[^\s@"<>(),;:\\[\]]+@[^\s@"<>(),;:\\[\]]+\.[^\s@"<>(),;:\\[\]]{2,}$/.test(e);
}

/** The anonymous form of an address kept in the suppression list. */
export function emailHash(email: string): string {
  return createHash("sha256").update(normalizeEmail(email)).digest("hex");
}

// ── Contacts ───────────────────────────────────────────────────────────────

export interface NewContact {
  name?: string;
  email?: string | null;
  telegramUserId?: string | null;
  telegramChatId?: string | null;
  discordUserId?: string | null;
  source: string;
  tags?: string[];
}

export async function insertContact(db: Db, c: NewContact): Promise<Contact> {
  const { rows } = await db.query<Contact>(
    `INSERT INTO contacts (name, email, telegram_user_id, telegram_chat_id, discord_user_id, source, tags)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [
      (c.name ?? "").trim().slice(0, 200),
      c.email ? normalizeEmail(c.email) : null,
      c.telegramUserId ?? null,
      c.telegramChatId ?? null,
      c.discordUserId ?? null,
      c.source,
      c.tags ?? [],
    ],
  );
  return rows[0]!;
}

export async function getContact(db: Db, id: string): Promise<Contact | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { rows } = await db.query<Contact>("SELECT * FROM contacts WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function findContactByEmail(db: Db, email: string): Promise<Contact | null> {
  const { rows } = await db.query<Contact>("SELECT * FROM contacts WHERE email = $1", [normalizeEmail(email)]);
  return rows[0] ?? null;
}

export async function findContactByTelegram(db: Db, userId: string): Promise<Contact | null> {
  const { rows } = await db.query<Contact>("SELECT * FROM contacts WHERE telegram_user_id = $1", [userId]);
  return rows[0] ?? null;
}

export async function findContactByDiscord(db: Db, userId: string): Promise<Contact | null> {
  const { rows } = await db.query<Contact>("SELECT * FROM contacts WHERE discord_user_id = $1", [userId]);
  return rows[0] ?? null;
}

export type ContactPatch = Partial<Pick<Contact, "name" | "email" | "telegram_chat_id" | "tags">>;

export async function updateContact(db: Db, id: string, patch: ContactPatch): Promise<Contact | null> {
  const keys = (["name", "email", "telegram_chat_id", "tags"] as const).filter((k) => k in patch);
  if (!keys.length) return getContact(db, id);
  const values = keys.map((k) => (k === "email" && patch.email ? normalizeEmail(patch.email) : patch[k]));
  const { rows } = await db.query<Contact>(
    `UPDATE contacts SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, ...values],
  );
  return rows[0] ?? null;
}

export interface ContactFilter {
  /** Matches name, email or tag. */
  q?: string;
  channel?: ConsentChannel;
  /** With a channel: only contacts with this status on it. */
  status?: ConsentStatus;
  limit?: number;
  offset?: number;
}

function filterSql(f: ContactFilter): { where: string; params: unknown[] } {
  const params: unknown[] = [];
  const conds: string[] = [];
  if (f.q?.trim()) {
    params.push(`%${f.q.trim().toLowerCase().replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
    const p = `$${params.length}`;
    conds.push(`(lower(c.name) LIKE ${p} OR c.email LIKE ${p} OR EXISTS (SELECT 1 FROM unnest(c.tags) t WHERE lower(t) LIKE ${p}))`);
  }
  if (f.channel) {
    params.push(f.channel);
    let cond = `k.channel = $${params.length}`;
    if (f.status) {
      params.push(f.status);
      cond += ` AND k.status = $${params.length}`;
    }
    conds.push(`EXISTS (SELECT 1 FROM consents k WHERE k.contact_id = c.id AND ${cond})`);
  }
  return { where: conds.length ? `WHERE ${conds.join(" AND ")}` : "", params };
}

/** Contacts, newest first, each with its current consent per channel. */
export async function listContacts(db: Db, f: ContactFilter = {}): Promise<ContactWithConsents[]> {
  const { where, params } = filterSql(f);
  params.push(Math.min(f.limit ?? 200, 5000), f.offset ?? 0);
  const { rows } = await db.query<ContactWithConsents>(
    `SELECT c.*, COALESCE((
        SELECT json_agg(json_build_object('channel', k.channel, 'status', k.status, 'source', k.source, 'updated_at', k.updated_at)
                        ORDER BY k.channel)
        FROM consents k WHERE k.contact_id = c.id), '[]'::json) AS consents
     FROM contacts c ${where}
     ORDER BY c.created_at DESC, c.id
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return rows.map((r) => ({
    ...r,
    consents: (typeof r.consents === "string" ? JSON.parse(r.consents) : r.consents).map(
      (k: { updated_at: string | Date }) => ({ ...k, updated_at: new Date(k.updated_at) }),
    ),
  }));
}

export async function countContacts(db: Db, f: ContactFilter = {}): Promise<number> {
  const { where, params } = filterSql(f);
  const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM contacts c ${where}`, params);
  return rows[0]?.n ?? 0;
}

export interface ChannelCounts {
  total: number;
  channels: Record<ConsentChannel, Record<ConsentStatus, number>>;
}

/** How many contacts there are, and how many are pending, subscribed or unsubscribed on each channel. */
export async function contactCounts(db: Db): Promise<ChannelCounts> {
  const total = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM contacts")).rows[0]?.n ?? 0;
  const { rows } = await db.query<{ channel: ConsentChannel; status: ConsentStatus; n: number }>(
    "SELECT channel, status, count(*)::int AS n FROM consents GROUP BY channel, status",
  );
  const channels = Object.fromEntries(
    CONSENT_CHANNELS.map((ch) => [ch, { pending: 0, subscribed: 0, unsubscribed: 0 }]),
  ) as ChannelCounts["channels"];
  for (const r of rows) if (channels[r.channel]) channels[r.channel][r.status] = r.n;
  return { total, channels };
}

// ── Consent ────────────────────────────────────────────────────────────────

export async function getConsents(db: Db, contactId: string): Promise<Consent[]> {
  const { rows } = await db.query<Consent>("SELECT * FROM consents WHERE contact_id = $1 ORDER BY channel", [contactId]);
  return rows;
}

export async function getConsent(db: Db, contactId: string, channel: ConsentChannel): Promise<Consent | null> {
  const { rows } = await db.query<Consent>("SELECT * FROM consents WHERE contact_id = $1 AND channel = $2", [contactId, channel]);
  return rows[0] ?? null;
}

export interface ConsentChange {
  contactId: string;
  channel: ConsentChannel;
  status: ConsentStatus;
  source: string;
  evidence: string;
  ipHash?: string | null;
}

/**
 * Writes the current consent for a channel and appends the change to the log. This is the raw
 * write: the rules (unsubscribe wins, imports can't resubscribe) are in @mkt/core's consent code.
 */
export async function writeConsent(db: Db, c: ConsentChange): Promise<Consent> {
  const evidence = c.evidence.trim().slice(0, 500);
  const { rows } = await db.query<Consent>(
    `INSERT INTO consents (contact_id, channel, status, source, evidence, ip_hash)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (contact_id, channel) DO UPDATE
       SET status = EXCLUDED.status, source = EXCLUDED.source, evidence = EXCLUDED.evidence,
           ip_hash = COALESCE(EXCLUDED.ip_hash, consents.ip_hash), updated_at = now()
     RETURNING *`,
    [c.contactId, c.channel, c.status, c.source, evidence, c.ipHash ?? null],
  );
  await db.query(
    `INSERT INTO consent_events (contact_id, channel, status, source, evidence, ip_hash) VALUES ($1, $2, $3, $4, $5, $6)`,
    [c.contactId, c.channel, c.status, c.source, evidence, c.ipHash ?? null],
  );
  return rows[0]!;
}

export async function markConfirmSent(db: Db, contactId: string, at = new Date()): Promise<void> {
  await db.query("UPDATE consents SET confirm_sent_at = $3 WHERE contact_id = $1 AND channel = $2", [
    contactId,
    "email",
    at.toISOString(),
  ]);
}

export async function listConsentEvents(db: Db, contactId: string): Promise<ConsentEvent[]> {
  const { rows } = await db.query<ConsentEvent>(
    "SELECT * FROM consent_events WHERE contact_id = $1 ORDER BY at DESC, id DESC",
    [contactId],
  );
  return rows;
}

// ── Suppression list ───────────────────────────────────────────────────────

export async function isSuppressed(db: Db, email: string): Promise<boolean> {
  const { rows } = await db.query("SELECT 1 FROM suppressions WHERE email_hash = $1", [emailHash(email)]);
  return rows.length > 0;
}

export async function suppressEmail(db: Db, email: string, reason: SuppressionReason): Promise<void> {
  await db.query(
    `INSERT INTO suppressions (email_hash, reason) VALUES ($1, $2)
     ON CONFLICT (email_hash) DO UPDATE SET reason = EXCLUDED.reason`,
    [emailHash(email), reason],
  );
}

/** Lifts a suppression. Only for a person who opted in again themselves (a confirmed sign-up). */
export async function unsuppressEmail(db: Db, email: string): Promise<void> {
  await db.query("DELETE FROM suppressions WHERE email_hash = $1", [emailHash(email)]);
}

export async function countSuppressions(db: Db): Promise<number> {
  return (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM suppressions")).rows[0]?.n ?? 0;
}

/**
 * Deletes a contact and everything personal about them (consents, their log and their link to
 * past deliveries). Their email's hash stays in the suppression list so they never get mail again.
 */
export async function deleteContact(db: Db, id: string): Promise<boolean> {
  const contact = await getContact(db, id);
  if (!contact) return false;
  if (contact.email) await suppressEmail(db, contact.email, "deleted");
  await db.query("DELETE FROM contacts WHERE id = $1", [id]);
  return true;
}

/** Contacts who confirmed email consent and aren't on the suppression list. */
export async function listEmailSubscribers(db: Db): Promise<Contact[]> {
  const { rows } = await db.query<Contact & { email: string }>(
    `SELECT c.* FROM contacts c JOIN consents k ON k.contact_id = c.id AND k.channel = 'email' AND k.status = 'subscribed'
     WHERE c.email IS NOT NULL ORDER BY c.created_at`,
  );
  const hashes = new Set(
    (await db.query<{ email_hash: string }>("SELECT email_hash FROM suppressions")).rows.map((r) => r.email_hash),
  );
  return rows.filter((c) => !hashes.has(emailHash(c.email)));
}
