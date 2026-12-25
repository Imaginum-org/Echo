import { DateTime } from "luxon";
import {
  getSettings,
  getState,
  listPublishedPosts,
  listSuggestions,
  setState,
  type Db,
  type Platform,
} from "@mkt/db";
import { PLATFORM_LABEL } from "../publishers";
import { notifyOwner } from "../review";
import { bestTimes, computeLearning } from "./model";
import { changeLabel, interactions, scorePosts, timesLabel, metricTotals, metricTotalsByPlatform, type MetricTotals } from "./score";

export interface WeeklyReport {
  from: Date;
  to: Date;
  timezone: string;
  posts: number;
  previousPosts: number;
  top?: {
    platform: Platform;
    url: string | null;
    body: string;
    score: number;
    likes: number;
    replies: number;
    reposts: number;
  };
  platforms: { platform: Platform; current: MetricTotals; previous: MetricTotals }[];
  bestTheme?: { name: string; relative: number; posts: number };
  bestTime?: { platform: Platform; time: string; relative: number; posts: number };
  /** Scored posts a theme or time needs before it's named best. */
  minSamples: number;
  inbox: { received: number; replied: number };
  /** New subscriptions (any channel); null when contacts aren't set up. */
  subscribers: number | null;
  pendingSuggestions: number;
}

const DAY = 86400_000;

async function tableExists(db: Db, name: string): Promise<boolean> {
  const { rows } = await db.query<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [`public.${name}`]);
  return Boolean(rows[0]?.t);
}

/** New subscriptions in the period, from the Reach consent log. Null when that table isn't there. */
async function newSubscribers(db: Db, from: Date, to: Date): Promise<number | null> {
  try {
    if (!(await tableExists(db, "consent_events"))) return null;
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(DISTINCT (contact_id, channel))::int AS n FROM consent_events
       WHERE status = 'subscribed' AND at >= $1 AND at < $2`,
      [from.toISOString(), to.toISOString()],
    );
    return rows[0]?.n ?? 0;
  } catch {
    return null;
  }
}

async function inboxCounts(db: Db, from: Date, to: Date): Promise<{ received: number; replied: number }> {
  const { rows } = await db.query<{ received: number; replied: number }>(
    `SELECT count(*) FILTER (WHERE received_at >= $1 AND received_at < $2)::int AS received,
            count(*) FILTER (WHERE replied_at >= $1 AND replied_at < $2)::int AS replied
     FROM inbox`,
    [from.toISOString(), to.toISOString()],
  );
  return rows[0] ?? { received: 0, replied: 0 };
}

/** The report for the 7 days before `to` (default: now), compared with the 7 days before that. */
export async function buildWeeklyReport(db: Db, opts: { to?: Date } = {}): Promise<WeeklyReport> {
  const to = opts.to ?? new Date();
  const from = new Date(to.getTime() - 7 * DAY);
  const before = new Date(from.getTime() - 7 * DAY);
  const settings = await getSettings(db);
  const model = await computeLearning(db, to);
  const [current, previous] = await Promise.all([
    listPublishedPosts(db, { from, to }),
    listPublishedPosts(db, { from: before, to: from }),
  ]);

  // Scored against the medians of the whole learning window, so weeks compare on one scale.
  const top = scorePosts(current, [...model.scored, ...current]).sort((a, b) => b.score - a.score)[0];
  const cur = metricTotalsByPlatform(current);
  const prev = metricTotalsByPlatform(previous);
  const platforms = [...new Set([...cur.keys(), ...prev.keys()])]
    .map((platform) => ({ platform, current: cur.get(platform) ?? metricTotals([]), previous: prev.get(platform) ?? metricTotals([]) }))
    .sort((a, b) => b.current.interactions - a.current.interactions || b.current.posts - a.current.posts);

  const theme = model.themes.find((t) => t.posts >= model.learning.minSamples);
  const time = bestTimes(model, settings.timezone)[0];
  const pending = await listSuggestions(db, { statuses: ["pending"], limit: 100 });

  return {
    from,
    to,
    timezone: settings.timezone,
    posts: current.length,
    previousPosts: previous.length,
    top: top && {
      platform: top.platform,
      url: top.external_url,
      body: top.body,
      score: top.score,
      likes: top.likes ?? 0,
      replies: top.replies ?? 0,
      reposts: top.reposts ?? 0,
    },
    platforms,
    bestTheme: theme && { name: theme.theme, relative: theme.relative, posts: theme.posts },
    bestTime: time && { platform: time.platform, time: time.time, relative: time.relative, posts: time.posts },
    minSamples: model.learning.minSamples,
    inbox: await inboxCounts(db, from, to),
    subscribers: await newSubscribers(db, from, to),
    pendingSuggestions: pending.length,
  };
}

const label = (p: Platform) => PLATFORM_LABEL[p] ?? p;

function clip(text: string, n: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > n ? `${flat.slice(0, n - 1).trimEnd()}…` : flat;
}

/** The report as a plain Telegram message. */
export function reportText(r: WeeklyReport): string {
  const zone = { zone: r.timezone };
  const a = DateTime.fromJSDate(r.from, zone);
  const b = DateTime.fromJSDate(new Date(r.to.getTime() - 1), zone);
  const range = a.hasSame(b, "month") ? `${a.toFormat("d")} to ${b.toFormat("d LLL")}` : `${a.toFormat("d LLL")} to ${b.toFormat("d LLL")}`;
  const lines: string[] = [`Echo weekly report, ${range}`, ""];

  lines.push(`Posts published: ${r.posts} (${r.previousPosts} the week before)`);
  if (r.top) {
    const t = r.top;
    lines.push(
      `Top post: ${label(t.platform)}, ${timesLabel(t.score)} your typical post. ${t.likes} likes, ${t.replies} replies, ${t.reposts} reposts.`,
      `"${clip(t.body, 90)}"`,
    );
    if (t.url) lines.push(t.url);
  }

  const shown = r.platforms.filter((p) => p.current.posts || p.previous.posts);
  if (shown.length) {
    lines.push("", "By platform (likes, reposts, replies and quotes; change from the week before):");
    for (const p of shown) {
      const c = interactions(p.current);
      const measured = p.current.measured || !p.current.posts;
      lines.push(
        measured
          ? `${label(p.platform)}: ${c} from ${p.current.posts} post(s) (${changeLabel(c, interactions(p.previous))})`
          : `${label(p.platform)}: ${p.current.posts} post(s), no counts available`,
      );
    }
  }

  lines.push("");
  if (r.bestTheme) lines.push(`Best theme: ${r.bestTheme.name} (${timesLabel(r.bestTheme.relative)} typical, ${r.bestTheme.posts} posts)`);
  if (r.bestTime) {
    lines.push(`Best time: ${label(r.bestTime.platform)} at ${r.bestTime.time} (${timesLabel(r.bestTime.relative)} typical, ${r.bestTime.posts} posts)`);
  }
  if (!r.bestTheme || !r.bestTime) {
    lines.push(`Best ${!r.bestTheme && !r.bestTime ? "theme and time" : r.bestTheme ? "time" : "theme"}: not enough data yet (needs ${r.minSamples} scored posts each)`);
  }
  lines.push(`Inbox: ${r.inbox.received} message(s) in, ${r.inbox.replied} replied`);
  if (r.subscribers !== null) lines.push(`New subscribers: ${r.subscribers}`);
  if (r.pendingSuggestions) {
    lines.push(
      "",
      `${r.pendingSuggestions} suggestion(s) waiting. Open Insights on the dashboard to apply or dismiss them.`,
    );
  }
  return lines.join("\n");
}

export const telegramReady = (env: NodeJS.ProcessEnv = process.env) =>
  Boolean(env.TELEGRAM_BOT_TOKEN?.trim() && env.TELEGRAM_OWNER_CHAT_ID?.trim());

/** Builds the report for the last 7 days and sends it to your Telegram. */
export async function sendWeeklyReport(db: Db, opts: { to?: Date } = {}): Promise<{ sent: boolean; text: string; reason?: string }> {
  const text = reportText(await buildWeeklyReport(db, opts));
  if (!telegramReady()) {
    return { sent: false, text, reason: "Telegram isn't set up. Set TELEGRAM_BOT_TOKEN and TELEGRAM_OWNER_CHAT_ID in .env." };
  }
  await notifyOwner(text);
  return { sent: true, text };
}

const REPORT_KEY = "learn:report";
/** The report goes out on Monday from this hour (local time). If the PC is off, it goes out by Tuesday night. */
export const REPORT_HOUR = 8;

/**
 * Sends last week's report (Monday to Sunday) once a week, from Monday 08:00 in your time zone.
 * The worker checks every hour. Weeks with nothing to say are skipped.
 */
export async function runWeeklyReportIfDue(db: Db, now = new Date()): Promise<"sent" | "not due" | "already sent" | "nothing to report" | "no telegram"> {
  const settings = await getSettings(db);
  const local = DateTime.fromJSDate(now, { zone: settings.timezone });
  if (!local.isValid) return "not due";
  const week = `${local.weekYear}-W${String(local.weekNumber).padStart(2, "0")}`;
  if (local.weekday > 2 || (local.weekday === 1 && local.hour < REPORT_HOUR)) return "not due";
  const last = await getState<{ week: string }>(db, REPORT_KEY);
  if (last?.week === week) return "already sent";
  if (!telegramReady()) return "no telegram";

  const to = local.startOf("week").toJSDate(); // Monday 00:00 local
  const report = await buildWeeklyReport(db, { to });
  await setState(db, REPORT_KEY, { week, at: now.toISOString() });
  if (!report.posts && !report.previousPosts && !report.inbox.received) return "nothing to report";
  await notifyOwner(reportText(report));
  return "sent";
}
