import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import type { Db } from "../src/client";
import { migrate } from "../src/migrate";

/** An in-memory Postgres with pgvector, migrated, for tests. */
export async function testDb(): Promise<Db & { close(): Promise<void> }> {
  const pg = await PGlite.create({ extensions: { vector } });
  const db: Db = {
    query: async <T>(text: string, params?: unknown[]) => ({ rows: (await pg.query<T>(text, params as any[])).rows }),
    exec: (text: string) => pg.exec(text),
  };
  await migrate(db);
  return Object.assign(db, { close: () => pg.close() });
}
