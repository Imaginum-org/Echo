import type { PgBoss } from "pg-boss";
import type { Db } from "@mkt/db";
import { refreshThemeLearning, runLearning } from "./model";
import { runWeeklyReportIfDue } from "./report";
import { runMetricsSync } from "./sync";

export const LEARN_QUEUES = {
  /** Reads engagement counts, then runs the learning loop. Hourly; posts are due on their own schedule. */
  sync: "learn-sync",
  /** Checks hourly whether the weekly report is due. */
  report: "learn-report",
} as const;

const OPTIONS = {
  [LEARN_QUEUES.sync]: { retryLimit: 1, retryDelay: 300, expireInSeconds: 900 },
  [LEARN_QUEUES.report]: { retryLimit: 2, retryDelay: 300, expireInSeconds: 300 },
};

/** Creates the learn queues if they don't exist yet (the dashboard may send a job before the worker starts). */
export async function ensureLearnQueues(boss: PgBoss): Promise<void> {
  for (const [name, options] of Object.entries(OPTIONS)) {
    if (!(await boss.getQueue(name))) await boss.createQueue(name, options);
  }
}

/** "Sync now" on the Insights page: reads every post from the last two weeks, whatever its schedule. */
export async function requestMetricsSync(boss: PgBoss): Promise<void> {
  await ensureLearnQueues(boss);
  await boss.send(LEARN_QUEUES.sync, { all: true });
}

/** How often the worker reloads the planner's theme multipliers (settings saved in the dashboard reach it this way). */
const REFRESH_MS = 10 * 60_000;

/** Starts the analytics sync, learning loop and weekly report in the worker. */
export async function registerLearnJobs(db: Db, boss: PgBoss): Promise<void> {
  await ensureLearnQueues(boss);

  await boss.work<{ all?: boolean }>(LEARN_QUEUES.sync, async ([job]) => {
    const res = await runMetricsSync(db, { all: Boolean(job?.data?.all) });
    if (res.synced) console.log(`[learn] counts read for ${res.synced} post(s)`);
    for (const e of res.errors) console.warn(`[learn] ${e}`);
    const { fresh, autoApplied } = await runLearning(db);
    if (fresh.length) console.log(`[learn] ${fresh.length} new suggestion(s) on the Insights page`);
    if (autoApplied) console.log(`[learn] applied automatically: ${autoApplied}`);
  });

  await boss.work(LEARN_QUEUES.report, async () => {
    const result = await runWeeklyReportIfDue(db);
    if (result === "sent") console.log("[learn] weekly report sent to Telegram");
  });

  await boss.schedule(LEARN_QUEUES.sync, "7 * * * *");
  await boss.schedule(LEARN_QUEUES.report, "3 * * * *");
  await boss.send(LEARN_QUEUES.sync, {});

  await refreshThemeLearning(db).catch((err: Error) => console.warn(`[learn] ${err.message}`));
  const timer = setInterval(() => {
    refreshThemeLearning(db).catch((err: Error) => console.warn(`[learn] ${err.message}`));
  }, REFRESH_MS);
  timer.unref();
}
