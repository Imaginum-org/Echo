import { buildWeeklyReport, computeLearning, telegramReady } from "@mkt/core";
import { getLearningSettings, getMetricsSyncStatus, getSettings, listPublishedPosts, listSuggestions } from "@mkt/db";
import { ErrorBox } from "../error-box";
import { applySuggestionAction, dismissSuggestionAction, saveLearningAction, sendReportNowAction, syncNowAction } from "./actions";
import { InsightsView, RANGES } from "./view";
import { db, load } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Insights" };

const DAY = 86400_000;

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; saved?: string; error?: string }>;
}) {
  const { range, saved, error } = await searchParams;
  const days = RANGES.find((r) => String(r) === range) ?? 30;
  const now = new Date();

  const res = await load(async () => {
    const d = db();
    const from = new Date(now.getTime() - days * DAY);
    const [settings, learning, posts, previous, model, sync, pending, decided, report] = await Promise.all([
      getSettings(d),
      getLearningSettings(d),
      listPublishedPosts(d, { from, to: now }),
      listPublishedPosts(d, { from: new Date(from.getTime() - days * DAY), to: from }),
      computeLearning(d, now),
      getMetricsSyncStatus(d),
      listSuggestions(d, { statuses: ["pending"] }),
      listSuggestions(d, { statuses: ["applied", "dismissed", "expired"], limit: 5 }),
      buildWeeklyReport(d),
    ]);
    return { days, now, settings, learning, posts, previous, model, sync, pending, decided, report, tgReady: telegramReady() };
  });
  if (res.error !== null) return <ErrorBox message={res.error} />;

  return (
    <InsightsView
      data={res.data}
      saved={saved}
      error={error}
      actions={{
        sync: syncNowAction,
        apply: applySuggestionAction,
        dismiss: dismissSuggestionAction,
        sendReport: sendReportNowAction,
        saveLearning: saveLearningAction,
      }}
    />
  );
}
