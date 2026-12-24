import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getInboxItem, getSettings, getState, saveSettings } from "@mkt/db";
import { testDb } from "../../db/test/pglite";

// The model: replies follow globalThis.__reply; the editor check fails anything that mentions "fake".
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
        return schema.parse({ pass: !fake, issues: fake ? ["Claims something the material doesn't say."] : [] });
      }
      if (input.prompt.startsWith("Fix this reply")) return schema.parse({ text: (globalThis as any).__fixed ?? "A fixed reply." });
      if (input.system.startsWith("You answer messages")) {
        return schema.parse((globalThis as any).__reply ?? { action: "answer", text: "Yes, we ship to India.", reason: "" });
      }
      throw new Error(`unexpected prompt: ${input.prompt.slice(0, 40)}`);
    }),
  };
});

const { ingestMessage, runReplyDraft, runReplySend, approveReply, dismissReply, editReply, runInboxPoll, refreshThreadsIfDue } =
  await import("../src/engage");
const { getThreadsToken } = await import("../src/publishers");

let db: Awaited<ReturnType<typeof testDb>>;
const sent: { name: string; data: any; options?: any }[] = [];
const boss = { send: async (name: string, data: any, options?: any) => (sent.push({ name, data, options }), "job") } as any;
const NOW = new Date("2027-01-03T14:30:00Z");
let n = 0;

function message(over: Partial<Parameters<typeof ingestMessage>[2]> = {}) {
  n++;
  return {
    platform: "mastodon" as const,
    kind: "mention" as const,
    externalId: `s${n}`,
    authorId: `a${n}`,
    authorName: "Ann (@ann)",
    place: "Public post",
    text: "Do you ship to India?",
    url: `https://m.example/@ann/s${n}`,
    replyRef: { statusId: `s${n}`, acct: "ann", visibility: "public" },
    receivedAt: new Date(NOW.getTime() - 60_000),
    ...over,
  };
}

async function setMode(autopilot: "manual" | "review_window" | "full_auto", engage: Partial<{ enabled: boolean }> = {}) {
  const s = await getSettings(db);
  await saveSettings(db, { ...s, autopilot, timezone: "Asia/Kolkata", engage: { ...s.engage, enabled: true, ...engage } });
}

/** Ingests a message and drafts its reply; returns the item. */
async function received(over: Partial<Parameters<typeof ingestMessage>[2]> = {}) {
  const item = await ingestMessage(db, boss, message(over), NOW);
  expect(item?.status).toBe("drafting");
  await runReplyDraft(db, boss, item!.id, NOW);
  return (await getInboxItem(db, item!.id))!;
}

beforeAll(async () => {
  process.env.MASTODON_URL = "https://m.example";
  process.env.MASTODON_TOKEN = "tok";
  process.env.APP_SECRET ??= "test-secret-test-secret-test-secret";
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.BLUESKY_HANDLE;
  db = await testDb();
});
afterAll(() => db.close());
beforeEach(() => {
  sent.length = 0;
  (globalThis as any).__reply = undefined;
  (globalThis as any).__fixed = undefined;
  vi.unstubAllGlobals();
});

describe("inbox and replies", () => {
  it("saves a message once and queues a suggested reply", async () => {
    await setMode("review_window");
    const m = message();
    const first = await ingestMessage(db, boss, m, NOW);
    expect(first?.status).toBe("drafting");
    expect(sent.map((j) => j.name)).toEqual(["reply-draft"]);
    expect(await ingestMessage(db, boss, m, NOW)).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("on the review window, sends the reply when the window ends unless stopped", async () => {
    await setMode("review_window");
    const item = await received();
    expect(item.status).toBe("pending_review");
    expect(item.reply).toBe("Yes, we ship to India.");
    const job = sent.find((j) => j.name === "reply-send");
    expect(job?.options.startAfter.toISOString()).toBe("2027-01-03T14:45:00.000Z");

    const calls: any[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return Response.json({ id: "r1", url: "https://m.example/@me/r1" });
    });
    await runReplySend(db, item.id);
    const done = await getInboxItem(db, item.id);
    expect(done?.status).toBe("replied");
    expect(done?.reply_url).toBe("https://m.example/@me/r1");
    expect(calls[0]).toMatchObject({ status: "@ann Yes, we ship to India.", in_reply_to_id: item.external_id });
  });

  it("a dismissed reply is never sent", async () => {
    await setMode("review_window");
    const item = await received();
    await dismissReply(db, item.id, "test");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await runReplySend(db, item.id);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await getInboxItem(db, item.id))?.status).toBe("dismissed");
  });

  it("on full auto, sends a reply that passes the checks at once", async () => {
    await setMode("full_auto");
    const item = await received();
    expect(item.status).toBe("approved");
    const job = sent.find((j) => j.name === "reply-send");
    expect(job?.options.startAfter).toBeUndefined();
  });

  it("in manual mode, waits for approval, then sends", async () => {
    await setMode("manual");
    const item = await received();
    expect(item.status).toBe("pending_review");
    expect(sent.find((j) => j.name === "reply-send")).toBeUndefined();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await runReplySend(db, item.id); // a stray job does nothing
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await approveReply(db, boss, item.id, "test"))?.status).toBe("approved");
    expect(sent.filter((j) => j.name === "reply-send")).toHaveLength(1);
  });

  it("flags a question the brand brain can't answer and never sends it alone", async () => {
    await setMode("full_auto");
    (globalThis as any).__reply = { action: "not_in_material", text: "", reason: "no shipping info" };
    const item = await received();
    expect(item.status).toBe("needs_attention");
    expect(item.reply).toBe("");
    expect(item.check_notes[0]).toMatch(/doesn't answer this/);
    expect(sent.find((j) => j.name === "reply-send")).toBeUndefined();
    await runReplySend(db, item.id);
    expect((await getInboxItem(db, item.id))?.status).toBe("needs_attention");
  });

  it("flags a reply that fails the check twice", async () => {
    await setMode("full_auto");
    (globalThis as any).__reply = { action: "answer", text: "We have a fake award.", reason: "" };
    (globalThis as any).__fixed = "Still a fake award.";
    const item = await received();
    expect(item.status).toBe("needs_attention");
    expect(item.check_notes).toEqual(["Claims something the material doesn't say."]);
  });

  it("drops messages that need no reply", async () => {
    await setMode("review_window");
    (globalThis as any).__reply = { action: "no_reply_needed", text: "", reason: "a thank-you" };
    const item = await received();
    expect(item.status).toBe("ignored");
    expect(item.error).toBe("No reply needed: a thank-you");
  });

  it("keeps but doesn't answer a flood from one person, or anything when replies are off", async () => {
    await setMode("review_window");
    const author = { authorId: "flooder" };
    for (let i = 0; i < 5; i++) expect((await ingestMessage(db, boss, message(author), NOW))?.status).toBe("drafting");
    const sixth = await ingestMessage(db, boss, message(author), NOW);
    expect(sixth?.status).toBe("ignored");
    expect(sixth?.error).toMatch(/More than 5 messages/);

    await setMode("review_window", { enabled: false });
    const off = await ingestMessage(db, boss, message(), NOW);
    expect(off?.status).toBe("ignored");
    expect(off?.error).toMatch(/turned off/);
  });

  it("your own reply goes out at once, even to a message that was ignored", async () => {
    await setMode("review_window", { enabled: false });
    const off = await ingestMessage(db, boss, message(), NOW);
    sent.length = 0;
    const { item, issues } = await editReply(db, boss, off!.id, "Thanks, Ann!", "test");
    expect(issues).toEqual([]);
    expect(item?.status).toBe("approved");
    expect(sent.map((j) => j.name)).toEqual(["reply-send"]);

    const long = await editReply(db, boss, off!.id, "x".repeat(600), "test");
    expect(long.item?.status).toBe("needs_attention");
    expect(long.issues[0]).toMatch(/Too long/);
  });

  it("fails at once, without retries, when the platform has no token", async () => {
    await setMode("full_auto");
    const item = await received({ platform: "telegram", replyRef: { chatId: -1, messageId: 5 } });
    expect(item.status).toBe("approved");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await runReplySend(db, item.id); // resolves: nothing to retry
    const failed = await getInboxItem(db, item.id);
    expect(failed?.status).toBe("failed");
    expect(failed?.error).toMatch(/Telegram isn't set up for replies/);
    expect(failed?.attempts).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("retries a temporary send failure and stops on a permanent one", async () => {
    await setMode("review_window");
    const item = await received();
    vi.stubGlobal("fetch", async () => new Response("busy", { status: 503 }));
    await expect(runReplySend(db, item.id)).rejects.toThrow(/503/);
    expect((await getInboxItem(db, item.id))?.status).toBe("pending_review");
    vi.stubGlobal("fetch", async () => new Response("gone", { status: 404 }));
    await runReplySend(db, item.id);
    const failed = await getInboxItem(db, item.id);
    expect(failed?.status).toBe("failed");
    expect(failed?.attempts).toBe(2);
  });
});

describe("mention polling", () => {
  it("reads new Mastodon mentions into the inbox and remembers where it stopped", async () => {
    await setMode("review_window");
    const urls: URL[] = [];
    vi.stubGlobal("fetch", async (u: URL) => {
      urls.push(new URL(String(u)));
      return Response.json([
        {
          id: "500",
          type: "mention",
          created_at: new Date(NOW.getTime() - 120_000).toISOString(),
          account: { id: "p1", acct: "pat", display_name: "Pat" },
          status: { id: "poll-1", content: "<p>@me how much is it?</p>", url: "https://m.example/@pat/1", visibility: "public", in_reply_to_id: null },
        },
      ]);
    });
    const first = await runInboxPoll(db, boss, process.env, NOW);
    expect(first).toEqual({ added: 1, errors: [] });
    expect(urls[0]?.searchParams.get("since_id")).toBeNull();
    expect(await getState(db, "poll:mastodon")).toEqual({ sinceId: "500" });
    const second = await runInboxPoll(db, boss, process.env, NOW);
    expect(second.added).toBe(0); // same mention again: already saved
    expect(urls[1]?.searchParams.get("since_id")).toBe("500");
  });

  it("reports a failing feed without stopping", async () => {
    vi.stubGlobal("fetch", async () => new Response("unauthorized", { status: 401 }));
    const res = await runInboxPoll(db, boss, process.env, NOW);
    expect(res.errors[0]).toMatch(/^Mastodon: mastodon returned 401/);
  });
});

describe("Threads token upkeep", () => {
  it("refreshes the .env token, saves it, and starts over when .env gets a new token", async () => {
    const env = { THREADS_ACCESS_TOKEN: "env-token-1" } as NodeJS.ProcessEnv;
    expect(await getThreadsToken(db, env)).toEqual({ accessToken: "env-token-1" });

    const used: string[] = [];
    vi.stubGlobal("fetch", async (u: URL) => {
      used.push(new URL(String(u)).searchParams.get("access_token")!);
      return Response.json({ access_token: `refreshed-${used.length}`, token_type: "bearer", expires_in: 5184000 });
    });
    expect(await refreshThreadsIfDue(db, env, NOW)).toBe("refreshed");
    expect((await getThreadsToken(db, env))?.accessToken).toBe("refreshed-1");
    expect(await refreshThreadsIfDue(db, env, new Date(Date.now() + 86400_000))).toBe("fresh");
    expect(await refreshThreadsIfDue(db, env, new Date(Date.now() + 8 * 86400_000))).toBe("refreshed");
    expect(used).toEqual(["env-token-1", "refreshed-1"]);

    const env2 = { THREADS_ACCESS_TOKEN: "env-token-2" } as NodeJS.ProcessEnv;
    expect(await getThreadsToken(db, env2)).toEqual({ accessToken: "env-token-2" });
  });
});
