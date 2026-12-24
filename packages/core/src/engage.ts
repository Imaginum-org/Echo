import type { PgBoss } from "pg-boss";
import { fetchBlueskyMentions, fetchMastodonMentions, PublishError, refreshThreadsToken } from "@mkt/connectors";
import {
  addInboxEvent,
  countFromAuthor,
  getInboxItem,
  getSecret,
  getSettings,
  getState,
  insertInboxItem,
  setSecret,
  setState,
  updateInboxItem,
  type Db,
  type InboxItem,
  type InboxStatus,
  type NewInboxItem,
} from "@mkt/db";
import { searchBrain } from "./brain";
import { selfCheck } from "./checker";
import { getRepliers, PLATFORM_LABEL, tokenHash, type StoredThreadsToken } from "./publishers";
import { enqueueReplyDraft, scheduleReplySend } from "./queue";
import { notifyOwner, refreshReplyReview, sendReplyForReview } from "./review";
import { checkRules } from "./rules";
import { reviseReply, writeReply, type ReplyInput } from "./writer";

export const MAX_SEND_ATTEMPTS = 4;
/** Mentions older than this when first seen (say, after the PC was off for days) aren't answered. */
const MAX_AGE_MS = 48 * 3600_000;

export type IncomingMessage = Omit<NewInboxItem, "status" | "error">;

/**
 * Saves a message that reached the app (a bot question, a DM, a mention) and queues a suggested
 * reply. Returns null when the message was already saved.
 */
export async function ingestMessage(db: Db, boss: PgBoss, m: IncomingMessage, now = new Date()): Promise<InboxItem | null> {
  const settings = await getSettings(db);
  let status: InboxStatus = "drafting";
  let error: string | undefined;
  const limit = settings.engage.maxPerAuthorPerHour;
  if (!settings.engage.enabled) {
    status = "ignored";
    error = "Suggested replies are turned off on the Brand page.";
  } else if (!m.text.trim()) {
    status = "ignored";
    error = "The message has no text.";
  } else if (m.receivedAt && now.getTime() - m.receivedAt.getTime() > MAX_AGE_MS) {
    status = "ignored";
    error = "It was more than two days old when the app saw it.";
  } else if ((await countFromAuthor(db, m.platform, m.authorId, new Date(now.getTime() - 3600_000))) >= limit) {
    status = "ignored";
    error = `More than ${limit} messages from this person in an hour.`;
  }
  const item = await insertInboxItem(db, { ...m, status, error });
  if (!item) return null;
  await addInboxEvent(db, item.id, "received", { status });
  if (status === "drafting") await enqueueReplyDraft(boss, item.id);
  return item;
}

/** Writes a suggested reply and sends it for review, or approves it on full auto. */
export async function runReplyDraft(db: Db, boss: PgBoss, itemId: string, now = new Date()): Promise<boolean> {
  try {
    return await draftReply(db, boss, itemId, now);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await updateInboxItem(db, itemId, { error: `Last draft attempt failed: ${message}` }, ["drafting"]).catch(() => null);
    throw err;
  }
}

async function draftReply(db: Db, boss: PgBoss, itemId: string, now: Date): Promise<boolean> {
  const item = await getInboxItem(db, itemId);
  if (!item || item.status !== "drafting") return false;
  const settings = await getSettings(db);
  const replier = getRepliers()[item.platform];
  const context = (await searchBrain(db, item.text, 6).catch(() => [])).map((c) => ({ title: c.title, content: c.content }));
  const input: ReplyInput = {
    settings,
    platform: item.platform,
    kind: item.kind,
    place: item.place,
    authorName: item.author_name,
    message: item.text,
    maxChars: replier.maxChars,
    context,
  };
  const draft = await writeReply(input);

  if (draft.action === "no_reply_needed") {
    const reason = `No reply needed${draft.reason ? `: ${draft.reason}` : "."}`;
    const done = await updateInboxItem(db, item.id, { status: "ignored", error: reason, reply: "" }, ["drafting"]);
    if (done) await addInboxEvent(db, item.id, "ignored", { reason });
    return Boolean(done);
  }

  let text = draft.action === "answer" ? draft.text : "";
  let issues: string[] = [];
  if (!text) {
    issues = ["Your brand brain doesn't answer this. Write the reply yourself, or choose Don't reply."];
  } else {
    const check = async (t: string) => {
      const ruleIssues = checkRules(t, { maxChars: replier.maxChars, bannedWords: settings.brand.bannedWords, maxHashtags: 0 });
      if (ruleIssues.length) return ruleIssues;
      const verdict = await selfCheck(settings, t, context, "reply");
      return verdict.pass ? [] : verdict.issues.length ? verdict.issues : ["The editor check failed without a reason."];
    };
    issues = await check(text);
    if (issues.length) {
      text = await reviseReply(input, text, issues);
      issues = await check(text);
    }
  }

  const status: InboxStatus = issues.length
    ? "needs_attention"
    : settings.autopilot === "full_auto"
      ? "approved"
      : "pending_review";
  const updated = await updateInboxItem(db, item.id, { reply: text, status, check_notes: issues, error: null }, ["drafting"]);
  if (!updated) return false;
  await addInboxEvent(db, item.id, "drafted", { status, issues });

  if (status === "approved") {
    await scheduleReplySend(boss, item.id);
  } else if (status === "pending_review" && settings.autopilot === "review_window") {
    const sendAt = new Date(now.getTime() + settings.engage.replyWindowMinutes * 60_000);
    await scheduleReplySend(boss, item.id, sendAt);
    await sendReplyForReview(db, updated, settings, sendAt);
  } else {
    await sendReplyForReview(db, updated, settings);
  }
  return true;
}

/**
 * Sends a reply: at once when approved, or at the end of its review window. A reply waiting for
 * approval in manual mode, or flagged by a check, is never sent by the window.
 */
export async function runReplySend(db: Db, itemId: string): Promise<void> {
  const item = await getInboxItem(db, itemId);
  if (!item || !["approved", "pending_review"].includes(item.status) || !item.reply.trim()) return;
  const settings = await getSettings(db);
  if (item.status === "pending_review" && (settings.autopilot === "manual" || !settings.engage.enabled)) return;

  const label = PLATFORM_LABEL[item.platform];
  const replier = getRepliers()[item.platform];
  if (!replier.configured()) {
    // Retrying won't help until the token is added, so this fails at once with the reason.
    const reason = `${label} isn't set up for replies (its token is missing from .env).`;
    const failed = await updateInboxItem(db, item.id, { status: "failed", error: reason }, [item.status]);
    if (failed) {
      await addInboxEvent(db, item.id, "send_error", { message: reason, retryable: false });
      if (failed.review_message_id) await refreshReplyReview(failed, settings);
      else await notifyOwner(`Reply on ${label} not sent: ${reason}`);
    }
    return;
  }

  const previous = item.status;
  const attempt = item.attempts + 1;
  const claimed = await updateInboxItem(db, item.id, { status: "sending", attempts: attempt }, [previous]);
  if (!claimed) return; // dismissed or edited in the meantime

  try {
    const res = await replier.reply(item.reply_ref, item.reply, { idempotencyKey: item.id });
    const done = await updateInboxItem(
      db,
      item.id,
      { status: "replied", reply_external_id: res.externalId ?? null, reply_url: res.url ?? null, replied_at: new Date(), error: null },
      ["sending"],
    );
    await addInboxEvent(db, item.id, "replied", { url: res.url });
    if (done) {
      if (done.review_message_id) await refreshReplyReview(done, settings);
      else await notifyOwner(`Replied on ${label} to ${done.author_name || "someone"}${res.url ? `: ${res.url}` : "."}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const retryable = !(err instanceof PublishError) || err.retryable;
    await addInboxEvent(db, item.id, "send_error", { attempt, message, retryable });
    if (retryable && attempt < MAX_SEND_ATTEMPTS) {
      await updateInboxItem(db, item.id, { status: previous, error: message }, ["sending"]);
      throw err; // pg-boss retries with backoff
    }
    const failed = await updateInboxItem(db, item.id, { status: "failed", error: message }, ["sending"]);
    if (failed) {
      if (failed.review_message_id) await refreshReplyReview(failed, settings);
      else await notifyOwner(`Reply on ${label} failed after ${attempt} attempt(s): ${message}`);
    }
  }
}

// ── Actions from the dashboard and Telegram ────────────────────────────────

/** Sends the suggested reply now. */
export async function approveReply(db: Db, boss: PgBoss, id: string, by: string): Promise<InboxItem | null> {
  const current = await getInboxItem(db, id);
  if (!current?.reply.trim()) return null;
  const item = await updateInboxItem(db, id, { status: "approved" }, ["pending_review", "needs_attention"]);
  if (item) {
    await addInboxEvent(db, id, "approved", { by });
    await scheduleReplySend(boss, id);
    await refreshReplyReview(item, await getSettings(db));
  }
  return item;
}

export async function dismissReply(db: Db, id: string, by: string): Promise<InboxItem | null> {
  const item = await updateInboxItem(db, id, { status: "dismissed" }, [
    "drafting",
    "pending_review",
    "needs_attention",
    "approved",
    "ignored",
    "failed",
  ]);
  if (item) {
    await addInboxEvent(db, id, "dismissed", { by });
    await refreshReplyReview(item, await getSettings(db));
  }
  return item;
}

/**
 * Replaces the reply with your text. It's sent at once unless it breaks a fixed rule (such as the
 * length limit). Works on ignored, dismissed and failed messages too, if you change your mind.
 */
export async function editReply(
  db: Db,
  boss: PgBoss,
  id: string,
  text: string,
  by: string,
): Promise<{ item: InboxItem | null; issues: string[] }> {
  const current = await getInboxItem(db, id);
  if (!current) return { item: null, issues: ["Message not found."] };
  const settings = await getSettings(db);
  const replier = getRepliers()[current.platform];
  const issues = checkRules(text, {
    maxChars: replier.maxChars,
    bannedWords: settings.brand.bannedWords,
    maxHashtags: settings.brand.maxHashtags,
  });
  const item = await updateInboxItem(
    db,
    id,
    { reply: text.trim(), status: issues.length ? "needs_attention" : "approved", check_notes: issues, attempts: 0, error: null },
    ["pending_review", "needs_attention", "approved", "ignored", "dismissed", "failed"],
  );
  if (item) {
    await addInboxEvent(db, id, "edited", { by, issues });
    if (!issues.length) await scheduleReplySend(boss, id);
    await refreshReplyReview(item, settings);
  }
  return { item, issues };
}

/** Throws the suggestion away and writes a new one. */
export async function redraftReply(db: Db, boss: PgBoss, id: string, by: string): Promise<InboxItem | null> {
  const item = await updateInboxItem(db, id, { status: "drafting", reply: "", check_notes: [], error: null, attempts: 0 }, [
    "pending_review",
    "needs_attention",
    "ignored",
    "dismissed",
    "failed",
  ]);
  if (item) {
    await addInboxEvent(db, id, "redraft", { by });
    await enqueueReplyDraft(boss, id);
  }
  return item;
}

// ── Polling the mention feeds ──────────────────────────────────────────────

/** Reads new Bluesky and Mastodon mentions into the inbox. Platforms without credentials are skipped. */
export async function runInboxPoll(db: Db, boss: PgBoss, env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  const result = { added: 0, errors: [] as string[] };
  // A first poll looks back a day, so old mentions don't flood the inbox.
  const firstSince = new Date(now.getTime() - 24 * 3600_000);

  if (env.BLUESKY_HANDLE && env.BLUESKY_APP_PASSWORD) {
    try {
      const state = await getState<{ since: string }>(db, "poll:bluesky");
      const since = state ? new Date(state.since) : firstSince;
      const items = await fetchBlueskyMentions(
        { handle: env.BLUESKY_HANDLE, appPassword: env.BLUESKY_APP_PASSWORD, service: env.BLUESKY_SERVICE || undefined },
        since,
      );
      let newest = since;
      for (const m of items) {
        if (await ingestMessage(db, boss, { ...m, platform: "bluesky", place: "Public post" }, now)) result.added++;
        if (m.receivedAt > newest) newest = m.receivedAt;
      }
      await setState(db, "poll:bluesky", { since: newest.toISOString() });
    } catch (err) {
      result.errors.push(`Bluesky: ${(err as Error).message}`);
    }
  }

  if (env.MASTODON_URL && env.MASTODON_TOKEN) {
    try {
      const state = await getState<{ sinceId?: string }>(db, "poll:mastodon");
      const { items, newestId } = await fetchMastodonMentions(
        { instanceUrl: env.MASTODON_URL, accessToken: env.MASTODON_TOKEN },
        state?.sinceId,
      );
      for (const m of items) {
        if (!state && m.receivedAt < firstSince) continue;
        const place = m.kind === "dm" ? "Direct message" : "Public post";
        if (await ingestMessage(db, boss, { ...m, platform: "mastodon", place }, now)) result.added++;
      }
      if (newestId) await setState(db, "poll:mastodon", { sinceId: newestId });
    } catch (err) {
      result.errors.push(`Mastodon: ${(err as Error).message}`);
    }
  }
  return result;
}

// ── Daily upkeep ───────────────────────────────────────────────────────────

const DAY = 86400_000;

/**
 * Keeps the Threads token alive: refreshes it once a week (Threads allows it after 24 hours and
 * before the 60-day expiry) and warns you on Telegram if it's about to run out.
 */
export async function refreshThreadsIfDue(db: Db, env: NodeJS.ProcessEnv = process.env, now = new Date()): Promise<string> {
  const fromEnv = env.THREADS_ACCESS_TOKEN?.trim();
  if (!fromEnv) return "not set up";
  const source = tokenHash(fromEnv);
  const saved = await getSecret<StoredThreadsToken>(db, "threads");
  const current = saved?.source === source ? saved : undefined;
  if (current?.refreshedAt && now.getTime() - new Date(current.refreshedAt).getTime() < 7 * DAY) return "fresh";
  try {
    const t = await refreshThreadsToken(current?.accessToken ?? fromEnv);
    await setSecret(db, "threads", { ...t, source } satisfies StoredThreadsToken);
    return "refreshed";
  } catch (err) {
    const message = (err as Error).message;
    const expiresAt = current?.expiresAt ? new Date(current.expiresAt) : undefined;
    if (expiresAt && expiresAt.getTime() - now.getTime() < 7 * DAY) {
      await notifyOwner(
        `The Threads token expires on ${expiresAt.toDateString()} and couldn't be refreshed (${message}). Make a new one and put it in THREADS_ACCESS_TOKEN.`,
      );
    }
    return `failed: ${message}`;
  }
}
