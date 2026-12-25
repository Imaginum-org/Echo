/**
 * Starts the dashboard: the Next.js standalone server built by `corepack pnpm desktop:build`. It listens on
 * HOSTNAME:PORT, which the desktop app sets to 127.0.0.1 and a free port, so it's never reachable from the network.
 */
import { pathToFileURL } from "node:url";
import { onShutdown } from "../child";

const server = process.env.ECHO_WEB_SERVER;
if (!server) {
  console.error("[dashboard] ECHO_WEB_SERVER must be set");
  process.exit(2);
}
if (process.env.HOSTNAME !== "127.0.0.1") {
  console.error("[dashboard] refusing to start: HOSTNAME must be 127.0.0.1");
  process.exit(2);
}
onShutdown(() => console.log("[dashboard] stopping"), 5000);
await import(pathToFileURL(server).href);
