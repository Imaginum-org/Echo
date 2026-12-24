import type { PgBoss } from "pg-boss";
import { PublishError } from "@mkt/connectors";
import {
  addEvent,
  getPost,
  getSettings,
  insertPlannedPost,
  listPosts,
  recentBodies,
  updatePost,
  type Db,
  type PostStatus,
} from "@mkt/db";
import { searchBrain } from "./brain";
import { renderCard } from "./card";
import { mediaUrl, saveMedia } from "./media";
import { selfCheck } from "./checker";
import { DEFAULT_THEME, matchesSchedule, pickTheme, upcomingSlots } from "./planner";
import { getPublishers, PLATFORM_LABEL } from "./publishers";
import { enqueueDraft, schedulePublish } from "./queue";
import { notifyOwner, refreshReview, sendForReview } from "./review";
import { checkRules } from "./rules";
import { reviseDraft, writeDraft, type DraftInput } from "./writer";

export const MAX_PUBLISH_ATTEMPTS = 4;
const OPEN_STATUSES: PostStatus[] = ["drafting", "pending_review", "needs_attention", "approved"];

/** Makes sure every slot in the planning horizon has a post, then queues its draft and its publish. */
export async function runPlan(db: Db, boss: PgBoss, now = new Date()) {
  const settings = await getSettings(db);

  // Posts whose slot was removed from the schedule (or moved by a time zone change) don't go out.
  let removed = 0;
  for (const post of await listPosts(db, { from: now, limit: 1000 })) {
    if (!OPEN_STATUSES.includes(post.status) || matchesSchedule(settings, post.platform, post.slot_at)) continue;
    const reason = "Its slot was removed from the schedule.";
    const skipped = await updatePost(db, post.id, { status: "skipped", error: reason }, [post.status]);
    if (skipped) {
      removed++;
      await addEvent(db, post.id, "skipped", { reason });
      await refreshReview(skipped, settings);
    }
  }

  const slots = upcomingSlots(settings, now);
  const { rows } = await db.query<{ theme: string }>(
    "SELECT theme FROM (SELECT theme, slot_at FROM posts ORDER BY slot_at DESC LIMIT 30) t ORDER BY slot_at ASC",
  );
  const recentThemes = rows.map((r) => r.theme);
  const themeAt = new Map<number, string>();
  let created = 0;
  for (const slot of slots) {
    const at = slot.slotAt.getTime();
    let theme = themeAt.get(at);
    if (!theme) {
      theme = pickTheme(settings.themes, recentThemes).name;
      themeAt.set(at, theme);
      recentThemes.push(theme);
    }
    const post = await insertPlannedPost(db, { platform: slot.platform, slotAt: slot.slotAt, theme });
    if (!post) continue;
    created++;
    await addEvent(db, post.id, "planned", { theme });
    await enqueueDraft(boss, post.id);
    await schedulePublish(boss, post.id, post.slot_at);
  }
  return { slots: slots.length, created, removed };
}

/** Writes and checks a post, then sends it for review (or approves it on full auto). */
export async function runDraft(db: Db, postId: string): Promise<boolean> {
  try {
    return await draftPost(db, postId);
  } catch (err) {
    // Shown on the dashboard while the job retries; cleared when a draft succeeds.
    const message = err instanceof Error ? err.message : String(err);
    await updatePost(db, postId, { error: `Last draft attempt failed: ${message}` }, ["drafting"]).catch(() => null);
    throw err;
  }
}

async function draftPost(db: Db, postId: string): Promise<boolean> {
  const post = await getPost(db, postId);
  if (!post || post.status !== "drafting") return false;
  const settings = await getSettings(db);
  const publisher = getPublishers(db)[post.platform];
  const theme = settings.themes.find((t) => t.name === post.theme) ?? { ...DEFAULT_THEME, name: post.theme };
  const context = (await searchBrain(db, `${theme.name}. ${theme.notes}`, 6).catch(() => [])).map((c) => ({
    title: c.title,
    content: c.content,
  }));
  const input: DraftInput = {
    settings,
    platform: post.platform,
    maxChars: publisher.maxChars,
    theme,
    context,
    recent: await recentBodies(db, post.platform),
  };
  const rules = {
    maxChars: publisher.maxChars,
    bannedWords: settings.brand.bannedWords,
    maxHashtags: settings.brand.maxHashtags,
  };
  const check = async (text: string) => {
    const ruleIssues = checkRules(text, rules);
    if (ruleIssues.length) return ruleIssues;
    const verdict = await selfCheck(settings, text, context);
    return verdict.pass ? [] : verdict.issues.length ? verdict.issues : ["The editor check failed without a reason."];
  };

  let text = await writeDraft(input);
  let issues = await check(text);
  if (issues.length) {
    text = await reviseDraft(input, text, issues);
    issues = await check(text);
  }
  const status: PostStatus = issues.length
    ? "needs_attention"
    : settings.autopilot === "full_auto"
      ? "approved"
      : "pending_review";
  let image: string | null = null;
  if (publisher.needsImage) {
    // A preview for the dashboard; the card is made again from the final text when it publishes.
    image = await makeCard(post.id, text, settings).catch((err: Error) => {
      console.warn(`[draft] image card for ${post.id} failed: ${err.message}`);
      return null;
    });
  }
  const updated = await updatePost(db, post.id, { body: text, status, check_notes: issues, error: null, image }, ["drafting"]);
  if (!updated) return false;
  await addEvent(db, post.id, "drafted", { status, issues });
  if (status !== "approved") await sendForReview(db, updated, settings);
  return true;
}

async function makeCard(postId: string, text: string, settings: Awaited<ReturnType<typeof getSettings>>): Promise<string> {
  return saveMedia(`${postId}.jpg`, await renderCard(text, settings));
}

/** Makes the image card from the final text and checks that the public address serves it. */
async function publicCardUrl(postId: string, text: string, settings: Awaited<ReturnType<typeof getSettings>>): Promise<string> {
  const name = await makeCard(postId, text, settings);
  const url = mediaUrl(name);
  if (!url) throw new PublishError("instagram", 400, "MEDIA_PUBLIC_URL isn't set, so Instagram has no address to fetch the image from");
  const head = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!head?.ok) {
    throw new Error(
      `Instagram can't fetch the image card: ${url} didn't answer${head ? ` (HTTP ${head.status})` : ""}. Is the worker running, and is Tailscale Funnel on?`,
    );
  }
  return url;
}

/** Runs at the slot time: publishes the post if the autopilot level allows it. */
export async function runPublish(db: Db, postId: string): Promise<void> {
  const post = await getPost(db, postId);
  if (!post || ["published", "rejected", "skipped", "failed", "publishing"].includes(post.status)) return;
  const settings = await getSettings(db);
  const label = PLATFORM_LABEL[post.platform];

  const allowed: PostStatus[] = settings.autopilot === "manual" ? ["approved"] : ["approved", "pending_review"];
  if (!allowed.includes(post.status)) {
    const reason =
      post.status === "drafting"
        ? "The draft wasn't ready at the slot time."
        : post.status === "needs_attention"
          ? "The brand check flagged it and nobody approved it."
          : "It wasn't approved before the slot time.";
    const skipped = await updatePost(db, post.id, { status: "skipped", error: reason }, [post.status]);
    if (skipped) {
      await addEvent(db, post.id, "skipped", { reason });
      await refreshReview(skipped, settings);
      if (!skipped.review_message_id) await notifyOwner(`${label} post skipped: ${reason}`);
    }
    return;
  }

  const publisher = getPublishers(db)[post.platform];
  if (!(await publisher.configured())) {
    // Retrying won't help until the credentials are added, so this fails at once with the reason.
    const reason = `${label} isn't connected. Add its credentials (see Connections in the dashboard).`;
    const failed = await updatePost(db, post.id, { status: "failed", error: reason }, [post.status]);
    if (failed) {
      await addEvent(db, post.id, "publish_error", { message: reason, retryable: false });
      await refreshReview(failed, settings);
      if (!failed.review_message_id) await notifyOwner(`${label} post not published: ${reason}`);
    }
    return;
  }

  const previous = post.status;
  const attempt = post.attempts + 1;
  const claimed = await updatePost(db, post.id, { status: "publishing", attempts: attempt }, [previous]);
  if (!claimed) return; // rejected or edited in the meantime

  try {
    const imageUrl = publisher.needsImage ? await publicCardUrl(post.id, post.body, settings) : undefined;
    const result = await publisher.publish(post.body, { idempotencyKey: post.id, imageUrl });
    const done = await updatePost(
      db,
      post.id,
      {
        status: "published",
        external_id: result.externalId ?? null,
        external_url: result.url ?? null,
        published_at: new Date(),
        error: null,
      },
      ["publishing"],
    );
    await addEvent(db, post.id, "published", { url: result.url });
    if (done) {
      if (done.review_message_id) await refreshReview(done, settings);
      else await notifyOwner(`Published on ${label}${result.url ? `: ${result.url}` : "."}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const retryable = !(err instanceof PublishError) || err.retryable;
    await addEvent(db, post.id, "publish_error", { attempt, message, retryable });
    if (retryable && attempt < MAX_PUBLISH_ATTEMPTS) {
      await updatePost(db, post.id, { status: previous, error: message }, ["publishing"]);
      throw err; // pg-boss retries with backoff
    }
    const failed = await updatePost(db, post.id, { status: "failed", error: message }, ["publishing"]);
    if (failed) {
      await refreshReview(failed, settings);
      await notifyOwner(`${label} post failed after ${attempt} attempt(s): ${message}`);
    }
  }
}
