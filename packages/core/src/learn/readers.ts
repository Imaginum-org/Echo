import {
  blueskyMetrics,
  DEFAULT_GRAPH_VERSION,
  facebookMetrics,
  instagramMetrics,
  mastodonMetrics,
  METRICS_UNAVAILABLE,
  threadsMetrics,
  youtubeMetrics,
  type MetricsReader,
} from "@mkt/connectors";
import type { Db, Platform } from "@mkt/db";
import { getThreadsToken } from "../publishers";
import { getYouTubeAccessToken } from "../shorts/auth";

/**
 * A metrics reader for each platform that can report engagement, built from .env and the saved
 * tokens. Platforms missing here have no readable counts; METRICS_UNAVAILABLE says why.
 */
export function getMetricsReaders(db: Db, env: NodeJS.ProcessEnv = process.env): Partial<Record<Platform, MetricsReader>> {
  const graphVersion = env.META_GRAPH_VERSION || DEFAULT_GRAPH_VERSION;
  return {
    bluesky: blueskyMetrics(),
    mastodon: mastodonMetrics(env.MASTODON_URL, env.MASTODON_TOKEN),
    facebook: facebookMetrics(env.FACEBOOK_PAGE_TOKEN, graphVersion),
    instagram: instagramMetrics(env.FACEBOOK_PAGE_TOKEN, graphVersion),
    threads: threadsMetrics(() => getThreadsToken(db, env)),
    youtube: youtubeMetrics(() => getYouTubeAccessToken(db, env)),
  };
}

/** Why a platform has no counts, or undefined when it has them. */
export function metricsUnavailable(platform: Platform): string | undefined {
  return (METRICS_UNAVAILABLE as Partial<Record<string, string>>)[platform];
}
