import { describe, expect, it } from "vitest";
import { formatValue, parseEnv, updateEnv } from "../../web/app/settings/envfile";

describe("parseEnv", () => {
  it("reads plain, quoted, exported and commented lines like Node does", () => {
    const env = parseEnv(
      [
        "# a comment",
        "A=1",
        "export B=two",
        "C='single # not a comment'",
        'D="line\\nbreak"',
        "E=`back`",
        "F=value # trailing comment",
        "G=",
        "  H = spaced  ",
        "# I=commented",
        "A=last wins",
      ].join("\n"),
    );
    expect(env).toEqual({ A: "last wins", B: "two", C: "single # not a comment", D: "line\nbreak", E: "back", F: "value", G: "", H: "spaced" });
  });

  it("reads multi-line quoted values and CRLF files", () => {
    expect(parseEnv('KEY="one\r\ntwo"\r\nNEXT=x\r\n')).toEqual({ KEY: "one\ntwo", NEXT: "x" });
  });
});

describe("formatValue", () => {
  it("round-trips awkward values", () => {
    for (const v of ["plain", "has space", "with#hash", "it's", 'say "hi"', "C:\\path\\to", "a`b'c", "", "https://x.y/?a=1&b=2"]) {
      expect(parseEnv(`K=${formatValue(v)}`).K).toBe(v);
    }
  });

  it("refuses values no quoting can hold", () => {
    expect(() => formatValue("a'b`c\"d")).toThrow();
    expect(() => formatValue("bad\rvalue")).toThrow();
  });
});

describe("updateEnv", () => {
  const original = [
    "# Echo settings",
    "",
    "# ── Telegram ──",
    "# Make a bot with @BotFather.",
    "TELEGRAM_BOT_TOKEN=",
    "UNKNOWN_KEY=keep me",
    "# BLUESKY_SERVICE=https://bsky.social",
    "MASTODON_URL=https://old.example",
    "",
  ].join("\n");

  it("changes only the keys given and keeps comments, order and unknown lines", () => {
    const next = updateEnv(original, { TELEGRAM_BOT_TOKEN: "123:abc", MASTODON_URL: null });
    expect(next).toBe(original.replace("TELEGRAM_BOT_TOKEN=", "TELEGRAM_BOT_TOKEN=123:abc").replace("MASTODON_URL=https://old.example", "MASTODON_URL="));
  });

  it("puts a key that only appears commented out right below the example, and new keys at the end", () => {
    const next = updateEnv(original, { BLUESKY_SERVICE: "https://pds.example", NEW_KEY: "has space" });
    const lines = next.split("\n");
    expect(lines[lines.indexOf("# BLUESKY_SERVICE=https://bsky.social") + 1]).toBe("BLUESKY_SERVICE=https://pds.example");
    expect(next.trimEnd().endsWith("NEW_KEY='has space'")).toBe(true);
    expect(parseEnv(next)).toMatchObject({ UNKNOWN_KEY: "keep me", BLUESKY_SERVICE: "https://pds.example", NEW_KEY: "has space" });
  });

  it("keeps CRLF line endings and rewrites a multi-line value as one entry", () => {
    const next = updateEnv('A="x\r\ny"\r\nB=2\r\n', { A: "z" });
    expect(next).toBe("A=z\r\nB=2\r\n");
  });

  it("rejects invalid key names", () => {
    expect(() => updateEnv("", { "BAD KEY": "x" })).toThrow();
  });
});
