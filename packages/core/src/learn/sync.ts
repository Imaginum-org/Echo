import type { MetricsReader } from "@mkt/connectors";
import {
  insertPostMetrics,
  postsDueForMetrics,
  setMetricsSyncStatus,
  type Db,
  type DuePost,
  type MetricsSyncStatus,
  type Platform,
} from "@mkt/db";
import { PLATFORM_LABEL } from "../publishers";
import { getMetricsReaders, metricsUnavailable } from "./readers";

export interface SyncResult {
  /** Posts whose counts were saved. */
  synced: number;
  /** Platforms tried, with what happened. */
  platforms: Partial<Record<Platform, MetricsSyncStatus>>;
  /** One line per failed platform, for the worker log. */
  errors: string[];
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 400);

/**
 * Reads engagement counts for every published post that's due (see METRICS_SCHEDULE) and saves a
 * snapshot for each. Platforms run one after another; one failing doesn't stop the others, and
 * each platform's last result is saved for the Insights page.
 */
export async function runMetricsSync(
  db: Db,
  opts: { now?: Date; all?: boolean; readers?: Partial<Record<Platform, MetricsReader>> } = {},
): Promise<SyncResult> {
  const now = opts.now ?? new Date();
  const readers = opts.readers ?? getMetricsReaders(db);
  const due = await postsDueForMetrics(db, now, opts.all ?? false);
  const groups = new Map<Platform, DuePost[]>();
  for (const p of due) groups.set(p.platform, [...(groups.get(p.platform) ?? []), p]);

  const platforms: Partial<Record<Platform, MetricsSyncStatus>> = {};
  const errors: string[] = [];
  let synced = 0;
  for (const [platform, posts] of groups) {
    const reader = readers[platform];
    if (!reader || metricsUnavailable(platform)) continue;
    const at = new Date().toISOString();
    const name = PLATFORM_LABEL[platform] ?? platform;
    try {
      if (!(await reader.configured())) {
        throw new Error(`${name} isn't connected any more, so its counts can't be read. Check its settings in .env.`);
      }
      const res = await reader.read(posts.map((p) => ({ externalId: p.external_id, url: p.external_url })));
      let n = 0;
      for (const p of posts) {
        const c = res.counts.get(p.external_id);
        if (!c) continue;
        await insertPostMetrics(db, p.id, c, now);
        n++;
      }
      synced += n;
      platforms[platform] = {
        at,
        ok: !res.error,
        synced: n,
        ...(res.error ? { error: res.error } : {}),
        ...(res.warnings.length ? { warnings: res.warnings } : {}),
      };
      if (res.error) errors.push(`${name}: ${res.error}`);
    } catch (err) {
      platforms[platform] = { at, ok: false, synced: 0, error: message(err) };
      errors.push(`${name}: ${message(err)}`);
    }
  }
  if (Object.keys(platforms).length) await setMetricsSyncStatus(db, platforms);
  return { synced, platforms, errors };
}
