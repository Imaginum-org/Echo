"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { configTarget, loadSchema, readConfig, requestRestart, writeConfig } from "./config";
import { cleanValue, type Field } from "./schema";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

const CLAUDE_URL = "https://api.anthropic.com";
const DEFAULT_OLLAMA = "http://localhost:11434";

function done(anchor: string, result: { error?: string; saved?: string }): never {
  revalidatePath("/settings");
  const q = new URLSearchParams(result as Record<string, string>).toString();
  redirect(`/settings?${q}#${anchor}`);
}

/** Saves, then asks the desktop app to restart the services; in dev mode the person restarts Echo themselves. */
async function save(updates: Record<string, string | null>, anchor: string): Promise<never> {
  if (!Object.keys(updates).length) done(anchor, { saved: "Nothing changed." });
  let error = "";
  let restarting = false;
  try {
    await writeConfig(updates);
    restarting = configTarget().mode === "desktop" && (await requestRestart());
  } catch (err) {
    error = `Couldn't save: ${err instanceof Error ? err.message : String(err)}`;
  }
  if (error) done(anchor, { error });
  done(anchor, {
    saved: restarting
      ? "Saved. Echo restarted its services with the new settings."
      : configTarget().mode === "desktop"
        ? "Saved. Restart Echo from the tray icon to apply it."
        : "Saved to .env. Restart Echo to apply: stop corepack pnpm dev and start it again.",
  });
}

function fieldUpdate(field: Field, f: FormData, current: Record<string, string>): string | null | undefined {
  const old = current[field.key] ?? "";
  if (field.secret) {
    if (f.get(`clear:${field.key}`) === "on") return old ? null : undefined;
    const value = cleanValue(field, String(f.get(field.key) ?? ""));
    return value && value !== old ? value : undefined; // empty means "keep what's saved"
  }
  const raw = field.kind === "boolean" ? (f.get(field.key) === "on" ? "true" : "false") : String(f.get(field.key) ?? "");
  const value = cleanValue(field, raw);
  if (field.kind === "boolean" && !old && value === field.example) return undefined;
  if (value === old) return undefined;
  return value === "" ? null : value;
}

/** Saves one section of platform settings. Only keys from .env.example are accepted. */
export async function saveSectionAction(f: FormData) {
  const id = str(f, "section");
  const sections = await loadSchema();
  const section = sections.find((s) => s.id === id);
  if (!section) done("top", { error: "That settings section no longer exists. Reload the page." });
  const { values } = await readConfig();
  const updates: Record<string, string | null> = {};
  try {
    for (const field of section.groups.flatMap((g) => g.fields)) {
      const u = fieldUpdate(field, f, values);
      if (u !== undefined) updates[field.key] = u;
    }
  } catch (err) {
    done(id, { error: err instanceof Error ? err.message : String(err) });
  }
  await save(updates, id);
}

const MODEL_RE = /^[A-Za-z0-9][\w.:\-/@]{0,120}$/;

function cleanUrl(raw: string, label: string): string {
  const value = raw.trim().replace(/\/+$/, "");
  try {
    const u = new URL(value);
    if (u.protocol === "http:" || u.protocol === "https:") return value;
  } catch {
    // fall through
  }
  throw new Error(`${label} must be a full address like ${DEFAULT_OLLAMA}.`);
}

/** Saves the AI model choice: Ollama on this computer, or Claude with an API key. */
export async function saveAiAction(f: FormData) {
  const { values } = await readConfig();
  const updates: Record<string, string | null> = {};
  const set = (k: string, v: string | null) => {
    if ((values[k] ?? "") !== (v ?? "")) updates[k] = v;
  };
  try {
    const embedUrl = cleanUrl(str(f, "embedUrl") || DEFAULT_OLLAMA, "The embeddings address");
    const embedModel = str(f, "embedModel") || "nomic-embed-text";
    if (!MODEL_RE.test(embedModel)) throw new Error("The embedding model name has characters a model name can't have.");
    set("EMBED_BASE_URL", embedUrl);
    set("EMBED_MODEL", embedModel);

    if (str(f, "provider") === "claude") {
      const key = str(f, "apiKey");
      if (key && (/\s/.test(key) || key.length < 20 || key.length > 400)) throw new Error("That doesn't look like a Claude API key.");
      const hasKey = Boolean(key || (values.AI_BASE_URL?.includes("anthropic.com") && values.AI_API_KEY));
      if (!hasKey) throw new Error("Paste your Claude API key to use Claude.");
      const model = str(f, "claudeModel") || "claude-opus-5-5";
      if (!MODEL_RE.test(model)) throw new Error("The model name has characters a model name can't have.");
      set("AI_BASE_URL", CLAUDE_URL);
      if (key) set("AI_API_KEY", key);
      set("AI_MODEL", model);
    } else {
      const url = cleanUrl(str(f, "ollamaUrl") || DEFAULT_OLLAMA, "The Ollama address");
      const model = str(f, "ollamaModel") || "qwen3:8b";
      if (!MODEL_RE.test(model)) throw new Error("The model name has characters a model name can't have.");
      set("AI_BASE_URL", url);
      set("AI_MODEL", model);
      set("AI_NO_THINK", f.get("think") === "on" ? "false" : "true");
      // A Claude key isn't needed for Ollama, and shouldn't be sent to it.
      if (values.AI_API_KEY) set("AI_API_KEY", null);
    }
  } catch (err) {
    done("ai", { error: err instanceof Error ? err.message : String(err) });
  }
  await save(updates, "ai");
}

/** Dev mode only: fills in APP_SECRET when it's empty. It never replaces one, since that would lose saved tokens. */
export async function generateSecretAction() {
  const { values } = await readConfig();
  if (values.APP_SECRET) done("security", { error: "APP_SECRET is already set. Changing it would make saved tokens unreadable." });
  await save({ APP_SECRET: randomBytes(32).toString("hex") }, "security");
}
