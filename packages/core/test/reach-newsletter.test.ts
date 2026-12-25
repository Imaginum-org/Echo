import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMailer, type MailTransport } from "@mkt/connectors";
import {
  getIssue,
  getNewsletterSettings,
  getSettings,
  insertIssue,
  isSuppressed,
  listDeliveries,
  NewsletterSettingsSchema,
  saveNewsletterSettings,
  saveSettings,
  updateIssue,
} from "@mkt/db";
import { testDb } from "../../db/test/pglite";

// The model writes a fixed issue; the brand check fails anything that mentions "fake".
vi.mock("@mkt/ai", async (orig) => {
  const real = await orig<typeof import("@mkt/ai")>();
  return {
    ...real,
    embed: vi.fn(async () => {
      throw new Error("no Ollama in tests");
    }),
    completeJson: vi.fn(async (schema: { parse: (v: unknown) => unknown }, input: { prompt: string; system: string }) => {
      if (input.system.includes("strict editor")) {
        const fake = /fake/i.test(input.prompt.split("Post:").pop() ?? "");
        return schema.parse({ pass: !fake, issues: fake ? ["Claims something the material doesn't say."] : [] });
      }
      if (input.system.startsWith("You write an email newsletter")) {
        return schema.parse(
          (globalThis as any).__issue ?? {
            subject: "Three things we shipped this week",
            preheader: "Checklists, a faster editor and a new guide.",
            body: "A short week, three useful changes.\n\n## Checklists\n\nRead more: https://m.example/@acme/1",
          },
        );
      }
      throw new Error(`unexpected prompt: ${input.prompt.slice(0, 40)}`);
    }),
  };
});

const { addEmailContact, requestEmailSignup, subscribeDiscord, subscribeTelegram, unsubscribeEmail } = await import("../src/reach/consent");
const { DigestError, digestText } = await import("../src/reach/digest");
const { approveIssue, editIssue, nextIssueSlot, rejectIssue, runNewsletterDraft, runNewsletterPlan, runNewsletterSend, sendBlockers } =
  await import("../src/reach/newsletter");
const { verifyToken } = await import("../src/reach/tokens");

let db: Awaited<ReturnType<typeof testDb>>;
const jobs: { name: string; data: any; options?: any }[] = [];
const queues = new Set<string>();
const boss = {
  send: async (name: string, data: any, options?: any) => (jobs.push({ name, data, options }), "job"),
  getQueue: async (name: string) => (queues.has(name) ? ({ name } as any) : null),
  createQueue: async (name: string) => void queues.add(name),
} as any;

const ENV = {
  APP_SECRET: "reach-test-secret-reach-test-secret",
  PUBLIC_URL: "https://pc.tail.ts.net/",
  SMTP_HOST: "smtp.example.com",
  MAIL_FROM: "Acme <news@acme.example>",
};
const NOW = new Date("2027-01-04T09:00:00Z"); // a Monday

/** A fake nodemailer transport that records messages and can fail on demand. */
function fakeTransport(fail?: (to: string, n: number) => Error | undefined) {
  const sent: Record<string, any>[] = [];
  const tries = new Map<string, number>();
  const transport: MailTransport = {
    sendMail: vi.fn(async (msg: Record<string, any>) => {
      const n = (tries.get(msg.to) ?? 0) + 1;
      tries.set(msg.to, n);
      const err = fail?.(msg.to, n);
      if (err) throw err;
      sent.push(msg);
      return { messageId: `<${sent.length}@test>` };
    }),
  };
  return { transport, sent, mailer: createMailer(ENV, transport) };
}

const smtpError = (responseCode: number, response: string) => Object.assign(new Error(response), { responseCode, response });

async function subscriber(email: string) {
  const r = await addEmailContact(db, { name: email.split("@")[0]!, email, evidence: "Signed up in person" });
  return r.contact!;
}

/** An approved issue ready to send now. */
async function readyIssue(subject = "Hello") {
  const issue = (await insertIssue(db, { scheduledAt: NOW }))!;
  return (await updateIssue(db, issue.id, { status: "approved", subject, preheader: "", body: "Some news. https://acme.example" }))!;
}

beforeAll(async () => {
  Object.assign(process.env, ENV);
  delete process.env.TELEGRAM_BOT_TOKEN;
  db = await testDb();
  const s = await getSettings(db);
  await saveSettings(db, { ...s, autopilot: "review_window", timezone: "Europe/London", brand: { ...s.brand, name: "Acme", about: "We make checklists." } });
  await saveNewsletterSettings(db, NewsletterSettingsSchema.parse({ postalAddress: "1 Main St, Springfield", batchSize: 2, batchPauseSeconds: 60 }));
});
afterAll(() => db.close());
beforeEach(() => {
  jobs.length = 0;
  (globalThis as any).__issue = undefined;
});

describe("cadence", () => {
  const ns = (o: object) => NewsletterSettingsSchema.parse(o);
  it("finds the next weekly, fortnightly and monthly send time in the time zone", () => {
    // Monday 4 Jan 2027, 09:00 UTC = 14:30 in Kolkata.
    expect(nextIssueSlot(ns({ cadence: "weekly", day: "tue", time: "10:00" }), "Asia/Kolkata", NOW).toISOString()).toBe("2027-01-05T04:30:00.000Z");
    expect(nextIssueSlot(ns({ cadence: "weekly", day: "mon", time: "08:00" }), "UTC", NOW).toISOString()).toBe("2027-01-11T08:00:00.000Z");
    expect(nextIssueSlot(ns({ cadence: "weekly", day: "mon", time: "10:00" }), "UTC", NOW).toISOString()).toBe("2027-01-04T10:00:00.000Z");
    const prev = new Date("2026-12-29T10:00:00Z");
    expect(nextIssueSlot(ns({ cadence: "fortnightly", day: "tue", time: "10:00" }), "UTC", NOW, prev).toISOString()).toBe("2027-01-12T10:00:00.000Z");
    expect(nextIssueSlot(ns({ cadence: "monthly", monthDay: 1, time: "10:00" }), "UTC", NOW).toISOString()).toBe("2027-02-01T10:00:00.000Z");
    expect(nextIssueSlot(ns({ cadence: "monthly", monthDay: 15, time: "10:00" }), "UTC", NOW).toISOString()).toBe("2027-01-15T10:00:00.000Z");
  });
});

describe("drafting and review", () => {
  it("drafts the next issue when it's due and follows the review window", async () => {
    await saveNewsletterSettings(db, { ...(await getNewsletterSettings(db)), enabled: true, cadence: "weekly", day: "tue", time: "08:00" });
    // No posts yet: nothing is drafted.
    expect((await runNewsletterPlan(db, boss, NOW)).drafted).toBeNull();
    await db.query(
      `INSERT INTO posts (platform, slot_at, theme, body, status, external_url, published_at)
       VALUES ('mastodon', $1, 'tips', 'We shipped checklists.', 'published', 'https://m.example/@acme/1', $1)`,
      [new Date(NOW.getTime() - 86400_000).toISOString()],
    );
    const { drafted, nextSlot } = await runNewsletterPlan(db, boss, NOW);
    expect(nextSlot?.toISOString()).toBe("2027-01-05T08:00:00.000Z");
    expect(drafted?.status).toBe("drafting");
    expect(jobs.find((j) => j.name === "newsletter-draft")?.data).toEqual({ issueId: drafted!.id });
    // Running the plan again doesn't make a second issue for the same slot.
    expect((await runNewsletterPlan(db, boss, NOW)).drafted).toBeNull();

    await runNewsletterDraft(db, boss, drafted!.id, NOW);
    const issue = (await getIssue(db, drafted!.id))!;
    expect(issue.status).toBe("pending_review");
    expect(issue.subject).toBe("Three things we shipped this week");
    expect(issue.check_notes).toEqual([]);
    const send = jobs.find((j) => j.name === "newsletter-send");
    expect(send?.data).toEqual({ issueId: issue.id });
    expect(send?.options?.startAfter?.toISOString()).toBe("2027-01-05T08:00:00.000Z");
    expect(await rejectIssue(db, issue.id)).not.toBeNull();
  });

  it("flags made-up links and claims, and waits for you", async () => {
    (globalThis as any).__issue = { subject: "Big fake news", preheader: "", body: "See https://evil.example/x for details." };
    const issue = (await insertIssue(db, { scheduledAt: new Date(NOW.getTime() + 86400_000), coversFrom: new Date(NOW.getTime() - 7 * 86400_000) }))!;
    await runNewsletterDraft(db, boss, issue.id, NOW);
    const done = (await getIssue(db, issue.id))!;
    expect(done.status).toBe("needs_attention");
    expect(done.check_notes.join(" ")).toMatch(/evil\.example.*isn't in your posts/);
    expect(done.check_notes.join(" ")).toMatch(/doesn't say/);
    expect(jobs.some((j) => j.name === "newsletter-send")).toBe(false);
  });

  it("needs approval on manual, and approval needs PUBLIC_URL and a postal address", async () => {
    const s = await getSettings(db);
    await saveSettings(db, { ...s, autopilot: "manual" });
    const issue = (await insertIssue(db, { scheduledAt: new Date(NOW.getTime() + 86400_000) }))!;
    await runNewsletterDraft(db, boss, issue.id, NOW);
    expect((await getIssue(db, issue.id))!.status).toBe("needs_attention");

    const ns = await getNewsletterSettings(db);
    expect(sendBlockers(ns, { ...ENV, PUBLIC_URL: "" })[0]).toMatch(/PUBLIC_URL/);
    expect(sendBlockers({ ...ns, postalAddress: "" }, ENV).join(" ")).toMatch(/postal address/);
    const blocked = await approveIssue(db, boss, issue.id, { now: NOW, env: { ...ENV, PUBLIC_URL: "" } });
    expect(blocked.problems[0]).toMatch(/PUBLIC_URL/);
    expect((await getIssue(db, issue.id))!.status).toBe("needs_attention");

    const ok = await approveIssue(db, boss, issue.id, { now: NOW, env: ENV });
    expect(ok.problems).toEqual([]);
    expect(ok.issue?.status).toBe("approved");
    await saveSettings(db, { ...s, autopilot: "review_window" });
  });

  it("re-checks your edits and holds an issue with problems", async () => {
    const issue = await readyIssue("Edit me");
    const { issue: edited, issues } = await editIssue(db, issue.id, { subject: "Hi [insert name]", preheader: "", body: "Body" });
    expect(issues.join(" ")).toMatch(/placeholder/);
    expect(edited?.status).toBe("needs_attention");
  });
});

describe("sending", () => {
  it("sends once to each confirmed subscriber, with unsubscribe headers, and never twice", async () => {
    await db.query("DELETE FROM newsletter_deliveries");
    const a = await subscriber("a@example.com");
    const b = await subscriber("b@example.com");
    const c = await subscriber("c@example.com");
    await unsubscribeEmail(db, c.id, { source: "link", evidence: "link" });
    await requestEmailSignup(db, { name: "Pending", email: "pending@example.com", evidence: "form" }); // never confirmed

    const issue = await readyIssue("First issue");
    const { sent, mailer } = fakeTransport();
    const sleeps: number[] = [];
    const res = await runNewsletterSend(db, issue.id, { mailer, sleep: async (ms) => void sleeps.push(ms), now: () => NOW, env: ENV });
    expect(res.outcome).toBe("sent");
    const to = sent.map((m) => m.to).sort();
    expect(to).toContain("a@example.com");
    expect(to).toContain("b@example.com");
    expect(to).not.toContain("c@example.com");
    expect(to).not.toContain("pending@example.com");
    expect(new Set(to).size).toBe(to.length);

    const msg = sent.find((m) => m.to === "a@example.com")!;
    const unsub = msg.headers["List-Unsubscribe"] as string;
    expect(unsub).toMatch(/^<https:\/\/pc\.tail\.ts\.net\/unsubscribe\?token=/);
    expect(msg.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    const token = new URL(unsub.slice(1, -1)).searchParams.get("token");
    expect(verifyToken(token, "unsubscribe", { env: ENV })).toEqual({ ok: true, contactId: a.id });
    expect(msg.html).toContain(unsub.slice(1, -1).replace(/&/g, "&amp;"));
    expect(msg.text).toContain("Unsubscribe with one click: https://pc.tail.ts.net/unsubscribe?token=");
    expect(msg.text).toContain("1 Main St, Springfield");
    expect(msg.html).not.toMatch(/<img|<script/i);
    expect(msg.from).toEqual({ name: "Acme", address: "news@acme.example" });
    // Batches of 2 with a 60 s pause between them.
    expect(sleeps.every((ms) => ms === 60_000)).toBe(true);

    const done = (await getIssue(db, issue.id))!;
    expect(done.status).toBe("sent");
    expect(done.sent_count).toBe(sent.length);
    expect(done.recipients).toBe(sent.length);

    // The job running again (a retry, a duplicate) sends nothing more.
    const again = fakeTransport();
    await updateIssue(db, issue.id, { status: "sending" });
    await runNewsletterSend(db, issue.id, { mailer: again.mailer, sleep: async () => {}, now: () => NOW, env: ENV });
    expect(again.sent.filter((m) => m.to === "a@example.com" || m.to === "b@example.com")).toEqual([]);
    expect(b.id).toBeTruthy();
  });

  it("skips someone who unsubscribed mid-send and doesn't resend after a crash", async () => {
    await subscriber("d@example.com");
    await subscriber("e@example.com");
    const issue = await readyIssue("Second issue");
    const subs = await db.query<{ id: string }>(
      "SELECT c.id FROM contacts c JOIN consents k ON k.contact_id = c.id AND k.channel = 'email' AND k.status = 'subscribed'",
    );
    expect(subs.rows.length).toBeGreaterThan(2);
    // A previous worker claimed one delivery and died while sending it.
    const { seedDeliveries } = await import("@mkt/db");
    await seedDeliveries(db, issue.id, subs.rows.map((r) => r.id));
    const [victim] = (await db.query<{ id: string; contact_id: string }>(
      "UPDATE newsletter_deliveries SET status = 'sending', updated_at = now() - interval '1 hour' WHERE id = (SELECT min(id) FROM newsletter_deliveries WHERE issue_id = $1) RETURNING id, contact_id",
      [issue.id],
    )).rows;
    const victimEmail = (await db.query<{ email: string }>("SELECT email FROM contacts WHERE id = $1", [victim!.contact_id])).rows[0]!.email;

    let unsubscribed = "";
    const { sent, mailer } = fakeTransport();
    const res = await runNewsletterSend(db, issue.id, {
      mailer,
      now: () => NOW,
      env: ENV,
      // Between batches, someone who hasn't been mailed yet unsubscribes.
      sleep: async () => {
        if (unsubscribed) return;
        const next = (await listDeliveries(db, issue.id, { statuses: ["queued"] }))[0];
        if (next?.contact_id) {
          unsubscribed = next.email!;
          await unsubscribeEmail(db, next.contact_id, { source: "link", evidence: "link" });
        }
      },
    });
    expect(res.outcome).toBe("sent");
    expect(sent.map((m) => m.to)).not.toContain(victimEmail);
    expect(unsubscribed).not.toBe("");
    expect(sent.map((m) => m.to)).not.toContain(unsubscribed);
    expect((await listDeliveries(db, issue.id, { statuses: ["skipped"] })).map((d) => d.email)).toEqual([unsubscribed]);
    const failed = await listDeliveries(db, issue.id, { statuses: ["failed"] });
    expect(failed.map((d) => d.email)).toEqual([victimEmail]);
    expect(failed[0]?.error).toMatch(/not retried/);
  });

  it("retries 'try later' replies, gives up on bad mailboxes and suppresses them", async () => {
    await db.query("DELETE FROM newsletter_deliveries");
    await subscriber("flaky@example.com");
    await subscriber("gone@example.com");
    const issue = await readyIssue("Third issue");
    let clock = NOW.getTime();
    const { sent, mailer } = fakeTransport((to, n) => {
      if (to === "flaky@example.com" && n === 1) return smtpError(451, "451 4.3.0 Try again later");
      if (to === "gone@example.com") return smtpError(550, "550 5.1.1 No such user");
      return undefined;
    });
    const res = await runNewsletterSend(db, issue.id, {
      mailer,
      now: () => new Date(clock),
      env: ENV,
      sleep: async (ms) => void (clock += ms),
    });
    expect(res.outcome).toBe("sent");
    expect(sent.filter((m) => m.to === "flaky@example.com")).toHaveLength(1);
    const rows = await listDeliveries(db, issue.id);
    expect(rows.find((d) => d.email === "flaky@example.com")?.status).toBe("sent");
    expect(rows.find((d) => d.email === "flaky@example.com")?.attempts).toBe(2);
    expect(rows.find((d) => d.email === "gone@example.com")?.status).toBe("failed");
    expect(await isSuppressed(db, "gone@example.com")).toBe(true);
  });

  it("stops on a login error and carries on after you retry, without double sends", async () => {
    await db.query("DELETE FROM newsletter_deliveries");
    const issue = await readyIssue("Fourth issue");
    let broken = true;
    const { sent, mailer } = fakeTransport(() => (broken ? Object.assign(new Error("Invalid login"), { code: "EAUTH" }) : undefined));
    const first = await runNewsletterSend(db, issue.id, { mailer, sleep: async () => {}, now: () => NOW, env: ENV });
    expect(first.outcome).toBe("failed");
    const stopped = (await getIssue(db, issue.id))!;
    expect(stopped.status).toBe("failed");
    expect(stopped.error).toMatch(/SMTP_USER and SMTP_PASS/);
    expect(sent).toHaveLength(0);
    expect((await listDeliveries(db, issue.id, { statuses: ["queued"] })).every((d) => d.attempts === 0)).toBe(true);

    broken = false;
    expect((await approveIssue(db, boss, issue.id, { now: NOW, env: ENV })).problems).toEqual([]);
    const second = await runNewsletterSend(db, issue.id, { mailer, sleep: async () => {}, now: () => NOW, env: ENV });
    expect(second.outcome).toBe("sent");
    const to = sent.map((m) => m.to);
    expect(new Set(to).size).toBe(to.length);
    expect((await getIssue(db, issue.id))!.sent_count).toBe(to.length);
  });

  it("won't send without PUBLIC_URL, and says why", async () => {
    const issue = await readyIssue("Fifth issue");
    const { sent, mailer } = fakeTransport();
    const res = await runNewsletterSend(db, issue.id, { mailer, sleep: async () => {}, now: () => NOW, env: { ...ENV, PUBLIC_URL: "", MEDIA_PUBLIC_URL: "" } });
    expect(res.outcome).toBe("failed");
    expect(sent).toHaveLength(0);
    expect((await getIssue(db, issue.id))!.error).toMatch(/PUBLIC_URL/);
  });

  it("does nothing for rejected issues or ones moved to later", async () => {
    const issue = await readyIssue("Sixth issue");
    await updateIssue(db, issue.id, { scheduled_at: new Date(NOW.getTime() + 3600_000) });
    const { sent, mailer } = fakeTransport();
    expect((await runNewsletterSend(db, issue.id, { mailer, now: () => NOW, env: ENV })).outcome).toBe("not_due");
    await rejectIssue(db, issue.id);
    expect((await runNewsletterSend(db, issue.id, { mailer, now: () => new Date(NOW.getTime() + 7200_000), env: ENV })).outcome).toBe("stopped");
    expect(sent).toHaveLength(0);
  });
});

describe("chat digest", () => {
  it("sends one short DM per chat subscriber, once, and treats a block as an unsubscribe", async () => {
    await db.query("DELETE FROM newsletter_deliveries");
    await saveNewsletterSettings(db, { ...(await getNewsletterSettings(db)), digest: { telegram: true, discord: true } });
    await subscribeTelegram(db, { userId: "501", chatId: "501", name: "Tia", evidence: "Telegram /subscribe" });
    const blocker = await subscribeTelegram(db, { userId: "502", chatId: "502", name: "Ben", evidence: "Telegram /subscribe" });
    await subscribeDiscord(db, { userId: "601", name: "Dee", evidence: "Discord /subscribe" });
    const tg: [string, string][] = [];
    const dc: [string, string][] = [];
    const senders = {
      telegram: async (chatId: string, text: string) => {
        if (chatId === "502") throw new DigestError("Forbidden: bot was blocked by the user", undefined, true);
        tg.push([chatId, text]);
      },
      discord: async (userId: string, text: string) => void dc.push([userId, text]),
    };
    const issue = await readyIssue("Digest issue");
    const { mailer } = fakeTransport();
    const res = await runNewsletterSend(db, issue.id, { mailer, sleep: async () => {}, now: () => NOW, env: ENV, digestSenders: senders });
    expect(res.outcome).toBe("sent");
    expect(tg.map(([id]) => id)).toEqual(["501"]);
    expect(dc.map(([id]) => id)).toEqual(["601"]);
    expect(tg[0]![1]).toMatch(/^Digest issue\n/);
    expect(tg[0]![1]).toMatch(/Send \/unsubscribe to stop\.$/);
    const { getConsent } = await import("@mkt/db");
    expect((await getConsent(db, blocker.contact.id, "telegram"))?.status).toBe("unsubscribed");

    await updateIssue(db, issue.id, { status: "sending" });
    await runNewsletterSend(db, issue.id, { mailer, sleep: async () => {}, now: () => NOW, env: ENV, digestSenders: senders });
    expect(tg).toHaveLength(1);
    expect(dc).toHaveLength(1);
    await saveNewsletterSettings(db, { ...(await getNewsletterSettings(db)), digest: { telegram: false, discord: false } });
  });

  it("fits the platform limits", () => {
    const long = { subject: "S", preheader: "P", body: "word ".repeat(2000) };
    expect(digestText(long, "discord").length).toBeLessThanOrEqual(2000);
    expect(digestText(long, "telegram").length).toBeLessThanOrEqual(4096);
  });
});
