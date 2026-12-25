import type { PgBoss } from "pg-boss";
import { getSettings, type Db } from "@mkt/db";
import { refreshShortVideos } from "./store";

export const SHORTS_QUEUE = "shorts-render";

/**
 * Worker side: every minute, renders again the videos of YouTube posts whose on-screen lines were
 * edited, and sends each new video to the review chat. Call once from the worker.
 */
export async function startShortsJobs(boss: PgBoss, db: Db): Promise<void> {
  if (!(await boss.getQueue(SHORTS_QUEUE))) {
    await boss.createQueue(SHORTS_QUEUE, { retryLimit: 0, expireInSeconds: 600 });
  }
  await boss.work(SHORTS_QUEUE, async () => {
    const settings = await getSettings(db);
    if (!settings.schedule.some((s) => s.platform === "youtube")) {
      // No YouTube slots: still catch edits to posts planned before the slot was removed.
      const { rows } = await db.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM posts WHERE platform = 'youtube' AND status IN ('pending_review','needs_attention','approved')",
      );
      if (!rows[0]?.n) return;
    }
    const { rendered, errors } = await refreshShortVideos(db, settings);
    if (rendered) console.log(`[shorts] ${rendered} video(s) made again after an edit`);
    for (const e of errors) console.warn(`[shorts] ${e}`);
  });
  await boss.schedule(SHORTS_QUEUE, "* * * * *");
}
