"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DateTime } from "luxon";
import {
  approveIssue,
  createIssueNow,
  editIssue,
  enqueueNewsletterDraft,
  redraftIssue,
  rejectIssue,
  requestNewsletterPlan,
  sendTestEmail,
  sendTestIssue,
} from "@mkt/core";
import {
  CADENCES,
  DAYS,
  deleteIssue,
  getNewsletterSettings,
  getSettings,
  isValidEmail,
  saveNewsletterSettings,
  type NewsletterSettings,
} from "@mkt/db";
import { boss, db } from "@/lib/server";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, params: Record<string, string>) => redirect(`${path}?${new URLSearchParams(params).toString()}`);
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const clamp = (v: string, min: number, max: number, dflt: number) => Math.min(max, Math.max(min, Math.round(Number(v) || dflt)));

export async function draftNowAction() {
  let target = "/newsletter";
  let msg: Record<string, string>;
  try {
    const issue = await createIssueNow(db());
    await enqueueNewsletterDraft(await boss(), issue.id);
    target = `/newsletter/${issue.id}`;
    msg = { saved: "Echo is writing the issue from your latest posts. With a local model this takes a few minutes; refresh to see it." };
  } catch (err) {
    msg = { error: message(err) };
  }
  revalidatePath("/newsletter");
  back(target, msg);
}

export async function saveIssueAction(f: FormData) {
  const id = str(f, "id");
  const { issue, issues } = await editIssue(db(), id, { subject: str(f, "subject"), preheader: str(f, "preheader"), body: String(f.get("body") ?? "") });
  revalidatePath(`/newsletter/${id}`);
  if (!issue) back(`/newsletter/${id}`, { error: "This issue can't be edited any more (it's sending or sent)." });
  back(`/newsletter/${id}`, issues.length ? { error: `Saved, but fix this before it can go out: ${issues.join(" ")}` } : { saved: "Saved." });
}

export async function approveIssueAction(f: FormData) {
  const id = str(f, "id");
  const { issue, problems } = await approveIssue(db(), await boss(), id);
  revalidatePath(`/newsletter/${id}`);
  revalidatePath("/newsletter");
  if (problems.length) back(`/newsletter/${id}`, { error: `Not approved: ${problems.join(" ")}` });
  const settings = await getSettings(db());
  const at = issue?.scheduled_at ? DateTime.fromJSDate(new Date(issue.scheduled_at), { zone: settings.timezone }) : null;
  back(`/newsletter/${id}`, {
    saved: at && at.toMillis() > Date.now() + 60_000 ? `Approved. It goes out ${at.toFormat("ccc d LLL, HH:mm")}.` : "Approved. Sending starts within a minute.",
  });
}

export async function scheduleIssueAction(f: FormData) {
  const id = str(f, "id");
  const settings = await getSettings(db());
  const when = DateTime.fromISO(str(f, "at"), { zone: settings.timezone });
  if (!when.isValid) back(`/newsletter/${id}`, { error: "Pick a date and time." });
  if (when.toMillis() < Date.now() - 60_000) back(`/newsletter/${id}`, { error: "That time has passed. Pick a later one, or choose Send now." });
  const { problems } = await approveIssue(db(), await boss(), id, { at: when.toJSDate() });
  revalidatePath(`/newsletter/${id}`);
  revalidatePath("/newsletter");
  back(`/newsletter/${id}`, problems.length ? { error: `Not scheduled: ${problems.join(" ")}` } : { saved: `Scheduled for ${when.toFormat("ccc d LLL, HH:mm")}.` });
}

export async function rejectIssueAction(f: FormData) {
  const id = str(f, "id");
  const issue = await rejectIssue(db(), id);
  revalidatePath(`/newsletter/${id}`);
  revalidatePath("/newsletter");
  back(`/newsletter/${id}`, issue ? { saved: "Rejected. It won't be sent." } : { error: "This issue can't be rejected any more." });
}

export async function redraftIssueAction(f: FormData) {
  const id = str(f, "id");
  const issue = await redraftIssue(db(), await boss(), id);
  revalidatePath(`/newsletter/${id}`);
  back(`/newsletter/${id}`, issue ? { saved: "Writing it again from your latest posts. Refresh in a few minutes." } : { error: "This issue can't be rewritten now." });
}

export async function deleteIssueAction(f: FormData) {
  await deleteIssue(db(), str(f, "id"));
  revalidatePath("/newsletter");
  back("/newsletter", { saved: "Deleted the draft." });
}

export async function sendTestIssueAction(f: FormData) {
  const id = str(f, "id");
  const to = str(f, "to");
  let msg: Record<string, string>;
  try {
    if (!isValidEmail(to)) throw new Error("Enter the address to send the test to.");
    await sendTestIssue(db(), id, to);
    msg = { saved: `Test sent to ${to}. Its unsubscribe link does nothing.` };
  } catch (err) {
    msg = { error: `Test not sent: ${message(err)}` };
  }
  back(`/newsletter/${id}`, msg);
}

export async function sendTestEmailAction(f: FormData) {
  const to = str(f, "to");
  let msg: Record<string, string>;
  try {
    if (!isValidEmail(to)) throw new Error("Enter the address to send the test to.");
    await sendTestEmail(db(), to);
    msg = { saved: `Test email sent to ${to}. If it doesn't arrive in a few minutes, check its spam folder.` };
  } catch (err) {
    msg = { error: `Test email not sent: ${message(err)}` };
  }
  back("/newsletter", msg);
}

export async function saveNewsletterSettingsAction(f: FormData) {
  let msg: Record<string, string>;
  try {
    const current = await getNewsletterSettings(db());
    const cadence = str(f, "cadence") as NewsletterSettings["cadence"];
    const day = str(f, "day") as NewsletterSettings["day"];
    const time = str(f, "time");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error("Use a 24-hour time such as 09:30.");
    const replyTo = str(f, "replyTo");
    if (replyTo && !isValidEmail(replyTo)) throw new Error("The reply-to address doesn't look like an email address.");
    const saved = await saveNewsletterSettings(db(), {
      ...current,
      enabled: f.get("enabled") === "on",
      cadence: CADENCES.includes(cadence) ? cadence : current.cadence,
      day: DAYS.includes(day) ? day : current.day,
      monthDay: clamp(str(f, "monthDay"), 1, 28, current.monthDay),
      time,
      fromName: str(f, "fromName").replace(/["<>\r\n]/g, "").slice(0, 100),
      replyTo,
      postalAddress: str(f, "postalAddress").slice(0, 500),
      voiceNotes: str(f, "voiceNotes").slice(0, 2000),
      batchSize: clamp(str(f, "batchSize"), 1, 500, current.batchSize),
      batchPauseSeconds: clamp(str(f, "batchPauseSeconds"), 1, 3600, current.batchPauseSeconds),
      draftLeadHours: clamp(str(f, "draftLeadHours"), 1, 168, current.draftLeadHours),
      digest: { telegram: f.get("digestTelegram") === "on", discord: f.get("digestDiscord") === "on" },
    });
    if (saved.enabled) await requestNewsletterPlan(await boss());
    msg = { saved: saved.enabled ? "Saved. Echo drafts each issue before its send time." : "Saved. Scheduled issues are off; you can still draft one by hand." };
  } catch (err) {
    msg = { error: message(err) };
  }
  revalidatePath("/newsletter");
  back("/newsletter", msg);
}
