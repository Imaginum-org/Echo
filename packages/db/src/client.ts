import pg from "pg";

/** The small slice of a Postgres client the app uses. pg's Pool and PGlite both fit it. */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Runs one or more statements with no parameters (used for migrations). */
  exec(text: string): Promise<unknown>;
}

let pool: pg.Pool | undefined;

export function getDb(): Db {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
    pool = new pg.Pool({ connectionString: url, max: 5 });
  }
  const p = pool;
  return {
    query: async <T>(text: string, params?: unknown[]) => {
      const res = await p.query(text, params as unknown[] | undefined);
      return { rows: res.rows as T[] };
    },
    exec: async (text: string) => {
      // One dedicated connection, so a failed multi-statement script can be rolled back cleanly.
      const client = await p.connect();
      try {
        return await client.query(text);
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
}
