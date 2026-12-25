import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { childEnv, configTemplate, dataPaths, ensureConfig, readConfig, wantsBots } from "../src/config";
import { startControl } from "../src/control";
import { freePort, isPortFree } from "../src/ports";
import { Service } from "../src/supervisor";

const dir = mkdtempSync(join(tmpdir(), "echo-sup-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const logDir = join(dir, "logs");
const script = (name: string, body: string) => {
  const p = join(dir, `${name}.cjs`);
  writeFileSync(p, body);
  return p;
};
// Child scripts run under plain Node here; in the app they run under Electron's Node (ELECTRON_RUN_AS_NODE).
const opts = { execPath: process.execPath, logDir };

describe("Service", () => {
  it("waits for the ready message, then stops the child cleanly on request", async () => {
    const s = new Service(
      {
        name: "ipc",
        script: script(
          "ipc",
          `process.channel.unref();
           setInterval(() => {}, 1000);
           process.on("message", (m) => { if (m.type === "echo:shutdown") { console.log("bye"); process.exit(0); } });
           setTimeout(() => process.send({ type: "echo:ready", port: 1 }), 200);`,
        ),
        env: () => ({ ...process.env }),
        ready: "ipc",
        restart: "always",
      },
      opts,
    );
    await s.start();
    expect(s.state).toBe("running");
    expect(s.readyInfo.port).toBe(1);
    await s.stop(5000);
    expect(s.state).toBe("stopped");
    expect(readFileSync(join(logDir, "ipc.log"), "utf8")).toContain("bye");
    s.close();
  });

  it("restarts a child that crashes, after a delay", async () => {
    const marker = join(dir, "crashed-once");
    const s = new Service(
      {
        name: "crashy",
        script: script(
          "crashy",
          `const fs = require("fs");
           if (!fs.existsSync(${JSON.stringify(marker)})) { fs.writeFileSync(${JSON.stringify(marker)}, "1"); setTimeout(() => process.exit(3), 100); }
           else { process.channel.unref(); setInterval(() => {}, 1000); process.on("message", () => process.exit(0)); }`,
        ),
        env: () => ({ ...process.env }),
        ready: "spawn",
        restart: "always",
      },
      opts,
    );
    const states: string[] = [];
    s.on("state", (st: string) => states.push(st));
    await s.start();
    await new Promise((r) => setTimeout(r, 2500));
    expect(states).toContain("waiting");
    expect(s.state).toBe("running");
    expect(existsSync(marker)).toBe(true);
    await s.stop(5000);
    s.close();
  });

  it("ends a child that ignores the stop request after the timeout", async () => {
    const s = new Service(
      { name: "stubborn", script: script("stubborn", `setInterval(() => {}, 1000); process.on("message", () => {});`), env: () => ({ ...process.env }), ready: "spawn", restart: "always" },
      opts,
    );
    await s.start();
    const t = Date.now();
    await s.stop(500);
    expect(s.running).toBe(false);
    expect(Date.now() - t).toBeLessThan(5000);
    s.close();
  });

  it("runs a one-off script to the end and reports failure", async () => {
    const ok = new Service({ name: "once-ok", script: script("once-ok", "console.log('done')"), env: () => ({ ...process.env }), ready: "spawn", restart: "never" }, opts);
    await expect(ok.runToEnd(10_000)).resolves.toBeUndefined();
    const bad = new Service({ name: "once-bad", script: script("once-bad", "console.error('failed: no tables'); process.exit(2)"), env: () => ({ ...process.env }), ready: "spawn", restart: "never" }, opts);
    await expect(bad.runToEnd(10_000)).rejects.toThrow(/code 2/);
    ok.close();
    bad.close();
  });
});

describe("config", () => {
  it("creates echo.env with a random APP_SECRET and Ollama defaults, once", () => {
    const paths = dataPaths(join(dir, "data"));
    rmSync(paths.dataDir, { recursive: true, force: true });
    mkdirSync(paths.dataDir, { recursive: true });
    expect(ensureConfig(paths.configFile)).toBe(true);
    const first = readConfig(paths.configFile);
    expect(first.APP_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(first.AI_BASE_URL).toBe("http://localhost:11434");
    expect(ensureConfig(paths.configFile)).toBe(false);
    expect(readConfig(paths.configFile).APP_SECRET).toBe(first.APP_SECRET);
  });

  it("fills in a missing APP_SECRET without touching other lines", () => {
    const file = join(dir, "partial.env");
    writeFileSync(file, "# mine\nAPP_SECRET=\nTELEGRAM_BOT_TOKEN=abc\n");
    ensureConfig(file);
    const text = readFileSync(file, "utf8");
    expect(text).toContain("# mine\n");
    expect(readConfig(file)).toMatchObject({ TELEGRAM_BOT_TOKEN: "abc" });
    expect(readConfig(file).APP_SECRET).toMatch(/^[0-9a-f]{64}$/);
  });

  it("builds child environments: managed values win, the app's own variables are dropped", () => {
    const env = childEnv(
      { PATH: "p", ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: "--inspect", DATABASE_URL: "postgres://elsewhere", HOSTNAME: "box" },
      { TELEGRAM_BOT_TOKEN: "t", EMPTY: "", MEDIA_DIR: "from-config" },
      { MEDIA_DIR: "managed", DATABASE_URL: "postgres://local" },
    );
    expect(env).toEqual({ PATH: "p", TELEGRAM_BOT_TOKEN: "t", MEDIA_DIR: "managed", DATABASE_URL: "postgres://local" });
  });

  it("knows when the bots have something to run", () => {
    expect(wantsBots({})).toBe(false);
    expect(wantsBots({ DISCORD_BOT_TOKEN: "x" })).toBe(true);
  });

  it("has no hype words in the template", () => {
    expect(configTemplate("x")).not.toMatch(/seamless|supercharge|unlock|effortless|elevate/i);
  });
});

describe("control endpoint", () => {
  it("needs the token and the right Host header", async () => {
    let restarts = 0;
    const control = await startControl("secret-token", { restart: () => restarts++, status: () => ({ paused: false }) });
    const call = (path: string, init: RequestInit = {}) => fetch(control.url + path, init);
    expect((await call("/status")).status).toBe(401);
    expect((await call("/status", { headers: { authorization: "Bearer wrong-token!" } })).status).toBe(401);
    const ok = await call("/status", { headers: { authorization: "Bearer secret-token" } });
    expect(await ok.json()).toEqual({ paused: false });
    expect((await call("/restart", { method: "POST", headers: { authorization: "Bearer secret-token" } })).status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(restarts).toBe(1);
    // A page served from another name (DNS rebinding) never gets through.
    const port = new URL(control.url).port;
    const res = await new Promise<number>((resolve) => {
      request({ host: "127.0.0.1", port, path: "/status", headers: { host: `evil.example:${port}`, authorization: "Bearer secret-token" } }, (r) => resolve(r.statusCode ?? 0)).end();
    });
    expect(res).toBe(421);
    await control.close();
  });
});

describe("ports", () => {
  it("uses the preferred port when free, another one when not", async () => {
    const p = await freePort();
    expect(await isPortFree(p)).toBe(true);
    expect(await freePort(p)).toBe(p);
    const srv = createServer().listen(p, "127.0.0.1");
    await new Promise((r) => srv.once("listening", r));
    expect(await freePort(p)).not.toBe(p);
    srv.close();
  });
});
