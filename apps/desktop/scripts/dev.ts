/**
 * `corepack pnpm desktop:dev`: builds the stage (everything but the installer) and opens it in Electron, with
 * its data in %APPDATA%\Echo Dev so it never touches an installed Echo.
 *
 *   --reuse      open the last stage without building
 *   --skip-web   rebuild the main process and services but reuse the last dashboard build
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const desktop = resolve(import.meta.dirname, "..");
const stage = join(desktop, "stage");

if (!args.includes("--reuse") || !existsSync(join(stage, "app", "main.cjs"))) {
  const res = spawnSync(process.execPath, ["--import", "tsx", join(desktop, "scripts", "build.ts"), "--no-installer", ...args.filter((a) => a === "--skip-web")], {
    cwd: desktop,
    stdio: "inherit",
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

// The electron package's main export is the path to its binary.
const electron = createRequire(join(desktop, "package.json"))("electron") as unknown as string;
const env: NodeJS.ProcessEnv = { ...process.env, ECHO_RESOURCES: join(stage, "resources", "echo") };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [join(stage, "app")], { stdio: "inherit", env });
child.on("exit", (code) => process.exit(code ?? 0));
