import type { PgBoss } from "pg-boss";
import type { Db } from "@mkt/db";
import { runNewsletterDraft, runNewsletterPlan, runNewsletterSend } from "./newsletter";
import { ensureReachQueues, REACH_QUEUES } from "./queues";

/**
 * Starts the Reach jobs in the worker: the newsletter cadence check every 15 minutes, drafting,
 * and sending (one job per issue, in batches).
 */
export async function registerReachJobs(db: Db, boss: PgBoss): Promise<void> {
  await ensureReachQueues(boss);

  await boss.work(REACH_QUEUES.newsletterPlan, async () => {
    const { drafted, resumed } = await runNewsletterPlan(db, boss);
    if (drafted) console.log(`[newsletter] drafting the issue for ${drafted.slot_at?.toISOString()}`);
    if (resumed) console.log(`[newsletter] re-queued ${resumed} send(s)`);
  });

  await boss.work<{ issueId: string }>(REACH_QUEUES.newsletterDraft, async ([job]) => {
    if (!job) return;
    const started = Date.now();
    try {
      if (await runNewsletterDraft(db, boss, job.data.issueId)) {
        console.log(`[newsletter] issue ${job.data.issueId} written in ${Math.round((Date.now() - started) / 1000)}s`);
      }
    } catch (err) {
      console.error(`[newsletter] drafting ${job.data.issueId} failed (try ${job.retryCount + 1}): ${(err as Error).message}`);
      throw err;
    }
  });

  await boss.work<{ issueId: string }>(REACH_QUEUES.newsletterSend, async ([job]) => {
    if (!job) return;
    try {
      const res = await runNewsletterSend(db, job.data.issueId, { signal: job.signal });
      if (res.outcome === "sent") console.log(`[newsletter] issue ${job.data.issueId} sent: ${res.sent} sent, ${res.failed} failed, ${res.skipped} skipped this run`);
      else if (res.outcome !== "stopped" && res.outcome !== "not_due") console.log(`[newsletter] issue ${job.data.issueId}: ${res.outcome}`);
    } catch (err) {
      console.error(`[newsletter] sending ${job.data.issueId} will retry: ${(err as Error).message}`);
      throw err;
    }
  });

  await boss.schedule(REACH_QUEUES.newsletterPlan, "*/15 * * * *");
  await boss.send(REACH_QUEUES.newsletterPlan, {});
}
