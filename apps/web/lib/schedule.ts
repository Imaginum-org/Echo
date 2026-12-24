import { DAYS, PLATFORMS, type Platform, type Settings } from "@mkt/db";

type Day = (typeof DAYS)[number];
const ALIASES: Record<string, Day[]> = {
  daily: [...DAYS],
  weekdays: ["mon", "tue", "wed", "thu", "fri"],
  weekends: ["sat", "sun"],
};

/** Parses lines like "bluesky: mon,wed,fri 09:00" or "linkedin: weekdays 12:30". */
export function parseSchedule(text: string): Settings["schedule"] {
  const out: Settings["schedule"] = [];
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([a-z]+)\s*:?\s+([a-z,\s]+?)\s+(\d{1,2}):(\d{2})$/i);
    if (!m) throw new Error(`Schedule line ${i + 1} should look like "bluesky: mon,wed,fri 09:00".`);
    const platform = m[1]!.toLowerCase() as Platform;
    if (!PLATFORMS.includes(platform)) throw new Error(`Schedule line ${i + 1}: unknown platform "${m[1]}".`);
    const days = m[2]!
      .toLowerCase()
      .split(/[\s,]+/)
      .filter(Boolean)
      .flatMap((d) => ALIASES[d] ?? [d.slice(0, 3)]);
    const bad = days.find((d) => !(DAYS as readonly string[]).includes(d));
    if (bad) throw new Error(`Schedule line ${i + 1}: "${bad}" isn't a day.`);
    const hour = Number(m[3]);
    if (hour > 23 || Number(m[4]) > 59) throw new Error(`Schedule line ${i + 1}: "${m[3]}:${m[4]}" isn't a time.`);
    out.push({ platform, days: [...new Set(days)] as Day[], time: `${m[3]!.padStart(2, "0")}:${m[4]}` });
  }
  return out;
}

function formatDays(days: Day[]): string {
  const set = new Set(days);
  for (const [alias, list] of Object.entries(ALIASES)) {
    if (set.size === list.length && list.every((d) => set.has(d))) return alias;
  }
  return DAYS.filter((d) => set.has(d)).join(",");
}

export function formatSchedule(schedule: Settings["schedule"]): string {
  return schedule.map((s) => `${s.platform}: ${formatDays(s.days)} ${s.time}`).join("\n");
}
