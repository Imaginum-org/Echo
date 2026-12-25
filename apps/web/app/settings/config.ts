import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseEnv, updateEnv } from "./envfile";
import { parseExample, type Section } from "./schema";

/**
 * Where Echo's settings live. The desktop app sets ECHO_CONFIG_FILE to the echo.env in its data folder;
 * otherwise (running from the repository) it's the .env at the repository root.
 */
export interface ConfigTarget {
  mode: "desktop" | "dev";
  file: string;
}

function repoRoot(): string | undefined {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

export function configTarget(): ConfigTarget {
  const file = process.env.ECHO_CONFIG_FILE;
  if (file) return { mode: "desktop", file };
  return { mode: "dev", file: join(repoRoot() ?? join(process.cwd(), "..", ".."), ".env") };
}

export async function readConfig(): Promise<ConfigTarget & { exists: boolean; text: string; values: Record<string, string> }> {
  const target = configTarget();
  let text = "";
  let exists = false;
  try {
    // A user file chosen at run time: keep the bundler from tracing the whole project.
    text = await readFile(/*turbopackIgnore: true*/ target.file, "utf8");
    exists = true;
  } catch {
    // No file yet: saving creates it.
  }
  return { ...target, exists, text, values: parseEnv(text) };
}

/** Writes the changed keys, keeping every other line. Writes to a temporary file first, then swaps it in. */
export async function writeConfig(updates: Record<string, string | null>): Promise<ConfigTarget> {
  const current = await readConfig();
  const next = updateEnv(current.text, updates);
  const tmp = `${current.file}.${process.pid}.tmp`;
  await writeFile(tmp, next, { encoding: "utf8", mode: 0o600 });
  await rename(tmp, current.file);
  return current;
}

/** The sections and keys this page offers, from .env.example (shipped with the desktop app as env.example). */
export async function loadSchema(): Promise<Section[]> {
  const candidates = [process.env.ECHO_ENV_EXAMPLE, repoRoot() && join(repoRoot()!, ".env.example")].filter(Boolean) as string[];
  for (const path of candidates) {
    try {
      return parseExample(await readFile(path, "utf8"));
    } catch {
      // try the next place
    }
  }
  return [];
}

/**
 * Asks the desktop app to restart Echo's services so they read the new settings. The control address and its
 * token come from the desktop app's environment and only work on 127.0.0.1. Returns false outside the desktop app.
 */
export async function requestRestart(): Promise<boolean> {
  const url = process.env.ECHO_CONTROL_URL;
  const token = process.env.ECHO_CONTROL_TOKEN;
  if (!url || !token) return false;
  try {
    const res = await fetch(new URL("/restart", url), {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface OllamaStatus {
  url: string;
  running: boolean;
  models: string[];
}

/** Asks Ollama which models are installed. Only ever talks to the Ollama address in the settings. */
export async function ollamaStatus(url: string): Promise<OllamaStatus> {
  try {
    const res = await fetch(new URL("/api/tags", url), { signal: AbortSignal.timeout(2000), cache: "no-store" });
    if (!res.ok) return { url, running: false, models: [] };
    const body = (await res.json()) as { models?: { name?: string }[] };
    const models = (body.models ?? []).map((m) => m.name ?? "").filter(Boolean).sort();
    return { url, running: true, models };
  } catch {
    return { url, running: false, models: [] };
  }
}
