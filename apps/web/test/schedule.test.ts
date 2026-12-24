import { describe, expect, it } from "vitest";
import { formatSchedule, parseSchedule } from "../lib/schedule";

describe("schedule text", () => {
  it("parses aliases and day lists, and formats them back", () => {
    const s = parseSchedule("bluesky: weekdays 9:00\n# a comment\nlinkedin tue,thu 12:30\ntelegram: daily 18:00");
    expect(s).toEqual([
      { platform: "bluesky", days: ["mon", "tue", "wed", "thu", "fri"], time: "09:00" },
      { platform: "linkedin", days: ["tue", "thu"], time: "12:30" },
      { platform: "telegram", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], time: "18:00" },
    ]);
    expect(formatSchedule(s)).toBe("bluesky: weekdays 09:00\nlinkedin: tue,thu 12:30\ntelegram: daily 18:00");
  });
  it("explains a bad line", () => {
    expect(() => parseSchedule("twitter: mon 09:00")).toThrow(/unknown platform/);
    expect(() => parseSchedule("bluesky: someday 09:00")).toThrow(/isn't a day/);
    expect(() => parseSchedule("bluesky: mon 25:00")).toThrow(/isn't a time/);
    expect(() => parseSchedule("bluesky at nine")).toThrow(/should look like/);
  });
});
