import { existsSync } from "node:fs";
import { join } from "node:path";
import type { NextConfig } from "next";

// The Windows app (apps/desktop) builds the dashboard with ECHO_DESKTOP_BUILD=1. It passes every setting as
// environment variables at run time, so its build must not read the developer's .env.
const desktopBuild = process.env.ECHO_DESKTOP_BUILD === "1";
const repoRoot = join(process.cwd(), "..", "..");

// All apps share the .env file at the repository root. Variables already set in the environment win.
const rootEnv = join(repoRoot, ".env");
if (!desktopBuild && existsSync(rootEnv)) process.loadEnvFile(rootEnv);
// Image cards live in data/media at the repository root (the worker writes them, the dashboard shows them).
if (!desktopBuild) process.env.MEDIA_DIR ??= join(repoRoot, "data", "media");

const config: NextConfig = {
  transpilePackages: ["@mkt/ai", "@mkt/connectors", "@mkt/core", "@mkt/db"],
  // Server-only Node packages stay outside the bundle and load at runtime.
  serverExternalPackages: ["pg", "pg-boss", "jsdom", "@mozilla/readability", "sharp", "satori"],
  // Next's dev badge would cover the sidebar's system block at the bottom left.
  devIndicators: { position: "bottom-right" },
  ...(desktopBuild && {
    // A self-contained server (server.js plus only the files it needs) for the desktop app to run.
    output: "standalone",
    outputFileTracingRoot: repoRoot,
    // The desktop build runs while the code may be mid-edit; `corepack pnpm typecheck` checks types instead.
    typescript: { ignoreBuildErrors: true },
  }),
};

export default config;
