import { afterEach, describe, expect, it, vi } from "vitest";
import {
  blueskyMetrics,
  facebookMetrics,
  instagramMetrics,
  mastodonMetrics,
  METRICS_UNAVAILABLE,
  PublishError,
  threadsMetrics,
  youtubeMetrics,
} from "../src";

type Call = { url: URL; headers: Record<string, string> };

function stubFetch(handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const call = { url: new URL(String(input)), headers: (init.headers ?? {}) as Record<string, string> };
    calls.push(call);
    return handler(call);
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

// Sample responses below are trimmed copies of real API answers (IDs and text changed).

describe("Bluesky metrics", () => {
  const sample = {
    posts: [
      {
        uri: "at://did:plc:abc/app.bsky.feed.post/3k1",
        cid: "bafy1",
        author: { did: "did:plc:abc", handle: "echo.example" },
        record: { $type: "app.bsky.feed.post", text: "Hello", createdAt: "2026-12-20T09:00:00.000Z" },
        replyCount: 3,
        repostCount: 2,
        likeCount: 14,
        quoteCount: 1,
        bookmarkCount: 4,
        indexedAt: "2026-12-20T09:00:01.000Z",
      },
    ],
  };

  it("reads counts from the public AppView without signing in, 25 URIs per request", async () => {
    const calls = stubFetch(() => Response.json(sample));
    const targets = Array.from({ length: 30 }, (_, i) => ({ externalId: `at://did:plc:abc/app.bsky.feed.post/3k${i + 1}` }));
    const { counts, warnings } = await blueskyMetrics().read(targets);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url.origin).toBe("https://public.api.bsky.app");
    expect(calls[0]?.url.pathname).toBe("/xrpc/app.bsky.feed.getPosts");
    expect(calls[0]?.url.searchParams.getAll("uris")).toHaveLength(25);
    expect(calls[1]?.url.searchParams.getAll("uris")).toHaveLength(5);
    expect(calls[0]?.headers.authorization).toBeUndefined();
    expect(counts.get("at://did:plc:abc/app.bsky.feed.post/3k1")).toEqual({
      likes: 14,
      reposts: 2,
      replies: 3,
      quotes: 1,
      views: null,
      clicks: null,
      raw: { bookmarks: 4 },
    });
    expect(warnings).toEqual([]);
  });

  it("turns a rate limit into a retryable error", async () => {
    stubFetch(() => new Response("RateLimitExceeded", { status: 429 }));
    const err = await blueskyMetrics().read([{ externalId: "at://x/app.bsky.feed.post/1" }]).catch((e) => e);
    expect(err).toBeInstanceOf(PublishError);
    expect(err.retryable).toBe(true);
  });
});

describe("Mastodon metrics", () => {
  const status = {
    id: "113",
    created_at: "2026-12-20T09:00:00.000Z",
    visibility: "public",
    replies_count: 2,
    reblogs_count: 5,
    favourites_count: 11,
    content: "<p>Hello</p>",
  };

  it("reads public statuses without the token and skips deleted ones", async () => {
    const calls = stubFetch(({ url }) =>
      url.pathname.endsWith("/113") ? Response.json(status) : Response.json({ error: "Record not found" }, { status: 404 }),
    );
    const { counts } = await mastodonMetrics("https://m.example", "tok").read([{ externalId: "113" }, { externalId: "999" }]);
    expect(counts.get("113")).toMatchObject({ likes: 11, reposts: 5, replies: 2, quotes: null, views: null });
    expect(counts.has("999")).toBe(false);
    expect(calls[0]?.headers.authorization).toBeUndefined();
    // The deleted one was tried again with the token (it might have been private) before giving up.
    expect(calls.filter((c) => c.url.pathname.endsWith("/999")).map((c) => c.headers.authorization)).toEqual([undefined, "Bearer tok"]);
  });

  it("explains the missing scope for private statuses", async () => {
    stubFetch(({ headers }) =>
      headers.authorization
        ? Response.json({ error: "This action is outside the authorized scopes" }, { status: 403 })
        : Response.json({ error: "Record not found" }, { status: 404 }),
    );
    const err = await mastodonMetrics("https://m.example", "tok").read([{ externalId: "1" }]).catch((e) => e);
    expect(err.message).toMatch(/read:statuses/);
  });

  it("keeps what it read when a rate limit stops it part way", async () => {
    let n = 0;
    stubFetch(() => (++n === 1 ? Response.json({ ...status, id: "1" }) : new Response("Too many requests", { status: 429 })));
    const res = await mastodonMetrics("https://m.example").read([{ externalId: "1" }, { externalId: "2" }]);
    expect(res.counts.size).toBe(1);
    expect(res.error).toMatch(/Stopped after 1 post/);
  });
});

describe("Facebook metrics", () => {
  const post = {
    reactions: { data: [], summary: { total_count: 21, viewer_reaction: "NONE" } },
    comments: { data: [], summary: { order: "ranked", total_count: 4, can_comment: true } },
    shares: { count: 3 },
    id: "111_222",
  };
  const insights = {
    data: [
      { name: "post_media_view", period: "lifetime", values: [{ value: 512 }], title: "Views", id: "111_222/insights/post_media_view/lifetime" },
      { name: "post_clicks", period: "lifetime", values: [{ value: 17 }], title: "Clicks", id: "111_222/insights/post_clicks/lifetime" },
    ],
  };

  it("reads reactions, comments, shares and post insights", async () => {
    const calls = stubFetch(({ url }) => (url.pathname.endsWith("/insights") ? Response.json(insights) : Response.json(post)));
    const { counts, warnings } = await facebookMetrics("page-token").read([{ externalId: "111_222" }]);
    expect(calls[0]?.url.pathname).toBe("/v27.0/111_222");
    expect(calls[0]?.url.searchParams.get("fields")).toMatch(/reactions.*comments.*shares/);
    expect(calls[1]?.url.searchParams.get("metric")).toBe("post_media_view,post_clicks");
    expect(counts.get("111_222")).toEqual({ likes: 21, replies: 4, reposts: 3, quotes: null, views: 512, clicks: 17, raw: {} });
    expect(warnings).toEqual([]);
  });

  it("keeps the basic counts and warns once when insights aren't allowed", async () => {
    const calls = stubFetch(({ url }) =>
      url.pathname.endsWith("/insights")
        ? Response.json({ error: { message: "(#10) Requires read_insights permission", code: 10 } }, { status: 403 })
        : Response.json({ ...post, shares: undefined }),
    );
    const { counts, warnings } = await facebookMetrics("t").read([{ externalId: "1_1" }, { externalId: "1_2" }]);
    expect(counts.get("1_2")).toMatchObject({ likes: 21, replies: 4, reposts: 0, views: null });
    expect(warnings).toEqual([expect.stringMatching(/read_insights/)]);
    expect(calls.filter((c) => c.url.pathname.endsWith("/insights"))).toHaveLength(1);
  });

  it("skips a deleted post", async () => {
    stubFetch(() =>
      Response.json(
        { error: { message: "Unsupported get request. Object with ID '1_9' does not exist, cannot be loaded due to missing permissions", code: 100, error_subcode: 33 } },
        { status: 400 },
      ),
    );
    const { counts, warnings } = await facebookMetrics("t").read([{ externalId: "1_9" }]);
    expect(counts.size).toBe(0);
    expect(warnings[0]).toMatch(/Couldn't find 1 post/);
  });
});

describe("Instagram metrics", () => {
  it("reads likes and comments, then reach, saves, shares and views", async () => {
    stubFetch(({ url }) =>
      url.pathname.endsWith("/insights")
        ? Response.json({
            data: [
              { name: "reach", period: "lifetime", values: [{ value: 300 }] },
              { name: "saved", period: "lifetime", values: [{ value: 9 }] },
              { name: "shares", period: "lifetime", values: [{ value: 2 }] },
              { name: "views", period: "lifetime", values: [{ value: 410 }] },
              { name: "total_interactions", period: "lifetime", values: [{ value: 60 }] },
            ],
          })
        : Response.json({ like_count: 45, comments_count: 4, id: "1790" }),
    );
    const { counts } = await instagramMetrics("page-token").read([{ externalId: "1790" }]);
    expect(counts.get("1790")).toEqual({
      likes: 45,
      replies: 4,
      reposts: 2,
      quotes: null,
      views: 410,
      clicks: null,
      raw: { reach: 300, saved: 9, total_interactions: 60 },
    });
  });

  it("falls back to the basic metrics for older posts", async () => {
    const metrics: string[] = [];
    stubFetch(({ url }) => {
      if (!url.pathname.endsWith("/insights")) return Response.json({ like_count: 1, comments_count: 0 });
      const m = url.searchParams.get("metric")!;
      metrics.push(m);
      return m.includes("views")
        ? Response.json({ error: { message: "(#100) metric[3] must be one of the following values", code: 100 } }, { status: 400 })
        : Response.json({ data: [{ name: "reach", values: [{ value: 50 }] }, { name: "saved", values: [{ value: 1 }] }] });
    });
    const { counts, warnings } = await instagramMetrics("t").read([{ externalId: "17" }]);
    expect(metrics).toHaveLength(2);
    expect(counts.get("17")?.raw).toEqual({ reach: 50, saved: 1 });
    expect(warnings).toEqual([]);
  });
});

describe("Threads metrics", () => {
  const sample = {
    data: [
      { name: "views", period: "lifetime", values: [{ value: 880 }], title: "views", description: "The number of times your post was viewed.", id: "1/insights/views/lifetime" },
      { name: "likes", period: "lifetime", values: [{ value: 31 }], title: "likes", id: "1/insights/likes/lifetime" },
      { name: "replies", period: "lifetime", values: [{ value: 6 }], title: "replies", id: "1/insights/replies/lifetime" },
      { name: "reposts", period: "lifetime", values: [{ value: 2 }], title: "reposts", id: "1/insights/reposts/lifetime" },
      { name: "quotes", period: "lifetime", values: [{ value: 1 }], title: "quotes", id: "1/insights/quotes/lifetime" },
    ],
  };

  it("reads views, likes, replies, reposts and quotes from media insights", async () => {
    const calls = stubFetch(() => Response.json(sample));
    const { counts } = await threadsMetrics(async () => ({ accessToken: "th" })).read([{ externalId: "1" }]);
    expect(calls[0]?.url.href).toMatch(/^https:\/\/graph\.threads\.net\/v1\.0\/1\/insights\?/);
    expect(calls[0]?.url.searchParams.get("access_token")).toBe("th");
    expect(counts.get("1")).toEqual({ likes: 31, replies: 6, reposts: 2, quotes: 1, views: 880, clicks: null, raw: {} });
  });

  it("says which permission is missing", async () => {
    stubFetch(() => Response.json({ error: { message: "Application does not have permission for this action", code: 10 } }, { status: 403 }));
    const err = await threadsMetrics(async () => ({ accessToken: "th" })).read([{ externalId: "1" }]).catch((e) => e);
    expect(err).toBeInstanceOf(PublishError);
    expect(err.message).toMatch(/threads_manage_insights/);
  });
});

describe("YouTube metrics", () => {
  it("reads views, likes and comments with videos.list, 50 IDs per request", async () => {
    const calls = stubFetch(() =>
      Response.json({
        kind: "youtube#videoListResponse",
        items: [{ kind: "youtube#video", id: "abc", statistics: { viewCount: "1200", likeCount: "80", favoriteCount: "0", commentCount: "7" } }],
      }),
    );
    const { counts } = await youtubeMetrics(async () => "ya29").read([{ externalId: "abc" }, { externalId: "def" }]);
    expect(calls[0]?.url.searchParams.get("part")).toBe("statistics");
    expect(calls[0]?.url.searchParams.get("id")).toBe("abc,def");
    expect(calls[0]?.headers.authorization).toBe("Bearer ya29");
    expect(counts.get("abc")).toMatchObject({ views: 1200, likes: 80, replies: 7 });
    expect(counts.has("def")).toBe(false);
  });

  it("treats a used-up quota as a rate limit", async () => {
    stubFetch(() => Response.json({ error: { errors: [{ reason: "quotaExceeded" }] } }, { status: 403 }));
    const err = await youtubeMetrics(async () => "ya29").read([{ externalId: "a" }]).catch((e) => e);
    expect(err.status).toBe(429);
  });
});

describe("platforms without counts", () => {
  it("explains LinkedIn, Telegram and Discord", () => {
    expect(Object.keys(METRICS_UNAVAILABLE).sort()).toEqual(["discord", "linkedin", "telegram"]);
    expect(METRICS_UNAVAILABLE.linkedin).toMatch(/r_member_postAnalytics/);
  });
});
