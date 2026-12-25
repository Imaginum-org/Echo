import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cleanValue, isSecretKey, labelFor, MANAGED_KEYS, parseExample } from "../../web/app/settings/schema";

const example = readFileSync(join(import.meta.dirname, "..", "..", "..", ".env.example"), "utf8");

describe("parseExample on the real .env.example", () => {
  const sections = parseExample(example);
  const fields = sections.flatMap((s) => s.groups.flatMap((g) => g.fields));
  const byKey = new Map(fields.map((f) => [f.key, f]));

  it("lists the platform sections with their keys", () => {
    expect(sections.some((s) => s.title.startsWith("Telegram"))).toBe(true);
    for (const key of ["TELEGRAM_BOT_TOKEN", "TELEGRAM_OWNER_CHAT_ID", "DISCORD_WEBHOOK_URL", "BLUESKY_APP_PASSWORD", "MASTODON_TOKEN", "THREADS_ACCESS_TOKEN"]) {
      expect(byKey.has(key), key).toBe(true);
    }
  });

  it("leaves out the keys the AI card and the app manage", () => {
    for (const key of MANAGED_KEYS) expect(byKey.has(key), key).toBe(false);
  });

  it("marks secrets, optional keys and choices", () => {
    expect(byKey.get("TELEGRAM_BOT_TOKEN")!.secret).toBe(true);
    expect(byKey.get("DISCORD_WEBHOOK_URL")!.secret).toBe(true);
    expect(byKey.get("TELEGRAM_OWNER_CHAT_ID")!.secret).toBe(false);
    expect(byKey.get("BLUESKY_SERVICE")!.optional).toBe(true);
    expect(byKey.get("MASTODON_VISIBILITY")!.kind).toBe("choice");
    expect(byKey.get("MASTODON_VISIBILITY")!.choices).toEqual(["public", "unlisted", "private"]);
    expect(byKey.get("MASTODON_MAX_CHARS")!.kind).toBe("number");
    expect(byKey.get("MASTODON_URL")!.kind).toBe("url");
  });

  it("keeps each key once and gives sections unique ids", () => {
    expect(new Set(fields.map((f) => f.key)).size).toBe(fields.length);
    expect(new Set(sections.map((s) => s.id)).size).toBe(sections.length);
  });

  it("shares a block of help text between the keys under it", () => {
    const telegram = sections.find((s) => s.title.startsWith("Telegram"))!;
    expect(telegram.groups[0]!.hint.join(" ")).toMatch(/BotFather/);
    expect(telegram.groups[0]!.fields.map((f) => f.key)).toEqual(["TELEGRAM_BOT_TOKEN", "TELEGRAM_OWNER_CHAT_ID"]);
  });
});

describe("labels and secrets", () => {
  it("writes labels in sentence case with names kept", () => {
    expect(labelFor("TELEGRAM_BOT_TOKEN")).toBe("Telegram bot token");
    expect(labelFor("MASTODON_URL")).toBe("Mastodon URL");
    expect(labelFor("LINKEDIN_CLIENT_ID")).toBe("LinkedIn client ID");
  });

  it("treats tokens, passwords, keys and webhooks as secret", () => {
    for (const k of ["SMTP_PASS", "RESEND_API_KEY", "META_APP_SECRET", "DISCORD_WEBHOOK_URL", "YOUTUBE_CLIENT_SECRET"]) expect(isSecretKey(k), k).toBe(true);
    for (const k of ["SMTP_HOST", "MAIL_FROM", "PUBLIC_URL", "TELEGRAM_CHANNEL_ID"]) expect(isSecretKey(k), k).toBe(false);
  });
});

describe("cleanValue", () => {
  const field = (kind: "url" | "number" | "choice" | "text") => ({ key: "K", label: "Thing", example: "", optional: false, secret: false, kind, choices: ["a", "b"] });

  it("accepts good values and trims them", () => {
    expect(cleanValue(field("url"), " https://x.example/a ")).toBe("https://x.example/a");
    expect(cleanValue(field("number"), "500")).toBe("500");
    expect(cleanValue(field("choice"), "b")).toBe("b");
    expect(cleanValue(field("text"), "")).toBe("");
  });

  it("rejects bad ones with a message naming the setting", () => {
    expect(() => cleanValue(field("url"), "ftp://x")).toThrow(/Thing/);
    expect(() => cleanValue(field("url"), "not a url")).toThrow(/Thing/);
    expect(() => cleanValue(field("number"), "5e3")).toThrow(/whole number/);
    expect(() => cleanValue(field("choice"), "c")).toThrow(/one of/);
    expect(() => cleanValue(field("text"), "two\nlines")).toThrow(/line breaks/);
  });
});
