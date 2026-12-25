import { DateTime } from "luxon";
import type { Platform, Settings, Theme } from "@mkt/db";

const WEEKDAY = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 } as const;

/** Drafting with a local model takes a few minutes, so slots closer than this are left alone. */
export const MIN_LEAD_MINUTES = 30;

export interface PlannedSlot {
  platform: Platform;
  slotAt: Date;
}

/** Every scheduled slot from now until `horizonDays` ahead, in the settings' time zone. */
export function upcomingSlots(settings: Settings, now: Date, horizonDays = settings.horizonDays): PlannedSlot[] {
  const start = DateTime.fromJSDate(now, { zone: settings.timezone });
  if (!start.isValid) throw new Error(`Unknown time zone "${settings.timezone}"`);
  const earliest = start.plus({ minutes: MIN_LEAD_MINUTES });
  const latest = start.plus({ days: horizonDays });
  const seen = new Set<string>();
  const out: PlannedSlot[] = [];
  for (let d = 0; d <= horizonDays; d++) {
    const day = start.startOf("day").plus({ days: d });
    for (const slot of settings.schedule) {
      if (!slot.days.some((x) => WEEKDAY[x] === day.weekday)) continue;
      const [hour = 0, minute = 0] = slot.time.split(":").map(Number);
      const at = day.set({ hour, minute, second: 0, millisecond: 0 });
      if (at < earliest || at > latest) continue;
      const key = `${slot.platform}@${at.toMillis()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ platform: slot.platform, slotAt: at.toJSDate() });
    }
  }
  return out.sort((a, b) => a.slotAt.getTime() - b.slotAt.getTime() || a.platform.localeCompare(b.platform));
}

/** True if the schedule still has a slot for this platform at this moment (in the settings' time zone). */
export function matchesSchedule(settings: Settings, platform: Platform, slotAt: Date): boolean {
  const at = DateTime.fromJSDate(slotAt, { zone: settings.timezone });
  const time = at.toFormat("HH:mm");
  return settings.schedule.some(
    (s) => s.platform === platform && s.time === time && s.days.some((d) => WEEKDAY[d] === at.weekday),
  );
}

export const DEFAULT_THEME: Theme = {
  name: "Something useful from our own material",
  notes: "Share one concrete tip, lesson or update drawn from the context.",
  weight: 1,
};

/** What the learning loop tells the planner about themes. */
export interface ThemeLearning {
  /** Learned multiplier by theme name, already bounded (0.5 to 2 by default). Missing = 1. */
  multipliers?: Record<string, number>;
  /**
   * Chance (0 to 1) of picking the theme used longest ago instead of the best-weighted one, so a
   * theme with a low multiplier still gets tried and can recover.
   */
  explore?: number;
  /** Random numbers in [0, 1). Tests pass a seeded one. */
  random?: () => number;
}

/** Share of picks that explore once learning is on. */
export const LEARN_EXPLORE = 0.1;

// The worker keeps the latest learned multipliers here (see learn/model.ts), so runPlan uses them
// without passing them along. Empty until the learning loop has run, which leaves plain rotation.
let current: ThemeLearning = {};

export function setThemeLearning(learning: ThemeLearning): void {
  current = learning;
}

export function getThemeLearning(): ThemeLearning {
  return current;
}

/** A small seeded random number generator (mulberry32), for repeatable picks in tests. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Picks the theme used least for its weight among recent posts (oldest first in `recentThemes`).
 * Ties go to the theme used longest ago, so themes rotate evenly. With learning, each theme's
 * weight is multiplied by its learned multiplier, and a share of picks explores instead.
 */
export function pickTheme(themes: Theme[], recentThemes: string[], learning: ThemeLearning = current): Theme {
  if (!themes.length) return DEFAULT_THEME;
  const { multipliers = {}, explore = 0, random = Math.random } = learning;
  if (explore > 0 && themes.length > 1 && random() < explore) {
    // The theme used longest ago (or never) among recent posts.
    return themes.reduce((a, b) => (recentThemes.lastIndexOf(b.name) < recentThemes.lastIndexOf(a.name) ? b : a));
  }
  let best: Theme | undefined;
  let bestScore = Infinity;
  let bestLast = Infinity;
  for (const t of themes) {
    const used = recentThemes.filter((r) => r === t.name).length;
    const m = multipliers[t.name];
    const weight = t.weight * (typeof m === "number" && Number.isFinite(m) && m > 0 ? m : 1);
    const score = used / weight;
    const last = recentThemes.lastIndexOf(t.name);
    if (score < bestScore || (score === bestScore && last < bestLast)) {
      best = t;
      bestScore = score;
      bestLast = last;
    }
  }
  return best ?? DEFAULT_THEME;
}
