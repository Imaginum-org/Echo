import { PublishError } from "../types";
import { emptyCounts, num, type MetricCounts, type MetricsReader } from "./types";

/** videos.list takes up to 50 IDs per request and costs 1 unit of the 10,000-unit daily quota. */
const BATCH = 50;

interface VideosResponse {
  items?: { id: string; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string; favoriteCount?: string } }[];
}

/**
 * Views, likes and comments of your YouTube videos (Shorts included), from the YouTube Data API's
 * videos.list with part=statistics. `getAccessToken` returns a current OAuth access token.
 */
export function youtubeMetrics(getAccessToken: () => Promise<string | undefined>): MetricsReader {
  return {
    platform: "youtube",
    configured: async () => Boolean(await getAccessToken().catch(() => undefined)),
    async read(targets) {
      const token = await getAccessToken();
      if (!token) throw new Error("YouTube isn't connected.");
      const counts = new Map<string, MetricCounts>();
      const ids = targets.map((t) => t.externalId);
      for (let i = 0; i < ids.length; i += BATCH) {
        const url = new URL("https://www.googleapis.com/youtube/v3/videos");
        url.searchParams.set("part", "statistics");
        url.searchParams.set("id", ids.slice(i, i + BATCH).join(","));
        let res: Response;
        try {
          res = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" } });
        } catch (err) {
          throw new PublishError("youtube", 0, `network error: ${(err as Error).message}`);
        }
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          // A used-up daily quota comes back as 403; it clears at midnight Pacific time.
          const status = res.status === 403 && /quotaExceeded|rateLimitExceeded/.test(text) ? 429 : res.status;
          throw new PublishError("youtube", status, text);
        }
        const { items = [] } = (await res.json()) as VideosResponse;
        for (const v of items) {
          counts.set(v.id, {
            ...emptyCounts(),
            views: num(v.statistics?.viewCount),
            likes: num(v.statistics?.likeCount),
            replies: num(v.statistics?.commentCount),
          });
        }
      }
      return { counts, warnings: [] };
    },
  };
}
