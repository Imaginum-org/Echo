import { existsSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

// All apps share the .env file at the repository root. Variables already set in the environment win.
const rootEnv = join(process.cwd(), "..", "..", ".env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
// Image cards live in data/media at the repository root (the worker writes them, the dashboard shows them).
process.env.MEDIA_DIR ??= join(process.cwd(), "..", "..", "data", "media");

const config: NextConfig = {
  transpilePackages: ["@mkt/ai", "@mkt/connectors", "@mkt/core", "@mkt/db"],
  // Server-only Node packages stay outside the bundle and load at runtime.
  serverExternalPackages: ["pg", "pg-boss", "jsdom", "@mozilla/readability", "sharp", "satori"],
};

export default config;
