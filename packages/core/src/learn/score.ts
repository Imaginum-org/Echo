import { DateTime } from "luxon";
import type { LearningSettings, Platform, PublishedPost } from "@mkt/db";
import { countChars } from "../text";

/**
 * How much each kind of interaction counts towards a post's engagement. Replies and reposts take
 * more effort than a like, so they count for more. Views are left out: few platforms report them.
 */
export const ENGAGEMENT_WEIGHTS = { likes: 1, reposts: 2, quotes: 2, replies: 3, clicks: 0.5 } as const;

/** A post is scored only once it has been out this long, so new posts don't drag the numbers down. */
export const MATURE_HOURS = 24;

/** How far back the learning loop looks. */
export const LEARN_WINDOW_DAYS = 90;

type Counts = Pick<PublishedPost, "likes" | "reposts" | "replies" | "quotes" | "clicks">;

export function engagement(m: Counts): number {
  let e = 0;
  for (const [k, w] of Object.entries(ENGAGEMENT_WEIGHTS) as [keyof typeof ENGAGEMENT_WEIGHTS, number][]) {
    e += w * (m[k] ?? 0);
  }
  return e;
}

/** Likes, reposts, replies and quotes added up, unweighted (the number shown in reports). */
export function interactions(m: Pick<PublishedPost, "likes" | "reposts" | "replies" | "quotes">): number {
  return (m.likes ?? 0) + (m.reposts ?? 0) + (m.replies ?? 0) + (m.quotes ?? 0);
}

export function medianOf(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** The geometric mean: a "typical" score that one viral post can't swing. */
export function typicalScore(scores: number[]): number {
  if (!scores.length) return 1;
  return Math.exp(scores.reduce((sum, s) => sum + Math.log(Math.max(s, 1e-6)), 0) / scores.length);
}

export interface ScoredPost extends PublishedPost {
  engagement: number;
  /** Engagement against the platform's median post: 1 = typical, 2 = twice the typical post. */
  score: number;
}

/**
 * Scores each post that has counts against its own platform's median, so a big platform doesn't
 * outweigh a small one. `baseline` sets the medians (default: the posts themselves).
 */
export function scorePosts(posts: PublishedPost[], baseline: PublishedPost[] = posts): ScoredPost[] {
  const byPlatform = new Map<Platform, number[]>();
  const seen = new Set<string>();
  for (const p of baseline) {
    if (!p.metrics_at || seen.has(p.id)) continue; // a post listed twice counts once
    seen.add(p.id);
    const list = byPlatform.get(p.platform) ?? [];
    list.push(engagement(p));
    byPlatform.set(p.platform, list);
  }
  const medians = new Map<Platform, number>();
  for (const [platform, list] of byPlatform) medians.set(platform, medianOf(list));
  return posts
    .filter((p) => p.metrics_at)
    .map((p) => {
      const e = engagement(p);
      // +1 on both sides keeps a platform with mostly zero-engagement posts from dividing by zero.
      return { ...p, engagement: e, score: (e + 1) / ((medians.get(p.platform) ?? e) + 1) };
    });
}

/** Posts old enough to judge (see MATURE_HOURS). */
export const maturePosts = <T extends PublishedPost>(posts: T[], now: Date): T[] =>
  posts.filter((p) => now.getTime() - new Date(p.published_at).getTime() >= MATURE_HOURS * 3600_000);

export type LearnBounds = Pick<LearningSettings, "minSamples" | "minMultiplier" | "maxMultiplier">;

/**
 * Turns how a theme does against all posts (`raw`, 1 = the same) into a multiplier for the planner.
 * Below `minSamples` posts it stays 1. Above, it moves towards `raw` as posts add up (half way at
 * twice the minimum) and is kept inside the bounds.
 */
export function boundedMultiplier(raw: number, posts: number, b: LearnBounds): { multiplier: number; active: boolean } {
  if (posts < b.minSamples || !Number.isFinite(raw) || raw <= 0) return { multiplier: 1, active: false };
  const shrunk = Math.exp(Math.log(raw) * (posts / (posts + b.minSamples)));
  return { multiplier: Math.min(b.maxMultiplier, Math.max(b.minMultiplier, shrunk)), active: true };
}

export interface ThemeStat {
  theme: string;
  posts: number;
  /** Typical score of the theme's posts. */
  typical: number;
  /** The theme's typical score against all posts' (1 = the same). */
  relative: number;
  multiplier: number;
  /** True once the theme has enough posts for its multiplier to count. */
  active: boolean;
  /** Scored posts still needed before it counts. */
  needed: number;
}

export function themeStats(scored: ScoredPost[], b: LearnBounds): ThemeStat[] {
  const overall = typicalScore(scored.map((p) => p.score));
  const groups = new Map<string, number[]>();
  for (const p of scored) groups.set(p.theme, [...(groups.get(p.theme) ?? []), p.score]);
  return [...groups]
    .map(([theme, scores]) => {
      const t = typicalScore(scores);
      const relative = t / overall;
      const { multiplier, active } = boundedMultiplier(relative, scores.length, b);
      return { theme, posts: scores.length, typical: t, relative, multiplier, active, needed: Math.max(0, b.minSamples - scores.length) };
    })
    .sort((a, b) => b.relative - a.relative || b.posts - a.posts);
}

/** Learned multipliers by theme name, for the planner. Only themes with enough posts are included. */
export function themeMultipliers(stats: ThemeStat[]): Record<string, number> {
  return Object.fromEntries(stats.filter((s) => s.active && s.multiplier !== 1).map((s) => [s.theme, s.multiplier]));
}

export interface TimeCell {
  /** 1 = Monday … 7 = Sunday. */
  weekday: number;
  hour: number;
  posts: number;
  typical: number;
}

/** Typical score per weekday and hour in the time zone, for the best-times heatmap. */
export function timeCells(scored: ScoredPost[], timezone: string): TimeCell[] {
  const groups = new Map<string, { weekday: number; hour: number; scores: number[] }>();
  for (const p of scored) {
    const at = DateTime.fromJSDate(new Date(p.slot_at), { zone: timezone });
    const key = `${at.weekday}-${at.hour}`;
    const g = groups.get(key) ?? { weekday: at.weekday, hour: at.hour, scores: [] };
    g.scores.push(p.score);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({ weekday: g.weekday, hour: g.hour, posts: g.scores.length, typical: typicalScore(g.scores) }))
    .sort((a, b) => a.weekday - b.weekday || a.hour - b.hour);
}

export interface SlotTimeStat {
  platform: Platform;
  /** Local time of day, "HH:MM". */
  time: string;
  posts: number;
  typical: number;
  /** Average replies per post, for the suggestion text. */
  replies: number;
}

/** Typical score per platform and time of day (the slot times posts went out at). */
export function slotTimeStats(scored: ScoredPost[], timezone: string): SlotTimeStat[] {
  const groups = new Map<string, { platform: Platform; time: string; scores: number[]; replies: number }>();
  for (const p of scored) {
    const time = DateTime.fromJSDate(new Date(p.slot_at), { zone: timezone }).toFormat("HH:mm");
    const key = `${p.platform}@${time}`;
    const g = groups.get(key) ?? { platform: p.platform, time, scores: [], replies: 0 };
    g.scores.push(p.score);
    g.replies += p.replies ?? 0;
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({
    platform: g.platform,
    time: g.time,
    posts: g.scores.length,
    typical: typicalScore(g.scores),
    replies: g.replies / g.scores.length,
  }));
}

export const LENGTH_BUCKETS = [
  { min: 0, max: 100, label: "Under 100 characters" },
  { min: 100, max: 200, label: "100 to 199" },
  { min: 200, max: 300, label: "200 to 299" },
  { min: 300, max: 500, label: "300 to 499" },
  { min: 500, max: 1000, label: "500 to 999" },
  { min: 1000, max: Infinity, label: "1,000 or more" },
] as const;

export interface LengthStat {
  label: string;
  min: number;
  max: number;
  posts: number;
  typical: number;
}

/** Typical score by post length. Buckets with no posts are left out. */
export function lengthStats(scored: ScoredPost[]): LengthStat[] {
  return LENGTH_BUCKETS.map((b) => {
    const scores = scored.filter((p) => {
      const n = countChars(p.body);
      return n >= b.min && n < b.max;
    }).map((p) => p.score);
    return { label: b.label, min: b.min, max: b.max, posts: scores.length, typical: typicalScore(scores) };
  }).filter((s) => s.posts > 0);
}

export interface MetricTotals {
  posts: number;
  /** Posts with counts read at least once. */
  measured: number;
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
  views: number;
  /** True when at least one post reported views. */
  hasViews: boolean;
  clicks: number;
  interactions: number;
}

export function metricTotals(posts: PublishedPost[]): MetricTotals {
  const t: MetricTotals = { posts: posts.length, measured: 0, likes: 0, reposts: 0, replies: 0, quotes: 0, views: 0, hasViews: false, clicks: 0, interactions: 0 };
  for (const p of posts) {
    if (p.metrics_at) t.measured++;
    t.likes += p.likes ?? 0;
    t.reposts += p.reposts ?? 0;
    t.replies += p.replies ?? 0;
    t.quotes += p.quotes ?? 0;
    t.clicks += p.clicks ?? 0;
    if (p.views !== null && p.views !== undefined) {
      t.views += p.views;
      t.hasViews = true;
    }
  }
  t.interactions = t.likes + t.reposts + t.replies + t.quotes;
  return t;
}

export function metricTotalsByPlatform(posts: PublishedPost[]): Map<Platform, MetricTotals> {
  const groups = new Map<Platform, PublishedPost[]>();
  for (const p of posts) groups.set(p.platform, [...(groups.get(p.platform) ?? []), p]);
  return new Map([...groups].map(([platform, list]) => [platform, metricTotals(list)]));
}

/** "+35%", "-10%", "new" or "no change", comparing a number with the period before. */
export function changeLabel(current: number, previous: number): string {
  if (previous === 0) return current === 0 ? "no change" : "new";
  const pct = Math.round(((current - previous) / previous) * 100);
  return pct === 0 ? "no change" : `${pct > 0 ? "+" : ""}${pct}%`;
}

/** "2.1×" with one decimal. */
export const timesLabel = (x: number) => `${(Math.round(x * 10) / 10).toFixed(1)}×`;
