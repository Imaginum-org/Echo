import type { PgBoss } from "pg-boss";
import { addEvent, getPost, getSettings, updatePost, type Db, type Post } from "@mkt/db";
import { getPublishers } from "./publishers";
import { enqueueDraft } from "./queue";
import { refreshReview } from "./review";
import { checkRules } from "./rules";
import { shortIssues } from "./shorts/script";

/** Actions you take on a post from the dashboard or from Telegram. Each returns the updated post. */

export async function approvePost(db: Db, id: string, by: string): Promise<Post | null> {
  const post = await updatePost(db, id, { status: "approved" }, ["pending_review", "needs_attention"]);
  if (post) {
    await addEvent(db, id, "approved", { by });
    await refreshReview(post, await getSettings(db));
  }
  return post;
}

export async function rejectPost(db: Db, id: string, by: string): Promise<Post | null> {
  const post = await updatePost(db, id, { status: "rejected" }, ["pending_review", "needs_attention", "approved"]);
  if (post) {
    await addEvent(db, id, "rejected", { by });
    await refreshReview(post, await getSettings(db));
  }
  return post;
}

/**
 * Replaces the text with your edit. Your edit counts as approval unless it breaks a fixed rule
 * (such as the length limit), in which case it waits for another edit.
 */
export async function editPost(db: Db, id: string, text: string, by: string): Promise<{ post: Post | null; issues: string[] }> {
  const current = await getPost(db, id);
  if (!current) return { post: null, issues: ["Post not found."] };
  const settings = await getSettings(db);
  const publisher = getPublishers(db)[current.platform];
  const issues = checkRules(text, {
    maxChars: publisher.maxChars,
    bannedWords: settings.brand.bannedWords,
    maxHashtags: settings.brand.maxHashtags,
  });
  // A YouTube Short also needs a title, 2 to 4 on-screen lines and a description that fit YouTube.
  if (publisher.needsVideo) issues.push(...shortIssues(text));
  const post = await updatePost(
    db,
    id,
    { body: text.trim(), status: issues.length ? "needs_attention" : "approved", check_notes: issues },
    ["pending_review", "needs_attention", "approved"],
  );
  if (post) {
    await addEvent(db, id, "edited", { by, issues });
    await refreshReview(post, settings);
  }
  return { post, issues };
}

/** Throws the draft away and writes a new one for the same slot. */
export async function regeneratePost(db: Db, boss: PgBoss, id: string, by: string): Promise<Post | null> {
  const post = await updatePost(db, id, { status: "drafting", check_notes: [] }, [
    "pending_review",
    "needs_attention",
    "approved",
    "rejected",
  ]);
  if (post) {
    await addEvent(db, id, "regenerate", { by });
    await enqueueDraft(boss, id);
  }
  return post;
}
