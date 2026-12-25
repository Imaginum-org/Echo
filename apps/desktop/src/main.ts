/**
 * Echo for Windows: the Electron main process. It starts Echo's parts as child processes (database,
 * migrations, dashboard, worker, bots), shows the dashboard in a window, and keeps running in the tray when the
 * window is closed, because posts only go out while Echo runs.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, Menu, nativeImage, nativeTheme, Notification, shell, Tray, type NativeImage } from "electron";
import { childEnv, dataPaths, ensureConfig, loadState, readConfig, saveState, wantsBots, type DesktopState } from "./config";
import { startControl, type Control } from "./control";
import { openLog } from "./log";
import { freePort } from "./ports";
import { Service, type ServiceState } from "./supervisor";

const APP_ID = "org.imaginum.echo";
const VERSION = app.getVersion();
const startHidden = process.argv.includes("--hidden");
// The installer runs "Echo.exe --quit" so a running Echo stops its services cleanly before files are replaced.
const quitRequest = process.argv.includes("--quit");

// The dashboard is plain pages: software rendering is fine and saves a GPU process's memory on small PCs.
app.disableHardwareAcceleration();

// A separate data folder when running from a local build, so it never mixes with an installed Echo.
if (!app.isPackaged) app.setPath("userData", join(app.getPath("appData"), "Echo Dev"));

const paths = dataPaths(app.getPath("userData"));
const resources = app.isPackaged
  ? join(process.resourcesPath, "echo")
  : process.env.ECHO_RESOURCES || join(app.getAppPath(), "..", "resources", "echo");
const assets = join(app.getAppPath(), "assets");

let win: BrowserWindow | undefined;
let tray: Tray | undefined;
let control: Control | undefined;
let state: DesktopState = { paused: false };
let dashboardUrl = "";
let quitting = false;
let stopped = false;
let stopping = false;
let booting = false;
let bootError = "";
const controlToken = randomBytes(32).toString("hex");

mkdirSync(paths.logDir, { recursive: true });
const log = openLog(paths.logDir, "main");

// ── Services ────────────────────────────────────────────────────────────────

type Step = { id: string; label: string; state: "waiting" | "starting" | "ok" | "failed" | "off"; detail?: string };
const steps: Step[] = [
  { id: "database", label: "Database", state: "waiting" },
  { id: "migrate", label: "Tables", state: "waiting" },
  { id: "dashboard", label: "Dashboard", state: "waiting" },
  { id: "worker", label: "Worker", state: "waiting" },
  { id: "bots", label: "Bots", state: "waiting" },
];
let dbPort = 0;
let webPort = 0;

function managedEnv(): Record<string, string | undefined> {
  const config = readConfig(paths.configFile);
  const external = config.DATABASE_URL; // advanced: point Echo at your own Postgres instead
  return childEnv(process.env, config, {
    DATABASE_URL: external || `postgresql://postgres:postgres@127.0.0.1:${dbPort}/postgres?sslmode=disable`,
    MEDIA_DIR: paths.mediaDir,
    ECHO_CONFIG_FILE: paths.configFile,
    ECHO_DATA_DIR: paths.dataDir,
    ECHO_LOG_DIR: paths.logDir,
    ECHO_ENV_EXAMPLE: join(resources, "env.example"),
    ECHO_VERSION: VERSION,
    ECHO_DESKTOP: "1",
    ECHO_DASHBOARD_URL: dashboardUrl || undefined,
    LINKEDIN_REDIRECT_URI: config.LINKEDIN_REDIRECT_URI || (webPort ? `http://localhost:${webPort}/api/linkedin/callback` : undefined),
    YOUTUBE_REDIRECT_URI: config.YOUTUBE_REDIRECT_URI || (webPort ? `http://localhost:${webPort}/api/youtube/callback` : undefined),
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    // Shorts renders videos with the ffmpeg that ships with the app, unless the settings name another one.
    FFMPEG_PATH: config.FFMPEG_PATH || (existsSync(ffmpeg) ? ffmpeg : undefined),
  });
}

const ffmpeg = join(resources, "node_modules", "ffmpeg-static", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
const opts = { execPath: process.execPath, logDir: paths.logDir };
// A small young generation keeps each child's memory down on small PCs, at a little extra garbage collection.
const lean = ["--max-semi-space-size=2"];
const svc = (name: string) => join(resources, "services", `${name}.mjs`);

const database = new Service(
  {
    name: "database",
    execArgv: lean,
    script: svc("db"),
    env: () => ({ ...managedEnv(), ECHO_PGLITE_DIR: paths.pgliteDir, ECHO_DB_PORT: String(dbPort) }),
    ready: "ipc",
    readyTimeoutMs: 120_000,
    restart: "always",
  },
  opts,
);
const migrations = new Service({ name: "migrate", execArgv: lean, script: svc("migrate"), env: managedEnv, ready: "spawn", restart: "never" }, opts);
const dashboard = new Service(
  {
    name: "dashboard",
    execArgv: lean,
    script: svc("web"),
    cwd: join(resources, "web", "apps", "web"),
    env: () => ({
      ...managedEnv(),
      ECHO_WEB_SERVER: join(resources, "web", "apps", "web", "server.js"),
      PORT: String(webPort),
      HOSTNAME: "127.0.0.1",
      ECHO_CONTROL_URL: control?.url,
      ECHO_CONTROL_TOKEN: controlToken,
    }),
    ready: { http: "" },
    readyTimeoutMs: 120_000,
    restart: "always",
  },
  opts,
);
const worker = new Service({ name: "worker", execArgv: lean, script: svc("worker"), env: managedEnv, ready: "spawn", restart: "always" }, opts);
const bots = new Service({ name: "bots", execArgv: lean, script: svc("bots"), env: managedEnv, ready: "spawn", restart: "on-failure" }, opts);
const all = [database, migrations, dashboard, worker, bots];

for (const s of all) {
  s.on("state", (st: ServiceState, err: string) => {
    log.line(`[${s.spec.name}] ${st}${err ? `: ${err}` : ""}`);
    refreshTray();
  });
}
worker.on("line", (l: string) => {
  if (l.includes("[worker] running")) setStep("worker", "ok", state.paused ? "Paused" : "Running");
});

function setStep(id: string, st: Step["state"], detail?: string) {
  const step = steps.find((s) => s.id === id);
  if (step) {
    step.state = st;
    step.detail = detail;
  }
  pushStartup();
}

// ── Startup screen ─────────────────────────────────────────────────────────

let startupTitle = "Starting Echo";
function pushStartup() {
  if (!win || win.isDestroyed() || !win.webContents.getURL().startsWith("file:")) return;
  const payload = { title: startupTitle, version: VERSION, steps, error: bootError, logDir: paths.logDir };
  win.webContents.executeJavaScript(`window.echoStartup && window.echoStartup(${JSON.stringify(payload)})`).catch(() => {});
}

async function showStartup(title: string) {
  startupTitle = title;
  if (!win || win.isDestroyed()) return;
  await win.loadFile(join(app.getAppPath(), "startup.html")).catch(() => {});
  pushStartup();
}

async function boot() {
  if (booting) return;
  booting = true;
  bootError = "";
  for (const s of steps) s.state = "waiting";
  await showStartup("Starting Echo");
  try {
    ensureConfig(paths.configFile);
    const config = readConfig(paths.configFile);

    setStep("database", "starting");
    if (config.DATABASE_URL) {
      setStep("database", "ok", "Your own Postgres");
    } else {
      dbPort ||= await freePort();
      await database.start();
      setStep("database", "ok", `127.0.0.1:${dbPort}`);
    }

    setStep("migrate", "starting");
    await migrations.runToEnd();
    setStep("migrate", "ok");

    setStep("dashboard", "starting");
    webPort ||= await freePort(state.webPort ?? 3000);
    dashboardUrl = `http://localhost:${webPort}`;
    dashboard.spec.ready = { http: `http://127.0.0.1:${webPort}/` };
    await dashboard.start();
    if (state.webPort !== webPort) saveState(paths.stateFile, (state = { ...state, webPort }));
    setStep("dashboard", "ok", `localhost:${webPort}`);

    if (state.paused) setStep("worker", "off", "Paused");
    else {
      setStep("worker", "starting");
      await worker.start();
    }
    if (wantsBots(config)) {
      setStep("bots", "starting");
      await bots.start();
      setStep("bots", "ok");
    } else setStep("bots", "off", "No bot token yet");

    if (win && !win.isDestroyed()) await win.loadURL(dashboardUrl).catch(() => {});
  } catch (err) {
    bootError = err instanceof Error ? err.message : String(err);
    log.line(`startup failed: ${bootError}`);
    const step = steps.find((s) => s.state === "starting");
    if (step) step.state = "failed";
    pushStartup();
    showWindow();
  } finally {
    booting = false;
    refreshTray();
  }
}

/** After the Settings page saves: restart the worker and bots now, and the dashboard once its reply is sent. */
let restarting: Promise<void> | undefined;
function restartServices(): Promise<void> {
  restarting ??= (async () => {
    log.line("restarting services with new settings");
    const config = readConfig(paths.configFile);
    // The worker may take a few seconds to finish a job, so it restarts alongside the dashboard.
    const jobs: Promise<unknown>[] = [
      state.paused ? Promise.resolve() : worker.restart(),
      bots.stop().then(() => (wantsBots(config) ? bots.start() : undefined)),
    ];
    if (dashboardAsleep) {
      // It starts with the new settings when the window opens.
      await Promise.allSettled(jobs);
      return;
    }
    // Give the dashboard a moment to send the Settings page its reply before it restarts.
    await new Promise((r) => setTimeout(r, 1200));
    const back = win && !win.isDestroyed() ? win.webContents.getURL() : "";
    await showStartup("Applying your settings");
    setStep("dashboard", "starting");
    try {
      await dashboard.restart();
      setStep("dashboard", "ok", `localhost:${webPort}`);
      if (win && !win.isDestroyed()) await win.loadURL(back.startsWith(dashboardUrl) ? back : dashboardUrl).catch(() => {});
    } catch (err) {
      bootError = err instanceof Error ? err.message : String(err);
      setStep("dashboard", "failed");
    }
    const results = await Promise.allSettled(jobs);
    for (const r of results) if (r.status === "rejected") log.line(`restart: ${(r.reason as Error).message}`);
  })().finally(() => {
    restarting = undefined;
    refreshTray();
  });
  return restarting;
}

async function setPaused(paused: boolean) {
  state = { ...state, paused };
  saveState(paths.stateFile, state);
  if (paused) await worker.stop();
  else if (!booting) await worker.start().catch((err: Error) => log.line(err.message));
  refreshTray();
}

async function stopAll() {
  log.line("stopping services");
  await Promise.allSettled([bots.stop(), worker.stop(20_000), dashboard.stop(5000), migrations.stop(2000)]);
  await database.stop(15_000);
  await control?.close().catch(() => {});
  for (const s of all) s.close();
  log.line("all services stopped");
}

// ── Dashboard on demand ────────────────────────────────────────────────────
// The dashboard only serves the window. When the window has been closed for 10 minutes, Echo stops it to free
// its memory, and starts it again when the window opens. The worker and bots keep running all the time.

// ECHO_DASHBOARD_IDLE_SECONDS changes the wait (used to test this).
const DASHBOARD_IDLE_MS = (Number(process.env.ECHO_DASHBOARD_IDLE_SECONDS) || 600) * 1000;
let idleTimer: NodeJS.Timeout | undefined;
let dashboardAsleep = false;
let dashboardSleeping: Promise<void> | undefined;

function scheduleDashboardSleep() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if ((win && !win.isDestroyed()) || booting || restarting || quitting || dashboard.state !== "running") return;
    dashboardAsleep = true;
    log.line(`the window has been closed for ${DASHBOARD_IDLE_MS / 1000}s: stopping the dashboard until it opens again`);
    dashboardSleeping = dashboard.stop(5000).finally(() => (dashboardSleeping = undefined));
  }, DASHBOARD_IDLE_MS);
}

async function wakeDashboard() {
  if (!dashboardAsleep) return;
  dashboardAsleep = false;
  await dashboardSleeping;
  await showStartup("Opening Echo");
  setStep("dashboard", "starting");
  try {
    await dashboard.start();
    setStep("dashboard", "ok", `localhost:${webPort}`);
    if (win && !win.isDestroyed()) await win.loadURL(dashboardUrl).catch(() => {});
  } catch (err) {
    bootError = err instanceof Error ? err.message : String(err);
    setStep("dashboard", "failed");
    refreshTray();
  }
}

// ── Window ─────────────────────────────────────────────────────────────────

function icon(name: string): string | undefined {
  const p = join(assets, name);
  return existsSync(p) ? p : undefined;
}

function isDashboard(url: string): boolean {
  if (!dashboardUrl) return false;
  try {
    const u = new URL(url);
    return u.port === String(webPort) && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

/** Sign-in pages a dashboard redirect may open inside the window (LinkedIn's OAuth needs its cookie back). */
function isSignIn(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "linkedin.com" || u.hostname.endsWith(".linkedin.com"));
  } catch {
    return false;
  }
}

/**
 * Dashboard pages that start a sign-in which has to happen in the default browser: Google refuses to sign in
 * inside embedded apps. The browser reaches the dashboard at the same localhost address, so the whole flow,
 * cookie included, runs there.
 */
function inBrowser(url: string): boolean {
  return isDashboard(url) && new URL(url).pathname.startsWith("/api/youtube/start");
}

function openOutside(url: string) {
  if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
}

function handleAction(url: string): boolean {
  if (!url.startsWith("echo-action:")) return false;
  const action = url.replace(/^echo-action:\/*/, "");
  if (action === "open-logs") void shell.openPath(paths.logDir);
  if (action === "retry") void boot();
  return true;
}

function createWindow() {
  clearTimeout(idleTimer);
  const dark = nativeTheme.shouldUseDarkColors;
  win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 860,
    minHeight: 560,
    show: false,
    title: "Echo",
    backgroundColor: dark ? "#0F100D" : "#F2F0EA",
    icon: icon(process.platform === "win32" ? "echo-app.ico" : "echo-app.png") ?? icon("echo-app.png"),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.setMenuBarVisibility(false);
  win.once("ready-to-show", () => win?.show());
  win.webContents.on("did-finish-load", pushStartup);

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (isDashboard(url) && !inBrowser(url)) void win?.loadURL(url);
    else openOutside(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (handleAction(url)) return e.preventDefault();
    const from = wc.getURL();
    if (inBrowser(url)) {
      e.preventDefault();
      return openOutside(url);
    }
    if (isDashboard(url) || url.startsWith("file:")) return;
    if (isSignIn(url) && (isSignIn(from) || isDashboard(from))) return;
    e.preventDefault();
    openOutside(url);
  });
  wc.on("will-redirect", (e, url) => {
    if (isDashboard(url) || isSignIn(url)) return;
    e.preventDefault();
    openOutside(url);
  });
  wc.on("render-process-gone", (_e, details) => {
    log.line(`window renderer stopped: ${details.reason}`);
    if (details.reason !== "clean-exit") wc.reload();
  });

  // Closing the window closes it for real (freeing its memory); Echo keeps running in the tray.
  win.on("close", () => {
    if (quitting) return;
    if (!state.trayHintShown && Notification.isSupported()) {
      new Notification({
        title: "Echo is still running",
        body: "Posts go out on schedule while Echo runs. Use the tray icon to open it, pause automation or quit.",
        icon: icon("echo-app.png"),
      }).show();
      saveState(paths.stateFile, (state = { ...state, trayHintShown: true }));
    }
  });
  win.on("closed", () => {
    win = undefined;
    scheduleDashboardSleep();
  });
  // Windows is shutting down or signing out: stop the database cleanly while there's still time.
  win.on("session-end", () => {
    quitting = true;
    void stopAll();
  });

  // Keyboard shortcuts still work with the menu bar hidden.
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "editMenu" },
      {
        label: "View",
        submenu: [{ role: "reload" }, { role: "forceReload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, ...(app.isPackaged ? [] : [{ role: "toggleDevTools" as const }])],
      },
    ]),
  );
}

function showWindow() {
  if (!win || win.isDestroyed()) {
    createWindow();
    if (dashboardAsleep) void wakeDashboard();
    else if (!booting && !restarting && dashboard.state === "running" && dashboardUrl) void win!.loadURL(dashboardUrl).catch(() => {});
    else void showStartup(startupTitle);
  }
  if (win!.isMinimized()) win!.restore();
  win!.show();
  win!.focus();
}

// ── Tray ───────────────────────────────────────────────────────────────────

function trayImage(): NativeImage {
  const file = icon("echo-tray-16.png") ?? icon("echo-tray.png") ?? icon("echo-app.png");
  const img = file ? nativeImage.createFromPath(file) : nativeImage.createEmpty();
  if (!file?.endsWith("echo-tray-16.png") && !img.isEmpty()) {
    const big = icon("echo-tray.png");
    const out = img.resize({ width: 16, height: 16, quality: "best" });
    if (big) out.addRepresentation({ scaleFactor: 2, buffer: nativeImage.createFromPath(big).resize({ width: 32, height: 32 }).toPNG() });
    return out;
  }
  const big = icon("echo-tray.png");
  if (big && !img.isEmpty()) img.addRepresentation({ scaleFactor: 2, buffer: nativeImage.createFromPath(big).resize({ width: 32, height: 32 }).toPNG() });
  return img;
}

function statusLine(): string {
  if (bootError) return "Status: stopped (see logs)";
  if (booting) return "Status: starting";
  if (restarting) return "Status: applying settings";
  if (state.paused) return "Status: paused";
  if (worker.state === "waiting" || worker.state === "failed") return "Status: worker stopped, retrying";
  if (dashboard.state === "waiting") return "Status: dashboard restarting";
  return worker.state === "running" ? "Status: running" : "Status: starting";
}

function startsWithWindows(): boolean {
  return app.getLoginItemSettings({ args: ["--hidden"] }).openAtLogin;
}

function refreshTray() {
  if (!tray || tray.isDestroyed()) return;
  const status = statusLine();
  tray.setToolTip(`Echo · ${status.replace("Status: ", "")}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Echo", click: showWindow },
      { type: "separator" },
      { label: status, enabled: false },
      { label: state.paused ? "Resume automation" : "Pause automation", enabled: !booting, click: () => void setPaused(!state.paused) },
      { type: "separator" },
      {
        label: "Start with Windows",
        type: "checkbox",
        checked: startsWithWindows(),
        click: (item) => {
          app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--hidden"] });
          refreshTray();
        },
      },
      { label: "Open data folder", click: () => void shell.openPath(paths.dataDir) },
      { label: "Open logs", click: () => void shell.openPath(paths.logDir) },
      { label: "Restart services", enabled: !booting, click: () => void (bootError ? boot() : restartServices()) },
      { type: "separator" },
      { label: "Quit Echo", click: () => app.quit() },
    ]),
  );
}

// ── App lifecycle ──────────────────────────────────────────────────────────

if (!app.requestSingleInstanceLock() || quitRequest) {
  // Another Echo is running (it gets our arguments), or --quit found nothing to stop.
  app.quit();
} else {
  app.setAppUserModelId(APP_ID);
  app.on("second-instance", (_e, argv) => (argv.includes("--quit") ? app.quit() : showWindow()));
  // Closing the window doesn't quit: Echo keeps running in the tray until Quit.
  app.on("window-all-closed", () => {});

  app.on("before-quit", (e) => {
    quitting = true;
    if (stopped) return;
    e.preventDefault();
    if (stopping) return;
    stopping = true;
    tray?.setToolTip("Echo · stopping");
    win?.hide();
    void stopAll().finally(() => {
      stopped = true;
      app.quit();
    });
  });

  app.whenReady().then(async () => {
    log.line(`Echo ${VERSION} starting (data in ${paths.dataDir})`);
    state = loadState(paths.stateFile);
    control = await startControl(controlToken, {
      restart: () => void restartServices(),
      status: () => ({
        version: VERSION,
        paused: state.paused,
        services: Object.fromEntries(all.map((s) => [s.spec.name, s.state])),
      }),
    });
    tray = new Tray(trayImage());
    tray.on("click", showWindow);
    refreshTray();
    // Started with Windows: stay in the tray without a window (it opens from the tray icon).
    if (!startHidden) createWindow();
    await boot();
    if (!win) scheduleDashboardSleep();
  });
}
