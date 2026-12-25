import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPost, getSettings, listPosts, saveSettings, SettingsSchema, setSecret, updatePost } from "@mkt/db";
import { testDb } from "../../db/test/pglite";

// The model: Shorts come back as JSON with a title, beats and a description.
vi.mock("@mkt/ai", async (orig) => {
  const real = await orig<typeof import("@mkt/ai")>();
  return {
    ...real,
    embed: vi.fn(async () => {
      throw new Error("no Ollama in tests");
    }),
    completeJson: vi.fn(async (schema: { parse: (v: unknown) => unknown }, input: { prompt: string; system: string }) => {
      if (input.system.includes("strict editor")) return schema.parse({ pass: true, issues: [] });
      return schema.parse(
        (globalThis as any).__short ?? {
          title: "Why we roast on Mondays",
          beats: ["We roast every Monday.", "Beans rest for two days.", "They reach you at their best."],
          description: "Fresh coffee takes a little planning. #coffee",
        },
      );
    }),
  };
});

// Rendering is tested on its own below; here it writes a stand-in file and counts calls.
const renders: string[] = [];
vi.mock("../src/shorts/video", async (orig) => {
  const real = await orig<typeof import("../src/shorts/video")>();
  return {
    ...real,
    renderShort: vi.fn(async (script: { beats: string[] }, _settings: unknown, out: string) => {
      renders.push(script.beats.join(" | "));
      writeFileSync(out, Buffer.from("fake mp4"));
      const sharp = (await import("sharp")).default;
      const poster = await sharp({ create: { width: 9, height: 16, channels: 3, background: "#123456" } }).jpeg().toBuffer();
      return { duration: 12, poster };
    }),
  };
});

const { formatShortScript, parseShortScript, shortIssues, describeShort, SHORT_LIMITS } = await import("../src/shorts/script");
const { normalizeShortDraft, writeDraft } = await import("../src/writer");
const { beatTimings, buildShortArgs, ffmpegAvailable, ffmpegPath } = await import("../src/shorts/video");
const real = await vi.importActual<typeof import("../src/shorts/video")>("../src/shorts/video");
const { parseRange } = await import("../src/shorts/range");
const { refreshShortVideos, shortRenderKey, youtubeQuotaWarning, youtubeSlotsPerDay, getShort } = await import("../src/shorts/store");
const { runDraft, runPlan, runPublish } = await import("../src/pipeline");
const { editPost } = await import("../src/actions");
const { reviewText } = await import("../src/review");

const canRender = await ffmpegAvailable(ffmpegPath());
const settings = SettingsSchema.parse({ brand: { name: "Northwind", color: "#1f3a5f", maxHashtags: 2 } });

describe("Shorts script", () => {
  it("formats and parses back the same script", () => {
    const s = { title: "A title", beats: ["One.", "Two."], description: "Line one.\n\nLine two. #tag" };
    const body = formatShortScript(s);
    expect(body).toBe("Title: A title\n\nOn screen:\n1. One.\n2. Two.\n\nDescription:\nLine one.\n\nLine two. #tag");
    expect(parseShortScript(body)).toEqual(s);
  });

  it("reads edited scripts leniently", () => {
    const body = "title: Short and sweet\r\non screen:\n- First line\n* Second line\n\n3) Third\ndescription: All on one line.";
    expect(parseShortScript(body)).toEqual({
      title: "Short and sweet",
      beats: ["First line", "Second line", "Third"],
      description: "All on one line.",
    });
  });

  it("falls back to plain text: first line as title, short sentences on screen", () => {
    const s = parseShortScript("Our new blend\nIt is smooth. It has notes of cocoa. Try it this week.");
    expect(s.title).toBe("Our new blend");
    expect(s.beats).toEqual(["It is smooth.", "It has notes of cocoa.", "Try it this week."]);
    expect(s.description).toContain("notes of cocoa");
  });

  it("flags titles, line counts and lengths YouTube or a phone can't take", () => {
    expect(shortIssues(formatShortScript({ title: "Fine", beats: ["a", "b"], description: "d" }))).toEqual([]);
    const issues = shortIssues(
      formatShortScript({ title: "x".repeat(101), beats: ["only one " + "y".repeat(100)], description: "has <b>" }),
    );
    expect(issues.join("\n")).toMatch(/title is 101 characters/);
    expect(issues.join("\n")).toMatch(/1 on-screen line/);
    expect(issues.join("\n")).toMatch(/On-screen line 1 is \d+ characters/);
    expect(issues.join("\n")).toMatch(/< or >/);
    expect(shortIssues("Title: t\n\nOn screen:\n1. a\n2. b")).toEqual(['The Short has no description. Add one under "Description:".']);
  });

  it("describes the upload: title, description and hashtags as tags", () => {
    const d = describeShort(formatShortScript({ title: "T", beats: ["a", "b"], description: "Text #Coffee #Shorts #beans" }));
    expect(d).toEqual({ title: "T", description: "Text #Coffee #Shorts #beans", tags: ["Coffee", "beans"] });
  });
});

describe("Shorts writer", () => {
  it("keeps the model's output inside the limits", () => {
    const s = normalizeShortDraft({
      title: `${"word ".repeat(30)}#Shorts`,
      beats: ["1. First beat 🎉", "", "- Second #tag", "Third", "Fourth", "Fifth is too many"],
      description: "Body text. <script> #Shorts #coffee",
    });
    expect([...s.title].length).toBeLessThanOrEqual(SHORT_LIMITS.title);
    expect(s.title).not.toMatch(/#|\s$/);
    expect(s.beats).toEqual(["First beat", "Second", "Third", "Fourth"]);
    expect(s.description).toBe("Body text. script #coffee");
  });

  it("takes on-screen lines from the description when the model gave too few", () => {
    const s = normalizeShortDraft({ title: "T", beats: ["Only one."], description: "First fact. Second fact. Third fact." });
    expect(s.beats).toEqual(["Only one.", "First fact."]);
  });

  it("cuts an over-long line at a word boundary", () => {
    const s = normalizeShortDraft({ title: "T", beats: ["word ".repeat(40), "b"], description: "d" });
    expect([...s.beats[0]!].length).toBeLessThanOrEqual(SHORT_LIMITS.beat);
    expect(s.beats[0]!.endsWith("word")).toBe(true);
  });

  it("writes a YouTube slot as a script", async () => {
    const body = await writeDraft({
      settings,
      platform: "youtube",
      maxChars: 5000,
      theme: { name: "Roasting", notes: "", weight: 1 },
      context: [],
      recent: [],
    });
    expect(body).toBe(
      "Title: Why we roast on Mondays\n\nOn screen:\n1. We roast every Monday.\n2. Beans rest for two days.\n3. They reach you at their best.\n\nDescription:\nFresh coffee takes a little planning. #coffee",
    );
    expect(shortIssues(body)).toEqual([]);
  });
});

describe("Shorts video", () => {
  it("keeps every video between 10 and 30 seconds", () => {
    const short = beatTimings(["Hi.", "Yes."]);
    expect(short.total).toBe(10);
    const long = beatTimings(Array.from({ length: 4 }, () => "word ".repeat(30)));
    expect(long.total).toBe(30);
    const mid = beatTimings(["We roast every Monday morning.", "Beans rest for two days.", "They reach you fresh."]);
    expect(mid.total).toBeGreaterThanOrEqual(10);
    expect(mid.total).toBeLessThanOrEqual(30);
    expect(mid.timings[0]).toEqual({ start: 0, duration: mid.timings[0]!.duration });
    expect(mid.timings[1]!.start).toBeCloseTo(mid.timings[0]!.duration, 5);
    const sum = mid.timings.reduce((a, t) => a + t.duration, 0);
    expect(sum).toBeCloseTo(mid.total, 5);
  });

  it("builds the ffmpeg command: inputs, slide and fades, progress bar, silent audio, H.264", () => {
    const args = buildShortArgs({
      base: "base.png",
      beats: [
        { file: "b0.png", start: 0, duration: 5 },
        { file: "b1.png", start: 5, duration: 6 },
      ],
      total: 11,
      out: "out.mp4",
      ink: "#ffffff",
    });
    const joined = args.join(" ");
    expect(args.filter((a) => a === "-i")).toHaveLength(5); // base, 2 lines, bar, audio
    expect(joined).toContain("-loop 1 -framerate 30 -t 11 -i base.png");
    expect(joined).toContain("-t 5.35 -i b0.png"); // stays a little longer to cross-fade
    expect(joined).toContain("-t 6 -i b1.png");
    expect(joined).toContain("color=c=0xffffff:s=1080x10:r=30");
    expect(joined).toContain("anullsrc=channel_layout=stereo:sample_rate=48000");
    const graph = args[args.indexOf("-filter_complex") + 1]!;
    expect(graph).toContain("[1:v]format=rgba,fade=t=in:st=0:d=0.45:alpha=1,fade=t=out:st=5:d=0.35:alpha=1,setpts=PTS-STARTPTS+0/TB[b1]");
    expect(graph).toContain("[2:v]format=rgba,fade=t=in:st=0.2:d=0.45:alpha=1,setpts=PTS-STARTPTS+5/TB[b2]");
    expect(graph).toContain("[s1][b2]overlay=x=0:y='70*pow(min(1,max(0,1-(t-5.2)/0.6)),3)':eof_action=pass");
    expect(graph).toContain("overlay=x='-w+w*t/11':y=0");
    expect(graph.endsWith("format=yuv420p[v]")).toBe(true);
    expect(joined).toContain("-map [v] -map 4:a");
    expect(joined).toContain("-c:v libx264");
    expect(joined).toContain("-pix_fmt yuv420p");
    expect(joined).toContain("-c:a aac");
    expect(joined).toContain("-movflags +faststart");
    expect(args.at(-1)).toBe("out.mp4");
  });

  it("scales the layout for a smaller test size", () => {
    const args = buildShortArgs({ base: "b", beats: [{ file: "x", start: 0, duration: 10 }], total: 10, out: "o", size: { width: 216, height: 384 }, fps: 10 });
    expect(args.join(" ")).toContain("s=216x2:r=10");
    expect(args[args.indexOf("-filter_complex") + 1]).toContain("y='14*pow");
  });

  it("uses FFMPEG_PATH when it is set", () => {
    expect(ffmpegPath({ FFMPEG_PATH: "C:/tools/ffmpeg.exe" })).toBe("C:/tools/ffmpeg.exe");
  });

  it.skipIf(!canRender)("renders a real tiny MP4 with video and audio", async () => {
    const dir = mkdtempSync(join(tmpdir(), "echo-short-test-"));
    try {
      const out = join(dir, "tiny.mp4");
      const res = await real.renderShort({ title: "T", beats: ["Hello there.", "Second line."] }, settings, out, {
        size: { width: 216, height: 384 },
        fps: 10,
        preset: "ultrafast",
      });
      expect(res.duration).toBe(10);
      expect(existsSync(out)).toBe(true);
      expect(readFileSync(out).subarray(4, 8).toString()).toBe("ftyp");
      expect(res.poster.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
      const probe = spawnSync(ffmpegPath(), ["-hide_banner", "-i", out], { encoding: "utf8" }).stderr;
      expect(probe).toMatch(/Video: h264.*216x384/);
      expect(probe).toMatch(/Audio: aac/);
      expect(probe).toMatch(/Duration: 00:00:1[01]/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("media helpers", () => {
  it("parses byte ranges for video seeking", () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
    expect(parseRange("bytes=90-500", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=100-", 100)).toBe("invalid");
    expect(parseRange("bytes=5-1", 100)).toBe("invalid");
    expect(parseRange("items=0-1", 100)).toBe("invalid");
  });

  it("warns when the schedule needs more than 5 uploads a day", () => {
    const s = (n: number) =>
      SettingsSchema.parse({
        schedule: Array.from({ length: n }, (_, i) => ({ platform: "youtube", days: ["mon"], time: `${String(10 + i).padStart(2, "0")}:00` })),
      });
    expect(youtubeSlotsPerDay(s(5))).toBe(5);
    expect(youtubeQuotaWarning(s(5))).toBeNull();
    expect(youtubeQuotaWarning(s(6))).toMatch(/6 YouTube Shorts on one day/);
  });

  it("changes the render key only when what the video shows changes", () => {
    const a = formatShortScript({ title: "T", beats: ["a", "b"], description: "one" });
    const b = formatShortScript({ title: "T2", beats: ["a", "b"], description: "two" });
    const c = formatShortScript({ title: "T", beats: ["a", "c"], description: "one" });
    expect(shortRenderKey(a, settings)).toBe(shortRenderKey(b, settings));
    expect(shortRenderKey(a, settings)).not.toBe(shortRenderKey(c, settings));
    expect(shortRenderKey(a, settings)).not.toBe(shortRenderKey(a, { ...settings, brand: { ...settings.brand, color: "#000000" } }));
  });
});

describe("Shorts pipeline", () => {
  let db: Awaited<ReturnType<typeof testDb>>;
  let mediaDir: string;
  const boss = { send: async () => "job" } as any;
  const NOW = new Date("2027-01-03T14:30:00Z");

  beforeAll(async () => {
    mediaDir = mkdtempSync(join(tmpdir(), "echo-media-"));
    process.env.MEDIA_DIR = mediaDir;
    process.env.APP_SECRET = "test-secret-test-secret-test-secret";
    process.env.YOUTUBE_CLIENT_ID = "cid";
    process.env.YOUTUBE_CLIENT_SECRET = "csecret";
    delete process.env.TELEGRAM_BOT_TOKEN;
    db = await testDb();
    const s = await getSettings(db);
    await saveSettings(db, {
      ...s,
      autopilot: "review_window",
      timezone: "UTC",
      horizonDays: 2,
      brand: { ...s.brand, name: "Northwind", color: "#1f3a5f" },
      themes: [{ name: "Roasting", weight: 1, notes: "" }],
      schedule: [{ platform: "youtube", days: ["mon"], time: "09:00" }],
    });
  });
  afterAll(async () => {
    await db.close();
    rmSync(mediaDir, { recursive: true, force: true });
    delete process.env.MEDIA_DIR;
    for (const k of ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"]) delete process.env[k];
  });
  beforeEach(() => {
    renders.length = 0;
    vi.unstubAllGlobals();
  });

  it("drafts a YouTube slot as a script and renders its video for review", async () => {
    expect((await runPlan(db, boss, NOW)).created).toBe(1);
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    expect(post?.platform).toBe("youtube");
    await runDraft(db, post!.id);
    const drafted = await getPost(db, post!.id);
    expect(drafted?.status).toBe("pending_review");
    expect(drafted?.body).toMatch(/^Title: Why we roast on Mondays/);
    expect(drafted?.image).toBe(`${post!.id}.jpg`);
    expect(drafted?.error).toBeNull();
    expect(renders).toHaveLength(1);
    expect(existsSync(join(mediaDir, `${post!.id}.mp4`))).toBe(true);
    expect((await getShort(db, post!.id))?.render_key).toBe(shortRenderKey(drafted!.body, await getSettings(db)));
    expect(reviewText(drafted!, await getSettings(db))).toMatch(/Video: sent as a reply below/);
  });

  it("renders again after an edit to the on-screen lines, but not after a description edit", async () => {
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    const s = parseShortScript(post!.body);
    await editPost(db, post!.id, formatShortScript({ ...s, description: "A new description." }), "test");
    expect((await refreshShortVideos(db, await getSettings(db), NOW)).rendered).toBe(0);
    await editPost(db, post!.id, formatShortScript({ ...s, description: "A new description.", beats: ["New first line.", "New second line."] }), "test");
    const res = await refreshShortVideos(db, await getSettings(db), NOW);
    expect(res).toEqual({ rendered: 1, errors: [] });
    expect(renders).toEqual(["New first line. | New second line."]);
    expect((await getPost(db, post!.id))?.status).toBe("approved");
  });

  it("publishes by uploading the rendered video, refreshing the token first", async () => {
    await setSecret(db, "youtube", { refreshToken: "rt", accessToken: "old", expiresAt: "2000-01-01T00:00:00Z" });
    const [post] = await listPosts(db, { from: new Date("2027-01-01") });
    const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      calls.push({ url, method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body: init.body });
      if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "fresh", expires_in: 3599 });
      if (url.startsWith("https://www.googleapis.com/upload/youtube/v3/videos")) {
        return new Response(null, { status: 200, headers: { location: "https://upload.example/session1" } });
      }
      if (url === "https://upload.example/session1") return Response.json({ id: "vid123", status: { privacyStatus: "public" } });
      return new Response("unexpected", { status: 500 });
    });
    await runPublish(db, post!.id);
    const done = await getPost(db, post!.id);
    expect(done?.error).toBeNull();
    expect(done?.status).toBe("published");
    expect(done?.external_url).toBe("https://www.youtube.com/shorts/vid123");
    expect(renders).toHaveLength(0); // the video already matched the approved text
    const token = calls.find((c) => c.url.includes("oauth2"));
    expect(String(token?.body)).toContain("grant_type=refresh_token");
    const start = calls.find((c) => c.url.includes("/upload/youtube/v3/videos"));
    expect(start?.headers.authorization).toBe("Bearer fresh");
    const meta = JSON.parse(String(start?.body));
    expect(meta.snippet.title).toBe("Why we roast on Mondays");
    expect(meta.snippet.description).toBe("A new description.\n\n#Shorts");
    expect(meta.status).toEqual({ privacyStatus: "public", selfDeclaredMadeForKids: false });
    const put = calls.find((c) => c.url === "https://upload.example/session1");
    expect(Buffer.from(put?.body as Uint8Array).toString()).toBe("fake mp4");
  });

  it("fails at once when YouTube isn't connected", async () => {
    await runPlan(db, boss, new Date("2027-01-10T14:30:00Z"));
    const next = (await listPosts(db, { from: new Date("2027-01-11") }))[0]!;
    await runDraft(db, next.id);
    await db.query("DELETE FROM settings WHERE key = 'secret:youtube'");
    await updatePost(db, next.id, { status: "approved" });
    await runPublish(db, next.id);
    const failed = await getPost(db, next.id);
    expect(failed?.status).toBe("failed");
    expect(failed?.error).toMatch(/YouTube Shorts isn't connected/);
  });
});
