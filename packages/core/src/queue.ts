import { PgBoss } from "pg-boss";

export const QUEUES = {
  plan: "plan",
  draft: "draft",
  publish: "publish",
  replyDraft: "reply-draft",
  replySend: "reply-send",
  inboxPoll: "inbox-poll",
  daily: "daily",
} as const;

const QUEUE_OPTIONS = {
  // Local drafting can take minutes on a CPU, so drafts get a long expiry.
  [QUEUES.plan]: { retryLimit: 1, expireInSeconds: 600 },
  [QUEUES.draft]: { retryLimit: 2, retryDelay: 60, retryBackoff: true, expireInSeconds: 1800 },
  // 3 retries = 4 attempts in total, matching MAX_PUBLISH_ATTEMPTS in pipeline.ts.
  [QUEUES.publish]: { retryLimit: 3, retryDelay: 60, retryBackoff: true, retryDelayMax: 900, expireInSeconds: 300 },
  [QUEUES.replyDraft]: { retryLimit: 2, retryDelay: 30, retryBackoff: true, expireInSeconds: 1800 },
  // 3 retries = 4 attempts, matching MAX_SEND_ATTEMPTS in engage.ts.
  [QUEUES.replySend]: { retryLimit: 3, retryDelay: 30, retryBackoff: true, retryDelayMax: 600, expireInSeconds: 120 },
  [QUEUES.inboxPoll]: { retryLimit: 0, expireInSeconds: 120 },
  [QUEUES.daily]: { retryLimit: 1, retryDelay: 600, expireInSeconds: 600 },
};

const g = globalThis as unknown as { __mktBoss?: Promise<PgBoss> };

/**
 * One pg-boss instance per process. `role: "client"` (dashboard, bot) only sends jobs; the worker
 * also runs maintenance and the cron schedule.
 */
export function getBoss(role: "worker" | "client" = "client"): Promise<PgBoss> {
  g.__mktBoss ??= (async () => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not set");
    const boss = new PgBoss(
      role === "worker" ? { connectionString } : { connectionString, supervise: false, schedule: false, max: 2 },
    );
    boss.on("error", (err) => console.error("[queue]", err));
    await boss.start();
    for (const [name, options] of Object.entries(QUEUE_OPTIONS)) {
      if (!(await boss.getQueue(name))) await boss.createQueue(name, options);
    }
    return boss;
  })();
  return g.__mktBoss;
}

export async function stopBoss(): Promise<void> {
  const boss = await g.__mktBoss?.catch(() => undefined);
  g.__mktBoss = undefined;
  await boss?.stop({ graceful: true, timeout: 15_000 });
}

export async function enqueueDraft(boss: PgBoss, postId: string): Promise<void> {
  await boss.send(QUEUES.draft, { postId });
}

export async function schedulePublish(boss: PgBoss, postId: string, at: Date): Promise<void> {
  await boss.send(QUEUES.publish, { postId }, { startAfter: at });
}

export async function requestPlan(boss: PgBoss): Promise<void> {
  await boss.send(QUEUES.plan, {});
}

export async function enqueueReplyDraft(boss: PgBoss, itemId: string): Promise<void> {
  await boss.send(QUEUES.replyDraft, { itemId });
}

/** Sends a reply now, or at `at` (the end of its review window). */
export async function scheduleReplySend(boss: PgBoss, itemId: string, at?: Date): Promise<void> {
  await boss.send(QUEUES.replySend, { itemId }, at ? { startAfter: at } : {});
}
