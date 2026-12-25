/**
 * Runs Echo's parts (database, dashboard, worker, bots) as child processes of the desktop app, using the
 * app's own Node (ELECTRON_RUN_AS_NODE=1), so nothing else needs to be installed. Each child logs to its
 * own file, is restarted with a growing delay if it crashes, and is asked to stop cleanly before it's killed.
 * No Electron imports here, so it runs (and is tested) under plain Node too.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { lineSplitter, openLog, type Log } from "./log";

export type ServiceState = "stopped" | "starting" | "running" | "waiting" | "failed";

export interface ServiceSpec {
  name: string;
  script: string;
  /** Environment for the child, worked out again at every start (so new settings apply). */
  env: () => Record<string, string | undefined>;
  /** When the child counts as started: right away, when it sends {type:"echo:ready"}, or when a URL answers. */
  ready: "spawn" | "ipc" | { http: string };
  readyTimeoutMs?: number;
  /** "always": restart after any exit we didn't ask for; "on-failure": only after a non-zero exit. */
  restart: "always" | "on-failure" | "never";
  cwd?: string;
  /** Node/V8 options for the child, such as memory limits. */
  execArgv?: string[];
}

export interface SupervisorOptions {
  /** The program that runs the scripts: the desktop app itself, or node in tests. */
  execPath: string;
  logDir: string;
}

/** Delays before each restart, in seconds. The count resets once a child has stayed up for a minute. */
export const BACKOFF = [1, 2, 5, 10, 30, 60];

export class Service extends EventEmitter {
  state: ServiceState = "stopped";
  lastError = "";
  readyInfo: Record<string, unknown> = {};
  private child?: ChildProcess;
  private stopping = false;
  private attempt = 0;
  private startedAt = 0;
  private timer?: NodeJS.Timeout;
  private readonly log: Log;

  constructor(
    readonly spec: ServiceSpec,
    private readonly opts: SupervisorOptions,
  ) {
    super();
    this.log = openLog(opts.logDir, spec.name);
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  get running(): boolean {
    return Boolean(this.child) && this.child!.exitCode === null;
  }

  private set(state: ServiceState, error = "") {
    this.state = state;
    if (error) this.lastError = error;
    this.emit("state", state, error);
  }

  /** Starts the child and resolves once it's ready. Rejects if it exits or times out first. */
  start(): Promise<void> {
    clearTimeout(this.timer);
    if (this.running) return Promise.resolve();
    this.stopping = false;
    this.set("starting");
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const ok = () => {
        if (settled) return;
        settled = true;
        this.set("running");
        resolve();
      };
      const fail = (msg: string) => {
        if (settled) return;
        settled = true;
        reject(new Error(msg));
      };

      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(this.spec.env())) if (v !== undefined) env[k] = v;
      env.ELECTRON_RUN_AS_NODE = "1";

      this.log.line(`---- starting ${this.spec.name}`);
      const child = spawn(this.opts.execPath, [...(this.spec.execArgv ?? []), this.spec.script], {
        cwd: this.spec.cwd,
        env,
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        windowsHide: true,
      });
      this.child = child;
      this.startedAt = Date.now();
      child.stdout?.on("data", lineSplitter((l) => this.onLine(l)));
      child.stderr?.on("data", lineSplitter((l) => this.onLine(l)));
      child.on("message", (m: unknown) => {
        if (m && typeof m === "object" && (m as { type?: string }).type === "echo:ready") {
          this.readyInfo = m as Record<string, unknown>;
          if (this.spec.ready === "ipc") ok();
        }
      });
      child.on("error", (err) => {
        this.log.line(`could not start: ${err.message}`);
        fail(`${this.spec.name} could not start: ${err.message}`);
      });
      child.on("exit", (code, signal) => {
        this.child = undefined;
        const how = signal ? `signal ${signal}` : `code ${code}`;
        this.log.line(`---- ${this.spec.name} exited with ${how}`);
        this.emit("exit", code, signal);
        if (!settled) {
          fail(`${this.spec.name} stopped while starting (${how}). ${this.lastError || ""}`.trim());
        }
        if (this.stopping) {
          this.set("stopped");
          return;
        }
        const wanted = this.spec.restart === "always" || (this.spec.restart === "on-failure" && code !== 0);
        if (!wanted) {
          this.set(code === 0 ? "stopped" : "failed", code === 0 ? "" : `exited with ${how}`);
          return;
        }
        this.scheduleRestart(how);
      });

      if (this.spec.ready === "spawn") child.once("spawn", ok);
      else if (typeof this.spec.ready === "object") void this.waitHttp(this.spec.ready.http, () => settled, ok);
      const timeout = this.spec.readyTimeoutMs ?? 90_000;
      setTimeout(() => {
        if (!settled) {
          fail(`${this.spec.name} didn't start within ${Math.round(timeout / 1000)} seconds. See ${this.log.file}`);
          void this.stop(3000);
        }
      }, timeout).unref();
    });
  }

  private async waitHttp(url: string, done: () => boolean, ok: () => void) {
    while (!done() && this.running) {
      try {
        const res = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(5000) });
        await res.arrayBuffer().catch(() => undefined);
        ok();
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }

  private onLine(line: string) {
    this.log.line(line);
    if (/error|failed|cannot|can't/i.test(line)) this.lastError = line.slice(0, 300);
    this.emit("line", line);
  }

  private scheduleRestart(how: string) {
    if (Date.now() - this.startedAt > 60_000) this.attempt = 0;
    const delay = BACKOFF[Math.min(this.attempt, BACKOFF.length - 1)]!;
    this.attempt++;
    this.log.line(`restarting in ${delay}s (attempt ${this.attempt})`);
    this.set("waiting", `stopped unexpectedly (${how}); restarting in ${delay}s`);
    this.timer = setTimeout(() => {
      this.start().catch((err: Error) => this.log.line(err.message));
    }, delay * 1000);
  }

  /** Asks the child to finish its work and exit; kills it (and anything it started) after the timeout. */
  async stop(timeoutMs = 15_000): Promise<void> {
    clearTimeout(this.timer);
    this.stopping = true;
    const child = this.child;
    if (!child || child.exitCode !== null) {
      this.set("stopped");
      return;
    }
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    try {
      if (child.connected) child.send({ type: "echo:shutdown" });
      else child.kill("SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    const timedOut = await Promise.race([exited.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), timeoutMs))]);
    if (timedOut && child.exitCode === null) {
      this.log.line(`${this.spec.name} didn't stop within ${timeoutMs / 1000}s; ending it`);
      killTree(child);
      await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
    }
  }

  async restart(): Promise<void> {
    await this.stop();
    this.attempt = 0;
    await this.start();
  }

  /** Runs a one-off script (like migrations) to the end. Resolves on exit code 0. */
  async runToEnd(timeoutMs = 120_000): Promise<void> {
    const exit = new Promise<number | null>((r) => this.once("exit", (c: number | null) => r(c)));
    await this.start();
    const code = await Promise.race([exit, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), timeoutMs).unref())]);
    if (code === "timeout") {
      await this.stop(2000);
      throw new Error(`${this.spec.name} didn't finish within ${timeoutMs / 1000} seconds. See ${this.log.file}`);
    }
    if (code !== 0) throw new Error(`${this.spec.name} failed (code ${code}). ${this.lastError}`.trim());
  }

  close() {
    this.log.close();
  }
}

/** Ends a process and its children. On Windows, kill() only ends the process itself. */
export function killTree(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } else {
    child.kill("SIGKILL");
  }
}
