import { DAYS, type NewSuggestion, type Platform, type Settings, type Slot } from "@mkt/db";
import { PLATFORM_LABEL } from "../publishers";
import { slotTimeStats, timesLabel, type ScoredPost } from "./score";

export const SLOT_MOVE = "slot_move";

/** A suggested slot time must do at least this much better before Echo suggests moving to it. */
export const MIN_SLOT_RATIO = 1.5;

export interface SlotMovePayload {
  platform: Platform;
  days: (typeof DAYS)[number][];
  from: string;
  to: string;
  ratio: number;
  fromPosts: number;
  toPosts: number;
}

const DAY_LABEL: Record<(typeof DAYS)[number], string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

const label = (p: Platform) => PLATFORM_LABEL[p] ?? p;

/** "Tuesday", "Tuesday and Thursday", "Monday, Wednesday and Friday", or "daily" for all seven. */
export function dayList(days: readonly (typeof DAYS)[number][]): string {
  const sorted = DAYS.filter((d) => days.includes(d));
  if (sorted.length === 7) return "daily";
  const names = sorted.map((d) => DAY_LABEL[d]);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function slotMoveText(p: SlotMovePayload): { title: string; detail: string } {
  const days = dayList(p.days);
  const slot = days === "daily" ? `daily ${p.from} slot` : `${days} ${p.from} slot`;
  return {
    title: `${label(p.platform)} posts at ${p.to} get ${timesLabel(p.ratio)} the engagement of posts at ${p.from}. Move the ${slot} to ${p.to}?`,
    detail: `Based on ${p.toPosts} post(s) at ${p.to} and ${p.fromPosts} at ${p.from}, each scored against your typical ${label(p.platform)} post.`,
  };
}

/** What changed, after a slot move is applied. */
export function slotMoveDone(p: SlotMovePayload): string {
  const days = dayList(p.days);
  return `${label(p.platform)} posts ${days === "daily" ? "every day" : `on ${days}`} now go out at ${p.to} instead of ${p.from}.`;
}

/**
 * Suggests moving a posting slot to a better time on the same platform. Both times need at least
 * `minSamples` scored posts, and the better one must do at least MIN_SLOT_RATIO times as well.
 * Days that already have a slot at the better time are left where they are.
 */
export function slotSuggestions(
  settings: Settings,
  scored: ScoredPost[],
  opts: { minSamples: number; minRatio?: number },
): NewSuggestion[] {
  const minRatio = opts.minRatio ?? MIN_SLOT_RATIO;
  const stats = slotTimeStats(scored, settings.timezone).filter((s) => s.posts >= opts.minSamples);
  const out: NewSuggestion[] = [];
  const seen = new Set<string>();
  for (const slot of settings.schedule) {
    const here = stats.find((s) => s.platform === slot.platform && s.time === slot.time);
    if (!here) continue;
    const better = stats
      .filter((s) => s.platform === slot.platform && s.time !== slot.time && s.typical / here.typical >= minRatio)
      .sort((a, b) => b.typical - a.typical)[0];
    if (!better) continue;
    // Days where this platform already posts at the better time would end up with one post instead of two.
    const taken = new Set(
      settings.schedule.filter((s) => s.platform === slot.platform && s.time === better.time).flatMap((s) => s.days),
    );
    const days = slot.days.filter((d) => !taken.has(d));
    if (!days.length) continue;
    const payload: SlotMovePayload = {
      platform: slot.platform,
      days: DAYS.filter((d) => days.includes(d)),
      from: slot.time,
      to: better.time,
      ratio: Math.round((better.typical / here.typical) * 100) / 100,
      fromPosts: here.posts,
      toPosts: better.posts,
    };
    const key = `${SLOT_MOVE}:${payload.platform}:${payload.from}>${payload.to}:${payload.days.join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: SLOT_MOVE, key, ...slotMoveText(payload), payload: payload as unknown as Record<string, unknown> });
  }
  return out;
}

/**
 * The schedule after moving the payload's days from one time to the other, or null when the
 * schedule no longer has those days at the old time (it changed since the suggestion was made).
 */
export function applySlotMove(schedule: Slot[], p: SlotMovePayload): Slot[] | null {
  const atFrom = schedule.filter((s) => s.platform === p.platform && s.time === p.from);
  const present = new Set(atFrom.flatMap((s) => s.days));
  if (!p.days.length || !p.days.every((d) => present.has(d))) return null;
  const moving = new Set(p.days);
  const next: Slot[] = [];
  for (const s of schedule) {
    if (s.platform === p.platform && s.time === p.from) {
      const keep = s.days.filter((d) => !moving.has(d));
      if (keep.length) next.push({ ...s, days: keep });
    } else {
      next.push(s);
    }
  }
  // Join an existing slot at the new time if there is one, so the schedule stays tidy.
  const i = next.findIndex((s) => s.platform === p.platform && s.time === p.to);
  const target = next[i];
  if (target) next[i] = { ...target, days: DAYS.filter((d) => target.days.includes(d) || moving.has(d)) };
  else next.push({ platform: p.platform, days: DAYS.filter((d) => moving.has(d)), time: p.to });
  return next;
}
