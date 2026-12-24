import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPost, getSettings, listPosts, saveSettings, SettingsSchema } from "@mkt/db";
import { testDb } from "../../db/test/pglite";

vi.mock("@mkt/ai", async (orig) => {
  const real = await orig<typeof import("@mkt/ai")>();
  return {
    ...real,
    embed: vi.fn(async () => {
      throw new Error("no Ollama in tests");
    }),
    completeJson: vi.fn(async (schema: { parse: (v: unknown) => unknown }, input: { system: string }) =>
      input.system.includes("strict editor")
        ? schema.parse({ pass: true, issues: [] })
        : schema.parse({ text: "Three habits that make small teams ship faster. Start with one. #teams" }),
    ),
  };
});

const { cardHeadline, renderCard, CARD_SIZE } = await import("../src/card");
const { startMediaServer, saveMedia, mediaUrl } = await import("../src/media");
const { runDraft, runPlan, runPublish } = await import("../src/pipeline");

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "mkt-media-"));
  process.env.MEDIA_DIR = dir;
});
afterAll(async () => {
  delete process.env.MEDIA_DIR;
  await rm(dir, { recursive: true, force: true });
});

describe("image cards", () => {
  it("uses the opening of the post, without links, hashtags or emoji", () => {
    expect(cardHeadline("🚀 Ship faster with checklists. Read more https://x.y #tips #dev")).toBe(
      "Ship faster with checklists. Read more",
    );
    const long = `${"First sentence that is fairly long and keeps going for a while. ".repeat(2)}Third sentence pushes it past the limit for sure.`;
    expect(cardHeadline(long).length).toBeLessThanOrEqual(180);
    expect(cardHeadline(long).endsWith(".")).toBe(true);
    expect(cardHeadline("word ".repeat(60)).endsWith("…")).toBe(true);
  });

  it("renders a 1080×1350 JPEG in the brand colour", async () => {
    const settings = SettingsSchema.parse({ brand: { name: "Acme Studio", color: "#1f3a5f" } });
    const jpeg = await renderCard("Three habits that make small teams ship faster. Start with one.", settings);
    expect(jpeg.subarray(0, 2).toString("hex")).toBe("ffd8");
    const meta = await sharp(jpeg).metadata();
    expect(meta.format).toBe("jpeg");
    expect([meta.width, meta.height]).toEqual([CARD_SIZE.width, CARD_SIZE.height]);
    // A corner pixel is the background colour (#1f3a5f = 31, 58, 95), give or take JPEG rounding.
    const { data } = await sharp(jpeg).extract({ left: 5, top: 1300, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    expect(Math.abs(data[0]! - 31) + Math.abs(data[1]! - 58) + Math.abs(data[2]! - 95)).toBeLessThan(12);
    if (process.env.CARD_PREVIEW) await writeFile(process.env.CARD_PREVIEW, jpeg);
  });
});

describe("media server", () => {
  it("serves saved cards and nothing else", async () => {
    const name = "11111111-2222-3333-4444-555555555555.jpg";
    await saveMedia(name, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    await expect(saveMedia("../evil.jpg", Buffer.alloc(1))).rejects.toThrow(/Bad media file name/);
    const server = await startMediaServer(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const ok = await fetch(`${base}/media/${name}`);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("content-type")).toBe("image/jpeg");
      expect(Buffer.from(await ok.arrayBuffer())).toEqual(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      expect((await fetch(`${base}/media/${name}`, { method: "HEAD" })).status).toBe(200);
      expect((await fetch(`${base}/media/..%2F..%2F.env`)).status).toBe(404);
      expect((await fetch(`${base}/media/22222222-2222-3333-4444-555555555555.jpg`)).status).toBe(404);
      expect((await fetch(`${base}/`)).status).toBe(404);
      expect((await fetch(`${base}/media/${name}`, { method: "POST" })).status).toBe(404);
    } finally {
      server.close();
    }
  });

  it("builds the public address from MEDIA_PUBLIC_URL", () => {
    expect(mediaUrl("a.jpg", { MEDIA_PUBLIC_URL: "https://pc.tail.ts.net/" })).toBe("https://pc.tail.ts.net/media/a.jpg");
    expect(mediaUrl("a.jpg", {})).toBeUndefined();
  });
});

describe("Instagram through the pipeline", () => {
  let db: Awaited<ReturnType<typeof testDb>>;
  const boss = { send: async () => "job" } as any;
  beforeAll(async () => {
    db = await testDb();
    Object.assign(process.env, {
      INSTAGRAM_USER_ID: "ig1",
      FACEBOOK_PAGE_TOKEN: "page-token",
      MEDIA_PUBLIC_URL: "https://pc.tail.ts.net",
    });
    delete process.env.TELEGRAM_BOT_TOKEN;
  });
  afterAll(async () => {
    for (const k of ["INSTAGRAM_USER_ID", "FACEBOOK_PAGE_TOKEN", "MEDIA_PUBLIC_URL"]) delete process.env[k];
    await db.close();
    vi.unstubAllGlobals();
  });

  it("drafts with an image card, then publishes the card made from the final text", async () => {
    const s = await getSettings(db);
    await saveSettings(db, {
      ...s,
      autopilot: "review_window",
      timezone: "Asia/Kolkata",
      horizonDays: 2,
      brand: { ...s.brand, name: "Acme" },
      schedule: [{ platform: "instagram", days: ["mon"], time: "19:00" }],
    });
    await runPlan(db, boss, new Date("2027-01-03T14:30:00Z"));
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    await runDraft(db, post!.id);
    const drafted = await getPost(db, post!.id);
    expect(drafted?.status).toBe("pending_review");
    expect(drafted?.image).toBe(`${post!.id}.jpg`);
    expect((await readFile(join(dir, drafted!.image!))).subarray(0, 2).toString("hex")).toBe("ffd8");

    const calls: { method: string; url: URL; body?: URLSearchParams }[] = [];
    vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      calls.push({ method: init.method ?? "GET", url, body: init.body as URLSearchParams | undefined });
      if (url.host === "pc.tail.ts.net") return new Response(null, { status: 200 });
      if (url.pathname.endsWith("/ig1/media")) return Response.json({ id: "c1" });
      if (url.pathname.endsWith("/c1")) return Response.json({ status_code: "FINISHED" });
      if (url.pathname.endsWith("/ig1/media_publish")) return Response.json({ id: "m1" });
      if (url.pathname.endsWith("/m1")) return Response.json({ permalink: "https://www.instagram.com/p/xyz/" });
      return new Response("unexpected", { status: 500 });
    });
    await runPublish(db, post!.id);
    const done = await getPost(db, post!.id);
    expect(done?.status).toBe("published");
    expect(done?.external_url).toBe("https://www.instagram.com/p/xyz/");
    expect(calls[0]).toMatchObject({ method: "HEAD" });
    expect(calls[0]?.url.toString()).toBe(`https://pc.tail.ts.net/media/${post!.id}.jpg`);
    expect(calls[1]?.body?.get("image_url")).toBe(`https://pc.tail.ts.net/media/${post!.id}.jpg`);
    expect(calls[1]?.body?.get("caption")).toMatch(/^Three habits/);
  });
});
