import { PublishError, type ConnectorPlatform } from "../types";

/** Counts read from a platform for one post. A count is null when the platform doesn't report it. */
export interface MetricCounts {
  likes: number | null;
  reposts: number | null;
  replies: number | null;
  quotes: number | null;
  views: number | null;
  clicks: number | null;
  /** Everything else worth keeping (reach, saves and so on). */
  raw: Record<string, unknown>;
}

export interface MetricsTarget {
  /** The ID the publisher returned (a URI on Bluesky, a status ID on Mastodon, a media ID on Meta). */
  externalId: string;
  url?: string | null;
}

export interface MetricsResult {
  /** Counts by external ID. A post the platform no longer has (deleted) is left out. */
  counts: Map<string, MetricCounts>;
  /** Things that worked only partly, such as insights the token isn't allowed to read. */
  warnings: string[];
  /** Set when the platform stopped the run early (a rate limit); the counts read before it are kept. */
  error?: string;
}

/**
 * Reads engagement counts for published posts through the platform's official API. It throws a
 * PublishError when the whole platform fails (bad token, rate limit); the caller then tries again later.
 */
export interface MetricsReader {
  platform: ConnectorPlatform;
  configured(): Promise<boolean>;
  read(targets: MetricsTarget[]): Promise<MetricsResult>;
}

export const emptyCounts = (): MetricCounts => ({
  likes: null,
  reposts: null,
  replies: null,
  quotes: null,
  views: null,
  clicks: null,
  raw: {},
});

/** A number from an API field that may be missing, a string (YouTube) or junk. */
export function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}

const short = (err: unknown) => (err as Error).message.replace(/^\w+ returned \d+: /, "").slice(0, 160);

/**
 * Reads each target with `one` (null = the platform no longer has that post). A rate limit after
 * some posts were read stops early and keeps what was read; any other failure is thrown.
 */
export async function readEach(
  platform: ConnectorPlatform,
  targets: MetricsTarget[],
  one: (t: MetricsTarget, warn: (w: string) => void) => Promise<MetricCounts | null>,
): Promise<MetricsResult> {
  const counts = new Map<string, MetricCounts>();
  const warnings = new Set<string>();
  let missing = 0;
  for (const t of targets) {
    try {
      const c = await one(t, (w) => warnings.add(w));
      if (c) counts.set(t.externalId, c);
      else missing++;
    } catch (err) {
      if (err instanceof PublishError && err.status === 429 && counts.size > 0) {
        return { counts, warnings: [...warnings], error: `Stopped after ${counts.size} post(s): ${short(err)}` };
      }
      throw err;
    }
  }
  if (missing && missing === targets.length) {
    warnings.add(
      `Couldn't find ${missing} post(s) on ${platform}. They may have been deleted, or the token may belong to another account.`,
    );
  }
  return { counts, warnings: [...warnings] };
}

/**
 * Why some platforms have no counts. Shown on the Insights page; keep it plain and specific.
 */
export const METRICS_UNAVAILABLE: Partial<Record<ConnectorPlatform, string>> = {
  linkedin:
    "LinkedIn only shares post statistics with apps approved for its Community Management API (the r_member_postAnalytics scope). Echo's LinkedIn app uses Share on LinkedIn, which can post but not read statistics.",
  telegram:
    "The Telegram Bot API doesn't give bots the view count of channel posts, so Echo can't read it.",
  discord: "Discord webhooks can post but can't read reactions or views.",
};
