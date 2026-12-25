import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getLearningSettings,
  getMetricsSyncStatus,
  getSettings,
  insertPlannedPost,
  insertPostMetrics,
  listSuggestions,
  postsDueForMetrics,
  saveLearningSettings,
  saveSettings,
  SettingsSchema,
  syncSuggestions,
  topPostBodies,
  updatePost,
  type Platform,
  type PublishedPost,
} from "@mkt/db";
import type { MetricsReader } from "@mkt/connectors";
import { testDb } from "../../db/test/pglite";

const notified: string[] = [];
vi.mock("../src/review", async (orig) => ({
  ...(await orig<typeof import("../src/review")>()),
  notifyOwner: vi.fn(async (text: string) => void notified.push(text)),
}));

const { pickTheme, seededRandom, setThemeLearning, getThemeLearning, LEARN_EXPLORE } = await import("../src/planner");
const score = await import("../src/learn/score");
const { slotSuggestions, applySlotMove, dayList } = await import("../src/learn/suggest");
const { reportText, runWeeklyReportIfDue, buildWeeklyReport } = await import("../src/learn/report");
const { runMetricsSync } = await import("../src/learn/sync");
const { runLearning, applySuggestion, dismissSuggestion, refreshThemeLearning } = await import("../src/learn/model");

let seq = 0;
/** A published post as listPublishedPosts returns it. */
function post(p: Partial<PublishedPost> & { platform: Platform }): PublishedPost {
  const at = p.published_at ?? new Date("2027-01-01T09:00:00Z");
  return {
    id: `p${++seq}`,
    theme: "Tips",
    body: "A short post.",
    slot_at: at,
    published_at: at,
    external_id: `x${seq}`,
    external_url: null,
    metrics_at: at,
    likes: 0,
    reposts: 0,
    replies: 0,
    quotes: 0,
    views: null,
    clicks: null,
    raw: {},
    ...p,
  };
}

const bounds = { minSamples: 5, minMultiplier: 0.5, maxMultiplier: 2 };

describe("scoring", () => {
  it("weights replies and reposts above likes", () => {
    expect(score.engagement({ likes: 10, reposts: 1, replies: 1, quotes: 0, clicks: null })).toBe(10 + 2 + 3);
  });

  it("scores against each platform's own median, so a big platform doesn't dominate", () => {
    const big = [100, 200, 300].map((likes) => post({ platform: "instagram", likes }));
    const small = [1, 2, 6].map((likes) => post({ platform: "mastodon", likes }));
    const scored = score.scorePosts([...big, ...small]);
    const byId = new Map(scored.map((p) => [p.id, p.score]));
    // The median post on each platform scores 1, whatever its raw numbers.
    expect(byId.get(big[1]!.id)).toBe(1);
    expect(byId.get(small[1]!.id)).toBe(1);
    // The best Mastodon post (6 likes, 2.3×) beats the best Instagram post (300 likes, 1.5×): it did
    // better for its platform.
    expect(byId.get(small[2]!.id)!).toBeGreaterThan(byId.get(big[2]!.id)!);
  });

  it("leaves out posts without counts and copes with zero engagement", () => {
    const scored = score.scorePosts([post({ platform: "bluesky" }), post({ platform: "bluesky", metrics_at: null })]);
    expect(scored).toHaveLength(1);
    expect(scored[0]!.score).toBe(1);
  });

  it("uses a typical score that one viral post can't swing", () => {
    expect(score.typicalScore([1, 1, 1, 1, 100])).toBeLessThan(3);
    expect(score.typicalScore([])).toBe(1);
    expect(score.medianOf([5, 1, 3, 2])).toBe(2.5);
  });

  it("only judges posts at least a day old", () => {
    const now = new Date("2027-01-02T12:00:00Z");
    const old = post({ platform: "bluesky", published_at: new Date("2027-01-01T09:00:00Z") });
    const fresh = post({ platform: "bluesky", published_at: new Date("2027-01-02T09:00:00Z") });
    expect(score.maturePosts([old, fresh], now).map((p) => p.id)).toEqual([old.id]);
  });

  it("labels changes plainly", () => {
    expect(score.changeLabel(135, 100)).toBe("+35%");
    expect(score.changeLabel(90, 100)).toBe("-10%");
    expect(score.changeLabel(5, 0)).toBe("new");
    expect(score.changeLabel(0, 0)).toBe("no change");
    expect(score.timesLabel(2.06)).toBe("2.1×");
  });
});

describe("bounded multipliers", () => {
  it("stays at 1 until a theme has enough posts", () => {
    expect(score.boundedMultiplier(3, 4, bounds)).toEqual({ multiplier: 1, active: false });
  });

  it("moves towards the raw value as posts add up, inside the bounds", () => {
    const at5 = score.boundedMultiplier(1.6, 5, bounds);
    const at50 = score.boundedMultiplier(1.6, 50, bounds);
    expect(at5.active).toBe(true);
    expect(at5.multiplier).toBeGreaterThan(1);
    expect(at5.multiplier).toBeLessThan(at50.multiplier);
    expect(at50.multiplier).toBeLessThan(1.6);
    expect(score.boundedMultiplier(40, 100, bounds).multiplier).toBe(2);
    expect(score.boundedMultiplier(0.01, 100, bounds).multiplier).toBe(0.5);
  });

  it("gives themes with little data no multiplier", () => {
    const posts = [
      ...Array.from({ length: 6 }, () => post({ platform: "bluesky", theme: "Tips", likes: 20 })),
      ...Array.from({ length: 2 }, () => post({ platform: "bluesky", theme: "News", likes: 1 })),
    ];
    const stats = score.themeStats(score.scorePosts(posts), bounds);
    const news = stats.find((s) => s.theme === "News")!;
    expect(news).toMatchObject({ active: false, multiplier: 1, needed: 3 });
    expect(stats.find((s) => s.theme === "Tips")).toMatchObject({ active: true });
    expect(score.themeMultipliers(stats)).not.toHaveProperty("News");
  });
});

describe("planner with learning", () => {
  const themes = [
    { name: "A", weight: 1, notes: "" },
    { name: "B", weight: 1, notes: "" },
    { name: "C", weight: 1, notes: "" },
  ];

  it("rotates as before when nothing has been learned", () => {
    expect(getThemeLearning()).toEqual({});
    const used: string[] = [];
    for (let i = 0; i < 6; i++) used.push(pickTheme(themes, used).name);
    expect(used).toEqual(["A", "B", "C", "A", "B", "C"]);
  });

  it("weights themes by weight × learned multiplier, never starving one", () => {
    const learning = { multipliers: { A: 2, C: 0.5 }, explore: 0 };
    const used: string[] = [];
    for (let i = 0; i < 35; i++) used.push(pickTheme(themes, used, learning).name);
    const count = (t: string) => used.filter((u) => u === t).length;
    expect(count("A")).toBe(20); // 2 : 1 : 0.5
    expect(count("B")).toBe(10);
    expect(count("C")).toBe(5);
  });

  it("explores deterministically with a seeded random", () => {
    const run = () => {
      const learning = { multipliers: { A: 2, B: 2, C: 0.5 }, explore: 0.3, random: seededRandom(42) };
      const used: string[] = [];
      for (let i = 0; i < 40; i++) used.push(pickTheme(themes, used, learning).name);
      return used;
    };
    const a = run();
    expect(run()).toEqual(a);
    // Exploring gives the low-multiplier theme more turns than weighting alone (40 × 0.5/4.5 ≈ 4).
    expect(a.filter((t) => t === "C").length).toBeGreaterThan(4);
  });

  it("explores by picking the theme used longest ago", () => {
    const t = pickTheme(themes, ["C", "A", "B", "A"], { explore: 1, random: () => 0 });
    expect(t.name).toBe("C");
  });

  it("is used by default once the worker sets it", () => {
    setThemeLearning({ multipliers: { C: 2 }, explore: 0 });
    expect(pickTheme(themes, ["C"]).name).toBe("A");
    expect(pickTheme(themes, ["A", "B"]).name).toBe("C");
    setThemeLearning({});
  });
});

describe("slot suggestions", () => {
  const settings = SettingsSchema.parse({
    timezone: "UTC",
    schedule: [
      { platform: "bluesky", days: ["tue", "thu"], time: "09:00" },
      { platform: "bluesky", days: ["mon", "wed", "thu"], time: "18:00" },
    ],
  });
  const at = (iso: string) => new Date(iso);
  const morning = Array.from({ length: 5 }, (_, i) => post({ platform: "bluesky", published_at: at(`2027-01-0${i + 1}T09:00:00Z`), likes: 2, replies: 1 }));
  const evening = Array.from({ length: 5 }, (_, i) => post({ platform: "bluesky", published_at: at(`2027-01-0${i + 1}T18:00:00Z`), likes: 10, replies: 3 }));

  it("suggests moving a slot to a time that does much better", () => {
    const [s, ...rest] = slotSuggestions(settings, score.scorePosts([...morning, ...evening]), { minSamples: 5 });
    expect(rest).toEqual([]);
    expect(s!.title).toMatch(/^Bluesky posts at 18:00 get \d\.\d× the engagement of posts at 09:00\. Move the Tuesday 09:00 slot to 18:00\?$/);
    // Thursday already has an 18:00 slot, so only Tuesday moves.
    expect(s!.payload).toMatchObject({ platform: "bluesky", days: ["tue"], from: "09:00", to: "18:00" });
    expect(s!.key).toBe("slot_move:bluesky:09:00>18:00:tue");
  });

  it("waits for enough posts at both times", () => {
    expect(slotSuggestions(settings, score.scorePosts([...morning.slice(0, 4), ...evening]), { minSamples: 5 })).toEqual([]);
  });

  it("applies a move without touching other slots", () => {
    const payload = { platform: "bluesky" as const, days: ["tue" as const], from: "09:00", to: "18:00", ratio: 2, fromPosts: 5, toPosts: 5 };
    expect(applySlotMove(settings.schedule, payload)).toEqual([
      { platform: "bluesky", days: ["thu"], time: "09:00" },
      { platform: "bluesky", days: ["mon", "tue", "wed", "thu"], time: "18:00" },
    ]);
    expect(settings.schedule[1]!.days).toEqual(["mon", "wed", "thu"]); // not mutated
    expect(applySlotMove(settings.schedule, { ...payload, days: ["fri"] })).toBeNull();
  });

  it("names days plainly", () => {
    expect(dayList(["thu", "mon"])).toBe("Monday and Thursday");
    expect(dayList(["mon", "tue", "wed", "thu", "fri", "sat", "sun"])).toBe("daily");
  });
});

describe("weekly report text", () => {
  it("covers posts, the top post, platforms, best theme and time, inbox, subscribers and suggestions", () => {
    const t = (o: Partial<ReturnType<typeof score.metricTotals>>) => ({ ...score.metricTotals([]), measured: 1, ...o });
    const text = reportText({
      from: new Date("2027-01-04T00:00:00Z"),
      to: new Date("2027-01-11T00:00:00Z"),
      timezone: "UTC",
      posts: 12,
      previousPosts: 9,
      top: { platform: "bluesky", url: "https://bsky.app/profile/me/post/1", body: "Our new guide is out.", score: 3.14, likes: 34, replies: 5, reposts: 2 },
      platforms: [
        { platform: "bluesky", current: t({ posts: 8, likes: 100, reposts: 10, replies: 8, interactions: 118 }), previous: t({ posts: 6, likes: 80, interactions: 80 }) },
        { platform: "telegram", current: { ...score.metricTotals([]), posts: 4 }, previous: score.metricTotals([]) },
      ],
      bestTheme: { name: "Product tips", relative: 1.42, posts: 7 },
      bestTime: undefined,
      minSamples: 5,
      inbox: { received: 23, replied: 18 },
      subscribers: 5,
      pendingSuggestions: 2,
    });
    expect(text).toBe(
      [
        "Echo weekly report, 4 to 10 Jan",
        "",
        "Posts published: 12 (9 the week before)",
        "Top post: Bluesky, 3.1× your typical post. 34 likes, 5 replies, 2 reposts.",
        '"Our new guide is out."',
        "https://bsky.app/profile/me/post/1",
        "",
        "By platform (likes, reposts, replies and quotes; change from the week before):",
        "Bluesky: 118 from 8 post(s) (+48%)",
        "Telegram: 4 post(s), no counts available",
        "",
        "Best theme: Product tips (1.4× typical, 7 posts)",
        "Best time: not enough data yet (needs 5 scored posts each)",
        "Inbox: 23 message(s) in, 18 replied",
        "New subscribers: 5",
        "",
        "2 suggestion(s) waiting. Open Insights on the dashboard to apply or dismiss them.",
      ].join("\n"),
    );
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe("sync, learning and report with a database", () => {
  let db: Awaited<ReturnType<typeof testDb>>;
  const NOW = new Date("2027-01-11T09:30:00Z"); // a Monday

  async function published(platform: Platform, publishedAt: Date, extra: { theme?: string; body?: string; external?: string } = {}) {
    const p = await insertPlannedPost(db, { platform, slotAt: publishedAt, theme: extra.theme ?? "Tips" });
    await updatePost(db, p!.id, {
      status: "published",
      body: extra.body ?? "A post.",
      published_at: publishedAt,
      external_id: extra.external ?? `${platform}-${publishedAt.getTime()}`,
      external_url: `https://example.com/${platform}/${publishedAt.getTime()}`,
    });
    return p!;
  }

  const reader = (platform: Platform, likes: (id: string) => number | Error): MetricsReader => ({
    platform,
    configured: async () => true,
    read: async (targets) => {
      const counts = new Map();
      for (const t of targets) {
        const v = likes(t.externalId);
        if (v instanceof Error) throw v;
        counts.set(t.externalId, { likes: v, reposts: 0, replies: 1, quotes: 0, views: null, clicks: null, raw: {} });
      }
      return { counts, warnings: [] };
    },
  });

  beforeAll(async () => {
    db = await testDb();
    process.env.TELEGRAM_BOT_TOKEN = "t";
    process.env.TELEGRAM_OWNER_CHAT_ID = "1";
  });
  afterAll(async () => {
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_OWNER_CHAT_ID;
    await db.close();
  });
  beforeEach(() => void (notified.length = 0));

  it("reads posts on schedule: often while new, daily for two weeks, then never", async () => {
    const hour = 3600_000;
    const fresh = await published("bluesky", new Date(NOW.getTime() - 5 * hour));
    const week = await published("bluesky", new Date(NOW.getTime() - 5 * 24 * hour));
    const old = await published("bluesky", new Date(NOW.getTime() - 20 * 24 * hour));
    const ids = async (now: Date, all = false) => (await postsDueForMetrics(db, now, all)).map((p) => p.id).sort();
    expect(await ids(NOW)).toEqual([fresh.id, week.id].sort());
    expect(await ids(NOW, true)).not.toContain(old.id);

    await runMetricsSync(db, { now: NOW, readers: { bluesky: reader("bluesky", () => 3) } });
    expect(await ids(NOW)).toEqual([]);
    expect(await ids(new Date(NOW.getTime() + 2 * hour))).toEqual([fresh.id]);
    expect(await ids(new Date(NOW.getTime() + 23 * hour))).toEqual([fresh.id, week.id].sort());
    expect(await ids(NOW, true)).toEqual([fresh.id, week.id].sort());
  });

  it("keeps going when one platform fails and records its error", async () => {
    await published("mastodon", new Date(NOW.getTime() - 3 * 86400_000));
    await published("threads", new Date(NOW.getTime() - 3 * 86400_000));
    const res = await runMetricsSync(db, {
      now: NOW,
      all: true,
      readers: {
        bluesky: reader("bluesky", () => 4),
        mastodon: reader("mastodon", () => 7),
        threads: reader("threads", () => new Error("threads returned 403: needs threads_manage_insights")),
      },
    });
    expect(res.synced).toBe(3); // two Bluesky posts and one Mastodon post
    expect(res.errors).toEqual([expect.stringMatching(/^Threads: .*threads_manage_insights/)]);
    const status = await getMetricsSyncStatus(db);
    expect(status.mastodon).toMatchObject({ ok: true, synced: 1 });
    expect(status.threads).toMatchObject({ ok: false, synced: 0 });
    expect(status.threads?.error).toMatch(/threads_manage_insights/);
  });

  it("learns theme multipliers, suggests a slot move and applies it with one click", async () => {
    await saveSettings(db, {
      ...(await getSettings(db)),
      timezone: "UTC",
      themes: [
        { name: "Tips", weight: 1, notes: "" },
        { name: "News", weight: 1, notes: "" },
      ],
      schedule: [
        { platform: "mastodon", days: ["mon", "tue", "wed", "thu", "fri"], time: "09:00" },
        { platform: "mastodon", days: ["sat", "sun"], time: "18:00" },
      ],
    });
    const day = 86400_000;
    for (let i = 2; i <= 8; i++) {
      const base = new Date(Date.UTC(2027, 0, 11) - i * day);
      await published("mastodon", new Date(base.getTime() + 9 * 3600_000), { theme: "News", external: `m9-${i}` });
      await published("mastodon", new Date(base.getTime() + 18 * 3600_000), { theme: "Tips", external: `m18-${i}` });
    }
    await runMetricsSync(db, {
      now: NOW,
      all: true,
      readers: { mastodon: reader("mastodon", (id) => (id.startsWith("m18") ? 20 : id.startsWith("m9") ? 2 : 7)) },
    });

    const { model, fresh } = await runLearning(db, NOW);
    expect(model.multipliers.Tips).toBeGreaterThan(1);
    expect(model.multipliers.News).toBeLessThan(1);
    expect(getThemeLearning()).toMatchObject({ explore: LEARN_EXPLORE, multipliers: model.multipliers });
    expect(fresh).toHaveLength(1);
    expect(fresh[0]!.title).toMatch(/^Mastodon posts at 18:00 get .* Move the Monday, Tuesday, Wednesday, Thursday and Friday 09:00 slot to 18:00\?$/);

    // Running again doesn't duplicate it.
    expect((await runLearning(db, NOW)).fresh).toEqual([]);
    expect(await listSuggestions(db)).toHaveLength(1);

    const res = await applySuggestion(db, fresh[0]!.id, "dashboard");
    expect(res).toEqual({ ok: true, message: "Mastodon posts on Monday, Tuesday, Wednesday, Thursday and Friday now go out at 18:00 instead of 09:00." });
    expect((await getSettings(db)).schedule).toEqual([{ platform: "mastodon", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], time: "18:00" }]);
    expect((await applySuggestion(db, fresh[0]!.id, "dashboard")).ok).toBe(false);
  });

  it("lists the best posts on a platform for the writer", async () => {
    const low = await published("discord", new Date(NOW.getTime() - 3 * 86400_000), { body: "Low" });
    const high = await published("discord", new Date(NOW.getTime() - 4 * 86400_000), { body: "High" });
    await insertPostMetrics(db, low.id, { likes: 10 });
    await insertPostMetrics(db, high.id, { likes: 2, replies: 4 });
    expect(await topPostBodies(db, "discord", 5)).toEqual(["High", "Low"]);
  });

  it("keeps a dismissed suggestion dismissed", async () => {
    const s = { kind: "slot_move", key: "slot_move:bluesky:09:00>18:00:tue", title: "Move it?", detail: "", payload: {} };
    const [created] = await syncSuggestions(db, ["slot_move"], [s]);
    expect(await dismissSuggestion(db, created!.id, "dashboard")).toBe(true);
    expect(await syncSuggestions(db, ["slot_move"], [s])).toEqual([]);
    expect((await listSuggestions(db, { statuses: ["dismissed"] })).map((x) => x.key)).toContain(s.key);
  });

  it("turns learning off and back on", async () => {
    await saveLearningSettings(db, { ...(await getLearningSettings(db)), enabled: false });
    await refreshThemeLearning(db, NOW);
    expect(getThemeLearning()).toEqual({});
    expect((await runLearning(db, NOW)).fresh).toEqual([]);
    await saveLearningSettings(db, { ...(await getLearningSettings(db)), enabled: true });
  });

  it("builds the report from the database, with new subscribers when Reach is set up", async () => {
    const r = await buildWeeklyReport(db, { to: NOW });
    expect(r.posts).toBeGreaterThan(0);
    expect(r.top?.platform).toBe("mastodon");
    expect(r.subscribers).toBe(0);
    expect(r.bestTheme?.name).toBe("Tips");
    expect(reportText(r)).toMatch(/^Echo weekly report, /);
  });

  it("sends the report once a week from Monday 08:00 local time", async () => {
    expect(await runWeeklyReportIfDue(db, new Date("2027-01-11T07:30:00Z"))).toBe("not due");
    expect(await runWeeklyReportIfDue(db, NOW)).toBe("sent");
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatch(/^Echo weekly report, 4 to 10 Jan/);
    expect(await runWeeklyReportIfDue(db, new Date("2027-01-12T10:00:00Z"))).toBe("already sent");
    expect(await runWeeklyReportIfDue(db, new Date("2027-01-14T10:00:00Z"))).toBe("not due");
    expect(notified).toHaveLength(1);
  });
});
