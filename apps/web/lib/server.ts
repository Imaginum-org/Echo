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
