import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  contactCounts,
  emailHash,
  findContactByEmail,
  getConsent,
  getContact,
  isSuppressed,
  listConsentEvents,
  listContacts,
  listEmailSubscribers,
} from "@mkt/db";
import { testDb } from "../../db/test/pglite";
import {
  addEmailContact,
  canEmail,
  confirmEmailSignup,
  deleteContactData,
  importContacts,
  requestEmailSignup,
  subscribeDiscord,
  subscribeTelegram,
  unsubscribeByOwner,
  unsubscribeEmail,
  unsubscribeTelegram,
} from "../src/reach/consent";
import { contactsToCsv, csvField, parseContactsCsv, parseCsv } from "../src/reach/csv";
import { markdownLinks, markdownToHtml, markdownToText } from "../src/reach/markdown";
import { formStampAge, hashIp, signFormStamp, signToken, verifyToken } from "../src/reach/tokens";

let db: Awaited<ReturnType<typeof testDb>>;
const SECRET = { APP_SECRET: "reach-test-secret-reach-test-secret" };

beforeAll(async () => {
  process.env.APP_SECRET = SECRET.APP_SECRET;
  db = await testDb();
});
afterAll(() => db.close());

describe("consent rules", () => {
  it("never allows email without a confirmed consent", async () => {
    const res = await requestEmailSignup(db, { name: "Pat", email: " Pat@Example.com ", evidence: "sign-up form" });
    expect(res.action).toBe("send_confirmation");
    const contact = res.contact;
    expect(contact.email).toBe("pat@example.com");
    expect((await getConsent(db, contact.id, "email"))?.status).toBe("pending");
    expect(await canEmail(db, contact)).toBe(false);
    expect((await listEmailSubscribers(db)).map((c) => c.id)).not.toContain(contact.id);

    expect(await confirmEmailSignup(db, contact.id)).toBe("confirmed");
    expect(await canEmail(db, contact)).toBe(true);
    expect(await confirmEmailSignup(db, contact.id)).toBe("already_subscribed");
    expect((await listEmailSubscribers(db)).map((c) => c.id)).toContain(contact.id);
    // A second sign-up by a subscriber sends nothing.
    expect((await requestEmailSignup(db, { name: "", email: "pat@example.com", evidence: "form" })).action).toBe("nothing");
  });

  it("doesn't resend a confirmation within 15 minutes", async () => {
    const t0 = new Date("2027-01-01T10:00:00Z");
    const first = await requestEmailSignup(db, { name: "", email: "slow@example.com", evidence: "form" }, t0);
    expect(first.action).toBe("send_confirmation");
    const { markConfirmSent } = await import("@mkt/db");
    await markConfirmSent(db, first.contact.id, t0);
    expect((await requestEmailSignup(db, { name: "", email: "slow@example.com", evidence: "form" }, new Date(t0.getTime() + 60_000))).action).toBe("nothing");
    expect((await requestEmailSignup(db, { name: "", email: "slow@example.com", evidence: "form" }, new Date(t0.getTime() + 16 * 60_000))).action).toBe(
      "send_confirmation",
    );
  });

  it("lets unsubscribe win over hand adds, imports and old confirm links", async () => {
    const added = await addEmailContact(db, { name: "Lee", email: "lee@example.com", evidence: "Signed up at our stall" });
    expect(added.result).toBe("added");
    const id = added.contact!.id;
    expect(await canEmail(db, added.contact!)).toBe(true);

    expect(await unsubscribeEmail(db, id, { source: "unsubscribe link", evidence: "link" })).toBe("unsubscribed");
    expect(await unsubscribeEmail(db, id, { source: "unsubscribe link", evidence: "link" })).toBe("already_unsubscribed");
    expect(await canEmail(db, added.contact!)).toBe(false);
    expect(await isSuppressed(db, "LEE@example.com")).toBe(true);

    expect((await addEmailContact(db, { name: "Lee", email: "lee@example.com", evidence: "They asked again" })).result).toBe("suppressed");
    const imported = await importContacts(db, [{ line: 2, name: "Lee", email: "lee@example.com", consentSource: "newsletter list" }], "");
    expect(imported.refused).toBe(1);
    expect(await canEmail(db, added.contact!)).toBe(false);
    // An old pending confirm doesn't bring them back.
    expect(await confirmEmailSignup(db, id)).toBe("not_pending");

    // Only their own new double opt-in does, and it lifts the suppression.
    expect((await requestEmailSignup(db, { name: "Lee", email: "lee@example.com", evidence: "form" })).action).toBe("send_confirmation");
    expect(await canEmail(db, added.contact!)).toBe(false);
    expect(await confirmEmailSignup(db, id)).toBe("confirmed");
    expect(await isSuppressed(db, "lee@example.com")).toBe(false);
    expect(await canEmail(db, added.contact!)).toBe(true);

    const log = await listConsentEvents(db, id);
    expect(log.map((e) => e.status)).toEqual(["subscribed", "pending", "unsubscribed", "subscribed"]);
  });

  it("requires a note on how they agreed", async () => {
    await expect(addEmailContact(db, { name: "X", email: "x@example.com", evidence: "  " })).rejects.toThrow(/how they agreed/);
    await expect(addEmailContact(db, { name: "X", email: "not-an-email", evidence: "met at a fair" })).rejects.toThrow(/email address/);
  });

  it("deletes personal data and keeps only the suppression hash", async () => {
    const { contact } = (await addEmailContact(db, { name: "Sam Doe", email: "sam@example.com", evidence: "Paper form, 3 Jan" })) as {
      contact: { id: string; email: string };
    };
    expect(await deleteContactData(db, contact.id)).toBe(true);
    expect(await getContact(db, contact.id)).toBeNull();
    expect(await findContactByEmail(db, "sam@example.com")).toBeNull();
    expect(await listConsentEvents(db, contact.id)).toEqual([]);
    const { rows } = await db.query<{ email_hash: string; reason: string }>("SELECT * FROM suppressions WHERE email_hash = $1", [
      emailHash("sam@example.com"),
    ]);
    expect(rows[0]?.reason).toBe("deleted");
    expect(JSON.stringify(rows)).not.toContain("sam@");
    expect((await addEmailContact(db, { name: "Sam", email: "sam@example.com", evidence: "again" })).result).toBe("suppressed");
  });

  it("keeps the consent log append-only", async () => {
    const { contact } = (await addEmailContact(db, { name: "Kim", email: "kim@example.com", evidence: "Call on 2 Jan" })) as {
      contact: { id: string };
    };
    await db.query("UPDATE consent_events SET evidence = 'changed' WHERE contact_id = $1", [contact.id]);
    expect((await listConsentEvents(db, contact.id))[0]?.evidence).toBe("Call on 2 Jan");
  });

  it("records Telegram and Discord opt-ins and opt-outs", async () => {
    const sub = await subscribeTelegram(db, { userId: "111", chatId: "111", name: "Ana", evidence: "Telegram /subscribe in private chat" });
    expect(sub.changed).toBe(true);
    expect((await subscribeTelegram(db, { userId: "111", chatId: "111", name: "Ana", evidence: "again" })).changed).toBe(false);
    expect((await getConsent(db, sub.contact.id, "telegram"))?.evidence).toBe("Telegram /subscribe in private chat");
    expect((await unsubscribeTelegram(db, "111", "Telegram /unsubscribe"))?.changed).toBe(true);
    expect((await getConsent(db, sub.contact.id, "telegram"))?.status).toBe("unsubscribed");
    // Their own /subscribe brings them back.
    expect((await subscribeTelegram(db, { userId: "111", chatId: "111", name: "Ana", evidence: "Telegram /subscribe" })).changed).toBe(true);
    expect(await unsubscribeTelegram(db, "999", "x")).toBeNull();

    const d = await subscribeDiscord(db, { userId: "222", name: "Bo", evidence: "Discord /subscribe" });
    expect((await getConsent(db, d.contact.id, "discord"))?.status).toBe("subscribed");
    expect(await unsubscribeByOwner(db, d.contact.id, "discord", "asked by DM")).toBe(true);
    expect((await getConsent(db, d.contact.id, "discord"))?.evidence).toMatch(/dashboard: asked by DM/);

    const counts = await contactCounts(db);
    expect(counts.channels.telegram.subscribed).toBe(1);
    expect(counts.channels.discord.unsubscribed).toBe(1);
    const tg = await listContacts(db, { channel: "telegram" });
    expect(tg.map((c) => c.name)).toEqual(["Ana"]);
    expect((await listContacts(db, { q: "ana" })).length).toBe(1);
  });
});

describe("tokens", () => {
  const id = "11111111-2222-4333-8444-555555555555";
  const now = new Date("2027-01-01T00:00:00Z");

  it("signs and checks confirm links, which expire", () => {
    const t = signToken("confirm", id, { now, env: SECRET });
    expect(verifyToken(t, "confirm", { now, env: SECRET })).toEqual({ ok: true, contactId: id });
    expect(verifyToken(t, "confirm", { now: new Date(now.getTime() + 2 * 86400_000), env: SECRET }).ok).toBe(true);
    expect(verifyToken(t, "confirm", { now: new Date(now.getTime() + 4 * 86400_000), env: SECRET })).toEqual({ ok: false, reason: "expired" });
  });

  it("makes unsubscribe links that never expire", () => {
    const t = signToken("unsubscribe", id, { env: SECRET });
    expect(verifyToken(t, "unsubscribe", { now: new Date("2040-01-01"), env: SECRET })).toEqual({ ok: true, contactId: id });
  });

  it("refuses tampered, swapped and foreign tokens", () => {
    const t = signToken("unsubscribe", id, { env: SECRET });
    const other = "99999999-2222-4333-8444-555555555555";
    expect(verifyToken(t.replace(id, other), "unsubscribe", { env: SECRET }).ok).toBe(false);
    expect(verifyToken(t, "confirm", { env: SECRET }).ok).toBe(false);
    expect(verifyToken(signToken("confirm", id, { now, env: SECRET }), "unsubscribe", { env: SECRET }).ok).toBe(false);
    expect(verifyToken(t, "unsubscribe", { env: { APP_SECRET: "another-secret-another-secret" } }).ok).toBe(false);
    expect(verifyToken(`${t}x`, "unsubscribe", { env: SECRET }).ok).toBe(false);
    expect(verifyToken("", "unsubscribe", { env: SECRET }).ok).toBe(false);
    expect(verifyToken(null, "unsubscribe", { env: SECRET }).ok).toBe(false);
    expect(() => signToken("confirm", "not-a-uuid", { env: SECRET })).toThrow();
  });

  it("stamps forms and hashes IPs without storing them", () => {
    const stamp = signFormStamp(now, SECRET);
    expect(formStampAge(stamp, new Date(now.getTime() + 5000), SECRET)).toBe(5000);
    expect(formStampAge(`${stamp.split(".")[0]}.forged`, now, SECRET)).toBeNull();
    expect(hashIp("203.0.113.9", SECRET)).toMatch(/^[0-9a-f]{32}$/);
    expect(hashIp("203.0.113.9", SECRET)).not.toContain("203");
  });
});

describe("CSV", () => {
  it("parses quotes, commas, CRLF and a BOM", () => {
    expect(parseCsv('\uFEFFa,"b, c","d ""q"""\r\n1,2,3\n')).toEqual([
      ["a", "b, c", 'd "q"'],
      ["1", "2", "3"],
    ]);
    expect(parseCsv("name;email\nAnn;ann@x.io")).toEqual([
      ["name", "email"],
      ["Ann", "ann@x.io"],
    ]);
  });

  it("reads import rows with or without a header and reports bad lines", () => {
    const withHeader = parseContactsCsv(
      'Email,Name,Consent source\nann@example.com,Ann,"Signed up at the fair"\nbad-address,Bob,x\n,No Email,x\nANN@example.com,Ann again,x\n',
    );
    expect(withHeader.rows).toEqual([{ line: 2, name: "Ann", email: "ann@example.com", consentSource: "Signed up at the fair" }]);
    expect(withHeader.errors.map((e) => e.line)).toEqual([3, 4, 5]);
    const noHeader = parseContactsCsv("Cy,cy@example.com,webinar form\nDee,dee@example.com,\n");
    expect(noHeader.rows.map((r) => [r.name, r.email, r.consentSource])).toEqual([
      ["Cy", "cy@example.com", "webinar form"],
      ["Dee", "dee@example.com", ""],
    ]);
    expect(parseContactsCsv("name,phone\nA,1").errors[0]?.message).toMatch(/no email column/);
    expect(parseContactsCsv("").errors[0]?.message).toMatch(/empty/);
  });

  it("imports with the file's consent note as a fallback", async () => {
    const parsed = parseContactsCsv("name,email,consent_source\nEve,eve@example.com,\nFay,fay@example.com,Asked at checkout\n");
    expect((await importContacts(db, parsed.rows, "")).errors).toHaveLength(1);
    const res = await importContacts(db, parsed.rows, "Customers who ticked the box at checkout");
    expect(res.added).toBe(1);
    expect(res.alreadySubscribed).toBe(1);
    const eve = await findContactByEmail(db, "eve@example.com");
    expect(eve?.source).toBe("import");
    expect((await getConsent(db, eve!.id, "email"))?.evidence).toBe("Imported from CSV: Customers who ticked the box at checkout");
  });

  it("exports safely for spreadsheets", async () => {
    expect(csvField("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvField('He said "hi", then left')).toBe('"He said ""hi"", then left"');
    const csv = contactsToCsv(await listContacts(db));
    expect(csv.split("\r\n")[0]).toBe("name,email,email_consent,telegram_consent,discord_consent,source,tags,created_at");
    expect(csv).toContain("eve@example.com,subscribed");
  });
});

describe("markdown", () => {
  it("escapes HTML and only links http, https and mailto", () => {
    const html = markdownToHtml('## Hi <b>there</b>\n\nRead [this](https://ex.com/a?b=1&c=2) or [that](javascript:alert(1)).\n\n- one\n- **two**\n\n![img](https://ex.com/i.png)');
    expect(html).toContain("<h2>Hi &lt;b&gt;there&lt;/b&gt;</h2>");
    expect(html).toContain('<a href="https://ex.com/a?b=1&amp;c=2">this</a>');
    expect(html).not.toContain("javascript:");
    expect(html).toContain("<li><strong>two</strong></li>");
    expect(html).not.toContain("<img");
  });

  it("makes a plain-text version with links spelled out", () => {
    expect(markdownToText("Read [the guide](https://ex.com/g) and https://ex.com/x.")).toBe("Read the guide (https://ex.com/g) and https://ex.com/x.");
    expect(markdownLinks("[a](https://a.io/x) and https://b.io/y.")).toEqual(["https://a.io/x", "https://b.io/y"]);
  });
});
