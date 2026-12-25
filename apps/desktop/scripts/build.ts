/**
 * Builds Echo for Windows: `corepack pnpm desktop:build` from the repository root.
 *
 *   1. Bundles the Electron main process and the startup screen into stage/app.
 *   2. Bundles the worker, bots, migrations and database entry points with esbuild into stage/resources/echo/services.
 *      Workspace code (@mkt/*) is bundled; every other package stays a real package in a plain node_modules,
 *      so native and WebAssembly packages (sharp, PGlite) and anything new other code imports just work.
 *   3. Builds the dashboard as a Next.js standalone server and copies it into stage/resources/echo/web.
 *   4. Turns pnpm's linked node_modules into real folders (see hoist.ts) and checks nothing private got in.
 *   5. Runs electron-builder for an NSIS installer: release/Echo-Setup-x64.exe.
 *
 * Flags: --no-installer (stop after the stage, for desktop:dev), --skip-web (reuse the last dashboard build).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { build as esbuild, type Plugin } from "esbuild";
import { parseEnv } from "../../web/app/settings/envfile";
import { applyHoist, dedupeAgainst, findPackageFrom, flattenTree, hasNativeAddon, packageName, planHoist, storeEquivalent, type Link } from "./hoist";

const args = new Set(process.argv.slice(2));
const desktop = resolve(import.meta.dirname, "..");
const repo = resolve(desktop, "..", "..");
const stage = join(desktop, "stage");
const appDir = join(stage, "app");
const echoDir = join(stage, "resources", "echo");
const releaseDir = join(desktop, "release");
const pkg = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")) as { version: string; devDependencies: Record<string, string> };
const electronVersion = pkg.devDependencies.electron!;

const t0 = Date.now();
const step = (msg: string) => console.log(`\n[desktop] ${msg} (${Math.round((Date.now() - t0) / 1000)}s)`);

/** Waits for a lock folder in data/ (shared with the other people and agents working in this repository). */
async function withLock<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
  const lock = join(repo, "data", name);
  mkdirSync(dirname(lock), { recursive: true });
  let waited = false;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (!waited) console.log(`[desktop] waiting for data/${name}`);
      waited = true;
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

function sizeOf(dir: string): number {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) total += sizeOf(p);
    else total += statSync(p).size;
  }
  return total;
}
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

// ── 1. Main process, startup screen, icons ─────────────────────────────────

async function buildApp() {
  step("main process");
  mkdirSync(join(appDir, "assets", "fonts"), { recursive: true });
  await esbuild({
    entryPoints: [join(desktop, "src", "main.ts")],
    outfile: join(appDir, "main.cjs"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    external: ["electron"],
    logLevel: "warning",
  });

  // The startup screen draws the current logo mark from brand/, in ink and signal orange.
  let html = readFileSync(join(desktop, "src", "startup.html"), "utf8");
  const markFile = join(repo, "brand", "echo-mark.svg");
  if (existsSync(markFile)) {
    const svg = readFileSync(markFile, "utf8")
      .replace(/<\?xml[^>]*>/, "")
      .replace(/\s(width|height)="[^"]*"/g, "")
      .replace(/fill="#16150F"/gi, 'fill="currentColor"')
      .replace(/fill="#FF5B1F"/gi, 'fill="var(--signal)"');
    html = html.replace("<!--ECHO_MARK-->", svg);
  }
  writeFileSync(join(appDir, "startup.html"), html);

  // Icons: the brand's files when they exist, otherwise the older ones.
  const firstOf = (...names: string[]) => names.map((n) => join(repo, "brand", n)).find((p) => existsSync(p));
  const icons: Record<string, string | undefined> = {
    "echo-app.ico": firstOf("echo-app.ico"),
    "echo-app.png": firstOf("echo-app-512.png", "echo-mark-512.png"),
    "echo-tray.png": firstOf("echo-tray.png", "echo-mark-512.png"),
    "echo-tray-16.png": firstOf("echo-tray-16.png"),
  };
  for (const [name, src] of Object.entries(icons)) if (src) copyFileSync(src, join(appDir, "assets", name));

  // Fonts for the startup screen (Archivo and JetBrains Mono, SIL Open Font Licence).
  const fonts: [string, string[]][] = [
    ["archivo.woff2", ["website/assets/fonts/archivo-latin-wdth.woff2", "apps/web/node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2"]],
    ["jetbrains-mono.woff2", ["website/assets/fonts/jetbrains-mono-latin-wght.woff2", "apps/web/node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2"]],
  ];
  for (const [name, candidates] of fonts) {
    const src = candidates.map((c) => join(repo, c)).find((p) => existsSync(p));
    if (src) copyFileSync(src, join(appDir, "assets", "fonts", name));
  }

  writeFileSync(
    join(appDir, "package.json"),
    JSON.stringify(
      {
        name: "echo",
        productName: "Echo",
        version: pkg.version,
        description: "Echo: your brand's posts and replies, on schedule. Runs on this computer.",
        author: "Imaginum",
        license: "UNLICENSED",
        main: "main.cjs",
      },
      null,
      2,
    ),
  );
}

// ── 2. Services ────────────────────────────────────────────────────────────

const ENTRIES: Record<string, { file: string; bridge?: boolean }> = {
  worker: { file: "apps/worker/src/index.ts", bridge: true },
  bots: { file: "apps/bots/src/index.ts", bridge: true },
  migrate: { file: "apps/desktop/src/services/migrate.ts" },
  db: { file: "apps/desktop/src/services/db.ts" },
  web: { file: "apps/desktop/src/services/web.ts" },
};

async function buildServices() {
  step("worker, bots, migrations and database (esbuild)");
  const imports = new Map<string, Set<string>>(); // package name -> files importing it

  const plugin: Plugin = {
    name: "echo-desktop",
    setup(b) {
      // Each entry is a tiny module: the SIGTERM bridge first (for the worker and bots), then the real entry.
      b.onResolve({ filter: /^echo-entry:/ }, (a) => ({ path: a.path.slice("echo-entry:".length), namespace: "echo-entry" }));
      b.onLoad({ filter: /.*/, namespace: "echo-entry" }, (a) => {
        const e = ENTRIES[a.path]!;
        const lines = [];
        if (e.bridge) lines.push(`import ${JSON.stringify(join(desktop, "src", "bridge.ts"))};`);
        lines.push(`import ${JSON.stringify(join(repo, e.file))};`);
        return { contents: lines.join("\n"), resolveDir: repo, loader: "js" };
      });
      // Bundle workspace code; leave every other package to node_modules.
      b.onResolve({ filter: /^[^./]/ }, (a) => {
        if (a.kind === "entry-point" || /^[A-Za-z]:[\\/]/.test(a.path)) return undefined;
        if (a.path.startsWith("node:") || isBuiltin(a.path)) return { external: true };
        const name = packageName(a.path);
        if (name.startsWith("@mkt/")) return undefined;
        if (!imports.has(name)) imports.set(name, new Set());
        imports.get(name)!.add(a.importer);
        return { external: true };
      });
    },
  };

  const result = await esbuild({
    entryPoints: Object.fromEntries(Object.keys(ENTRIES).map((k) => [k, `echo-entry:${k}`])),
    outdir: join(echoDir, "services"),
    outExtension: { ".js": ".mjs" },
    chunkNames: "chunk-[hash]",
    bundle: true,
    splitting: true,
    platform: "node",
    format: "esm",
    target: "node24",
    absWorkingDir: repo,
    metafile: true,
    logLevel: "warning",
    plugins: [plugin],
  });

  // Folders next to src/ in each bundled workspace package (like packages/db/migrations). Code reads them
  // relative to its own file (src/x.ts -> ../migrations); the bundles sit one folder down from echo/, so
  // echo/migrations is where they look.
  const roots = new Set<string>();
  for (const input of Object.keys(result.metafile.inputs)) {
    const m = /^(packages[\\/][^\\/]+|apps[\\/](?:worker|bots))[\\/]src[\\/]/.exec(input);
    if (m) roots.add(join(repo, m[1]!));
  }
  for (const root of roots) {
    for (const e of readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory() || /^(src|test|tests|node_modules|dist|coverage|\.turbo|\..*)$/.test(e.name)) continue;
      const dest = join(echoDir, e.name);
      if (existsSync(dest)) console.warn(`[desktop] note: merging ${relative(repo, join(root, e.name))} into echo/${e.name}`);
      cpSync(join(root, e.name), dest, { recursive: true, dereference: true });
    }
  }

  // Third-party packages the bundles import, resolved from the file that imports them.
  step(`node_modules for the services (${imports.size} packages imported directly, plus declared dependencies)`);
  const links: Link[] = [];
  for (const [name, importers] of imports) {
    const found = new Set<string>();
    for (const imp of importers) {
      const file = imp.match(/^[A-Za-z]:[\\/]/) || imp.startsWith("/") ? imp : join(repo, imp);
      const real = findPackageFrom(file, name);
      if (real) found.add(real);
    }
    if (!found.size) {
      console.warn(`[desktop] warning: ${name} is imported but not installed; skipped (fine if it's optional)`);
      continue;
    }
    if (found.size > 1) console.warn(`[desktop] warning: workspace packages use different copies of ${name}; using ${[...found][0]}`);
    links.push({ alias: name, real: [...found][0]! });
  }
  // Dependencies a workspace package declares but reads as files rather than importing (fonts for image
  // cards, the ffmpeg binary for Shorts) come along too.
  const linked = new Set(links.map((l) => l.alias));
  for (const root of roots) {
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      if (name.startsWith("@mkt/") || linked.has(name)) continue;
      const real = findPackageFrom(join(root, "package.json"), name);
      if (real) {
        links.push({ alias: name, real });
        linked.add(name);
      }
    }
  }
  const plan = planHoist([{ dir: echoDir, links }]);
  applyHoist(plan, { prune: true });
  pruneHeavy(join(echoDir, "node_modules"));
  console.log(`[desktop] ${plan.copies.length} packages, ${mb(sizeOf(join(echoDir, "node_modules")))}`);
}

/** Drops files in big packages that Echo never loads. */
function pruneHeavy(nm: string) {
  // PGlite ships every contrib extension; Echo loads only pgvector (from its own package).
  const contrib = join(nm, "@electric-sql", "pglite", "dist");
  if (existsSync(contrib)) {
    for (const f of readdirSync(contrib)) if (f.endsWith(".tar.gz")) rmSync(join(contrib, f));
  }
}

// ── 3. Dashboard ───────────────────────────────────────────────────────────

async function buildWeb() {
  const web = join(repo, "apps", "web");
  const standalone = join(web, ".next", "standalone");
  if (!args.has("--skip-web") || !existsSync(standalone)) {
    step("dashboard (next build, standalone)");
    await withLock(".build-lock", () => {
      const res = spawnSync(process.execPath, [join(web, "node_modules", "next", "dist", "bin", "next"), "build"], {
        cwd: web,
        stdio: "inherit",
        env: { ...process.env, ECHO_DESKTOP_BUILD: "1", NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "production" },
      });
      if (res.status !== 0) throw new Error("next build failed (output above)");
    });
  } else step("dashboard (reusing the last standalone build)");

  step("dashboard files and node_modules");
  const dest = join(echoDir, "web");
  // Tracing copies a native addon's .node file but not the DLLs beside it, so those packages come whole.
  const plan = flattenTree(standalone, dest, {
    source: (p) => (hasNativeAddon(p.real) ? (storeEquivalent(p.real, join(repo, "node_modules", ".pnpm")) ?? p.real) : p.real),
  });
  // Node also looks in echo/node_modules (the services' packages) from here, so drop what's there already.
  const deduped = dedupeAgainst(join(dest, "node_modules"), join(echoDir, "node_modules"));
  if (deduped) console.log(`[desktop] ${deduped} dashboard packages are shared with the services`);
  const appOut = join(dest, "apps", "web");
  cpSync(join(web, ".next", "static"), join(appOut, ".next", "static"), { recursive: true });
  if (existsSync(join(web, "public"))) cpSync(join(web, "public"), join(appOut, "public"), { recursive: true });
  console.log(`[desktop] ${plan.copies.length} packages, dashboard ${mb(sizeOf(dest))}`);
}

// ── 4. Checks ──────────────────────────────────────────────────────────────

function checkStage() {
  step("checking the stage");
  copyFileSync(join(repo, ".env.example"), join(echoDir, "env.example"));
  writeFileSync(join(echoDir, "build.json"), JSON.stringify({ version: pkg.version, builtAt: new Date().toISOString(), electron: electronVersion }, null, 2));
  const problems: string[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) problems.push(`link left in the stage: ${relative(stage, p)}`);
      else if (st.isDirectory()) walk(p);
      // Never ship anyone's settings or secrets. (env.example is the template and has no values.)
      else if (/^\.env(\..+)?$/.test(e) && e !== ".env.example") problems.push(`private file in the stage: ${relative(stage, p)}`);
    }
  };
  walk(stage);
  const pglite = join(echoDir, "node_modules", "@electric-sql", "pglite");
  if (!existsSync(pglite)) problems.push("PGlite is missing from the services' node_modules");
  if (!existsSync(join(echoDir, "web", "apps", "web", "server.js"))) problems.push("the dashboard's server.js is missing");
  if (!existsSync(join(echoDir, "migrations"))) problems.push("migrations are missing");
  problems.push(...scanForSecrets());
  if (problems.length) throw new Error(`The stage isn't safe to ship:\n  ${problems.join("\n  ")}`);
  console.log(`[desktop] stage ok: app ${mb(sizeOf(appDir))}, resources ${mb(sizeOf(echoDir))}`);
}

/**
 * Looks for the values in this repository's .env anywhere in the stage, so a build can never ship the
 * developer's tokens or IDs. Only the names of matching keys are reported, never the values.
 */
function scanForSecrets(): string[] {
  const envFile = join(repo, ".env");
  if (!existsSync(envFile)) return [];
  const example = readFileSync(join(repo, ".env.example"), "utf8");
  const values = Object.entries(parseEnv(readFileSync(envFile, "utf8")))
    .filter(([, v]) => v.length >= 10 && !example.includes(v))
    .map(([k, v]) => ({ key: k, needle: Buffer.from(v) }));
  if (!values.length) return [];
  const hits = new Set<string>();
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (statSync(p).size < 16 * 1024 * 1024) {
        const buf = readFileSync(p);
        for (const v of values) if (buf.includes(v.needle)) hits.add(`${v.key} from .env appears in ${relative(stage, p)}`);
      }
    }
  };
  walk(stage);
  console.log(`[desktop] scanned the stage for ${values.length} values from .env: ${hits.size ? "found some" : "none found"}`);
  return [...hits];
}

// ── 5. Installer ───────────────────────────────────────────────────────────

async function buildInstaller() {
  step("installer (electron-builder, NSIS, x64)");
  const eb = await import("electron-builder");
  const { build, Platform, Arch } = eb.default ?? eb;
  const electronDist = join(desktop, "node_modules", "electron", "dist");
  const ico = join(appDir, "assets", "echo-app.ico");
  const icon = existsSync(ico) ? ico : join(appDir, "assets", "echo-app.png");
  rmSync(releaseDir, { recursive: true, force: true });
  await build({
    targets: Platform.WINDOWS.createTarget(["nsis"], Arch.x64),
    projectDir: appDir,
    publish: "never",
    config: {
      appId: "org.imaginum.echo",
      productName: "Echo",
      executableName: "Echo",
      copyright: "Imaginum",
      electronVersion,
      ...(existsSync(join(electronDist, "electron.exe")) && { electronDist }),
      electronLanguages: ["en-US"],
      directories: { app: appDir, output: releaseDir, buildResources: join(desktop, "build") },
      files: ["**/*"],
      // Not extraResources: electron-builder filters node_modules there (it dropped echo/node_modules whole,
      // and its default ignores strip files some packages need). Copy the staged folder as it is instead.
      afterPack: async (ctx: { appOutDir: string }) => {
        const dest = join(ctx.appOutDir, "resources", "echo");
        rmSync(dest, { recursive: true, force: true });
        cpSync(echoDir, dest, { recursive: true });
        const need = [
          join(dest, "services", "db.mjs"),
          join(dest, "node_modules", "@electric-sql", "pglite", "package.json"),
          join(dest, "web", "node_modules"),
        ];
        const missing = need.filter((p) => !existsSync(p));
        if (missing.length) throw new Error(`packed app is missing: ${missing.map((p) => relative(dest, p)).join(", ")}`);
        console.log(`[desktop] resources/echo copied into the packed app (${mb(sizeOf(dest))})`);
      },
      asar: true,
      compression: "normal",
      npmRebuild: false,
      nodeGypRebuild: false,
      buildDependenciesFromSource: false,
      win: { target: [{ target: "nsis", arch: ["x64"] }], icon, artifactName: "Echo-Setup-x64.exe" },
      nsis: {
        oneClick: true,
        perMachine: false,
        allowElevation: false,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: "Echo",
        uninstallDisplayName: "Echo",
        runAfterFinish: true,
        deleteAppDataOnUninstall: false,
        installerIcon: existsSync(ico) ? ico : undefined,
        uninstallerIcon: existsSync(ico) ? ico : undefined,
        include: join(desktop, "build", "installer.nsh"),
        artifactName: "Echo-Setup-x64.exe",
      },
    },
  });
  const exe = join(releaseDir, "Echo-Setup-x64.exe");
  if (!existsSync(exe)) throw new Error("electron-builder finished but Echo-Setup-x64.exe isn't there");
  step(`done: ${relative(repo, exe)} (${mb(statSync(exe).size)})`);
}

// ── Run ────────────────────────────────────────────────────────────────────

try {
  step(`Echo ${pkg.version} for Windows x64, Electron ${electronVersion}`);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(echoDir, { recursive: true });
  await buildApp();
  await buildServices();
  await buildWeb();
  checkStage();
  // electron-builder compresses about 200 MB, so it shares the heavy-build lock with next build.
  if (!args.has("--no-installer")) await withLock(".build-lock", buildInstaller);
  else step(`stage ready in ${relative(repo, stage)}${sep}`);
} catch (err) {
  console.error(`\n[desktop] build failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
