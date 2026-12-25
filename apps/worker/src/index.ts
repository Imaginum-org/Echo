import {
  getBoss,
  QUEUES,
  refreshThreadsIfDue,
  publicPort,
  publicUrl,
  registerLearnJobs,
  registerReachJobs,
  runDraft,
  runInboxPoll,
  runPlan,
  runPublish,
  runReplyDraft,
  runReplySend,
  startPublicServer,
  startShortsJobs,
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

// Learn: reads engagement counts hourly, tunes theme weights, suggests slot moves, sends the Monday report.
await registerLearnJobs(db, boss);

// Shorts: every minute, makes YouTube videos again after their on-screen lines were edited.
await startShortsJobs(boss, db);

// Reach: drafts the newsletter on its cadence and sends issues in batches.
await registerReachJobs(db, boss);

// The public server (PUBLIC_URL, or the older MEDIA_PUBLIC_URL): Instagram image cards, the
// newsletter sign-up form, confirm and unsubscribe links. It serves only those routes.
let media: Awaited<ReturnType<typeof startPublicServer>> | undefined;
if (publicUrl()) {
  const port = publicPort();
  try {
    media = await startPublicServer(port, { db });
    console.log(`[public] serving image cards, sign-up, confirm and unsubscribe on http://127.0.0.1:${port} for ${publicUrl()}`);
  } catch (err) {
    console.error(`[public] could not start on port ${port}: ${(err as Error).message}`);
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
