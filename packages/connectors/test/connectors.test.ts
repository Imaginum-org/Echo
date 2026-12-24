import { afterEach, describe, expect, it, vi } from "vitest";
import { discordWebhook, linkedinAuthUrl, linkedinProfile, mastodon, PublishError } from "../src/index";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  });
  return calls;
}

describe("connectors", () => {
  it("discord posts through the webhook without pinging anyone", async () => {
    const calls = stubFetch(() => Response.json({ id: "9", channel_id: "5" }));
    const res = await discordWebhook("https://discord.com/api/webhooks/1/tok", "7").publish("hi", { idempotencyKey: "k" });
    expect(calls[0]?.url).toBe("https://discord.com/api/webhooks/1/tok?wait=true");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ content: "hi", allowed_mentions: { parse: [] } });
    expect(res.url).toBe("https://discord.com/channels/7/5/9");
  });

  it("mastodon sends an idempotency key and returns the status URL", async () => {
    const calls = stubFetch(() => Response.json({ id: "1", url: "https://m.example/@me/1" }));
    const res = await mastodon("https://m.example", "tok").publish("hi", { idempotencyKey: "post-1" });
    expect(calls[0]?.url).toBe("https://m.example/api/v1/statuses");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["idempotency-key"]).toBe("post-1");
    expect(headers.authorization).toBe("Bearer tok");
    expect(res.url).toBe("https://m.example/@me/1");
  });

  it("mastodon 422 is not retryable, 503 is", async () => {
    stubFetch(() => new Response("bad", { status: 422 }));
    const err = await mastodon("https://m.example", "tok").publish("x", { idempotencyKey: "k" }).catch((e) => e);
    expect(err).toBeInstanceOf(PublishError);
    expect(err.retryable).toBe(false);
    expect(new PublishError("mastodon", 503, "").retryable).toBe(true);
  });

  it("linkedin posts as the signed-in member and builds the post link", async () => {
    const calls = stubFetch((url) =>
      url.endsWith("/userinfo")
        ? Response.json({ sub: "abc" })
        : new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:42" } }),
    );
    const pub = linkedinProfile(async () => ({ accessToken: "t", expiresAt: "2099-01-01T00:00:00Z" }));
    const res = await pub.publish("hello", { idempotencyKey: "k" });
    const body = JSON.parse(String(calls[1]?.init.body));
    expect(calls[1]?.url).toBe("https://api.linkedin.com/v2/ugcPosts");
    expect(body.author).toBe("urn:li:person:abc");
    expect(body.specificContent["com.linkedin.ugc.ShareContent"].shareCommentary.text).toBe("hello");
    expect(res.url).toBe("https://www.linkedin.com/feed/update/urn:li:share:42/");
  });

  it("linkedin refuses an expired token and builds the sign-in URL", async () => {
    const pub = linkedinProfile(async () => ({ accessToken: "t", expiresAt: "2000-01-01T00:00:00Z" }));
    expect(await pub.configured()).toBe(false);
    const url = new URL(linkedinAuthUrl("cid", "http://localhost:3000/cb", "s1"));
    expect(url.searchParams.get("scope")).toBe("openid profile w_member_social");
    expect(url.searchParams.get("state")).toBe("s1");
  });
});
