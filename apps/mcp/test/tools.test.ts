import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, InMemoryTransport as ClientMemory } from "@modelcontextprotocol/client";
import {
  getPost,
  getSettings,
  insertContact,
  insertInboxItem,
  saveSettings,
  updatePost,
  writeConsent,
  type Settings,
} from "@mkt/db";
import { testDb } from "../../../packages/db/test/pglite";

// The model and embeddings, as in the core tests: drafts pass the editor check unless they say "fake".
vi.mock("../../../packages/ai/src/index.ts", async (orig) => {
  const real = await orig<typeof import("../../../packages/ai/src/index.ts")>();
  const vector = (text: string) => {
    const v = Array.from({ length: 768 }, (_, i) => Math.sin(i + text.length));
    v[0] = text.includes("oat") ? 5 : 0;
    return v;
  };
  return {
    ...real,
    embed: vi.fn(async (texts: string[]) => {
      if ((globalThis as any).__noEmbed) throw new Error("connect ECONNREFUSED 127.0.0.1:11434");
      return texts.map(vector);
    }),
    completeJson: vi.fn(async (schema: { parse: (v: unknown) => unknown }, input: { prompt: string; system: string }) => {
      if (input.system.includes("strict editor")) {
        const fake = /fake/.test(input.prompt);
        return schema.parse({ pass: !fake, issues: fake ? ["Claims a fake result."] : [] });
      }
      return schema.parse({ text: "A useful tip from our notes." });
    }),
  };
});

const tools = await import("../src/tools");
const { createEchoServer } = await import("../src/server");
const { ToolProblem } = await import("../src/problem");

let db: Awaited<ReturnType<typeof testDb>>;
const jobs: { name: string; data: any; options?: any }[] = [];
const boss = { send: async (name: string, data: object, options?: object) => (jobs.push({ name, data, options }), "job") };
const NOW = new Date("2027-01-03T14:30:00Z"); // a Sunday
const deps = () => ({ db, boss: async () => boss, now: () => NOW });

async function setup(patch: Partial<Settings> = {}) {
  const s = await getSettings(db);
  await saveSettings(db, {
    ...s,
    autopilot: "review_window",
    timezone: "UTC",
    horizonDays: 2,
    brand: { ...s.brand, name: "Northwind Coffee", bannedWords: ["cheap"] },
    themes: [{ name: "Brewing tips", weight: 1, notes: "" }],
    schedule: [
      { platform: "mastodon", days: ["mon", "wed"], time: "09:00" },
      { platform: "bluesky", days: ["mon"], time: "12:00" },
    ],
    ...patch,
  });
}

beforeAll(async () => {
  process.env.MASTODON_URL = "https://m.example";
  process.env.MASTODON_TOKEN = "tok";
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.YOUTUBE_CLIENT_ID;
  db = await testDb();
  await setup();
});
afterAll(() => db.close());
beforeEach(() => {
  jobs.length = 0;
  (globalThis as any).__noEmbed = false;
});

const problem = (p: Promise<unknown>) => p.then(() => "no error", (e) => (e instanceof ToolProblem ? e.message : `other: ${e}`));

describe("MCP server", () => {
  it("lists its tools over a transport, with the read-only ones marked", async () => {
    const server = createEchoServer(deps());
    const [clientSide, serverSide] = ClientMemory.createLinkedPair();
    await server.connect(serverSide as never);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientSide);
    const { tools: list } = await client.listTools();
    expect(list.map((t) => t.name).sort()).toEqual(
      [
        "add_source",
        "approve_post",
        "draft_post",
        "edit_post",
        "get_contacts_summary",
        "get_inbox",
        "get_insights",
        "get_post",
        "get_queue",
        "get_settings_summary",
        "reject_post",
        "search_brand_brain",
      ].sort(),
    );
    const readOnly = list.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name).sort();
    expect(readOnly).toEqual(
      ["get_contacts_summary", "get_inbox", "get_insights", "get_post", "get_queue", "get_settings_summary", "search_brand_brain"].sort(),
    );
    expect(list.every((t) => t.description && t.description.length > 30)).toBe(true);

    const ok = await client.callTool({ name: "get_settings_summary", arguments: {} });
    expect(ok.isError).toBeFalsy();
    expect((ok.content as { text: string }[])[0]?.text).toMatch(/Brand: Northwind Coffee/);
    const bad = await client.callTool({ name: "get_post", arguments: { id: "nope" } });
    expect(bad.isError).toBe(true);
    expect((bad.content as { text: string }[])[0]?.text).toMatch(/isn't a post ID/);
    await client.close();
  });
});

describe("reading tools", () => {
  it("says plainly when nothing is planned", async () => {
    expect(await tools.getQueue(deps(), {})).toMatch(/Nothing planned in the next 7 day/);
  });

  it("summarises the brand, schedule and autopilot", async () => {
    const text = await tools.getSettingsSummary(deps());
    expect(text).toMatch(/Brand: Northwind Coffee/);
    expect(text).toMatch(/Autopilot: Review window/);
    expect(text).toMatch(/Mastodon: mon, wed at 09:00/);
    expect(text).toMatch(/Connected platforms: .*Mastodon/);
  });

  it("lists open inbox items without internal IDs", async () => {
    await insertInboxItem(db, {
      platform: "mastodon",
      kind: "mention",
      externalId: "n1",
      authorId: "acct-12345",
      authorName: "@sam@m.example",
      place: "",
      text: "Do you sell oat milk?",
      replyRef: { statusId: "s1" },
      status: "needs_attention",
    });
    const text = await tools.getInbox(deps(), {});
    expect(text).toMatch(/1 open message/);
    expect(text).toMatch(/Do you sell oat milk\?/);
    expect(text).not.toMatch(/acct-12345|statusId/);
  });

  it("counts contacts without any personal detail", async () => {
    const c = await insertContact(db, { name: "Pat Example", email: "pat@example.com", source: "manual" });
    await writeConsent(db, { contactId: c.id, channel: "email", status: "subscribed", source: "manual", evidence: "test" });
    const text = await tools.getContactsSummary(deps());
    expect(text).toMatch(/1 contact\(s\) in all/);
    expect(text).toMatch(/Email: 1 subscribed, 0 waiting to confirm, 0 unsubscribed/);
    expect(text).not.toMatch(/Pat|example\.com/);
  });

  it("gives the weekly insights as plain text", async () => {
    expect(await tools.getInsights(deps())).toMatch(/Posts published: 0/);
  });
});

describe("brand brain tools", () => {
  it("adds text and finds it again", async () => {
    expect(await tools.addSource(deps(), { text: "We sell oat milk and almond milk.", title: "Milk options" })).toMatch(
      /Added "Milk options" to the brand brain \(1 passage\)/,
    );
    const found = await tools.searchBrandBrain(deps(), { query: "oat milk" });
    expect(found).toMatch(/\[1\] Milk options/);
    expect(found).toMatch(/We sell oat milk/);
  });

  it("explains what's wrong when the embedding model is off", async () => {
    (globalThis as any).__noEmbed = true;
    expect(await problem(tools.searchBrandBrain(deps(), { query: "milk" }))).toMatch(/Is Ollama running/);
    expect(await problem(tools.addSource(deps(), { text: "x" }))).toMatch(/Is Ollama running/);
  });

  it("wants exactly one of text or url, and only web addresses", async () => {
    expect(await problem(tools.addSource(deps(), {}))).toMatch(/either text or a url/);
    expect(await problem(tools.addSource(deps(), { text: "a", url: "https://x.example" }))).toMatch(/either text or a url/);
    expect(await problem(tools.addSource(deps(), { url: "file:///etc/passwd" }))).toMatch(/Only http and https/);
  });
});

describe("post tools", () => {
  let planned: string;

  it("plans a post in the next free slot and queues its draft and publish", async () => {
    const text = await tools.draftPost(deps(), { platform: "mastodon", theme: "Cold brew at home" });
    expect(text).toMatch(/Planned a Mastodon post for Mon 4 Jan, 09:00/);
    planned = text.match(/ID: ([0-9a-f-]{36})/)![1]!;
    const post = await getPost(db, planned);
    expect(post).toMatchObject({ status: "drafting", theme: "Cold brew at home", platform: "mastodon" });
    expect(jobs.map((j) => j.name)).toEqual(["draft", "publish"]);
    expect(jobs[1]?.options.startAfter.toISOString()).toBe("2027-01-04T09:00:00.000Z");
    // The next call takes the next free slot.
    expect(await tools.draftPost(deps(), { platform: "mastodon" })).toMatch(/Wed 6 Jan, 09:00/);
  });

  it("only uses the platform's posting times, and never a taken slot", async () => {
    expect(await problem(tools.draftPost(deps(), { platform: "mastodon", time: "2027-01-04 10:00" }))).toMatch(
      /no posting time at Mon 4 Jan, 10:00.*mon, wed at 09:00/,
    );
    expect(await problem(tools.draftPost(deps(), { platform: "mastodon", time: "2027-01-04 09:00", text: "Hi" }))).toMatch(
      /already has a post/,
    );
    expect(await problem(tools.draftPost(deps(), { platform: "linkedin" }))).toMatch(/LinkedIn has no posting times/);
    expect(await problem(tools.draftPost(deps(), { platform: "bluesky", time: "tomorrow" }))).toMatch(/Couldn't read the time/);
  });

  it("saves given text through the checks and the review window", async () => {
    const text = await tools.draftPost(deps(), { platform: "bluesky", time: "2027-01-04 12:00", text: "Rinse your filter first. It removes the papery taste." });
    expect(text).toMatch(/Status: Waiting for review\. It publishes at its slot unless you reject it\./);
    const id = text.match(/ID: ([0-9a-f-]{36})/)![1]!;
    expect((await getPost(db, id))?.body).toBe("Rinse your filter first. It removes the papery taste.");
    expect(jobs.map((j) => j.name)).toEqual(["publish"]);
  });

  it("holds flagged text for you, and approves clean text on full auto", async () => {
    const flagged = await tools.draftPost(deps(), { platform: "bluesky", text: "Our fake award-winning cheap beans." });
    expect(flagged).toMatch(/Needs your attention/);
    expect(flagged).toMatch(/cheap/);
    await setup({ autopilot: "full_auto" });
    const auto = await tools.draftPost(deps(), { platform: "bluesky", text: "Store beans in a dark, airtight jar." });
    expect(auto).toMatch(/Status: Approved/);
    await setup();
  });

  it("edits, approves and rejects through the same actions as the dashboard", async () => {
    await updatePost(db, planned, { status: "pending_review", body: "Draft" });
    expect(await tools.editPostText(deps(), { id: planned, text: "Cheap tricks for cold brew." })).toMatch(/breaks these rules/);
    expect((await getPost(db, planned))?.status).toBe("needs_attention");
    expect(await tools.editPostText(deps(), { id: planned, text: "Cold brew: coarse grind, 12 hours, then filter." })).toMatch(
      /Saved\. Your edit counts as approval: it publishes on Mastodon at Mon 4 Jan, 09:00/,
    );
    expect(await problem(tools.approve(deps(), { id: planned }))).toMatch(/already approved/);
    expect(await tools.reject(deps(), { id: planned })).toMatch(/Rejected/);
    expect((await getPost(db, planned))?.status).toBe("rejected");
    expect(await problem(tools.editPostText(deps(), { id: planned, text: "x" }))).toMatch(/It was rejected/);
  });

  it("shows a post in full and the queue with IDs", async () => {
    const queue = await tools.getQueue(deps(), { days: 7 });
    expect(queue).toMatch(/Mastodon · Rejected · Cold brew at home/);
    expect(queue).toMatch(/id: [0-9a-f-]{36}/);
    const detail = await tools.getPostDetails(deps(), { id: planned });
    expect(detail).toMatch(/Mastodon post for Mon 4 Jan, 09:00 \(UTC\)/);
    expect(detail).toMatch(/Text:\nCold brew: coarse grind/);
    expect(detail).toMatch(/rejected \(by mcp\)/);
    expect(await problem(tools.getPostDetails(deps(), { id: "00000000-0000-0000-0000-000000000000" }))).toMatch(/No post has the ID/);
  });

  it("reads times in the brand's time zone or with an offset", () => {
    expect(tools.parseWhen("2027-01-04 09:00", "Asia/Kolkata")?.toISOString()).toBe("2027-01-04T03:30:00.000Z");
    expect(tools.parseWhen("2027-01-04T09:00", "UTC")?.toISOString()).toBe("2027-01-04T09:00:00.000Z");
    expect(tools.parseWhen("2027-01-04T09:00:00+01:00", "UTC")?.toISOString()).toBe("2027-01-04T08:00:00.000Z");
    expect(tools.parseWhen("next monday", "UTC")).toBeNull();
  });
});
