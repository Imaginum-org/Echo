import { z } from "zod";
import type { Db } from "./client";

export const PLATFORMS = [
  "discord",
  "telegram",
  "bluesky",
  "mastodon",
  "linkedin",
  "facebook",
  "instagram",
  "threads",
  "youtube",
] as const;
export type Platform = (typeof PLATFORMS)[number];

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export const SlotSchema = z.object({
  platform: z.enum(PLATFORMS),
  days: z.array(z.enum(DAYS)).min(1),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM"),
});
export type Slot = z.infer<typeof SlotSchema>;

export const ThemeSchema = z.object({
  name: z.string().min(1),
  notes: z.string().default(""),
  weight: z.number().int().min(1).max(10).default(1),
});
export type Theme = z.infer<typeof ThemeSchema>;

export const AUTOPILOT = ["manual", "review_window", "full_auto"] as const;
export type Autopilot = (typeof AUTOPILOT)[number];

export const SettingsSchema = z.object({
  brand: z
    .object({
      name: z.string().default(""),
      about: z.string().default(""),
      voice: z.string().default("Clear, friendly and specific. No hype, no clickbait."),
      audience: z.string().default(""),
      offers: z.string().default(""),
      bannedWords: z.array(z.string()).default([]),
      maxHashtags: z.number().int().min(0).max(10).default(2),
      /** Background colour of Instagram image cards. */
      color: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .default("#1f3a5f"),
    })
    .prefault({}),
  themes: z.array(ThemeSchema).default([]),
  schedule: z.array(SlotSchema).default([]),
  timezone: z.string().default("UTC"),
  autopilot: z.enum(AUTOPILOT).default("review_window"),
  /** How many days ahead the planner keeps drafts ready. This is also the longest review window. */
  horizonDays: z.number().int().min(1).max(14).default(3),
  /** Replies to mentions, DMs and questions to the community bots. They follow the autopilot level. */
  engage: z
    .object({
      /** Off: messages still reach the inbox, but no reply is suggested or sent. */
      enabled: z.boolean().default(true),
      /** On the review window, a suggested reply goes out this many minutes after it reaches you. */
      replyWindowMinutes: z.number().int().min(0).max(1440).default(15),
      /** More messages than this from one person in an hour are kept but not answered. */
      maxPerAuthorPerHour: z.number().int().min(1).max(50).default(5),
    })
    .prefault({}),
});
export type Settings = z.infer<typeof SettingsSchema>;

const KEY = "app";

export async function getSettings(db: Db): Promise<Settings> {
  const { rows } = await db.query<{ value: unknown }>("SELECT value FROM settings WHERE key = $1", [KEY]);
  return SettingsSchema.parse(rows[0]?.value ?? {});
}

export async function saveSettings(db: Db, settings: Settings): Promise<Settings> {
  const value = SettingsSchema.parse(settings);
  await db.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [KEY, JSON.stringify(value)],
  );
  return value;
}

/** Small key-value state that isn't a setting, such as a pending Telegram edit. */
export async function getState<T>(db: Db, key: string): Promise<T | undefined> {
  const { rows } = await db.query<{ value: T }>("SELECT value FROM settings WHERE key = $1", [`state:${key}`]);
  return rows[0]?.value;
}

export async function setState(db: Db, key: string, value: unknown): Promise<void> {
  if (value === undefined || value === null) {
    await db.query("DELETE FROM settings WHERE key = $1", [`state:${key}`]);
    return;
  }
  await db.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [`state:${key}`, JSON.stringify(value)],
  );
}
