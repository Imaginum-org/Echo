/**
 * The desktop app's configuration file (echo.env in the data folder) and the environment each part of Echo
 * gets. Same format as the repository's .env, so the Settings page edits both the same way.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv, updateEnv } from "../../web/app/settings/envfile";

export interface DataPaths {
  dataDir: string;
  configFile: string;
  logDir: string;
  mediaDir: string;
  pgliteDir: string;
  stateFile: string;
}

export function dataPaths(dataDir: string): DataPaths {
  return {
    dataDir,
    configFile: join(dataDir, "echo.env"),
    logDir: join(dataDir, "logs"),
    mediaDir: join(dataDir, "media"),
    pgliteDir: join(dataDir, "pglite"),
    stateFile: join(dataDir, "desktop-state.json"),
  };
}

export const newSecret = () => randomBytes(32).toString("hex");

export function configTemplate(secret: string): string {
  return `# Echo settings. Change them on Echo's Settings page, which restarts its services to apply them.
# After editing this file by hand, choose "Restart services" from Echo's tray menu.
# Keep this file private: it holds your platform tokens.

# Encrypts the tokens Echo saves in its database. Made on first launch; don't change it.
APP_SECRET=${secret}

# AI model: Ollama on this computer (free). Get it from https://ollama.com/download, then run
#   ollama pull qwen3:8b
#   ollama pull nomic-embed-text
AI_BASE_URL=http://localhost:11434
AI_MODEL=qwen3:8b
AI_NO_THINK=true
EMBED_BASE_URL=http://localhost:11434
EMBED_MODEL=nomic-embed-text
`;
}

function writeAtomic(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, file);
}

/** Creates echo.env on first launch, and fills in APP_SECRET if it's empty. Returns true if it created the file. */
export function ensureConfig(file: string): boolean {
  if (!existsSync(file)) {
    writeAtomic(file, configTemplate(newSecret()));
    return true;
  }
  const text = readFileSync(file, "utf8");
  if (!parseEnv(text).APP_SECRET) writeAtomic(file, updateEnv(text, { APP_SECRET: newSecret() }));
  return false;
}

export function readConfig(file: string): Record<string, string> {
  try {
    return parseEnv(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

/** True when a bot token is set, so the bots process has something to run. */
export function wantsBots(config: Record<string, string>): boolean {
  return Boolean(config.TELEGRAM_BOT_TOKEN || config.DISCORD_BOT_TOKEN);
}

/** Variables from the desktop app's own environment that children must not inherit. */
const DROP = /^(ELECTRON_|NODE_OPTIONS$|NODE_PATH$|npm_|PNPM_|INIT_CWD$|DATABASE_URL$|PORT$|HOSTNAME$|ECHO_CONTROL_)/;

/**
 * The environment for a child: the user's environment, then echo.env, then what the app manages itself
 * (database address, folders), which always wins.
 */
export function childEnv(
  base: NodeJS.ProcessEnv,
  config: Record<string, string>,
  managed: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(base)) if (!DROP.test(k)) env[k] = v;
  for (const [k, v] of Object.entries(config)) if (v !== "") env[k] = v;
  for (const [k, v] of Object.entries(managed)) if (v !== undefined) env[k] = v;
  return env;
}

export interface DesktopState {
  paused: boolean;
  webPort?: number;
  trayHintShown?: boolean;
}

export function loadState(file: string): DesktopState {
  try {
    return { paused: false, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<DesktopState>) };
  } catch {
    return { paused: false };
  }
}

export function saveState(file: string, state: DesktopState) {
  try {
    writeAtomic(file, JSON.stringify(state, null, 2));
  } catch {
    // Not worth failing over; the defaults are fine.
  }
}
