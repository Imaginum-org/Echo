import {
  decideSuggestion,
  getLearningSettings,
  getSettings,
  getState,
  getSuggestion,
  listPublishedPosts,
  listSuggestions,
  saveSettings,
  setState,
  syncSuggestions,
  type Db,
  type LearningSettings,
  type Settings,
  type Suggestion,
} from "@mkt/db";
import { LEARN_EXPLORE, setThemeLearning } from "../planner";
import { notifyOwner } from "../review";
import {
  LEARN_WINDOW_DAYS,
  maturePosts,
  scorePosts,
  slotTimeStats,
  themeMultipliers,
  themeStats,
  typicalScore,
  type ScoredPost,
  type ThemeStat,
} from "./score";
import { applySlotMove, SLOT_MOVE, slotMoveDone, slotSuggestions, type SlotMovePayload } from "./suggest";

export interface LearningModel {
  computedAt: Date;
  learning: LearningSettings;
  /** Scored posts from the learning window that are old enough to judge. */
  scored: ScoredPost[];
  themes: ThemeStat[];
  /** Learned multipliers the planner uses (empty when learning is off or there isn't enough data). */
  multipliers: Record<string, number>;
}

/** Scores the last LEARN_WINDOW_DAYS of posts and works out each theme's multiplier. */
export async function computeLearning(db: Db, now = new Date()): Promise<LearningModel> {
  const learning = await getLearningSettings(db);
  const posts = await listPublishedPosts(db, { from: new Date(now.getTime() - LEARN_WINDOW_DAYS * 86400_000), to: now });
  const scored = maturePosts(scorePosts(posts), now);
  const themes = themeStats(scored, learning);
  return {
    computedAt: now,
    learning,
    scored,
    themes,
    multipliers: learning.enabled ? themeMultipliers(themes) : {},
  };
}

/** Gives the planner in this process the latest multipliers. The worker calls it on a timer. */
export async function refreshThemeLearning(db: Db, now = new Date()): Promise<LearningModel> {
  const model = await computeLearning(db, now);
  setThemeLearning(model.learning.enabled ? { multipliers: model.multipliers, explore: LEARN_EXPLORE } : {});
  return model;
}

/** The best posting time per platform, if any time has enough posts. */
export function bestTimes(model: LearningModel, timezone: string) {
  const overall = typicalScore(model.scored.map((p) => p.score));
  return slotTimeStats(model.scored, timezone)
    .filter((s) => s.posts >= model.learning.minSamples)
    .map((s) => ({ ...s, relative: s.typical / overall }))
    .sort((a, b) => b.relative - a.relative);
}

const AUTO_APPLY_KEY = "learn:auto-apply";
const AUTO_APPLY_EVERY_DAYS = 7;

/**
 * Runs after each sync: refreshes the planner's multipliers and the slot suggestions. On full
 * auto, with "apply slot suggestions automatically" on, it applies at most one a week and tells you.
 */
export async function runLearning(db: Db, now = new Date()): Promise<{ model: LearningModel; fresh: Suggestion[]; autoApplied?: string }> {
  const model = await refreshThemeLearning(db, now);
  if (!model.learning.enabled) return { model, fresh: [] };
  const settings = await getSettings(db);
  const fresh = await syncSuggestions(db, [SLOT_MOVE], slotSuggestions(settings, model.scored, model.learning));

  let autoApplied: string | undefined;
  if (model.learning.autoApplySlots && settings.autopilot === "full_auto") {
    const last = await getState<{ at: string }>(db, AUTO_APPLY_KEY);
    const due = !last || now.getTime() - new Date(last.at).getTime() >= AUTO_APPLY_EVERY_DAYS * 86400_000;
    const next = due ? (await listSuggestions(db, { statuses: ["pending"], limit: 1 }))[0] : undefined;
    if (next) {
      const res = await applySuggestion(db, next.id, "auto");
      if (res.ok) {
        autoApplied = next.title;
        await setState(db, AUTO_APPLY_KEY, { at: now.toISOString(), id: next.id });
        await notifyOwner(`Echo changed your schedule on its own (full auto):\n${res.message}\n\nUndo it on Brand and schedule.`);
      }
    }
  }
  return { model, fresh, autoApplied };
}

/** Applies a pending suggestion. Returns what changed, or why it couldn't. */
export async function applySuggestion(db: Db, id: string, by: string): Promise<{ ok: boolean; message: string }> {
  const s = await getSuggestion(db, id);
  if (!s || s.status !== "pending") return { ok: false, message: "That suggestion was already handled." };
  if (s.kind !== SLOT_MOVE) return { ok: false, message: `Echo doesn't know how to apply "${s.kind}".` };
  const p = s.payload as unknown as SlotMovePayload;
  const settings: Settings = await getSettings(db);
  const schedule = applySlotMove(settings.schedule, p);
  if (!schedule) {
    await decideSuggestion(db, id, "expired", by);
    return { ok: false, message: "Your schedule changed since this was suggested, so it no longer applies." };
  }
  // Claim it first, so two clicks can't apply it twice.
  if (!(await decideSuggestion(db, id, "applied", by))) return { ok: false, message: "That suggestion was already handled." };
  await saveSettings(db, { ...settings, schedule });
  return { ok: true, message: slotMoveDone(p) };
}

export async function dismissSuggestion(db: Db, id: string, by: string): Promise<boolean> {
  return Boolean(await decideSuggestion(db, id, "dismissed", by));
}
