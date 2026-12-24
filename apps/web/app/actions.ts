"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  addText,
  addUrl,
  approvePost,
  approveReply,
  dismissReply,
  editPost,
  editReply,
  getPublishers,
  redraftReply,
  regeneratePost,
  rejectPost,
  requestPlan,
} from "@mkt/core";
import {
  AUTOPILOT,
  deleteSource,
  getSettings,
  PLATFORMS,
  saveSettings,
  type Platform,
  type Settings,
} from "@mkt/db";
import { parseSchedule } from "@/lib/schedule";
import { boss, db } from "@/lib/server";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, params: Record<string, string>) =>
  redirect(`${path}?${new URLSearchParams(params).toString()}`);

export async function approveAction(f: FormData) {
  await approvePost(db(), str(f, "id"), "dashboard");
  revalidatePath("/");
}

export async function rejectAction(f: FormData) {
  await rejectPost(db(), str(f, "id"), "dashboard");
  revalidatePath("/");
}

export async function regenerateAction(f: FormData) {
  await regeneratePost(db(), await boss(), str(f, "id"), "dashboard");
  revalidatePath("/");
}

export async function editAction(f: FormData) {
  const { issues } = await editPost(db(), str(f, "id"), str(f, "body"), "dashboard");
  revalidatePath("/");
  if (issues.length) back("/", { error: `Saved, but it won't publish until fixed: ${issues.join(" ")}` });
}

export async function planNowAction() {
  await requestPlan(await boss());
  back("/", { saved: "Planning started. Drafts appear here as the worker writes them." });
}

export async function saveSettingsAction(f: FormData) {
  let error = "";
  try {
    const current = await getSettings(db());
    const themes = str(f, "themes")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [name = "", weight = "1", ...notes] = l.split("|").map((s) => s.trim());
        return { name, weight: Math.min(10, Math.max(1, Number(weight) || 1)), notes: notes.join(" | ") };
      });
    const tz = str(f, "timezone") || "UTC";
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
    } catch {
      throw new Error(`"${tz}" isn't a time zone. Use a name like Asia/Kolkata or Europe/London.`);
    }
    const autopilot = str(f, "autopilot");
    await saveSettings(db(), {
      ...current,
      brand: {
        name: str(f, "name"),
        about: str(f, "about"),
        voice: str(f, "voice") || current.brand.voice,
        audience: str(f, "audience"),
        offers: str(f, "offers"),
        bannedWords: str(f, "bannedWords").split(",").map((w) => w.trim()).filter(Boolean),
        maxHashtags: Math.min(10, Math.max(0, Number(str(f, "maxHashtags")) || 0)),
        color: /^#[0-9a-f]{6}$/i.test(str(f, "color")) ? str(f, "color") : current.brand.color,
      },
      themes,
      schedule: parseSchedule(str(f, "schedule")),
      timezone: tz,
      autopilot: (AUTOPILOT as readonly string[]).includes(autopilot) ? (autopilot as Settings["autopilot"]) : "review_window",
      horizonDays: Math.min(14, Math.max(1, Number(str(f, "horizonDays")) || 3)),
      engage: {
        enabled: f.get("engageEnabled") === "on",
        replyWindowMinutes: Math.min(1440, Math.max(0, Math.round(Number(str(f, "replyWindowMinutes") || 15)))),
        maxPerAuthorPerHour: Math.min(50, Math.max(1, Math.round(Number(str(f, "maxPerAuthorPerHour")) || 5))),
      },
    });
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  revalidatePath("/brand");
  back("/brand", error ? { error } : { saved: "Saved. The worker plans new slots within 15 minutes." });
}

export async function addTextAction(f: FormData) {
  let msg: Record<string, string>;
  try {
    const { chunks } = await addText(db(), str(f, "title") || "Untitled note", str(f, "content"));
    msg = { saved: `Added ${chunks} chunk(s) to the brand brain.` };
  } catch (err) {
    msg = { error: err instanceof Error ? err.message : String(err) };
  }
  revalidatePath("/sources");
  back("/sources", msg);
}

export async function addUrlAction(f: FormData) {
  let msg: Record<string, string>;
  try {
    const { added, skipped } = await addUrl(db(), str(f, "url"), Number(str(f, "maxPages")) || 1);
    msg = added.length
      ? { saved: `Read ${added.length} page(s)${skipped.length ? `; skipped ${skipped.length} with too little text` : ""}.` }
      : { error: "No readable pages found at that address." };
  } catch (err) {
    msg = { error: err instanceof Error ? err.message : String(err) };
  }
  revalidatePath("/sources");
  back("/sources", msg);
}

export async function deleteSourceAction(f: FormData) {
  await deleteSource(db(), Number(str(f, "id")));
  revalidatePath("/sources");
}

export async function testPostAction(f: FormData) {
  const platform = str(f, "platform") as Platform;
  let msg: Record<string, string>;
  try {
    if (!PLATFORMS.includes(platform)) throw new Error("Unknown platform");
    const text = str(f, "text");
    if (!text) throw new Error("Write the test post first.");
    const res = await getPublishers(db())[platform].publish(text, { idempotencyKey: crypto.randomUUID() });
    msg = { saved: `Posted to ${platform}${res.url ? `: ${res.url}` : "."}` };
  } catch (err) {
    msg = { error: err instanceof Error ? err.message : String(err) };
  }
  back("/connections", msg);
}

// ── Inbox ──────────────────────────────────────────────────────────────────

export async function sendReplyAction(f: FormData) {
  const item = await approveReply(db(), await boss(), str(f, "id"), "dashboard");
  revalidatePath("/inbox");
  if (!item) back("/inbox", { error: "That reply can't be sent from its current state." });
}

export async function dismissReplyAction(f: FormData) {
  await dismissReply(db(), str(f, "id"), "dashboard");
  revalidatePath("/inbox");
}

export async function redraftReplyAction(f: FormData) {
  await redraftReply(db(), await boss(), str(f, "id"), "dashboard");
  revalidatePath("/inbox");
}

export async function editReplyAction(f: FormData) {
  const { item, issues } = await editReply(db(), await boss(), str(f, "id"), str(f, "reply"), "dashboard");
  revalidatePath("/inbox");
  if (!item) back("/inbox", { error: "That reply was already sent." });
  if (issues.length) back("/inbox", { error: `Saved, but it won't be sent until fixed: ${issues.join(" ")}` });
}
