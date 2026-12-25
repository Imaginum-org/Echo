import type { PgBoss } from "pg-boss";

/** pg-boss queues for Reach. They're created here, not in queue.ts. */
export const REACH_QUEUES = {
  newsletterPlan: "newsletter-plan",
  newsletterDraft: "newsletter-draft",
  newsletterSend: "newsletter-send",
} as const;

type QueueOptions = NonNullable<Parameters<PgBoss["createQueue"]>[1]>;

const OPTIONS: Record<string, QueueOptions> = {
  [REACH_QUEUES.newsletterPlan]: { retryLimit: 0, expireInSeconds: 300 },
  // Local drafting can take minutes on a CPU.
  [REACH_QUEUES.newsletterDraft]: { retryLimit: 2, retryDelay: 120, retryBackoff: true, expireInSeconds: 1800 },
  // One job sends a whole issue, batch by batch, so it can run for hours. The heartbeat lets a job
  // whose worker died be picked up again within minutes. "singleton": one issue sends at a time,
  // so the per-minute rate holds across issues on the same mail account.
  [REACH_QUEUES.newsletterSend]: {
    policy: "singleton",
    retryLimit: 3,
    retryDelay: 120,
    retryBackoff: true,
    expireInSeconds: 12 * 3600,
    heartbeatSeconds: 60,
  },
};

type BossLike = Pick<PgBoss, "send" | "getQueue" | "createQueue">;

const ready = new WeakMap<object, Promise<void>>();

/** Creates the Reach queues once per pg-boss instance, if they don't exist yet. */
export function ensureReachQueues(boss: BossLike): Promise<void> {
  let p = ready.get(boss);
  if (!p) {
    p = (async () => {
      for (const [name, options] of Object.entries(OPTIONS)) {
        if (!(await boss.getQueue(name))) await boss.createQueue(name, options);
      }
    })();
    p.catch(() => ready.delete(boss));
    ready.set(boss, p);
  }
  return p;
}

/** Queues the AI draft of an issue. Safe to call from the dashboard. */
export async function enqueueNewsletterDraft(boss: BossLike, issueId: string): Promise<void> {
  await ensureReachQueues(boss);
  await boss.send(REACH_QUEUES.newsletterDraft, { issueId });
}

/** Queues the send of an issue now, or at `at`. The job checks the issue is still approved. */
export async function scheduleNewsletterSend(boss: BossLike, issueId: string, at?: Date): Promise<void> {
  await ensureReachQueues(boss);
  await boss.send(REACH_QUEUES.newsletterSend, { issueId }, at && at.getTime() > Date.now() ? { startAfter: at } : {});
}

/** Runs the cadence check now (drafts the next issue if it's due). */
export async function requestNewsletterPlan(boss: BossLike): Promise<void> {
  await ensureReachQueues(boss);
  await boss.send(REACH_QUEUES.newsletterPlan, {});
}
