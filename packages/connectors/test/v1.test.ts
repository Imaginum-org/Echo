import { afterEach, describe, expect, it, vi } from "vitest";
import {
  discordReply,
  facebookPage,
  fetchMastodonMentions,
  htmlToText,
  instagram,
  mastodonReply,
  PublishError,
  refreshThreadsToken,
  threads,
} from "../src";

type Call = { url: URL; method: string; body: URLSearchParams | any; headers: Record<string, string> };

/** Stubs fetch with a list of handlers tried in order; records every call. */
function stubFetch(handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const raw = init.body;
    const body = raw instanceof URLSearchParams ? raw : typeof raw === "string" ? JSON.parse(raw) : undefined;
    const call = { url, method: init.method ?? "GET", body, headers: (init.headers ?? {}) as Record<string, string> };
    calls.push(call);
    return handler(call);
  });
  return calls;
}

const noWait = async () => {};

afterEach(() => vi.unstubAllGlobals());

describe("Facebook Page", () => {
  it("posts the message to the Page feed and links to the post", async () => {
    const calls = stubFetch(() => Response.json({ id: "111_222" }));
    const res = await facebookPage("111", "page-token").publish("Hello Page", { idempotencyKey: "k" });
    expect(calls[0]?.url.pathname).toBe("/v27.0/111/feed");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body.get("message")).toBe("Hello Page");
    expect(calls[0]?.body.get("access_token")).toBe("page-token");
    expect(res).toEqual({ externalId: "111_222", url: "https://www.facebook.com/111_222" });
  });

  it("treats Meta rate limits as retryable and an expired token as final", async () => {
    stubFetch(() => Response.json({ error: { message: "Too many calls", code: 4 } }, { status: 400 }));
    const limited = await facebookPage("1", "t").publish("x", { idempotencyKey: "k" }).catch((e) => e);
    expect(limited).toBeInstanceOf(PublishError);
    expect(limited.status).toBe(429);
    expect(limited.retryable).toBe(true);

    stubFetch(() => Response.json({ error: { message: "Session has expired", code: 190 } }, { status: 400 }));
    const expired = await facebookPage("1", "t").publish("x", { idempotencyKey: "k" }).catch((e) => e);
    expect(expired.retryable).toBe(false);
    expect(expired.message).toMatch(/expired; make a new one/);
  });
});

describe("Instagram", () => {
  it("is set up only with a public media address", async () => {
    expect(await instagram("ig", "t", undefined).configured()).toBe(false);
    expect(await instagram("ig", "t", "https://pc.example.ts.net").configured()).toBe(true);
  });

  it("creates a container, waits until it's ready, publishes and fetches the permalink", async () => {
    let checks = 0;
    const calls = stubFetch(({ url }) => {
      if (url.pathname.endsWith("/ig/media")) return Response.json({ id: "c1" });
      if (url.pathname.endsWith("/c1")) return Response.json({ status_code: ++checks < 2 ? "IN_PROGRESS" : "FINISHED" });
      if (url.pathname.endsWith("/ig/media_publish")) return Response.json({ id: "m1" });
      if (url.pathname.endsWith("/m1")) return Response.json({ permalink: "https://www.instagram.com/p/abc/" });
      return new Response("unexpected", { status: 500 });
    });
    const ig = instagram("ig", "t", "https://pc.example", "v27.0", noWait);
    const res = await ig.publish("Caption", { idempotencyKey: "k", imageUrl: "https://pc.example/media/a.jpg" });
    expect(calls[0]?.body.get("image_url")).toBe("https://pc.example/media/a.jpg");
    expect(calls[0]?.body.get("caption")).toBe("Caption");
    expect(calls.filter((c) => c.url.pathname.endsWith("/c1"))).toHaveLength(2);
    expect(calls.find((c) => c.url.pathname.endsWith("media_publish"))?.body.get("creation_id")).toBe("c1");
    expect(res).toEqual({ externalId: "m1", url: "https://www.instagram.com/p/abc/" });
  });

  it("refuses to post without an image, and fails when the container errors", async () => {
    const ig = instagram("ig", "t", "https://pc.example", "v27.0", noWait);
    await expect(ig.publish("x", { idempotencyKey: "k" })).rejects.toThrow(/need an image/);
    stubFetch(({ url }) =>
      url.pathname.endsWith("/ig/media") ? Response.json({ id: "c1" }) : Response.json({ status_code: "ERROR" }),
    );
    const err = await ig.publish("x", { idempotencyKey: "k", imageUrl: "https://pc.example/media/a.jpg" }).catch((e) => e);
    expect(err).toBeInstanceOf(PublishError);
    expect(err.retryable).toBe(false);
  });
});

describe("Threads", () => {
  it("publishes a text post in two steps and returns its permalink", async () => {
    const calls = stubFetch(({ url }) => {
      if (url.pathname === "/v1.0/me/threads") return Response.json({ id: "c9" });
      if (url.pathname === "/v1.0/c9") return Response.json({ status: "FINISHED" });
      if (url.pathname === "/v1.0/me/threads_publish") return Response.json({ id: "t9" });
      if (url.pathname === "/v1.0/t9") return Response.json({ permalink: "https://www.threads.net/@me/post/x" });
      return new Response("unexpected", { status: 500 });
    });
    const res = await threads(async () => ({ accessToken: "tok" }), "me", noWait).publish("Hi", { idempotencyKey: "k" });
    expect(calls[0]?.url.host).toBe("graph.threads.net");
    expect(calls[0]?.body.get("media_type")).toBe("TEXT");
    expect(calls[0]?.body.get("text")).toBe("Hi");
    expect(res).toEqual({ externalId: "t9", url: "https://www.threads.net/@me/post/x" });
  });

  it("isn't set up with an expired token, and refreshes a token for 60 more days", async () => {
    expect(await threads(async () => ({ accessToken: "t", expiresAt: "2000-01-01T00:00:00Z" })).configured()).toBe(false);
    const calls = stubFetch(() => Response.json({ access_token: "new", token_type: "bearer", expires_in: 5184000 }));
    const t = await refreshThreadsToken("old");
    expect(calls[0]?.url.searchParams.get("grant_type")).toBe("th_refresh_token");
    expect(t.accessToken).toBe("new");
    const days = (new Date(t.expiresAt!).getTime() - Date.now()) / 86400_000;
    expect(Math.round(days)).toBe(60);
  });
});

describe("replies", () => {
  it("Discord replies to the message and pings only the person answered", async () => {
    const calls = stubFetch(() => Response.json({ id: "900" }));
    const res = await discordReply("bot-token").reply({ channelId: "c1", messageId: "m1", guildId: "g1" }, "Answer", {
      idempotencyKey: "k",
    });
    expect(calls[0]?.url.toString()).toBe("https://discord.com/api/v10/channels/c1/messages");
    expect(calls[0]?.headers.authorization).toBe("Bot bot-token");
    expect(calls[0]?.body.message_reference).toEqual({ message_id: "m1", fail_if_not_exists: false });
    expect(calls[0]?.body.allowed_mentions).toEqual({ parse: [], replied_user: true });
    expect(res.url).toBe("https://discord.com/channels/g1/c1/900");
  });

  it("Mastodon replies start with the @mention and keep the original visibility", async () => {
    const calls = stubFetch(() => Response.json({ id: "5", url: "https://m.example/@me/5" }));
    const r = mastodonReply("https://m.example", "tok");
    await r.reply({ statusId: "4", acct: "ann@other.social", visibility: "direct" }, "Thanks!", { idempotencyKey: "item-1" });
    expect(calls[0]?.body).toEqual({ status: "@ann@other.social Thanks!", in_reply_to_id: "4", visibility: "direct" });
    expect(calls[0]?.headers["idempotency-key"]).toBe("item-1");
    await r.reply({ statusId: "4", acct: "ann", visibility: "public" }, "Hi @ann, yes.", { idempotencyKey: "item-2" });
    expect(calls[1]?.body.status).toBe("Hi @ann, yes.");
  });
});

describe("mention feeds", () => {
  it("reads Mastodon mentions as plain text and returns the newest ID", async () => {
    const calls = stubFetch(() =>
      Response.json([
        {
          id: "30",
          type: "mention",
          created_at: "2027-01-03T10:00:00Z",
          account: { id: "a1", acct: "ann", display_name: "Ann" },
          status: {
            id: "s1",
            content: '<p><span class="h-card"><a href="x">@<span>me</span></a></span> Do you ship to India?</p><p>Thanks &amp; bye</p>',
            url: "https://m.example/@ann/s1",
            visibility: "public",
            in_reply_to_id: null,
          },
        },
        {
          id: "29",
          type: "mention",
          created_at: "2027-01-03T09:00:00Z",
          account: { id: "a2", acct: "bo@x.y", display_name: "" },
          status: { id: "s2", content: "<p>@me private question</p>", url: null, visibility: "direct", in_reply_to_id: "s0" },
        },
      ]),
    );
    const { items, newestId } = await fetchMastodonMentions({ instanceUrl: "https://m.example", accessToken: "t" }, "20");
    expect(calls[0]?.url.searchParams.get("since_id")).toBe("20");
    expect(calls[0]?.url.searchParams.getAll("types[]")).toEqual(["mention"]);
    expect(newestId).toBe("30");
    expect(items[0]).toMatchObject({ kind: "mention", text: "Do you ship to India?\n\nThanks & bye", authorName: "Ann (@ann)" });
    expect(items[0]?.replyRef).toEqual({ statusId: "s1", acct: "ann", visibility: "public" });
    expect(items[1]).toMatchObject({ kind: "dm", text: "private question", authorName: "@bo@x.y" });
  });

  it("turns Mastodon HTML into text", () => {
    expect(htmlToText("<p>a<br/>b</p><p>&lt;c&gt; &quot;d&quot; &#39;e&#39;</p>")).toBe("a\nb\n\n<c> \"d\" 'e'");
  });
});
