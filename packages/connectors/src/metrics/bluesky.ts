import { PublishError } from "../types";
import { emptyCounts, num, type MetricCounts, type MetricsReader } from "./types";

/** Bluesky's public AppView. It needs no sign-in, so reading counts never uses up the daily sign-in limit. */
export const BLUESKY_PUBLIC_APPVIEW = "https://public.api.bsky.app";

/** app.bsky.feed.getPosts takes up to 25 post URIs per request. */
const BATCH = 25;

interface PostView {
  uri: string;
  likeCount?: number;
  repostCount?: number;
  replyCount?: number;
  quoteCount?: number;
  bookmarkCount?: number;
}

/** Likes, reposts, replies and quotes for Bluesky posts, from app.bsky.feed.getPosts. */
export function blueskyMetrics(appView = BLUESKY_PUBLIC_APPVIEW): MetricsReader {
  return {
    platform: "bluesky",
    configured: async () => true,
    async read(targets) {
      const counts = new Map<string, MetricCounts>();
      const uris = targets.map((t) => t.externalId).filter((u) => u.startsWith("at://"));
      for (let i = 0; i < uris.length; i += BATCH) {
        const url = new URL("/xrpc/app.bsky.feed.getPosts", appView);
        for (const uri of uris.slice(i, i + BATCH)) url.searchParams.append("uris", uri);
        let res: Response;
        try {
          res = await fetch(url, { headers: { accept: "application/json" } });
        } catch (err) {
          throw new PublishError("bluesky", 0, `network error: ${(err as Error).message}`);
        }
        if (!res.ok) throw new PublishError("bluesky", res.status, await res.text().catch(() => ""));
        const { posts = [] } = (await res.json()) as { posts?: PostView[] };
        for (const p of posts) {
          counts.set(p.uri, {
            ...emptyCounts(),
            likes: num(p.likeCount) ?? 0,
            reposts: num(p.repostCount) ?? 0,
            replies: num(p.replyCount) ?? 0,
            quotes: num(p.quoteCount) ?? 0,
            raw: p.bookmarkCount !== undefined ? { bookmarks: p.bookmarkCount } : {},
          });
        }
      }
      return { counts, warnings: [] };
    },
  };
}
