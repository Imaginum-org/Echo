import { getBoss } from "@mkt/core";
import { getDb } from "@mkt/db";

export const db = () => getDb();
export const boss = () => getBoss("client");

/** Runs a loader and turns "database not reachable" into a message the page can show. */
export async function load<T>(fn: () => Promise<T>): Promise<{ data: T; error: null } | { data: null; error: string }> {
  try {
    return { data: await fn(), error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const hint = /ECONNREFUSED|connect|DATABASE_URL|does not exist/i.test(msg)
      ? " Is the database running? Start it with: corepack pnpm db:lite (or docker compose up -d)"
      : "";
    return { data: null, error: msg + hint };
  }
}

/** True when the writing and embedding endpoints both answer (Ollama replies "Ollama is running"). */
export async function aiReachable(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const urls = new Set([env.AI_BASE_URL || "http://localhost:11434", env.EMBED_BASE_URL || "http://localhost:11434"]);
  const results = await Promise.all(
    [...urls].map((u) =>
      fetch(u, { method: "GET", signal: AbortSignal.timeout(1500) }).then(
        () => true,
        () => false,
      ),
    ),
  );
  return results.every(Boolean);
}
