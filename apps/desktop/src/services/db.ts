/**
 * Echo's database in the desktop app: PGlite (Postgres compiled to WebAssembly) with pgvector, served over the
 * Postgres protocol on 127.0.0.1 so the dashboard, worker and bots connect with an ordinary DATABASE_URL.
 * The same setup as `corepack pnpm db:lite`, with its data in the app's data folder.
 */
import { mkdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { onShutdown, ready } from "../child";

const dir = process.env.ECHO_PGLITE_DIR;
const port = Number(process.env.ECHO_DB_PORT);
if (!dir || !port) {
  console.error("[database] ECHO_PGLITE_DIR and ECHO_DB_PORT must be set");
  process.exit(2);
}
mkdirSync(dir, { recursive: true });

// Postgres reserves and touches all of shared_buffers at start (128 MB by default). 32 MB is plenty for one
// person's data and saves over 100 MB of RAM; files it doesn't hold stay in Windows' own file cache.
const db = await PGlite.create(dir, {
  extensions: { vector },
  startParams: [...PGlite.defaultStartParams, "-c", "shared_buffers=32MB", "-c", "maintenance_work_mem=32MB"],
});
// Queries run one at a time inside PGlite; connections only queue them, so allow plenty.
const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 100 });
server.addEventListener("error", (e) => console.error(`[database] ${String((e as CustomEvent).detail)}`));
await server.start();
console.log(`[database] ready on 127.0.0.1:${port}`);

onShutdown(async () => {
  console.log("[database] stopping");
  await server.stop();
  await db.close();
  console.log("[database] stopped");
});
ready({ port });
