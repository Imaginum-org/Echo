import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Api, InputFile } from "grammy";
import { getPost, updatePost, type Db, type Post, type Settings } from "@mkt/db";
import { mediaDir, saveMedia } from "../media";
import { parseShortScript } from "./script";
import { renderShort } from "./video";

/** Video file names the app makes itself: a post UUID and .mp4. */
export const VIDEO_NAME = /^[0-9a-f-]{36}\.mp4$/;

/** Bump when the look of the video changes, so open drafts are rendered again. */
const RENDER_VERSION = 1;

export interface ShortRow {
  post_id: string;
  video: string | null;
  poster: string | null;
  render_key: string | null;
  duration_s: number | null;
  rendered_at: Date | null;
  failed_key: string | null;
  error: string | null;
}

export const videoFileName = (postId: string) => `${postId}.mp4`;
export const videoFilePath = (postId: string, env: NodeJS.ProcessEnv = process.env) => join(mediaDir(env), videoFileName(postId));

/** What the video shows: the on-screen lines and the brand. The description and title don't change it. */
export function shortRenderKey(body: string, settings: Settings): string {
  const { beats, title } = parseShortScript(body);
  return createHash("sha256")
    .update(JSON.stringify([RENDER_VERSION, beats.length ? beats : [title], settings.brand.name, settings.brand.color]))
    .digest("hex")
    .slice(0, 24);
}

export async function getShort(db: Db, postId: string): Promise<ShortRow | null> {
  const { rows } = await db.query<ShortRow>("SELECT * FROM shorts WHERE post_id = $1", [postId]);
  return rows[0] ?? null;
}

const running = new Map<string, Promise<ShortVideo>>();

export interface ShortVideo {
  /** File name under data/media. */
  file: string;
  /** Full path on this computer. */
  path: string;
  /** False when the existing video already matched. */
  rendered: boolean;
  duration: number;
}

/**
 * Makes sure the post's video matches its current text: renders it (and its poster frame, saved
 * as the post's image) when the on-screen lines or brand changed, or when the file is missing.
 */
export async function ensureShortVideo(db: Db, post: Pick<Post, "id" | "body">, settings: Settings): Promise<ShortVideo> {
  const key = shortRenderKey(post.body, settings);
  const path = videoFilePath(post.id);
  const existing = await getShort(db, post.id);
  if (existing?.render_key === key && existing.video && existsSync(path)) {
    return { file: existing.video, path, rendered: false, duration: existing.duration_s ?? 0 };
  }
  // One render per post at a time; a second caller waits for the first.
  const inFlight = running.get(post.id);
  if (inFlight) {
    const v = await inFlight;
    if ((await getShort(db, post.id))?.render_key === key) return v;
  }
  const job = (async (): Promise<ShortVideo> => {
    await mkdir(mediaDir(), { recursive: true });
    try {
      const script = parseShortScript(post.body);
      const { duration, poster } = await renderShort(script, settings, path);
      const posterName = await saveMedia(`${post.id}.jpg`, poster);
      await db.query(
        `INSERT INTO shorts (post_id, video, poster, render_key, duration_s, rendered_at, failed_key, error, updated_at)
         VALUES ($1, $2, $3, $4, $5, now(), NULL, NULL, now())
         ON CONFLICT (post_id) DO UPDATE SET video = EXCLUDED.video, poster = EXCLUDED.poster,
           render_key = EXCLUDED.render_key, duration_s = EXCLUDED.duration_s, rendered_at = now(),
           failed_key = NULL, error = NULL, updated_at = now()`,
        [post.id, videoFileName(post.id), posterName, key, duration],
      );
      await updatePost(db, post.id, { image: posterName });
      return { file: videoFileName(post.id), path, rendered: true, duration };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db.query(
        `INSERT INTO shorts (post_id, failed_key, error, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (post_id) DO UPDATE SET failed_key = EXCLUDED.failed_key, error = EXCLUDED.error, updated_at = now()`,
        [post.id, key, message.slice(0, 1000)],
      );
      throw new Error(`The Short's video couldn't be made: ${message}`);
    }
  })();
  running.set(post.id, job);
  try {
    return await job;
  } finally {
    if (running.get(post.id) === job) running.delete(post.id);
  }
}

const OPEN = ["pending_review", "needs_attention", "approved"];

/**
 * Renders again the videos of open YouTube posts whose on-screen lines changed (after an edit on
 * the dashboard, in Telegram or through MCP), and sends each new video to the review chat. Runs
 * every minute in the worker. A text whose render failed isn't retried until it changes.
 */
export async function refreshShortVideos(db: Db, settings: Settings, now = new Date()): Promise<{ rendered: number; errors: string[] }> {
  const { rows } = await db.query<Post & { render_key: string | null; failed_key: string | null }>(
    `SELECT p.*, s.render_key, s.failed_key FROM posts p LEFT JOIN shorts s ON s.post_id = p.id
     WHERE p.platform = 'youtube' AND p.status = ANY($1) AND p.slot_at > $2 AND p.body <> ''
     ORDER BY p.slot_at ASC LIMIT 20`,
    [OPEN, now.toISOString()],
  );
  let rendered = 0;
  const errors: string[] = [];
  for (const row of rows) {
    const key = shortRenderKey(row.body, settings);
    if (key === row.failed_key) continue;
    if (key === row.render_key && existsSync(videoFilePath(row.id))) continue;
    try {
      const video = await ensureShortVideo(db, row, settings);
      if (video.rendered) {
        rendered++;
        const post = await getPost(db, row.id);
        if (post) await sendShortPreview(post, video.path, "The video, made again from the edited text.");
      }
    } catch (err) {
      errors.push(`${row.id}: ${(err as Error).message}`);
    }
  }
  return { rendered, errors };
}

/**
 * Sends the rendered video to your Telegram chat as a reply to the post's review message (or on
 * its own when there is none). Does nothing when the review bot isn't set up.
 */
export async function sendShortPreview(post: Pick<Post, "id" | "review_chat_id" | "review_message_id">, path: string, caption: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = post.review_chat_id ?? process.env.TELEGRAM_OWNER_CHAT_ID;
  if (!token || !chatId || !existsSync(path)) return;
  await new Api(token)
    .sendVideo(chatId, new InputFile(path, videoFileName(post.id)), {
      caption,
      width: 1080,
      height: 1920,
      supports_streaming: true,
      ...(post.review_message_id
        ? { reply_parameters: { message_id: Number(post.review_message_id), allow_sending_without_reply: true } }
        : {}),
    })
    .catch((err: Error) => console.warn(`[shorts] couldn't send the video to Telegram: ${err.message}`));
}

/** Most YouTube slots on any one day of the schedule. */
export function youtubeSlotsPerDay(settings: Settings): number {
  const perDay = new Map<string, number>();
  for (const slot of settings.schedule) {
    if (slot.platform !== "youtube") continue;
    for (const d of slot.days) perDay.set(d, (perDay.get(d) ?? 0) + 1);
  }
  return Math.max(0, ...perDay.values());
}

/**
 * A warning when the schedule has more YouTube uploads a day than the free quota covers well:
 * each upload costs about 1,600 of the project's 10,000 daily units.
 */
export function youtubeQuotaWarning(settings: Settings): string | null {
  const n = youtubeSlotsPerDay(settings);
  if (n <= 5) return null;
  return `Your schedule has ${n} YouTube Shorts on one day. Each upload uses about 1,600 of the 10,000 units Google gives a project each day, so more than 5 a day will fail once the quota runs out.`;
}
