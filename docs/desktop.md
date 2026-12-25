# Echo for Windows

Echo for Windows is a normal installer (`Echo-Setup-x64.exe`). After you install it, Echo runs on its own: no terminal, Node.js, Git, Docker or `.env` file needed. It's the same Echo as the repository version: the dashboard, the worker that plans, drafts and publishes, the Telegram and Discord bots, and the database, packed into one app.

macOS and Linux versions come later. The code is portable; only the installer settings are Windows-specific.

## Install

1. Download `Echo-Setup-x64.exe` (from the website, or `apps/desktop/release/` after a build).
2. Double-click it. It installs for your Windows user only (no admin rights) into `%LOCALAPPDATA%\Programs\Echo`, adds Start menu and desktop shortcuts, and opens Echo.
3. Windows SmartScreen may warn that the app is unrecognized, because the installer isn't code-signed yet. Choose **More info**, then **Run anyway**.
4. Install Ollama from https://ollama.com/download for the free local AI model, then in a terminal:

   ```
   ollama pull qwen3:8b
   ollama pull nomic-embed-text
   ```

   (Or choose Claude on Echo's Settings page. It's optional and paid; the brand brain still needs Ollama's `nomic-embed-text`.)
5. In Echo, open **Settings** to add your Telegram bot and platform accounts. Saving restarts Echo's services so the change applies at once.

To uninstall, use Windows Settings, Apps, Echo. Your data folder is kept (see below); delete it yourself if you want it gone.

## Using it

- **The window** shows the dashboard. While Echo starts, a small status board shows the database, tables, dashboard, worker and bots coming up.
- **Closing the window** leaves Echo running in the tray (the first time, a notification says so), and frees the window's memory. When the window has been closed for 10 minutes, Echo also stops the dashboard to save memory; opening Echo starts it again in a few seconds. The worker and bots keep running, and posts only go out while Echo runs.
- **Tray menu** (right-click the Echo icon by the clock):
  - Open Echo
  - Status: running, paused or starting
  - Pause automation / Resume automation: stops and starts the worker (planning, drafting, publishing, replies). The dashboard and bots keep running.
  - Start with Windows: starts Echo in the tray, without a window, when you sign in
  - Open data folder, Open logs
  - Restart services: use this after editing `echo.env` by hand
  - Quit Echo: stops every part cleanly
- **Links** to other sites open in your default browser. LinkedIn's sign-in opens inside the window, because it has to come back to Echo. Connecting YouTube opens your default browser, because Google doesn't allow signing in inside apps like this one; the browser comes back to Echo's dashboard at the same `localhost` address when you're done.

## Where data and logs live

Everything is in `%APPDATA%\Echo` (for example `C:\Users\you\AppData\Roaming\Echo`):

| Path | What it is |
|---|---|
| `echo.env` | Your settings and tokens, in the same format as the repository's `.env`. Made on first launch with a random `APP_SECRET`. Keep it private. |
| `pglite\` | The database (Postgres with pgvector, through PGlite). |
| `media\` | Image cards and Shorts videos. |
| `logs\` | One log per part: `main.log`, `database.log`, `migrate.log`, `dashboard.log`, `worker.log`, `bots.log`. Each is kept under 5 MB, with one older file. |
| `desktop-state.json` | Window and tray state: paused or not, the dashboard's port. |

To back Echo up, quit it and copy the whole folder. Copying `echo.env` alone isn't enough: tokens saved in the database are encrypted with its `APP_SECRET`.

Advanced: to use your own Postgres instead of the built-in database, put a `DATABASE_URL` line in `echo.env` and restart Echo.

## How the app is laid out

```
Echo.exe                        Electron: the window, the tray and a supervisor for the parts below
resources\app.asar              main process (main.cjs), startup screen, icons, fonts
resources\echo\
  services\db.mjs               PGlite with pgvector on 127.0.0.1 (a free port), data in %APPDATA%\Echo\pglite
  services\migrate.mjs          creates or updates the tables, runs before the dashboard starts
  services\web.mjs              starts the dashboard: web\apps\web\server.js (Next.js standalone) on 127.0.0.1
  services\worker.mjs           the worker (apps/worker), bundled with esbuild
  services\bots.mjs             the Telegram and Discord bots (apps/bots), started only when a bot token is set
  migrations\                   SQL migrations from packages/db
  node_modules\                 real (not linked) packages the services load: PGlite, sharp, pg-boss, ffmpeg-static…
  web\                          the dashboard's standalone server and its own node_modules
  env.example                   the settings template the Settings page reads its sections from
```

Each part runs as a child process of `Echo.exe`, using Electron's own Node.js (`ELECTRON_RUN_AS_NODE=1`), so nothing else needs to be installed. The main process:

- starts the parts in order (database, tables, dashboard, worker, bots) and passes them their settings as environment variables: `echo.env` plus `DATABASE_URL`, `MEDIA_DIR`, `FFMPEG_PATH` and the `ECHO_*` paths it manages;
- restarts a part that crashes after 1, 2, 5, 10, 30, then 60 seconds;
- binds every server to 127.0.0.1 only. The dashboard has no login, so it must never be reachable from the network;
- stops parts by asking them over IPC (Windows has no SIGTERM), waits for them to finish their current jobs, and ends them only after a timeout. A part whose parent disappears stops on its own;
- listens on a random 127.0.0.1 port for one request from the Settings page, "restart the services", guarded by a random token it passes only to the dashboard.

Echo is meant to run all day on an ordinary PC, so it keeps its memory down:

- the database runs with 32 MB of shared buffers instead of Postgres's 128 MB (plenty for one person's data; Windows caches the files anyway);
- each child runs with a small V8 young generation (`--max-semi-space-size=2`);
- the window uses software rendering, and closing it frees its memory;
- the dashboard stops after the window has been closed for 10 minutes and starts again when it opens;
- the bots only start when a Telegram or Discord token is set.

Measured with the installed 0.2.0 on a 5.8 GB Windows 11 PC (no bot tokens set): about **445 MB** with Echo in the tray (database, worker, main process) and about **815 MB** with the window open and the dashboard awake. The installer is about 165 MB and installs about 540 MB.

The installer asks a running Echo to quit cleanly (`Echo.exe --quit`) before it replaces or removes files, so the database is closed properly during updates.

## Building the installer

From the repository root, on Windows x64:

```
corepack pnpm install
corepack pnpm desktop:build
```

The installer is written to `apps/desktop/release/Echo-Setup-x64.exe`. The build:

1. bundles the Electron main process and the startup screen (esbuild);
2. bundles the worker, bots, migrations and database entry points with esbuild. Workspace code (`@mkt/*`) is bundled; every other package stays a real package in `resources\echo\node_modules`, so native and WebAssembly packages (sharp, PGlite) and packages added later need no special handling. Packages that workspace code declares but only reads as files (fonts, the ffmpeg binary) are included too;
3. builds the dashboard with `next build` as a standalone server (`ECHO_DESKTOP_BUILD=1` in `apps/web/next.config.ts`; it doesn't read your `.env`). It waits for `data/.build-lock` first;
4. turns pnpm's linked `node_modules` into plain folders (`apps/desktop/scripts/hoist.ts`), because Windows needs admin rights or Developer Mode for symlinks and installers don't keep them;
5. checks the result: no links, no `.env` files, and none of the values from your `.env` anywhere in it (it reports key names only, never values);
6. runs electron-builder for a per-user NSIS installer (x64).

The first build downloads Electron, NSIS and electron-builder's helper tools from GitHub.

Other commands:

| Command | What it does |
|---|---|
| `corepack pnpm desktop:dev` | Builds everything but the installer into `apps/desktop/stage/` and opens it in Electron, with data in `%APPDATA%\Echo Dev`. Add `-- --reuse` to skip the build, or `-- --skip-web` to reuse the last dashboard build. |
| `corepack pnpm --filter @mkt/desktop stage` | Builds the stage only. |
| `corepack pnpm vitest run apps/desktop/test` | The desktop app's tests (env file editing, settings schema, the node_modules flattener, the supervisor, the control endpoint). |

The installer's name is fixed, so the website can link to `…/releases/latest/download/Echo-Setup-x64.exe`.

## Known limits

- **Not code-signed yet,** so SmartScreen warns on first run. Signing needs a certificate; electron-builder picks one up from `CSC_LINK` and `CSC_KEY_PASSWORD` when there is one.
- **No auto-update yet.** To update, download and run the new installer; it keeps your data folder.
- **Windows x64 only for now.** macOS and Linux builds come later.
- **Ollama isn't bundled.** Install it separately (it's free), or use Claude.
- **Instagram images and the public sign-up form** still need a public address (`PUBLIC_URL`, for example through Tailscale Funnel) set on the Settings page.
- **Echo only works while the PC is on and Echo is running.** See `docs/always-on.md` for running it on an always-on machine.
- Shorts videos use the ffmpeg build that ships with the app (from `ffmpeg-static`, GPL). Set `FFMPEG_PATH` in Settings to use another one.
