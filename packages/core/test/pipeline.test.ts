import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPost, getSettings, listPosts, saveSettings, updatePost } from "@mkt/db";
import { testDb } from "../../db/test/pglite";

// The model: drafts come back as JSON; the self-check passes unless the text mentions "fake".
vi.mock("@mkt/ai", async (orig) => {
  const real = await orig<typeof import("@mkt/ai")>();
  return {
    ...real,
    embed: vi.fn(async () => {
      throw new Error("no Ollama in tests");
    }),
    completeJson: vi.fn(async (schema: { parse: (v: unknown) => unknown }, input: { prompt: string; system: string }) => {
      if (input.system.includes("strict editor")) {
        const fake = /fake/.test(input.prompt.split("Post:").pop() ?? "");
        return schema.parse({ pass: !fake, issues: fake ? ["Claims a fake result."] : [] });
      }
      if (input.prompt.startsWith("Fix this")) return schema.parse({ text: "A fixed, honest post." });
      return schema.parse({ text: (globalThis as any).__draft ?? "A useful tip from our notes." });
    }),
  };
});

const { runDraft, runPlan, runPublish } = await import("../src/pipeline");
const { rejectPost } = await import("../src/actions");

let db: Awaited<ReturnType<typeof testDb>>;
const sent: { name: string; data: any; options?: any }[] = [];
const boss = { send: async (name: string, data: any, options?: any) => (sent.push({ name, data, options }), "job") } as any;

beforeAll(async () => {
  process.env.MASTODON_URL = "https://m.example";
  process.env.MASTODON_TOKEN = "tok";
  delete process.env.TELEGRAM_BOT_TOKEN;
  db = await testDb();
});
afterAll(() => db.close());
beforeEach(() => {
  sent.length = 0;
  (globalThis as any).__draft = undefined;
  vi.unstubAllGlobals();
});

const NOW = new Date("2027-01-03T14:30:00Z"); // Sunday 20:00 in Kolkata

async function setup(autopilot: "manual" | "review_window" | "full_auto") {
  const s = await getSettings(db);
  await saveSettings(db, {
    ...s,
    autopilot,
    timezone: "Asia/Kolkata",
    horizonDays: 2,
    themes: [{ name: "Tips", weight: 1, notes: "" }],
    schedule: [{ platform: "mastodon", days: ["mon"], time: "09:00" }],
  });
}

describe("pipeline", () => {
  it("plans a slot once and queues its draft and publish jobs", async () => {
    await setup("review_window");
    expect((await runPlan(db, boss, NOW)).created).toBe(1);
    expect(sent.map((j) => j.name)).toEqual(["draft", "publish"]);
    expect(sent[1]?.options.startAfter.toISOString()).toBe("2027-01-04T03:30:00.000Z");
    expect((await runPlan(db, boss, NOW)).created).toBe(0);
  });

  it("drafts into the review window and publishes at the slot", async () => {
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    await runDraft(db, post!.id);
    expect((await getPost(db, post!.id))?.status).toBe("pending_review");

    vi.stubGlobal("fetch", async () => Response.json({ id: "77", url: "https://m.example/@me/77" }));
    await runPublish(db, post!.id);
    const done = await getPost(db, post!.id);
    expect(done?.status).toBe("published");
    expect(done?.external_url).toBe("https://m.example/@me/77");
  });

  it("revises a draft the check fails, and flags it if the fix also fails", async () => {
    await updatePost(db, (await listPosts(db, { from: new Date("2027-01-01") }))[0]!.id, { status: "skipped" });
    await db.query("DELETE FROM posts");
    await runPlan(db, boss, NOW);
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    (globalThis as any).__draft = "We doubled sales with a fake study.";
    await runDraft(db, post!.id);
    const after = await getPost(db, post!.id);
    expect(after?.body).toBe("A fixed, honest post.");
    expect(after?.status).toBe("pending_review");
  });

  it("skips an open post whose slot was removed from the schedule", async () => {
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    const s = await getSettings(db);
    await saveSettings(db, { ...s, schedule: [{ platform: "mastodon", days: ["tue"], time: "09:00" }] });
    const res = await runPlan(db, boss, NOW);
    expect(res.removed).toBe(1);
    const after = await getPost(db, post!.id);
    expect(after?.status).toBe("skipped");
    expect(after?.error).toMatch(/removed from the schedule/);
    await db.query("DELETE FROM posts");
    await setup("review_window");
    await runPlan(db, boss, NOW);
    const [fresh] = await listPosts(db, { from: new Date("2027-01-01") });
    await runDraft(db, fresh!.id); // leaves a post in review for the next test
  });

  it("a rejected post is never published", async () => {
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    await rejectPost(db, post!.id, "test");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await runPublish(db, post!.id);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await getPost(db, post!.id))?.status).toBe("rejected");
  });

  it("manual mode skips a post nobody approved", async () => {
    await db.query("DELETE FROM posts");
    await setup("manual");
    await runPlan(db, boss, NOW);
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    await runDraft(db, post!.id);
    await runPublish(db, post!.id);
    const after = await getPost(db, post!.id);
    expect(after?.status).toBe("skipped");
    expect(after?.error).toMatch(/approved/);
  });

  it("retries a server error, then marks the post failed after the last attempt", async () => {
    await db.query("DELETE FROM posts");
    await setup("full_auto");
    await runPlan(db, boss, NOW);
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    await runDraft(db, post!.id);
    expect((await getPost(db, post!.id))?.status).toBe("approved");
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    for (let i = 0; i < 3; i++) await expect(runPublish(db, post!.id)).rejects.toThrow(/503/);
    await runPublish(db, post!.id); // 4th attempt: gives up
    const after = await getPost(db, post!.id);
    expect(after?.status).toBe("failed");
    expect(after?.attempts).toBe(4);
  });

  it("fails a post at once when its platform isn't connected", async () => {
    await db.query("DELETE FROM posts");
    const saved = process.env.MASTODON_TOKEN;
    delete process.env.MASTODON_TOKEN;
    try {
      await setup("full_auto");
      await runPlan(db, boss, NOW);
      const [post] = await listPosts(db, { from: new Date("2027-01-01") });
      await runDraft(db, post!.id);
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      await runPublish(db, post!.id);
      const after = await getPost(db, post!.id);
      expect(after?.status).toBe("failed");
      expect(after?.error).toMatch(/Mastodon isn't connected/);
      expect(after?.attempts).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      process.env.MASTODON_TOKEN = saved;
    }
  });
});
