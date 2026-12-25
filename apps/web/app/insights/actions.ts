"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { applySuggestion, dismissSuggestion, requestMetricsSync, requestPlan, sendWeeklyReport } from "@mkt/core";
import { getLearningSettings, LearningSettingsSchema, saveLearningSettings } from "@mkt/db";
import { boss, db } from "@/lib/server";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Back to /insights with a message, keeping the chosen range. */
function back(f: FormData, params: Record<string, string>): never {
  const range = str(f, "range");
  const q = new URLSearchParams({ ...(range ? { range } : {}), ...params });
  redirect(`/insights?${q.toString()}`);
}

export async function syncNowAction(f: FormData) {
  try {
    await requestMetricsSync(await boss());
  } catch (err) {
    back(f, { error: `Couldn't start the sync: ${(err as Error).message}` });
  }
  back(f, { saved: "Sync started. New counts appear here within a few minutes while the worker is running." });
}

export async function applySuggestionAction(f: FormData) {
  const res = await applySuggestion(db(), str(f, "id"), "dashboard");
  revalidatePath("/insights");
  if (!res.ok) back(f, { error: res.message });
  // Plan now, so the moved slot gets its posts without waiting for the next planning run.
  await requestPlan(await boss()).catch(() => {});
  back(f, { saved: `${res.message} Posts already planned at the old time are skipped.` });
}

export async function dismissSuggestionAction(f: FormData) {
  await dismissSuggestion(db(), str(f, "id"), "dashboard");
  revalidatePath("/insights");
  back(f, { saved: "Dismissed. Echo won't suggest that change again." });
}

export async function sendReportNowAction(f: FormData) {
  let res: Awaited<ReturnType<typeof sendWeeklyReport>>;
  try {
    res = await sendWeeklyReport(db());
  } catch (err) {
    back(f, { error: `Couldn't build the report: ${(err as Error).message}` });
  }
  if (!res.sent) back(f, { error: res.reason ?? "The report wasn't sent." });
  back(f, { saved: "Sent to your Telegram." });
}

export async function saveLearningAction(f: FormData) {
  const current = await getLearningSettings(db());
  const parsed = LearningSettingsSchema.safeParse({
    enabled: f.get("enabled") === "on",
    minSamples: Number(str(f, "minSamples") || current.minSamples),
    minMultiplier: Number(str(f, "minMultiplier") || current.minMultiplier),
    maxMultiplier: Number(str(f, "maxMultiplier") || current.maxMultiplier),
    autoApplySlots: f.get("autoApplySlots") === "on",
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field: Record<string, string> = {
      minSamples: "Posts needed must be a whole number from 2 to 100.",
      minMultiplier: "The lowest multiplier must be from 0.1 to 1.",
      maxMultiplier: "The highest multiplier must be from 1 to 10.",
    };
    back(f, { error: field[String(issue?.path[0])] ?? issue?.message ?? "Check the learning settings." });
  }
  await saveLearningSettings(db(), parsed.data);
  revalidatePath("/insights");
  back(f, { saved: "Learning settings saved. The worker picks them up within 10 minutes." });
}
