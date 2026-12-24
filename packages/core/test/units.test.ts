import { describe, expect, it } from "vitest";
import { SettingsSchema } from "@mkt/db";
import { checkRules } from "../src/rules";
import { chunkText, countChars } from "../src/text";
import { matchesSchedule, pickTheme, upcomingSlots } from "../src/planner";

describe("rules", () => {
  const opts = { maxChars: 20, bannedWords: ["guarantee"], maxHashtags: 1 };
  it("passes a clean post", () => expect(checkRules("Short and clean.", opts)).toEqual([]));
  it("flags length, banned words, hashtags and placeholders", () => {
    const issues = checkRules("We guarantee #a #b [insert link] and more text", opts);
    expect(issues.join(" ")).toMatch(/Too long/);
    expect(issues.join(" ")).toMatch(/banned word/);
    expect(issues.join(" ")).toMatch(/2 hashtags/);
    expect(issues.join(" ")).toMatch(/placeholder/);
  });
  it("counts graphemes, not UTF-16 units", () => expect(countChars("👍🏽ok")).toBe(3));
});

describe("chunkText", () => {
  it("keeps short text whole and splits long text under the size", () => {
    expect(chunkText("hello\n\nworld")).toEqual(["hello\n\nworld"]);
    const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const chunks = chunkText(long, 300, 50);
    expect(chunks.length).toBeGreaterThan(3);
    expect(Math.max(...chunks.map((c) => c.length))).toBeLessThanOrEqual(360);
  });
});

describe("planner", () => {
  const settings = SettingsSchema.parse({
    timezone: "Asia/Kolkata",
    horizonDays: 3,
    schedule: [
      { platform: "bluesky", days: ["mon", "wed"], time: "09:00" },
      { platform: "linkedin", days: ["mon"], time: "09:00" },
    ],
  });

  it("lists slots in the local time zone within the horizon", () => {
    // Sunday 3 Jan 2027, 20:00 in Kolkata
    const now = new Date("2027-01-03T14:30:00Z");
    const slots = upcomingSlots(settings, now);
    expect(slots.map((s) => [s.platform, s.slotAt.toISOString()])).toEqual([
      ["bluesky", "2027-01-04T03:30:00.000Z"],
      ["linkedin", "2027-01-04T03:30:00.000Z"],
      ["bluesky", "2027-01-06T03:30:00.000Z"],
    ]);
  });

  it("skips a slot that is too close to draft and review", () => {
    const now = new Date("2027-01-04T03:15:00Z"); // 15 minutes before Monday 09:00 IST
    expect(upcomingSlots(settings, now).some((s) => s.slotAt.toISOString() === "2027-01-04T03:30:00.000Z")).toBe(false);
  });

  it("matches a post against the schedule in the local time zone", () => {
    expect(matchesSchedule(settings, "bluesky", new Date("2027-01-04T03:30:00Z"))).toBe(true); // Mon 09:00 IST
    expect(matchesSchedule(settings, "bluesky", new Date("2027-01-05T03:30:00Z"))).toBe(false); // Tue
    expect(matchesSchedule(settings, "linkedin", new Date("2027-01-06T03:30:00Z"))).toBe(false); // Wed
  });

  it("rotates themes by weight", () => {
    const themes = [
      { name: "A", weight: 2, notes: "" },
      { name: "B", weight: 1, notes: "" },
    ];
    const used: string[] = [];
    for (let i = 0; i < 6; i++) used.push(pickTheme(themes, used).name);
    expect(used.filter((t) => t === "A")).toHaveLength(4);
    expect(used.filter((t) => t === "B")).toHaveLength(2);
    expect(pickTheme([], []).name).toMatch(/useful/);
  });
});
