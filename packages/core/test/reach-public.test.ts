import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMailer, type MailTransport } from "@mkt/connectors";
import {
  findContactByEmail,
  getConsent,
  getSettings,
  isSuppressed,
  listConsentEvents,
  NewsletterSettingsSchema,
  saveNewsletterSettings,
  saveSettings,
} from "@mkt/db";
import { testDb } from "../../db/test/pglite";
import { startPublicServer } from "../src/media";
import { addEmailContact } from "../src/reach/consent";
import { signToken } from "../src/reach/tokens";

const ENV = {
  APP_SECRET: "reach-test-secret-reach-test-secret",
  PUBLIC_URL: "https://pc.tail.ts.net",
  SMTP_HOST: "smtp.example.com",
  MAIL_FROM: "Acme <news@acme.example>",
};

let db: Awaited<ReturnType<typeof testDb>>;
let server: Server;
let base: string;
let clock = new Date("2027-01-04T09:00:00Z").getTime();
const outbox: Record<string, any>[] = [];
const transport: MailTransport = { sendMail: async (m) => (outbox.push(m), { messageId: `<${outbox.length}@t>` }) };

/** Posts the sign-up form the way a browser would, a few seconds after loading it. */
async function signup(fields: Record<string, string>, opts: { wait?: number; ip?: string } = {}) {
  const page = await (await fetch(`${base}/subscribe`)).text();
  const stamp = page.match(/name="t" value="([^"]+)"/)?.[1] ?? "";
  clock += opts.wait ?? 5000;
  return fetch(`${base}/subscribe`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": opts.ip ?? "198.51.100.7" },
    body: new URLSearchParams({ t: stamp, consent: "yes", ...fields }),
  });
}

beforeAll(async () => {
  db = await testDb();
  const s = await getSettings(db);
  await saveSettings(db, { ...s, brand: { ...s.brand, name: "Acme" } });
  await saveNewsletterSettings(db, NewsletterSettingsSchema.parse({ enabled: true, cadence: "weekly", postalAddress: "1 Main St" }));
  server = await startPublicServer(0, { db, env: ENV, mailer: () => createMailer(ENV, transport), now: () => new Date(clock) });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await db.close();
});
beforeEach(() => {
  outbox.length = 0;
});

describe("public server routes", () => {
  it("answers only /media, /subscribe, /confirm and /unsubscribe", async () => {
    for (const [method, path] of [
      ["GET", "/"],
      ["GET", "/contacts"],
      ["GET", "/newsletter"],
      ["GET", "/api/media/x.mp4"],
      ["GET", "/subscribe/extra"],
      ["PUT", "/subscribe"],
      ["DELETE", "/unsubscribe"],
      ["POST", "/confirm"],
      ["GET", "/media/..%2F..%2F.env"],
      ["POST", "/media/11111111-2222-3333-4444-555555555555.jpg"],
      ["GET", "/.env"],
    ] as const) {
      expect((await fetch(`${base}${path}`, { method })).status, `${method} ${path}`).toBe(404);
    }
    const form = await fetch(`${base}/subscribe`);
    expect(form.status).toBe(200);
    expect(form.headers.get("content-security-policy")).toContain("default-src 'none'");
    const html = await form.text();
    expect(html).toContain("Get Acme&#39;s newsletter");
    expect(html).toContain('name="website"'); // the honeypot
    expect(html).toContain("One email a week");
    expect(html).not.toMatch(/<script|https?:\/\/(?!pc\.tail)/i); // no scripts, nothing loaded from elsewhere
  });
});

describe("double opt-in", () => {
  it("records a pending consent, emails a link, and subscribes only after the click", async () => {
    const res = await signup({ name: "Ann Lee", email: "Ann@Example.com" });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Check your inbox");
    const contact = (await findContactByEmail(db, "ann@example.com"))!;
    const consent = (await getConsent(db, contact.id, "email"))!;
    expect(consent.status).toBe("pending");
    expect(consent.ip_hash).toMatch(/^[0-9a-f]{32}$/);
    expect(consent.evidence).toMatch(/consent box ticked/);

    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.to).toBe("ann@example.com");
    expect(outbox[0]!.subject).toBe("Confirm your subscription to Acme");
    const link = outbox[0]!.text.match(/https:\/\/pc\.tail\.ts\.net\/confirm\?token=\S+/)![0] as string;
    const confirm = await fetch(`${base}${link.replace(ENV.PUBLIC_URL, "")}`);
    expect(confirm.status).toBe(200);
    expect(await confirm.text()).toContain("You&#39;re subscribed");
    expect((await getConsent(db, contact.id, "email"))!.status).toBe("subscribed");
    expect((await listConsentEvents(db, contact.id))[0]?.evidence).toMatch(/double opt-in confirmed/);
  });

  it("refuses expired and forged confirm links", async () => {
    const { contact } = (await addEmailContact(db, { name: "Z", email: "z@example.com", evidence: "x" })) as { contact: { id: string } };
    const old = signToken("confirm", contact.id, { now: new Date(clock - 5 * 86400_000), env: ENV });
    expect((await fetch(`${base}/confirm?token=${old}`)).status).toBe(410);
    expect((await fetch(`${base}/confirm?token=${old.slice(0, -2)}xx`)).status).toBe(400);
    expect((await fetch(`${base}/confirm`)).status).toBe(400);
  });

  it("sends nothing to bots: honeypot filled or posted instantly", async () => {
    const trap = await signup({ email: "bot1@example.com", website: "http://spam.example" }, { ip: "198.51.100.20" });
    expect(trap.status).toBe(200);
    const fast = await signup({ email: "bot2@example.com" }, { wait: 100, ip: "198.51.100.21" });
    expect(fast.status).toBe(200);
    expect(outbox).toHaveLength(0);
    expect(await findContactByEmail(db, "bot1@example.com")).toBeNull();
    expect(await findContactByEmail(db, "bot2@example.com")).toBeNull();
  });

  it("asks again when the box isn't ticked or the email is wrong", async () => {
    const noConsent = await signup({ email: "c@example.com", consent: "" }, { ip: "198.51.100.30" });
    expect(noConsent.status).toBe(400);
    expect(await noConsent.text()).toContain("Tick the box");
    const bad = await signup({ email: "not-an-email" }, { ip: "198.51.100.31" });
    expect(bad.status).toBe(400);
    expect(outbox).toHaveLength(0);
  });

  it("limits sign-ups per address", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await signup({ email: `rl${i}@example.com` }, { ip: "203.0.113.99" })).status);
    expect(statuses.slice(0, 5).every((s) => s === 200)).toBe(true);
    expect(statuses[5]).toBe(429);
  });
});

describe("unsubscribe", () => {
  it("shows a one-button page on GET and unsubscribes on POST, including one-click", async () => {
    const { contact } = (await addEmailContact(db, { name: "Bo", email: "bo@example.com", evidence: "Met at a fair" })) as {
      contact: { id: string };
    };
    const token = signToken("unsubscribe", contact.id, { env: ENV });
    const page = await fetch(`${base}/unsubscribe?token=${token}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("b**@example.com");
    expect(html).toContain(`action="/unsubscribe?token=${encodeURIComponent(token)}"`);
    // GET alone changes nothing (mail scanners open links).
    expect((await getConsent(db, contact.id, "email"))!.status).toBe("subscribed");

    const oneClick = await fetch(`${base}/unsubscribe?token=${token}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    });
    expect(oneClick.status).toBe(200);
    expect((await getConsent(db, contact.id, "email"))!.status).toBe("unsubscribed");
    expect((await listConsentEvents(db, contact.id))[0]?.source).toBe("one-click");
    expect(await isSuppressed(db, "bo@example.com")).toBe(true);
    // Doing it again is fine.
    expect((await fetch(`${base}/unsubscribe?token=${token}`, { method: "POST" })).status).toBe(200);
    expect(await (await fetch(`${base}/unsubscribe?token=${token}`)).text()).toContain("You&#39;re unsubscribed");
  });

  it("rejects bad tokens and treats test links as tests", async () => {
    expect((await fetch(`${base}/unsubscribe?token=nope`, { method: "POST" })).status).toBe(400);
    expect(await (await fetch(`${base}/unsubscribe?token=test`)).text()).toContain("test email");
  });
});
