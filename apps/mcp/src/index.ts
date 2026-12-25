import "./quiet";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { closeDb, getDb } from "@mkt/db";
import { createEchoServer } from "./server";
import type { JobQueue } from "./tools";

/**
 * Echo's MCP server over stdio. It reads and changes Echo's database and job queue directly and
 * opens no network port. Start it with bin/echo-mcp.mjs, which loads the root .env first.
 */

if (!process.env.DATABASE_URL) {
  console.error("[echo-mcp] DATABASE_URL isn't set. Put it in the .env file at the root of your Echo folder.");
  process.exit(1);
}

const db = getDb();
// @mkt/core is loaded on first use: it takes several seconds, and the client wants an answer sooner.
let coreLoaded = false;
const core = async () => {
  const mod = await import("@mkt/core");
  coreLoaded = true;
  return mod;
};
const deps = { db, boss: async () => (await core()).getBoss("client") as Promise<JobQueue> };
const handle = serveStdio(() => createEchoServer(deps), {
  onerror: (err) => console.error(`[echo-mcp] ${err.message}`),
});
console.error("[echo-mcp] ready on stdio");
// Echo's core takes several seconds to load. Loading it blocks this process, so it starts once the
// client has had time to connect and list the tools, and is usually ready by the first tool call.
setTimeout(() => {
  void import("./tools").catch((err: Error) => console.error(`[echo-mcp] couldn't load the tools: ${err.message}`));
}, 2500).unref();

let stopping = false;
async function shutdown(reason: string) {
  if (stopping) return;
  stopping = true;
  console.error(`[echo-mcp] stopping (${reason})`);
  await handle.close().catch(() => undefined);
  if (coreLoaded) await (await core()).stopBoss().catch(() => undefined);
  await closeDb().catch(() => undefined);
  process.exit(0);
}
// The client closing our stdin means the session is over.
process.stdin.on("end", () => void shutdown("stdin closed"));
process.stdin.on("close", () => void shutdown("stdin closed"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
