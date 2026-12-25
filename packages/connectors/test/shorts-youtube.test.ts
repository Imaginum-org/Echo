import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  PublishError,
  YOUTUBE_SCOPES,
  youtubeAuthUrl,
  youtubeExchangeCode,
  youtubeRefresh,
  youtubeShorts,
  youtubeTokenFresh,
  youtubeUpload,
  youtubeVideoResource,
} from "../src";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function stubFetch(handler: (c: Call, i: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const call = { url: String(input), method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body: init.body };
    calls.push(call);
    return handler(call, calls.length - 1);
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

let dir: string;
let video: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "echo-yt-"));
  video = join(dir, "v.mp4");
  writeFileSync(video, Buffer.from("0123456789"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const cfg = { clientId: "cid.apps.googleusercontent.com", clientSecret: "sec", redirectUri: "http://localhost:3000/api/youtube/callback" };
const noWait = { sleep: async () => {} };

describe("YouTube OAuth", () => {
  it("builds the consent URL with upload and read-only scopes and offline access", () => {
    const u = new URL(youtubeAuthUrl(cfg.clientId, cfg.redirectUri, "st4te"));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      response_type: "code",
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly",
      state: "st4te",
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
    });
    expect(YOUTUBE_SCOPES).toHaveLength(2);
  });

  it("swaps the code for tokens", async () => {
    const calls = stubFetch(() =>
      Response.json({ access_token: "at", expires_in: 3599, refresh_token: "rt", scope: YOUTUBE_SCOPES.join(" ") }),
    );
    const t = await youtubeExchangeCode("the-code", cfg);
    expect(calls[0]?.url).toBe("https://oauth2.googleapis.com/token");
    expect(calls[0]?.method).toBe("POST");
    const body = calls[0]?.body as URLSearchParams;
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("the-code");
    expect(body.get("redirect_uri")).toBe(cfg.redirectUri);
    expect(body.get("client_secret")).toBe("sec");
    expect(t.refreshToken).toBe("rt");
    expect(t.accessToken).toBe("at");
    expect(youtubeTokenFresh(t)).toBe(true);
  });

  it("explains a missing refresh token", async () => {
    stubFetch(() => Response.json({ access_token: "at", expires_in: 3599 }));
    await expect(youtubeExchangeCode("c", cfg)).rejects.toThrow(/didn't return a refresh token/);
  });

  it("refreshes the access token and keeps the refresh token", async () => {
    const calls = stubFetch(() => Response.json({ access_token: "new", expires_in: 3599 }));
    const t = await youtubeRefresh({ refreshToken: "rt", accessToken: "old", expiresAt: "2000-01-01T00:00:00Z", channelTitle: "Mine" }, cfg);
    expect((calls[0]?.body as URLSearchParams).get("grant_type")).toBe("refresh_token");
    expect((calls[0]?.body as URLSearchParams).get("refresh_token")).toBe("rt");
    expect(t).toMatchObject({ refreshToken: "rt", accessToken: "new", channelTitle: "Mine" });
    expect(youtubeTokenFresh({ refreshToken: "rt", accessToken: "x", expiresAt: "2000-01-01T00:00:00Z" })).toBe(false);
  });

  it("asks you to reconnect when Google revoked the refresh token", async () => {
    stubFetch(() => Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 }));
    const err = await youtubeRefresh({ refreshToken: "rt" }, cfg).catch((e) => e);
    expect(err).toBeInstanceOf(PublishError);
    expect(err.retryable).toBe(false);
    expect(err.message).toMatch(/Connect YouTube again/);
  });
});

describe("YouTube upload", () => {
  it("builds the video resource: #Shorts, limits, category 22, public, not made for kids", () => {
    const r = youtubeVideoResource({ title: `<b>${"long ".repeat(30)}`, description: "About beans.", tags: ["coffee", "cold brew"] });
    expect([...r.snippet.title].length).toBeLessThanOrEqual(100);
    expect(r.snippet.title).not.toMatch(/[<>]/);
    expect(r.snippet.description).toBe("About beans.\n\n#Shorts");
    expect(r.snippet.categoryId).toBe("22");
    expect(r.snippet.tags).toEqual(["coffee", "cold brew"]);
    expect(r.status).toEqual({ privacyStatus: "public", selfDeclaredMadeForKids: false });
    const own = youtubeVideoResource({ title: "T #shorts", description: "d", privacyStatus: "unlisted", categoryId: "27" });
    expect(own.snippet.description).toBe("d");
    expect(own.snippet.categoryId).toBe("27");
    expect(own.status.privacyStatus).toBe("unlisted");
    const huge = youtubeVideoResource({ title: "T", description: "é".repeat(4000) });
    expect(new TextEncoder().encode(huge.snippet.description).length).toBeLessThanOrEqual(5000);
    expect(huge.snippet.description.endsWith("#Shorts")).toBe(true);
  });

  it("starts a resumable session, then sends the file", async () => {
    const calls = stubFetch((c) => {
      if (c.url.startsWith("https://www.googleapis.com/upload/youtube/v3/videos")) {
        return new Response(null, { status: 200, headers: { location: "https://up.example/s1" } });
      }
      return Response.json({ id: "abc", status: { privacyStatus: "private", uploadStatus: "uploaded" } });
    });
    const res = await youtubeUpload("tok", video, { title: "Hello", description: "World" }, noWait);
    expect(res).toEqual({ id: "abc", privacyStatus: "private", uploadStatus: "uploaded" });
    const start = new URL(calls[0]!.url);
    expect(calls[0]?.method).toBe("POST");
    expect(start.searchParams.get("uploadType")).toBe("resumable");
    expect(start.searchParams.get("part")).toBe("snippet,status");
    expect(calls[0]?.headers).toMatchObject({
      authorization: "Bearer tok",
      "x-upload-content-length": "10",
      "x-upload-content-type": "video/mp4",
    });
    expect(JSON.parse(String(calls[0]?.body)).snippet).toMatchObject({ title: "Hello", description: "World\n\n#Shorts" });
    expect(calls[1]).toMatchObject({ url: "https://up.example/s1", method: "PUT" });
    expect(calls[1]?.headers["content-type"]).toBe("video/mp4");
    expect(Buffer.from(calls[1]?.body as Uint8Array).toString()).toBe("0123456789");
  });

  it("resumes from where YouTube says the upload stopped", async () => {
    const calls = stubFetch((c, i) => {
      if (i === 0) return new Response(null, { status: 200, headers: { location: "https://up.example/s2" } });
      if (i === 1) return new Response("busy", { status: 503 });
      if (c.headers["content-range"] === "bytes */10") return new Response(null, { status: 308, headers: { range: "bytes=0-3" } });
      return Response.json({ id: "resumed" });
    });
    const res = await youtubeUpload("tok", video, { title: "T", description: "D" }, noWait);
    expect(res.id).toBe("resumed");
    expect(calls[3]?.headers["content-range"]).toBe("bytes 4-9/10");
    expect(Buffer.from(calls[3]?.body as Uint8Array).toString()).toBe("456789");
  });

  it("turns a used-up quota into a plain, final error", async () => {
    stubFetch(() => Response.json({ error: { errors: [{ reason: "quotaExceeded" }] } }, { status: 403 }));
    const err = await youtubeUpload("tok", video, { title: "T", description: "D" }, noWait).catch((e) => e);
    expect(err).toBeInstanceOf(PublishError);
    expect(err.retryable).toBe(false);
    expect(err.message).toMatch(/daily quota/);
  });

  it("publishes through the Shorts publisher and links to the Short", async () => {
    stubFetch((c) =>
      c.url.includes("/upload/youtube/v3/videos")
        ? new Response(null, { status: 200, headers: { location: "https://up.example/s3" } })
        : Response.json({ id: "xyz" }),
    );
    const pub = youtubeShorts({
      getAccessToken: async () => "tok",
      configured: async () => true,
      describe: (text) => ({ title: text, description: "d" }),
      deps: noWait,
    });
    expect(pub.needsVideo).toBe(true);
    expect(await pub.publish("My title", { idempotencyKey: "k", videoPath: video })).toEqual({
      externalId: "xyz",
      url: "https://www.youtube.com/shorts/xyz",
    });
    const noVideo = await pub.publish("x", { idempotencyKey: "k" }).catch((e) => e);
    expect(noVideo).toBeInstanceOf(PublishError);
    expect(noVideo.retryable).toBe(false);
  });
});
