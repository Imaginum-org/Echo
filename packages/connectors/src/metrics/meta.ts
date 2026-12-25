import { DEFAULT_GRAPH_VERSION, graphRequest, type ThreadsToken } from "../meta";
import { PublishError } from "../types";
import { emptyCounts, num, readEach, type MetricCounts, type MetricsReader } from "./types";

const graphUrl = (version: string, path: string, query: Record<string, string>) => {
  const u = new URL(`https://graph.facebook.com/${version}/${path}`);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  return u;
};

const threadsUrl = (path: string, query: Record<string, string>) => {
  const u = new URL(`https://graph.threads.net/v1.0/${path}`);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  return u;
};

interface InsightsResponse {
  data?: { name: string; values?: { value?: unknown }[]; total_value?: { value?: unknown } }[];
}

/** Metric name → number, from a Graph or Threads insights response. */
export function insightValues(res: InsightsResponse): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of res.data ?? []) {
    const v = num(d.total_value?.value) ?? num(d.values?.[0]?.value);
    if (v !== null) out[d.name] = v;
  }
  return out;
}

const graphCode = (err: unknown) => Number(/\[code (\d+)\]/.exec((err as Error)?.message ?? "")?.[1] ?? 0);
const isRateLimit = (err: unknown) => err instanceof PublishError && err.status === 429;
/** Meta answers "does not exist, cannot be loaded due to missing permissions…" for a deleted post. */
const isMissing = (err: unknown) => graphCode(err) === 100 && /does not exist/i.test((err as Error).message);
const isPermission = (err: unknown) => {
  const code = graphCode(err);
  return code === 10 || (code >= 200 && code < 300);
};
const short = (err: unknown) => (err as Error).message.replace(/^\w+ returned \d+: /, "").slice(0, 160);

interface FacebookPost {
  reactions?: { summary?: { total_count?: number } };
  comments?: { summary?: { total_count?: number } };
  shares?: { count?: number };
}

/**
 * Reactions, comments and shares of Facebook Page posts (pages_read_engagement, which Echo's Page
 * token already has). Views and clicks come from post insights, which also need read_insights.
 */
export function facebookMetrics(pageToken?: string, version = DEFAULT_GRAPH_VERSION): MetricsReader {
  return {
    platform: "facebook",
    configured: async () => Boolean(pageToken),
    async read(targets) {
      if (!pageToken) throw new Error("FACEBOOK_PAGE_TOKEN must be set");
      let insights = true;
      return readEach("facebook", targets, async (t, warn) => {
        let post: FacebookPost;
        try {
          post = await graphRequest<FacebookPost>(
            "facebook",
            graphUrl(version, t.externalId, {
              fields: "reactions.limit(0).summary(true),comments.limit(0).summary(true),shares",
              access_token: pageToken,
            }),
          );
        } catch (err) {
          if (isMissing(err)) return null;
          throw err;
        }
        const c: MetricCounts = {
          ...emptyCounts(),
          likes: num(post.reactions?.summary?.total_count) ?? 0,
          replies: num(post.comments?.summary?.total_count) ?? 0,
          reposts: num(post.shares?.count) ?? 0,
        };
        if (insights) {
          try {
            const v = insightValues(
              await graphRequest<InsightsResponse>(
                "facebook",
                graphUrl(version, `${t.externalId}/insights`, { metric: "post_media_view,post_clicks", access_token: pageToken }),
              ),
            );
            c.views = v.post_media_view ?? null;
            c.clicks = v.post_clicks ?? null;
          } catch (err) {
            if (isRateLimit(err)) throw err;
            insights = false; // don't ask again for every post in this run
            warn(
              isPermission(err)
                ? "Facebook views and clicks need the read_insights permission on the Page token. Reactions, comments and shares still sync."
                : `Facebook post insights failed: ${short(err)}`,
            );
          }
        }
        return c;
      });
    },
  };
}

interface InstagramMedia {
  like_count?: number;
  comments_count?: number;
}

const IG_METRICS = "reach,saved,shares,views,total_interactions";
const IG_METRICS_BASIC = "reach,saved";

/**
 * Likes and comments of Instagram posts (instagram_basic), plus reach, saves, shares and views from
 * media insights (instagram_manage_insights).
 */
export function instagramMetrics(pageToken?: string, version = DEFAULT_GRAPH_VERSION): MetricsReader {
  return {
    platform: "instagram",
    configured: async () => Boolean(pageToken),
    async read(targets) {
      if (!pageToken) throw new Error("FACEBOOK_PAGE_TOKEN must be set");
      let insights = true;
      return readEach("instagram", targets, async (t, warn) => {
        let media: InstagramMedia;
        try {
          media = await graphRequest<InstagramMedia>(
            "instagram",
            graphUrl(version, t.externalId, { fields: "like_count,comments_count", access_token: pageToken }),
          );
        } catch (err) {
          if (isMissing(err)) return null;
          throw err;
        }
        const c: MetricCounts = {
          ...emptyCounts(),
          likes: num(media.like_count) ?? 0,
          replies: num(media.comments_count) ?? 0,
        };
        if (insights) {
          const ask = (metric: string) =>
            graphRequest<InsightsResponse>(
              "instagram",
              graphUrl(version, `${t.externalId}/insights`, { metric, access_token: pageToken }),
            );
          try {
            // Older posts don't support every metric; then the basic ones are asked for alone.
            const res = await ask(IG_METRICS).catch((err) => {
              if (graphCode(err) === 100 && !isMissing(err)) return ask(IG_METRICS_BASIC);
              throw err;
            });
            const v = insightValues(res);
            c.reposts = v.shares ?? null;
            c.views = v.views ?? null;
            c.raw = Object.fromEntries(
              (["reach", "saved", "total_interactions"] as const).filter((k) => k in v).map((k) => [k, v[k]]),
            );
          } catch (err) {
            if (isRateLimit(err)) throw err;
            insights = false;
            warn(
              isPermission(err)
                ? "Instagram reach, saves and views need the instagram_manage_insights permission. Likes and comments still sync."
                : `Instagram insights failed: ${short(err)}`,
            );
          }
        }
        return c;
      });
    },
  };
}

/** Views, likes, replies, reposts and quotes of Threads posts, from media insights (threads_manage_insights). */
export function threadsMetrics(getToken: () => Promise<ThreadsToken | undefined>): MetricsReader {
  return {
    platform: "threads",
    configured: async () => Boolean(await getToken()),
    async read(targets) {
      const token = await getToken();
      if (!token) throw new Error("Threads isn't connected. Set THREADS_ACCESS_TOKEN in .env.");
      return readEach("threads", targets, async (t) => {
        try {
          const v = insightValues(
            await graphRequest<InsightsResponse>(
              "threads",
              threadsUrl(`${t.externalId}/insights`, {
                metric: "views,likes,replies,reposts,quotes,shares",
                access_token: token.accessToken,
              }),
            ),
          );
          return {
            ...emptyCounts(),
            likes: v.likes ?? 0,
            replies: v.replies ?? 0,
            reposts: v.reposts ?? 0,
            quotes: v.quotes ?? 0,
            views: v.views ?? null,
            raw: v.shares !== undefined ? { shares: v.shares } : {},
          };
        } catch (err) {
          if (isMissing(err)) return null;
          if (isPermission(err)) {
            throw new PublishError(
              "threads",
              403,
              `${short(err)} (make a new Threads token that also has the threads_manage_insights permission)`,
            );
          }
          throw err;
        }
      });
    },
  };
}
