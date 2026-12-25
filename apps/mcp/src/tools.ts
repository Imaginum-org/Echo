import { DateTime } from "luxon";
import {
  addText,
  addUrl,
  approvePost,
  buildWeeklyReport,
  draftFromText,
  editPost,
  enqueueDraft,
  formatWhen,
  getPublishers,
  getShort,
  matchesSchedule,
  MIN_LEAD_MINUTES,
  parseShortScript,
  pickTheme,
  PLATFORM_LABEL,
  rejectPost,
  reportText,
  schedulePublish,
  searchBrain,
  upcomingSlots,
  youtubeQuotaWarning,
} from "@mkt/core";
import {
  addEvent,
  contactCounts,
  countSuppressions,
  getPost,
  getSettings,
  insertPlannedPost,
  listInbox,
  listPosts,
  PLATFORMS,
  type Db,
  type InboxItem,
  type Platform,
  type Post,
  type PostStatus,
  type Settings,
} from "@mkt/db";
import { ToolProblem } from "./problem";

/**
 * The work behind each MCP tool, kept apart from the protocol so it can be tested against an
 * in-memory database. Every handler returns plain text the model can pass on; problems the user
 * can fix are thrown as ToolProblem with a plain explanation.
 */

/** The pg-boss methods the tools use (queueing a draft and its publish time). */
export interface JobQueue {
  send(name: string, data: object, options?: object): Promise<string | null>;
}

export interface ToolDeps {
  db: Db;
  /** Opened on first use, so read-only tools never touch the job queue. */
  boss: () => Promise<JobQueue>;
  now?: () => Date;
}

export { ToolProblem };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS: Record<PostStatus, string> = {
  drafting: "Being written",
  pending_review: "Waiting for review",
  needs_attention: "Needs your attention",
  approved: "Approved",
  rejected: "Rejected",
  publishing: "Publishing now",
  published: "Published",
  failed: "Failed",
  skipped: "Skipped",
};

const AUTOPILOT: Record<Settings["autopilot"], string> = {
  manual: "Manual approval: only posts you approve are published.",
  review_window: "Review window: drafts that pass the brand check publish at their slot unless you reject them. Flagged drafts wait for you.",
  full_auto: "Full auto: drafts that pass the brand check publish without review. Flagged drafts wait for you.",
};

/** What happens next for a post, in one sentence. */
function nextStep(post: Post, settings: Settings): string {
  switch (post.status) {
    case "drafting":
      return "Echo is writing it (the worker must be running).";
    case "pending_review":
      return settings.autopilot === "manual" ? "It needs your approval to publish." : "It publishes at its slot unless you reject it.";
    case "needs_attention":
      return "It won't publish unless you approve or edit it.";
    case "approved":
      return "It publishes at its slot.";
    case "published":
      return post.external_url ? `Live at ${post.external_url}` : "It's live.";
    case "failed":
      return `It couldn't be published: ${post.error ?? "unknown error"}`;
    case "skipped":
      return `It was skipped: ${post.error ?? ""}`;
    case "rejected":
      return "It won't be published.";
    default:
      return "";
  }
}

const oneLine = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

function postSummary(post: Post): string {
  if (!post.body) return "(not written yet)";
  if (post.platform === "youtube") {
    const s = parseShortScript(post.body);
    return oneLine(s.title || post.body, 90);
  }
  return oneLine(post.body, 90);
}

async function requirePost(db: Db, id: string): Promise<Post> {
  if (!UUID.test(id.trim())) throw new ToolProblem(`"${id}" isn't a post ID. Post IDs look like 0b9c7f0e-…; get_queue lists them.`);
  const post = await getPost(db, id.trim());
  if (!post) throw new ToolProblem(`No post has the ID ${id}. Use get_queue to find it.`);
  return post;
}

// ── Reading ────────────────────────────────────────────────────────────────

export async function getQueue(deps: ToolDeps, args: { days?: number; platform?: Platform; include_done?: boolean }): Promise<string> {
  const now = deps.now?.() ?? new Date();
  const days = Math.min(Math.max(args.days ?? 7, 1), 30);
  const settings = await getSettings(deps.db);
  const until = now.getTime() + days * 86_400_000;
  const all = await listPosts(deps.db, { from: new Date(now.getTime() - 3_600_000), limit: 500 });
  const done = new Set<PostStatus>(["published", "rejected", "skipped", "failed"]);
  const posts = all.filter(
    (p) =>
      p.slot_at.getTime() <= until &&
      (!args.platform || p.platform === args.platform) &&
      (args.include_done || !done.has(p.status) || p.slot_at.getTime() >= now.getTime()),
  );
  const head = `Autopilot: ${AUTOPILOT[settings.autopilot]} Times are in ${settings.timezone}.`;
  if (!posts.length) {
    return `${head}\n\nNothing planned in the next ${days} day(s)${args.platform ? ` for ${PLATFORM_LABEL[args.platform]}` : ""}. Add posting times on the dashboard's Brand page, or use draft_post.`;
  }
  const lines = posts.map(
    (p) => `- ${formatWhen(p.slot_at, settings.timezone)} · ${PLATFORM_LABEL[p.platform]} · ${STATUS[p.status]} · ${p.theme}\n  ${postSummary(p)}\n  id: ${p.id}`,
  );
  return `${head}\n\n${posts.length} post(s) in the next ${days} day(s):\n${lines.join("\n")}`;
}

export async function getPostDetails(deps: ToolDeps, args: { id: string }): Promise<string> {
  const post = await requirePost(deps.db, args.id);
  const settings = await getSettings(deps.db);
  const out = [
    `${PLATFORM_LABEL[post.platform]} post for ${formatWhen(post.slot_at, settings.timezone)} (${settings.timezone})`,
    `Status: ${STATUS[post.status]}. ${nextStep(post, settings)}`,
    `Theme: ${post.theme}`,
    `ID: ${post.id}`,
    "",
    post.body ? `Text:\n${post.body}` : "Text: not written yet.",
  ];
  if (post.check_notes.length) out.push("", "Brand check flagged:", ...post.check_notes.map((n) => `- ${n}`));
  if (post.error && post.status !== "failed" && post.status !== "skipped") out.push("", `Note: ${post.error}`);
  if (post.platform === "youtube") {
    const short = await getShort(deps.db, post.id);
    if (short?.video) out.push("", `Video: ${short.duration_s ? `${Math.round(short.duration_s)} seconds, ` : ""}watch it on the dashboard's Queue page.`);
    else if (short?.error) out.push("", `Video: couldn't be made: ${short.error}`);
    else if (post.body) out.push("", "Video: not made yet.");
  }
  const { rows: events } = await deps.db.query<{ kind: string; detail: { by?: string }; at: Date }>(
    "SELECT kind, detail, at FROM post_events WHERE post_id = $1 ORDER BY at DESC, id DESC LIMIT 6",
    [post.id],
  );
  if (events.length) {
    out.push(
      "",
      "Recent history:",
      ...events.map((e) => `- ${formatWhen(new Date(e.at), settings.timezone)}: ${e.kind.replace(/_/g, " ")}${e.detail?.by ? ` (by ${e.detail.by})` : ""}`),
    );
  }
  return out.join("\n");
}

const OPEN_INBOX: InboxItem["status"][] = ["drafting", "pending_review", "needs_attention", "approved"];
const INBOX_STATUS: Partial<Record<InboxItem["status"], string>> = {
  drafting: "Echo is writing a reply",
  pending_review: "Reply waiting for review",
  needs_attention: "Needs your attention",
  approved: "Reply about to be sent",
};
const KIND: Record<InboxItem["kind"], string> = { mention: "mention", reply: "reply", dm: "direct message", question: "question to the bot" };

export async function getInbox(deps: ToolDeps, args: { limit?: number }): Promise<string> {
  const limit = Math.min(Math.max(args.limit ?? 20, 1), 100);
  const settings = await getSettings(deps.db);
  const items = await listInbox(deps.db, { statuses: OPEN_INBOX, limit });
  if (!items.length) return "The inbox has nothing open. Everything has been answered or set aside.";
  const label = (p: string) => PLATFORM_LABEL[p as Platform] ?? p;
  const lines = items.map((i) =>
    [
      `- ${label(i.platform)} ${KIND[i.kind]}${i.place ? ` in ${i.place}` : ""} from ${i.author_name || "someone"} · ${formatWhen(i.received_at, settings.timezone)} · ${INBOX_STATUS[i.status] ?? i.status}`,
      `  Message: ${oneLine(i.text, 400)}`,
      i.reply ? `  Suggested reply: ${oneLine(i.reply, 400)}` : "  No reply suggested yet.",
      ...(i.check_notes.length ? [`  Check flagged: ${i.check_notes.join("; ")}`] : []),
    ].join("\n"),
  );
  return `${items.length} open message(s), newest first. Answer them on the dashboard's Inbox page or in Telegram.\n${lines.join("\n")}`;
}

export async function getSettingsSummary(deps: ToolDeps): Promise<string> {
  const s = await getSettings(deps.db);
  const b = s.brand;
  const pubs = getPublishers(deps.db);
  const connected = (
    await Promise.all(PLATFORMS.map(async (p) => ((await pubs[p].configured().catch(() => false)) ? PLATFORM_LABEL[p] : null)))
  ).filter(Boolean);
  const schedule = s.schedule.map((x) => `- ${PLATFORM_LABEL[x.platform]}: ${x.days.join(", ")} at ${x.time}`);
  const quota = youtubeQuotaWarning(s);
  const lines: (string | null)[] = [
    `Brand: ${b.name || "(no name yet)"}`,
    b.about ? `About: ${oneLine(b.about, 400)}` : null,
    `Voice: ${oneLine(b.voice, 300)}`,
    b.audience ? `Audience: ${oneLine(b.audience, 300)}` : null,
    b.offers ? `Offers: ${oneLine(b.offers, 300)}` : null,
    `Hashtags: at most ${b.maxHashtags} per post${b.bannedWords.length ? `. Banned words: ${b.bannedWords.join(", ")}` : ""}`,
    "",
    `Autopilot: ${AUTOPILOT[s.autopilot]}`,
    `Plans ${s.horizonDays} day(s) ahead. Time zone: ${s.timezone}.`,
    `Replies: ${s.engage.enabled ? `on; on the review window a suggested reply goes out ${s.engage.replyWindowMinutes} minutes after it reaches you` : "off"}.`,
    "",
    s.themes.length ? `Themes: ${s.themes.map((t) => `${t.name} (weight ${t.weight})`).join(", ")}` : "Themes: none yet.",
    schedule.length ? `Posting times:\n${schedule.join("\n")}` : "Posting times: none yet.",
    quota,
    "",
    `Connected platforms: ${connected.length ? connected.join(", ") : "none yet"}.`,
  ];
  return lines.filter((l): l is string => l !== null).join("\n");
}

// ── Brand brain ────────────────────────────────────────────────────────────

export async function searchBrandBrain(deps: ToolDeps, args: { query: string; limit?: number }): Promise<string> {
  const query = args.query.trim();
  if (!query) throw new ToolProblem("Give a few words to search for.");
  const limit = Math.min(Math.max(args.limit ?? 5, 1), 20);
  let hits: Awaited<ReturnType<typeof searchBrain>>;
  try {
    hits = await searchBrain(deps.db, query, limit);
  } catch (err) {
    throw new ToolProblem(
      `Searching needs the embedding model, and it didn't answer (${(err as Error).message}). Is Ollama running with nomic-embed-text?`,
    );
  }
  if (!hits.length) return "The brand brain is empty. Add notes or a web page with add_source, or on the dashboard's Brand brain page.";
  return [
    `${hits.length} passage(s) from the brand brain, closest first. Posts may only state facts found here or in the brand description.`,
    ...hits.map((h, i) => `\n[${i + 1}] ${h.title} (match ${Math.max(0, Math.round((1 - h.distance) * 100))}%)\n${h.content.trim().slice(0, 1200)}`),
  ].join("\n");
}

export async function addSource(deps: ToolDeps, args: { text?: string; url?: string; title?: string; max_pages?: number }): Promise<string> {
  const text = args.text?.trim();
  const url = args.url?.trim();
  if (!text === !url) throw new ToolProblem("Give either text or a url (not both).");
  try {
    if (text) {
      const title = args.title?.trim() || oneLine(text.split("\n")[0] ?? "Notes", 80);
      const { chunks } = await addText(deps.db, title, text);
      return `Added "${title}" to the brand brain (${chunks} passage${chunks === 1 ? "" : "s"}). New posts can use it from now on.`;
    }
    let parsed: URL;
    try {
      parsed = new URL(url!);
    } catch {
      throw new ToolProblem(`"${url}" isn't a web address. Use a full address starting with https://`);
    }
    if (!/^https?:$/.test(parsed.protocol)) throw new ToolProblem("Only http and https addresses can be read.");
    const { added, skipped } = await addUrl(deps.db, parsed.toString(), Math.min(Math.max(args.max_pages ?? 1, 1), 10));
    if (!added.length) {
      return `Nothing was added: ${skipped.length ? "the page had too little readable text, or didn't answer" : "no pages were read"}. Try pasting the text instead.`;
    }
    return [
      `Added ${added.length} page(s) to the brand brain:`,
      ...added.map((a) => `- ${a.title} (${a.chunks} passages)`),
      skipped.length ? `Skipped ${skipped.length} page(s) with too little text.` : "",
    ]
      .filter(Boolean)
      .join("\n");
  } catch (err) {
    if (err instanceof ToolProblem) throw err;
    const msg = (err as Error).message;
    if (/embed|ECONNREFUSED|fetch failed|11434/i.test(msg)) {
      throw new ToolProblem(`Adding to the brand brain needs the embedding model, and it didn't answer (${msg}). Is Ollama running?`);
    }
    throw new ToolProblem(`Couldn't add it: ${msg}`);
  }
}

// ── Posts ──────────────────────────────────────────────────────────────────

/** Reads "2027-01-04 09:00", "2027-01-04T09:00" (in the brand's time zone) or a full ISO time with an offset. */
export function parseWhen(input: string, timezone: string): Date | null {
  const raw = input.trim();
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const formats = ["yyyy-MM-dd HH:mm", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd H:mm"];
  if (hasZone) {
    const d = DateTime.fromISO(raw, { setZone: true });
    return d.isValid ? d.toJSDate() : null;
  }
  for (const f of formats) {
    const d = DateTime.fromFormat(raw, f, { zone: timezone });
    if (d.isValid) return d.toJSDate();
  }
  const iso = DateTime.fromISO(raw, { zone: timezone });
  return iso.isValid ? iso.toJSDate() : null;
}

async function postAt(db: Db, platform: Platform, at: Date): Promise<Post | null> {
  const { rows } = await db.query<Post>("SELECT * FROM posts WHERE platform = $1 AND slot_at = $2", [platform, at.toISOString()]);
  return rows[0] ?? null;
}

function scheduleFor(settings: Settings, platform: Platform): string {
  const lines = settings.schedule.filter((s) => s.platform === platform).map((s) => `${s.days.join(", ")} at ${s.time}`);
  return lines.length ? lines.join("; ") : "none";
}

export async function draftPost(
  deps: ToolDeps,
  args: { platform: Platform; time?: string; theme?: string; text?: string },
): Promise<string> {
  const now = deps.now?.() ?? new Date();
  const settings = await getSettings(deps.db);
  const label = PLATFORM_LABEL[args.platform];
  if (!settings.schedule.some((s) => s.platform === args.platform)) {
    throw new ToolProblem(`${label} has no posting times yet. Add one on the dashboard's Brand page (for example "${args.platform}: mon 09:00"), then try again.`);
  }

  let slotAt: Date;
  if (args.time) {
    const at = parseWhen(args.time, settings.timezone);
    if (!at) throw new ToolProblem(`Couldn't read the time "${args.time}". Use YYYY-MM-DD HH:MM in ${settings.timezone}.`);
    if (at.getTime() <= now.getTime()) throw new ToolProblem(`${formatWhen(at, settings.timezone)} has already passed.`);
    if (!matchesSchedule(settings, args.platform, at)) {
      throw new ToolProblem(
        `${label} has no posting time at ${formatWhen(at, settings.timezone)} (${settings.timezone}). Its times are: ${scheduleFor(settings, args.platform)}. Pick one of those, or add the time on the Brand page.`,
      );
    }
    slotAt = at;
  } else {
    const candidates = upcomingSlots(settings, now, 60).filter((s) => s.platform === args.platform);
    let free: Date | undefined;
    for (const c of candidates) {
      if (!(await postAt(deps.db, args.platform, c.slotAt))) {
        free = c.slotAt;
        break;
      }
    }
    if (!free) throw new ToolProblem(`Every ${label} slot in the next 60 days already has a post. Use edit_post to change one.`);
    slotAt = free;
  }

  const existing = await postAt(deps.db, args.platform, slotAt);
  if (existing) {
    throw new ToolProblem(
      `That ${label} slot (${formatWhen(slotAt, settings.timezone)}) already has a post: ${existing.id} (${STATUS[existing.status]}). Use edit_post to change its text, or leave out the time to use the next free slot.`,
    );
  }
  const text = args.text?.trim();
  const theme =
    args.theme?.trim() || (text ? "Written in chat" : pickTheme(settings.themes, [], undefined).name) || "Something useful from our own material";
  if (!text && slotAt.getTime() - now.getTime() < MIN_LEAD_MINUTES * 60_000) {
    throw new ToolProblem(`That slot is less than ${MIN_LEAD_MINUTES} minutes away, too soon for Echo to write and check a post. Give the text yourself, or pick a later slot.`);
  }

  const post = await insertPlannedPost(deps.db, { platform: args.platform, slotAt, theme });
  if (!post) throw new ToolProblem("Another post took that slot a moment ago. Try again.");
  const boss = await deps.boss();
  const when = formatWhen(slotAt, settings.timezone);

  if (!text) {
    await addEvent(deps.db, post.id, "planned", { theme, by: "mcp" });
    await enqueueDraft(boss as never, post.id);
    await schedulePublish(boss as never, post.id, slotAt);
    return `Planned a ${label} post for ${when} (${settings.timezone}) on "${theme}". Echo writes it within a few minutes if the worker is running, then it goes to review like any other draft. ID: ${post.id}. Check it with get_post.`;
  }

  await addEvent(deps.db, post.id, "planned", { theme, by: "mcp" });
  const { post: saved, issues } = await draftFromText(deps.db, post.id, text, "mcp");
  await schedulePublish(boss as never, post.id, slotAt);
  if (!saved) throw new ToolProblem("The post disappeared while it was being saved. Try again.");
  const lines = [
    `Saved as a ${label} draft for ${when} (${settings.timezone}). ID: ${saved.id}.`,
    `Status: ${STATUS[saved.status]}. ${nextStep(saved, settings)}`,
  ];
  if (issues.length) lines.push("The checks flagged:", ...issues.map((i) => `- ${i}`), "Fix it with edit_post, or approve it as it is.");
  if (saved.platform === "youtube" && saved.error) lines.push(`Video: ${saved.error}`);
  return lines.join("\n");
}

function notChangeable(post: Post, action: string): ToolProblem {
  const why: Partial<Record<PostStatus, string>> = {
    drafting: "Echo is still writing it. Try again in a few minutes.",
    publishing: "It's being published right now.",
    published: `It's already published${post.external_url ? ` (${post.external_url})` : ""}.`,
    rejected: "It was rejected. Regenerate it on the dashboard to get a new draft.",
    failed: "It failed to publish. See get_post for the reason.",
    skipped: "Its slot was skipped.",
    approved: "It's already approved.",
  };
  return new ToolProblem(`Can't ${action} this post: ${why[post.status] ?? `it is ${STATUS[post.status].toLowerCase()}.`}`);
}

export async function editPostText(deps: ToolDeps, args: { id: string; text: string }): Promise<string> {
  const current = await requirePost(deps.db, args.id);
  const text = args.text.trim();
  if (!text) throw new ToolProblem("The new text is empty.");
  const settings = await getSettings(deps.db);
  const { post, issues } = await editPost(deps.db, current.id, text, "mcp");
  if (!post) throw notChangeable(current, "edit");
  const when = formatWhen(post.slot_at, settings.timezone);
  const out = issues.length
    ? [`Saved, but it breaks these rules, so it won't publish until it's fixed:`, ...issues.map((i) => `- ${i}`)]
    : [`Saved. Your edit counts as approval: it publishes on ${PLATFORM_LABEL[post.platform]} at ${when}.`];
  if (post.platform === "youtube") out.push("If the on-screen lines changed, the video is made again within a minute (the worker must be running).");
  return out.join("\n");
}

export async function approve(deps: ToolDeps, args: { id: string }): Promise<string> {
  const current = await requirePost(deps.db, args.id);
  const settings = await getSettings(deps.db);
  const post = await approvePost(deps.db, current.id, "mcp");
  if (!post) throw notChangeable(current, "approve");
  const flagged = current.status === "needs_attention" && current.check_notes.length ? ` It was flagged (${current.check_notes.join("; ")}); you approved it anyway.` : "";
  return `Approved. It publishes on ${PLATFORM_LABEL[post.platform]} at ${formatWhen(post.slot_at, settings.timezone)} (${settings.timezone}).${flagged}`;
}

export async function reject(deps: ToolDeps, args: { id: string }): Promise<string> {
  const current = await requirePost(deps.db, args.id);
  const post = await rejectPost(deps.db, current.id, "mcp");
  if (!post) throw notChangeable(current, "reject");
  return `Rejected. The ${PLATFORM_LABEL[post.platform]} post won't be published. Its slot stays empty unless you regenerate it on the dashboard.`;
}

// ── Optional: insights and contacts ────────────────────────────────────────

export async function getInsights(deps: ToolDeps): Promise<string> {
  const report = await buildWeeklyReport(deps.db, { to: deps.now?.() ?? new Date() });
  return reportText(report);
}

/** Counts only. Never names, addresses or any other personal detail. */
export async function getContactsSummary(deps: ToolDeps): Promise<string> {
  const counts = await contactCounts(deps.db);
  const suppressed = await countSuppressions(deps.db);
  const lines = Object.entries(counts.channels).map(
    ([channel, c]) => `- ${channel === "email" ? "Email" : channel === "telegram" ? "Telegram" : "Discord"}: ${c.subscribed} subscribed, ${c.pending} waiting to confirm, ${c.unsubscribed} unsubscribed`,
  );
  return [
    `${counts.total} contact(s) in all. Only people who opted in are messaged.`,
    ...lines,
    `${suppressed} email address(es) on the do-not-mail list.`,
  ].join("\n");
}
