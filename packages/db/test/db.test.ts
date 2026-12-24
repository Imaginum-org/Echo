import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSecret, setSecret } from "../src/secrets";
import { getSettings, saveSettings } from "../src/settings";
import { getPost, insertPlannedPost, updatePost } from "../src/posts";
import { insertChunks, insertSource, listSources, searchChunks } from "../src/sources";
import { migrate } from "../src/migrate";
import { testDb } from "./pglite";

let db: Awaited<ReturnType<typeof testDb>>;
beforeAll(async () => {
  process.env.APP_SECRET = "test-secret-that-is-long-enough";
  db = await testDb();
});
afterAll(() => db.close());

const unit = (i: number) => Array.from({ length: 768 }, (_, j) => (j === i ? 1 : 0));

describe("database", () => {
  it("migrations run once", async () => {
    expect(await migrate(db)).toEqual([]);
  });

  it("settings fall back to defaults and round-trip", async () => {
    const s = await getSettings(db);
    expect(s.autopilot).toBe("review_window");
    expect(s.brand.maxHashtags).toBe(2);
    await saveSettings(db, { ...s, timezone: "Asia/Kolkata", schedule: [{ platform: "bluesky", days: ["mon"], time: "09:00" }] });
    const again = await getSettings(db);
    expect(again.timezone).toBe("Asia/Kolkata");
    expect(again.schedule).toHaveLength(1);
  });

  it("one post per platform and slot; status guards stop races", async () => {
    const slotAt = new Date("2027-01-04T03:30:00Z");
    const post = await insertPlannedPost(db, { platform: "bluesky", slotAt, theme: "Tips" });
    expect(post?.status).toBe("drafting");
    expect(await insertPlannedPost(db, { platform: "bluesky", slotAt, theme: "Tips" })).toBeNull();

    const id = post!.id;
    expect(await updatePost(db, id, { status: "rejected" }, ["pending_review"])).toBeNull();
    const drafted = await updatePost(db, id, { body: "Hello", status: "pending_review", check_notes: ["x"] }, ["drafting"]);
    expect(drafted?.check_notes).toEqual(["x"]);
    expect((await updatePost(db, id, { status: "rejected" }, ["pending_review"]))?.status).toBe("rejected");
    expect((await getPost(db, id))?.body).toBe("Hello");
  });

  it("stores chunks and finds the nearest by cosine distance", async () => {
    const src = await insertSource(db, { kind: "text", title: "Notes", content: "a b c" });
    await insertChunks(db, src.id, [
      { content: "first", embedding: unit(0) },
      { content: "second", embedding: unit(1) },
    ]);
    const hits = await searchChunks(db, unit(1), 2);
    expect(hits[0]?.content).toBe("second");
    expect((await listSources(db))[0]?.chunks).toBe(2);
    await expect(insertChunks(db, src.id, [{ content: "bad", embedding: [1, 2, 3] }])).rejects.toThrow(/768/);
  });

  it("re-adding a URL replaces its chunks", async () => {
    const a = await insertSource(db, { kind: "url", title: "Page", url: "https://example.com/a", content: "v1" });
    await insertChunks(db, a.id, [{ content: "old", embedding: unit(2) }]);
    const b = await insertSource(db, { kind: "url", title: "Page v2", url: "https://example.com/a", content: "v2" });
    expect(b.id).toBe(a.id);
    expect((await listSources(db)).find((s) => s.id === a.id)?.chunks).toBe(0);
  });

  it("secrets are encrypted at rest", async () => {
    await setSecret(db, "linkedin", { accessToken: "abc", expiresAt: "2030-01-01T00:00:00Z" });
    const raw = await db.query<{ value: string }>("SELECT value FROM settings WHERE key = 'secret:linkedin'");
    expect(JSON.stringify(raw.rows[0]?.value)).not.toContain("abc");
    expect(await getSecret(db, "linkedin")).toEqual({ accessToken: "abc", expiresAt: "2030-01-01T00:00:00Z" });
  });
});
