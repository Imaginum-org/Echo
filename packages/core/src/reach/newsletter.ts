import type { PgBoss } from "pg-boss";
import { DateTime } from "luxon";
import { z } from "zod";
import { completeJson } from "@mkt/ai";
import { createMailer, smtpProblems, type Mailer, MailError } from "@mkt/connectors";
import {
  claimDeliveries,
  deliveryCounts,
  failStaleDeliveries,
  finishDelivery,
  getContact,
  getIssue,
  getIssueForSlot,
  getNewsletterSettings,
  getSettings,
  insertIssue,
  lastSentIssue,
  lastSlotIssue,
  listDueIssues,
  listEmailSubscribers,
  publishedPostsBetween,
  seedDeliveries,
  suppressEmail,
  updateIssue,
  type DeliveryChannel,
  type IssueStatus,
  type NewsletterIssue,
  type NewsletterSettings,
  type Settings,
  type Db,
} from "@mkt/db";
import { searchBrain } from "../brain";
import { selfCheck } from "../checker";
import { publicUrl } from "../media";
import { formatWhen, notifyOwner } from "../review";
import { contextBlock } from "../writer";
import { canEmail } from "./consent";
import { sendDigest, type DigestSenders } from "./digest";
import { markdownLinks } from "./markdown";
import { enqueueNewsletterDraft, scheduleNewsletterSend } from "./queues";
import { renderIssueEmail } from "./render";
import { signToken } from "./tokens";

/** Each recipient is tried at most this many times when the mail server says "try later". */
export const MAX_DELIVERY_ATTEMPTS = 3;
/** With no issue sent yet, the first one covers posts from this far back. */
const FIRST_ISSUE_LOOKBACK_MS = 30 * 86400_000;
/** The Newsletter page; the Windows app runs the dashboard on whatever port is free and says so in ECHO_DASHBOARD_URL. */
const dashboard = () => `${(process.env.ECHO_DASHBOARD_URL || "http://localhost:3000").replace(/\/+$/, "")}/newsletter`;

// ── Cadence ────────────────────────────────────────────────────────────────

const WEEKDAY: Record<NewsletterSettings["day"], number> = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };

/**
 * The next send time after `after`, in the main settings' time zone. Fortnightly issues keep at
 * least 13 days after the previous slot.
 */
export function nextIssueSlot(ns: NewsletterSettings, timezone: string, after: Date, previousSlot?: Date | null): Date {
  const [hour, minute] = ns.time.split(":").map(Number) as [number, number];
  const start = DateTime.fromJSDate(after, { zone: timezone });
  if (ns.cadence === "monthly") {
    let t = start.set({ day: ns.monthDay, hour, minute, second: 0, millisecond: 0 });
    if (t <= start) t = t.plus({ months: 1 }).set({ day: ns.monthDay });
    return t.toJSDate();
  }
  let t = start.set({ hour, minute, second: 0, millisecond: 0 });
  t = t.plus({ days: (WEEKDAY[ns.day] - t.weekday + 7) % 7 });
  if (t <= start) t = t.plus({ weeks: 1 });
  if (ns.cadence === "fortnightly" && previousSlot) {
    const earliest = previousSlot.getTime() + 13 * 86400_000;
    while (t.toMillis() < earliest) t = t.plus({ weeks: 1 });
  }
  return t.toJSDate();
}

// ── What stops sending ─────────────────────────────────────────────────────

/** Everything that must be fixed before an issue can go out, in plain words. Empty: ready. */
export function sendBlockers(ns: NewsletterSettings, env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (!publicUrl(env)) {
    out.push("PUBLIC_URL isn't set. Every email needs a working unsubscribe link, and the public server that answers it needs a public address.");
  }
  if (!env.APP_SECRET || env.APP_SECRET.length < 16) out.push("APP_SECRET isn't set, so unsubscribe links can't be signed.");
  out.push(...smtpProblems(env));
  if (!ns.postalAddress.trim()) out.push("Add your postal address in the newsletter settings. Anti-spam laws require it in every email.");
  return out;
}

// ── Drafting ───────────────────────────────────────────────────────────────

const IssueSchema = z.object({
  subject: z.string().min(1),
  preheader: z.string().default(""),
  body: z.string().min(1),
});
export type IssueDraft = z.infer<typeof IssueSchema>;

type PostRow = Awaited<ReturnType<typeof publishedPostsBetween>>[number];

function brief(s: Settings): string {
  const b = s.brand;
  return [
    b.name && `Brand: ${b.name}`,
    b.about && `About: ${b.about}`,
    `Voice: ${b.voice}`,
    b.audience && `Audience: ${b.audience}`,
    b.offers && `Offers: ${b.offers}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export interface IssueInput {
  settings: Settings;
  newsletter: NewsletterSettings;
  posts: PostRow[];
  context: { title: string; content: string }[];
}

/** Asks the model for an issue: subject, preheader and a Markdown body. */
export async function writeIssue(input: IssueInput): Promise<IssueDraft> {
  const { settings, newsletter, posts } = input;
  const list = posts.length
    ? posts
        .map(
          (p, i) =>
            `(${i + 1}) ${DateTime.fromJSDate(new Date(p.published_at), { zone: settings.timezone }).toFormat("d LLL")} on ${p.platform}${p.external_url ? ` (${p.external_url})` : ""}:\n${p.body.slice(0, 1200)}`,
        )
        .join("\n\n")
    : "(No posts were published since the last issue. Write a short issue from the brand material only.)";
  const draft = await completeJson(IssueSchema, {
    system: `You write an email newsletter for a brand, in its own voice.
${brief(settings)}

Rules:
- Use only facts found in the brand description, the posts or the context. Never invent numbers, quotes, customers, dates, prices or links.
- Links: only addresses that appear in the posts, the brand description or the context.
- The body is Markdown: a short intro, then a few short sections (## headings) or a list, then one closing line. 150 to 400 words.
- No images, no tables, no HTML, no emoji walls, no hashtags, no fake urgency.${settings.brand.bannedWords.length ? `\n- Never use these words: ${settings.brand.bannedWords.join(", ")}.` : ""}
- Subject: under 70 characters, specific, no clickbait. Preheader: one sentence under 110 characters that adds to the subject.
- Don't add a greeting with a name, a sign-off with a name, an unsubscribe line or an address; those are added for you. Never say you are an AI.
- Reply with JSON only: {"subject": "...", "preheader": "...", "body": "<markdown>"}`,
    prompt: `${newsletter.voiceNotes.trim() ? `Notes on voice for the intro: ${newsletter.voiceNotes.trim()}\n\n` : ""}Posts published since the last issue:
${list}

Context from the brand's own material:
${contextBlock({ settings, context: input.context })}

Write the issue now.`,
    maxTokens: 2500,
  });
  return { subject: draft.subject.trim(), preheader: draft.preheader.trim(), body: draft.body.trim() };
}

const PLACEHOLDER = /\[[^\]]*(insert|link|name|date|your)[^\]]*\]|\{\{|TODO|lorem ipsum/i;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Fixed checks for an issue (no model needed): length, banned words, placeholders, images, and
 * links that aren't in your posts or material. Returns the problems found.
 */
export function checkIssue(d: IssueDraft, opts: { bannedWords: string[]; allowedLinks?: string[] }): string[] {
  const issues: string[] = [];
  if (!d.subject.trim()) issues.push("The subject is empty.");
  if (d.subject.length > 120) issues.push(`The subject has ${d.subject.length} characters; keep it under 120.`);
  if (d.preheader.length > 160) issues.push(`The preheader has ${d.preheader.length} characters; keep it under 160.`);
  if (!d.body.trim()) issues.push("The body is empty.");
  const all = `${d.subject}\n${d.preheader}\n${d.body}`;
  for (const word of opts.bannedWords.map((w) => w.trim()).filter(Boolean)) {
    if (new RegExp(`(^|\\W)${escapeRe(word)}(\\W|$)`, "i").test(all)) issues.push(`Uses a banned word: "${word}".`);
  }
  if (PLACEHOLDER.test(all)) issues.push("Contains a placeholder that was never filled in.");
  if (/\bas an ai\b|\blanguage model\b/i.test(all)) issues.push("Mentions being an AI.");
  if (/!\[[^\]]*\]\(/.test(d.body)) issues.push("Has an image. Issues carry no images, so it won't show.");
  if (/<\/?[a-z][^>]*>/i.test(d.body)) issues.push("Has HTML tags. Use Markdown only.");
  if (opts.allowedLinks) {
    const allowed = new Set(opts.allowedLinks.map((u) => u.replace(/\/+$/, "")));
    for (const link of markdownLinks(d.body)) {
      if (!allowed.has(link.replace(/\/+$/, ""))) issues.push(`Links to ${link}, which isn't in your posts or material.`);
    }
  }
  return issues;
}

const URL_RE = /https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?]/g;

/** Creates an issue for the next cadence slot (when the newsletter is on and that slot is free), or an extra one. */
export async function createIssueNow(db: Db, now = new Date()): Promise<NewsletterIssue> {
  const [settings, ns] = await Promise.all([getSettings(db), getNewsletterSettings(db)]);
  const coversFrom = await defaultCoversFrom(db, now);
  if (ns.enabled) {
    const slot = nextIssueSlot(ns, settings.timezone, now, (await lastSlotIssue(db))?.slot_at);
    if (!(await getIssueForSlot(db, slot))) {
      const issue = await insertIssue(db, { slotAt: slot, scheduledAt: slot, coversFrom });
      if (issue) return issue;
    }
  }
  return (await insertIssue(db, { coversFrom }))!;
}

async function defaultCoversFrom(db: Db, now: Date): Promise<Date> {
  const last = await lastSentIssue(db);
  return last?.sent_at ? new Date(last.sent_at) : new Date(now.getTime() - FIRST_ISSUE_LOOKBACK_MS);
}

/**
 * Writes an issue that's in "drafting", checks it, and moves it on according to the autopilot level:
 * manual waits for approval, review window goes out at its time unless rejected, full auto sends.
 * A flagged issue, or one with no send time, always waits for you.
 */
export async function runNewsletterDraft(
  db: Db,
  boss: Pick<PgBoss, "send" | "getQueue" | "createQueue">,
  issueId: string,
  now = new Date(),
): Promise<boolean> {
  const issue = await getIssue(db, issueId);
  if (!issue || issue.status !== "drafting") return false;
  const [settings, ns] = await Promise.all([getSettings(db), getNewsletterSettings(db)]);
  const from = issue.covers_from ? new Date(issue.covers_from) : await defaultCoversFrom(db, now);
  const posts = await publishedPostsBetween(db, from, now);
  const query = posts.length ? posts.map((p) => p.body.slice(0, 300)).join("\n") : settings.brand.about || settings.brand.name;
  const context = query
    ? (await searchBrain(db, query, 6).catch(() => [])).map((c) => ({ title: c.title, content: c.content }))
    : [];
  if (!posts.length && !context.length && !settings.brand.about.trim()) {
    await updateIssue(
      db,
      issueId,
      {
        status: "needs_attention",
        covers_from: from,
        covers_to: now,
        error: "There's nothing to write about yet: no posts were published since the last issue, and the brand brain and brand description are empty. Write this issue yourself, or add material and choose Write it again.",
      },
      ["drafting"],
    );
    return true;
  }

  let draft: IssueDraft;
  try {
    draft = await writeIssue({ settings, newsletter: ns, posts, context });
  } catch (err) {
    await updateIssue(db, issueId, { error: `Last draft attempt failed: ${(err as Error).message}` }, ["drafting"]);
    throw err;
  }
  const allowedLinks = [
    ...posts.map((p) => p.external_url).filter((u): u is string => Boolean(u)),
    ...posts.flatMap((p) => p.body.match(URL_RE) ?? []),
    ...`${settings.brand.about}\n${settings.brand.offers}`.match(URL_RE) ?? [],
    ...context.flatMap((c) => c.content.match(URL_RE) ?? []),
  ];
  const notes = checkIssue(draft, { bannedWords: settings.brand.bannedWords, allowedLinks });
  const postContext = posts.map((p) => ({ title: `Published post on ${p.platform}`, content: `${p.body}${p.external_url ? `\n${p.external_url}` : ""}` }));
  try {
    const check = await selfCheck(settings, `${draft.subject}\n\n${draft.body}`, [...postContext, ...context]);
    if (!check.pass) notes.push(...(check.issues.length ? check.issues : ["The brand check didn't pass it."]));
  } catch (err) {
    notes.push(`The brand check couldn't run: ${(err as Error).message}`);
  }

  const scheduled = issue.scheduled_at ? new Date(issue.scheduled_at) : null;
  let status: IssueStatus;
  if (notes.length || !scheduled) status = "needs_attention";
  else if (settings.autopilot === "manual") status = "needs_attention";
  else if (settings.autopilot === "review_window") status = "pending_review";
  else status = "approved";
  // A send time that already passed (the draft took long, or the PC was off) moves to now.
  const sendAt = scheduled && scheduled < now ? now : scheduled;
  const saved = await updateIssue(
    db,
    issueId,
    {
      ...draft,
      check_notes: notes,
      status,
      covers_from: from,
      covers_to: now,
      error: null,
      ...(sendAt ? { scheduled_at: sendAt } : {}),
    },
    ["drafting"],
  );
  if (!saved) return false;
  if (sendAt && (status === "pending_review" || status === "approved")) {
    await scheduleNewsletterSend(boss, issueId, sendAt);
  }
  const subscribers = (await listEmailSubscribers(db)).length;
  const when = sendAt ? formatWhen(sendAt, settings.timezone) : "";
  const next = notes.length
    ? "The checks flagged it, so it won't go out until you approve it."
    : !sendAt
      ? "It waits for you: approve it to send now, or schedule it."
      : status === "needs_attention"
        ? `It needs your approval to go out (planned for ${when}).`
        : status === "pending_review"
          ? `It goes out ${when} to ${subscribers} subscriber(s) unless you reject it.`
          : `It goes out ${when} to ${subscribers} subscriber(s).`;
  const blockers = sendBlockers(ns);
  await notifyOwner(
    `Newsletter draft ready: "${draft.subject}"\n\n${next}${blockers.length ? `\n\nBefore it can be sent: ${blockers.join(" ")}` : ""}${notes.length ? `\n\nFlagged:\n${notes.map((n) => `• ${n}`).join("\n")}` : ""}\n\nRead or change it on the dashboard: ${dashboard()}/${issueId}`,
  );
  return true;
}

// ── Owner actions ──────────────────────────────────────────────────────────

const EDITABLE: IssueStatus[] = ["needs_attention", "pending_review", "approved", "failed", "rejected"];

/** Saves your edits. Fixed checks run again; an issue with problems waits for you. */
export async function editIssue(
  db: Db,
  id: string,
  d: IssueDraft,
): Promise<{ issue: NewsletterIssue | null; issues: string[] }> {
  const settings = await getSettings(db);
  const draft = { subject: d.subject.trim(), preheader: d.preheader.trim(), body: d.body.trim() };
  const issues = checkIssue(draft, { bannedWords: settings.brand.bannedWords });
  const current = await getIssue(db, id);
  if (!current || !EDITABLE.includes(current.status)) return { issue: null, issues };
  const status: IssueStatus =
    issues.length && (current.status === "pending_review" || current.status === "approved") ? "needs_attention" : current.status;
  const issue = await updateIssue(db, id, { ...draft, check_notes: issues, status, error: current.status === "failed" ? current.error : null }, EDITABLE);
  return { issue, issues };
}

/**
 * Approves an issue to go out at `at` (or its planned time, or now) and queues the send. Returns
 * the problems that stop it, if any; nothing changes then.
 */
export async function approveIssue(
  db: Db,
  boss: Pick<PgBoss, "send" | "getQueue" | "createQueue">,
  id: string,
  opts: { at?: Date; now?: Date; env?: NodeJS.ProcessEnv } = {},
): Promise<{ issue: NewsletterIssue | null; problems: string[] }> {
  const now = opts.now ?? new Date();
  const issue = await getIssue(db, id);
  if (!issue) return { issue: null, problems: ["That issue doesn't exist."] };
  if (!["needs_attention", "pending_review", "approved", "failed"].includes(issue.status)) {
    return { issue, problems: ["This issue can't be approved any more."] };
  }
  const settings = await getSettings(db);
  const problems = checkIssue(issue, { bannedWords: settings.brand.bannedWords });
  problems.push(...sendBlockers(await getNewsletterSettings(db), opts.env));
  if (problems.length) return { issue, problems };
  const planned = issue.scheduled_at ? new Date(issue.scheduled_at) : null;
  const at = opts.at ?? (planned && planned > now ? planned : now);
  const updated = await updateIssue(
    db,
    id,
    { status: "approved", scheduled_at: at < now ? now : at, error: null },
    ["needs_attention", "pending_review", "approved", "failed"],
  );
  if (updated) {
    await scheduleNewsletterSend(boss, id, at < now ? now : at);
  }
  return { issue: updated, problems: [] };
}

export async function rejectIssue(db: Db, id: string): Promise<NewsletterIssue | null> {
  return updateIssue(db, id, { status: "rejected" }, ["drafting", "needs_attention", "pending_review", "approved", "failed"]);
}

/** Throws the draft away and writes it again from the latest posts. */
export async function redraftIssue(db: Db, boss: Pick<PgBoss, "send" | "getQueue" | "createQueue">, id: string): Promise<NewsletterIssue | null> {
  const issue = await updateIssue(db, id, { status: "drafting", check_notes: [], error: null }, ["needs_attention", "pending_review", "rejected"]);
  if (issue) {
    await enqueueNewsletterDraft(boss, id);
  }
  return issue;
}

// ── Sending ────────────────────────────────────────────────────────────────

export interface SendDeps {
  mailer?: Mailer;
  /** Waits between batches; tests pass one that returns at once. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  /** Aborted when the worker stops; sending pauses and resumes on the next run. */
  signal?: AbortSignal;
  /** Sends the Telegram and Discord digests; tests pass fakes. */
  digestSenders?: DigestSenders;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

export interface SendResult {
  outcome: "sent" | "not_due" | "stopped" | "paused" | "failed";
  sent: number;
  failed: number;
  skipped: number;
}

/** The unsubscribe link for a contact. */
export function unsubscribeUrl(contactId: string, env: NodeJS.ProcessEnv = process.env): string {
  return `${publicUrl(env)}/unsubscribe?token=${signToken("unsubscribe", contactId, { env })}`;
}

/** Saves the issue's totals (all channels) and returns the counts for one channel. */
async function refreshCounts(db: Db, issueId: string, channel: DeliveryChannel = "email") {
  const all = await deliveryCounts(db, issueId);
  await updateIssue(db, issueId, { recipients: all.total, sent_count: all.sent, failed_count: all.failed, skipped_count: all.skipped });
  return deliveryCounts(db, issueId, channel);
}

/**
 * Sends an issue to every confirmed email subscriber, in batches with a pause between them. Each
 * person has one delivery row per issue and a row is claimed before sending, so nobody gets the
 * same issue twice, even if the job runs again. Someone who unsubscribed after the issue started
 * is skipped. Run it again after a stop and it carries on where it left off.
 */
export async function runNewsletterSend(db: Db, issueId: string, deps: SendDeps = {}): Promise<SendResult> {
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? defaultSleep;
  const env = deps.env ?? process.env;
  const result: SendResult = { outcome: "sent", sent: 0, failed: 0, skipped: 0 };
  const issue = await getIssue(db, issueId);
  if (!issue) return { ...result, outcome: "stopped" };
  const [settings, ns] = await Promise.all([getSettings(db), getNewsletterSettings(db)]);
  const sendable = issue.status === "approved" || issue.status === "sending" || (issue.status === "pending_review" && settings.autopilot !== "manual");
  if (!sendable) return { ...result, outcome: "stopped" };
  // Moved to a later time since this job was queued: a newer job sends it then.
  if (issue.status !== "sending" && issue.scheduled_at && new Date(issue.scheduled_at).getTime() > now().getTime() + 60_000) {
    return { ...result, outcome: "not_due" };
  }
  const blockers = sendBlockers(ns, env);
  if (blockers.length) {
    await updateIssue(db, issueId, { status: "failed", error: `Not sent: ${blockers.join(" ")}` });
    await notifyOwner(`Newsletter "${issue.subject}" wasn't sent: ${blockers.join(" ")}`);
    return { ...result, outcome: "failed" };
  }
  const claimed = await updateIssue(
    db,
    issueId,
    { status: "sending", started_at: issue.started_at ?? now(), error: null },
    ["approved", "pending_review", "sending"],
  );
  if (!claimed) return { ...result, outcome: "stopped" };

  await failStaleDeliveries(db, issueId, new Date(now().getTime() - 5 * 60_000));
  // New subscribers who confirmed before the issue finished get it too.
  await seedDeliveries(db, issueId, (await listEmailSubscribers(db)).map((c) => c.id));
  await refreshCounts(db, issueId);

  const mailer = deps.mailer ?? createMailer(env);
  const brandName = settings.brand.name;
  const stop = async (error: string) => {
    await updateIssue(db, issueId, { status: "failed", error });
    await refreshCounts(db, issueId);
    await notifyOwner(`Newsletter "${issue.subject}" stopped: ${error}\n\nFix it, then choose Retry on the dashboard: ${dashboard()}/${issueId}`);
    return { ...result, outcome: "failed" as const };
  };

  try {
    let transientInARow = 0;
    for (;;) {
      if (deps.signal?.aborted) return { ...result, outcome: "paused" };
      const batch = await claimDeliveries(db, issueId, ns.batchSize, now());
      if (!batch.length) {
        // Rows a stopped worker left in "sending" turn into failures after 5 minutes, so the issue can finish.
        await failStaleDeliveries(db, issueId, new Date(now().getTime() - 5 * 60_000));
        const c = await refreshCounts(db, issueId);
        if (c.queued === 0 && c.sending === 0) break;
        // Only retries that aren't due yet are left: wait for the first one.
        const wait = c.nextAttemptAt ? Math.max(1000, c.nextAttemptAt.getTime() - now().getTime()) : ns.batchPauseSeconds * 1000;
        await sleep(Math.min(wait, 15 * 60_000), deps.signal);
        continue;
      }
      for (const d of batch) {
        const contact = d.contact_id ? await getContact(db, d.contact_id) : null;
        if (!contact || !(await canEmail(db, contact))) {
          await finishDelivery(db, d.id, {
            status: "skipped",
            error: contact ? "No confirmed email consent any more (unsubscribed or suppressed)." : "The contact was deleted.",
          });
          result.skipped++;
          continue;
        }
        const unsub = unsubscribeUrl(contact.id, env);
        const email = renderIssueEmail({
          subject: issue.subject,
          preheader: issue.preheader,
          body: issue.body,
          brandName,
          brandColor: settings.brand.color,
          postalAddress: ns.postalAddress,
          unsubscribeUrl: unsub,
        });
        try {
          const info = await mailer.send({
            to: contact.email!,
            subject: email.subject,
            text: email.text,
            html: email.html,
            fromName: ns.fromName || undefined,
            replyTo: ns.replyTo || undefined,
            headers: {
              "List-Unsubscribe": `<${unsub}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          });
          await finishDelivery(db, d.id, { status: "sent", messageId: info.messageId });
          result.sent++;
          transientInARow = 0;
        } catch (err) {
          const e = err instanceof MailError ? err : new MailError("transient", (err as Error).message);
          if (e.kind === "fatal") {
            await finishDelivery(db, d.id, { status: "queued", error: e.message, nextAttemptAt: now(), refundAttempt: true });
            await releaseClaimed(db, batch.slice(batch.indexOf(d) + 1).map((x) => x.id), now());
            return await stop(e.message);
          }
          if (e.kind === "transient") {
            transientInARow++;
            if (transientInARow >= 3) {
              await finishDelivery(db, d.id, { status: "queued", error: e.message, nextAttemptAt: now(), refundAttempt: true });
              await releaseClaimed(db, batch.slice(batch.indexOf(d) + 1).map((x) => x.id), now());
              return await stop(`The mail server failed three times in a row. Last error: ${e.message}`);
            }
            if (d.attempts < MAX_DELIVERY_ATTEMPTS) {
              await finishDelivery(db, d.id, {
                status: "queued",
                error: e.message,
                nextAttemptAt: new Date(now().getTime() + 2 ** d.attempts * 60_000),
              });
              continue;
            }
          }
          await finishDelivery(db, d.id, { status: "failed", error: e.message });
          result.failed++;
          // A hard "no such mailbox" bounce: stop mailing that address.
          if (e.kind === "permanent" && e.responseCode && e.responseCode >= 550 && e.responseCode <= 553) {
            await suppressEmail(db, contact.email!, "bounced");
          }
        }
      }
      const c = await refreshCounts(db, issueId);
      if (c.queued === 0 && c.sending === 0) break;
      await sleep(ns.batchPauseSeconds * 1000, deps.signal);
    }
  } finally {
    if (!deps.mailer) mailer.close();
  }

  // The optional chat digest, after the emails.
  for (const channel of ["telegram", "discord"] as const) {
    if (!ns.digest[channel]) continue;
    const finished = await sendDigest(db, claimed, channel, { senders: deps.digestSenders, sleep, now, signal: deps.signal });
    if (!finished) return { ...result, outcome: "paused" };
  }

  await refreshCounts(db, issueId);
  const c = await deliveryCounts(db, issueId);
  await updateIssue(db, issueId, { status: "sent", sent_at: now() }, ["sending"]);
  await notifyOwner(
    `Newsletter "${issue.subject}" went out: ${c.sent} sent${c.failed ? `, ${c.failed} failed` : ""}${c.skipped ? `, ${c.skipped} skipped` : ""}.`,
  );
  return { ...result, outcome: "sent" };
}

/** Puts claimed but untried deliveries back in the queue without counting an attempt. */
async function releaseClaimed(db: Db, ids: string[], at: Date): Promise<void> {
  for (const id of ids) await finishDelivery(db, id, { status: "queued", error: "Not tried: sending stopped.", nextAttemptAt: at, refundAttempt: true });
}

/** Re-queues sends that should be running but have no job (after a restart, say). */
export async function resumeDueIssues(
  db: Db,
  boss: Pick<PgBoss, "send" | "getQueue" | "createQueue">,
  now = new Date(),
): Promise<number> {
  const settings = await getSettings(db);
  const due = (await listDueIssues(db, now)).filter(
    (i) => i.status !== "pending_review" || settings.autopilot !== "manual",
  );
  for (const i of due) await scheduleNewsletterSend(boss, i.id);
  return due.length;
}

/**
 * The cadence job: drafts the next issue when its send time is within the draft lead time and it
 * has no issue yet. Nothing is drafted when no posts went out since the last issue.
 */
export async function runNewsletterPlan(
  db: Db,
  boss: Pick<PgBoss, "send" | "getQueue" | "createQueue">,
  now = new Date(),
): Promise<{ drafted: NewsletterIssue | null; nextSlot: Date | null; resumed: number }> {
  const resumed = await resumeDueIssues(db, boss, now);
  const [settings, ns] = await Promise.all([getSettings(db), getNewsletterSettings(db)]);
  if (!ns.enabled) return { drafted: null, nextSlot: null, resumed };
  const slot = nextIssueSlot(ns, settings.timezone, now, (await lastSlotIssue(db))?.slot_at);
  if (slot.getTime() - now.getTime() > ns.draftLeadHours * 3600_000) return { drafted: null, nextSlot: slot, resumed };
  if (await getIssueForSlot(db, slot)) return { drafted: null, nextSlot: slot, resumed };
  const coversFrom = await defaultCoversFrom(db, now);
  if (!(await publishedPostsBetween(db, coversFrom, now, 1)).length) return { drafted: null, nextSlot: slot, resumed };
  const issue = await insertIssue(db, { slotAt: slot, scheduledAt: slot, coversFrom });
  if (issue) {
    await enqueueNewsletterDraft(boss, issue.id);
  }
  return { drafted: issue, nextSlot: slot, resumed };
}

// ── Test emails ────────────────────────────────────────────────────────────

/** Sends a short email to check the SMTP settings. */
export async function sendTestEmail(db: Db, to: string, mailer: Mailer = createMailer()): Promise<string | undefined> {
  const [settings, ns] = await Promise.all([getSettings(db), getNewsletterSettings(db)]);
  try {
    const info = await mailer.send({
      to,
      subject: "Test email from Echo",
      text: `This is a test email from Echo for ${settings.brand.name || "your brand"}. Your SMTP settings work.\n`,
      fromName: ns.fromName || undefined,
      replyTo: ns.replyTo || undefined,
    });
    return info.messageId;
  } finally {
    mailer.close();
  }
}

/** Sends an issue to one address as a test. Its unsubscribe link is a dummy that changes nothing. */
export async function sendTestIssue(
  db: Db,
  issueId: string,
  to: string,
  mailer: Mailer = createMailer(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  const issue = await getIssue(db, issueId);
  if (!issue) throw new Error("That issue doesn't exist.");
  if (!issue.subject.trim() || !issue.body.trim()) throw new Error("Write a subject and a body first.");
  const [settings, ns] = await Promise.all([getSettings(db), getNewsletterSettings(db)]);
  const email = renderIssueEmail({
    subject: issue.subject,
    preheader: issue.preheader,
    body: issue.body,
    brandName: settings.brand.name,
    brandColor: settings.brand.color,
    postalAddress: ns.postalAddress || "(Your postal address goes here. Add it in the newsletter settings.)",
    unsubscribeUrl: `${publicUrl(env) ?? "https://example.invalid"}/unsubscribe?token=test`,
  });
  try {
    const info = await mailer.send({
      to,
      subject: `[Test] ${email.subject}`,
      text: email.text,
      html: email.html,
      fromName: ns.fromName || undefined,
      replyTo: ns.replyTo || undefined,
    });
    return info.messageId;
  } finally {
    mailer.close();
  }
}

/** The issue as the email subscribers get, for the dashboard preview. */
export async function previewIssue(db: Db, issue: Pick<NewsletterIssue, "subject" | "preheader" | "body">) {
  const [settings, ns] = await Promise.all([getSettings(db), getNewsletterSettings(db)]);
  return renderIssueEmail({
    subject: issue.subject || "(No subject yet)",
    preheader: issue.preheader,
    body: issue.body,
    brandName: settings.brand.name,
    brandColor: settings.brand.color,
    postalAddress: ns.postalAddress || "(Your postal address goes here. Add it in the newsletter settings.)",
    unsubscribeUrl: "#unsubscribe",
  });
}
