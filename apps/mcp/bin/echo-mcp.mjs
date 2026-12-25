#!/usr/bin/env node
// Starts Echo's MCP server over stdio. Works from any folder: every path is found from this file,
// and the .env at the root of the Echo folder is loaded (variables already set win).
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { register } from "tsx/esm/api";

const here = dirname(fileURLToPath(import.meta.url));
const envFile = process.env.ECHO_ENV_FILE || join(here, "..", "..", "..", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
register();
await import(pathToFileURL(join(here, "..", "src", "index.ts")).href);
