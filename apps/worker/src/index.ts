import {
  getBoss,
  QUEUES,
  refreshThreadsIfDue,
  runDraft,
  runInboxPoll,
  runPlan,
  runPublish,
  runReplyDraft,
  runReplySend,
  startMediaServer,
  stopBoss,
} from "@mkt/core";
import { closeDb, getDb } from "@mkt/db";
import { migrate } from "@mkt/db/migrate";

const db = getDb();
const applied = await migrate(db);
if (applied.length) console.log(`[db] applied ${applied.join(", ")}`);

const boss = await getBoss("worker");

await boss.work(QUEUES.plan, async () => {
  const { slots, created, removed } = await runPlan(db, boss);
  if (created) console.log(`[plan] ${created} new post(s) planned; ${slots} slot(s) in the horizon`);
  if (removed) console.log(`[plan] ${removed} post(s) skipped because their slot left the schedule`);
});

// One draft at a time: a local model on a CPU handles one request well, not several.
await boss.work<{ postId: string }>(QUEUES.draft, async ([job]) => {
  if (!job) return;
  const started = Date.now();
  try {
    if (await runDraft(db, job.data.postId)) {
      console.log(`[draft] ${job.data.postId} written in ${Math.round((Date.now() - started) / 1000)}s`);
    }
  } catch (err) {
    console.error(`[draft] ${job.data.postId} failed (try ${job.retryCount + 1}): ${(err as Error).message}`);
    throw err;
  }
});

await boss.work<{ postId: string }>(QUEUES.publish, async ([job]) => {
  if (!job) return;
  try {
    await runPublish(db, job.data.postId);
  } catch (err) {
    console.error(`[publish] ${job.data.postId} will retry: ${(err as Error).message}`);
    throw err;
  }
});

await boss.work<{ itemId: string }>(QUEUES.replyDraft, async ([job]) => {
  if (!job) return;
  const started = Date.now();
  try {
    if (await runReplyDraft(db, boss, job.data.itemId)) {
      console.log(`[reply] suggestion for ${job.data.itemId} written in ${Math.round((Date.now() - started) / 1000)}s`);
    }
  } catch (err) {
    console.error(`[reply] ${job.data.itemId} failed (try ${job.retryCount + 1}): ${(err as Error).message}`);
    throw err;
  }
});

await boss.work<{ itemId: string }>(QUEUES.replySend, async ([job]) => {
  if (!job) return;
  try {
    await runReplySend(db, job.data.itemId);
  } catch (err) {
    console.error(`[reply] sending ${job.data.itemId} will retry: ${(err as Error).message}`);
    throw err;
  }
});

await boss.work(QUEUES.inboxPoll, async () => {
  const { added, errors } = await runInboxPoll(db, boss);
  if (added) console.log(`[inbox] ${added} new mention(s)`);
  for (const e of errors) console.warn(`[inbox] ${e}`);
});

await boss.work(QUEUES.daily, async () => {
  const threads = await refreshThreadsIfDue(db);
  if (threads !== "not set up" && threads !== "fresh") console.log(`[daily] Threads token: ${threads}`);
});

// Planning is idempotent, so running it every 15 minutes just fills any slot that has no post yet.
await boss.schedule(QUEUES.plan, "*/15 * * * *");
await boss.schedule(QUEUES.inboxPoll, "*/2 * * * *");
await boss.schedule(QUEUES.daily, "17 3 * * *");
await boss.send(QUEUES.plan, {});
await boss.send(QUEUES.inboxPoll, {});
await boss.send(QUEUES.daily, {});

// Instagram downloads image cards from a public address; this serves only those files.
let media: Awaited<ReturnType<typeof startMediaServer>> | undefined;
if (process.env.MEDIA_PUBLIC_URL) {
  const port = Number(process.env.MEDIA_PORT || 3101);
  try {
    media = await startMediaServer(port);
    console.log(`[media] serving image cards on http://127.0.0.1:${port}/media/ for ${process.env.MEDIA_PUBLIC_URL}`);
  } catch (err) {
    console.error(`[media] could not start on port ${port}: ${(err as Error).message}`);
  }
}

console.log("[worker] running: planning every 15 minutes, checking mentions every 2 minutes, drafting and sending as jobs come due");

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[worker] ${signal}: finishing current jobs`);
  media?.close();
  await stopBoss();
  await closeDb();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
