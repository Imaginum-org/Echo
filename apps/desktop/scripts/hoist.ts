/**
 * Turns pnpm's linked node_modules into a plain, hoisted node_modules made of real folders, so an installer
 * can ship it (Windows needs admin rights or Developer Mode for symlinks, and installers don't keep them).
 *
 * pnpm keeps each package once, at node_modules/.pnpm/<id>/node_modules/<name>, and links its dependencies
 * next to it in that same folder. Next.js standalone output copies that layout (with junctions on Windows).
 * This module reads the graph from those links and places every package the way npm's hoisting would:
 * as high up as possible without changing what any package resolves to.
 */
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";

export interface Pkg {
  /** Real path of the package folder: its identity. */
  real: string;
  name: string;
  version: string;
  /** What this package's code resolves bare names to: alias -> real path. */
  deps: Map<string, string>;
}

interface Node {
  dir: string;
  parent?: Node;
  children: Map<string, Node>;
  pkg?: Pkg;
}

/** A link (or folder) inside a node_modules folder: the alias it's reachable by and the real folder. */
export interface Link {
  alias: string;
  real: string;
}

const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

/** Lists the packages directly inside a node_modules folder (scoped ones included), skipping .bin and .pnpm. */
export function listNodeModules(nm: string): Link[] {
  if (!existsSync(nm)) return [];
  const out: Link[] = [];
  for (const entry of readdirSync(nm)) {
    if (entry.startsWith(".")) continue;
    const p = join(nm, entry);
    if (entry.startsWith("@")) {
      if (!statSync(p).isDirectory()) continue;
      for (const sub of readdirSync(p)) {
        if (sub.startsWith(".")) continue;
        const sp = join(p, sub);
        const real = safeReal(sp);
        if (real) out.push({ alias: `${entry}/${sub}`, real });
      }
    } else {
      const real = safeReal(p);
      if (real && statSync(real).isDirectory()) out.push({ alias: entry, real });
    }
  }
  return out;
}

function safeReal(p: string): string | undefined {
  try {
    return realpathSync(p);
  } catch {
    return undefined; // a dangling link (an optional dependency that isn't installed)
  }
}

const cache = new Map<string, Pkg>();

/** Reads a package folder and the links to its dependencies. */
export function readPkg(real: string): Pkg {
  const hit = cache.get(real);
  if (hit) return hit;
  let name = basename(real);
  let version = "0.0.0";
  try {
    const json = JSON.parse(readFileSync(join(real, "package.json"), "utf8")) as { name?: string; version?: string };
    name = json.name ?? name;
    version = json.version ?? version;
  } catch {
    // Traced output can leave out package.json for a folder it only needs a file from.
  }
  const deps = new Map<string, string>();
  // pnpm: the package sits in .pnpm/<id>/node_modules/<name> and its dependencies are linked beside it.
  const scoped = basename(dirname(real)).startsWith("@");
  const holder = scoped ? dirname(dirname(real)) : dirname(real);
  if (basename(holder) === "node_modules" && basename(dirname(dirname(holder))) === ".pnpm") {
    for (const l of listNodeModules(holder)) if (l.real !== real) deps.set(l.alias, l.real);
  }
  // Any node_modules the package carries itself (bundled dependencies, or a non-pnpm layout).
  for (const l of listNodeModules(join(real, "node_modules"))) deps.set(l.alias, l.real);
  const pkg = { real, name, version, deps };
  cache.set(real, pkg);
  return pkg;
}

export interface Plan {
  /** Each package copy to make: destination folder -> source folder. */
  copies: { dest: string; src: string; pkg: Pkg }[];
}

/**
 * Works out where every package goes. `roots` maps folders of the output (by absolute output path) to the
 * packages their code needs, by alias. A root's parent is the nearest root folder above it.
 */
export function planHoist(roots: { dir: string; links: Link[] }[]): Plan {
  const sorted = [...roots].sort((a, b) => a.dir.length - b.dir.length);
  const rootNodes: Node[] = [];
  const queue: { node: Node; alias: string; real: string }[] = [];
  for (const r of sorted) {
    const parent = [...rootNodes].reverse().find((n) => isInside(r.dir, n.dir));
    const node: Node = { dir: r.dir, parent, children: new Map() };
    rootNodes.push(node);
  }
  for (const r of sorted) {
    const node = rootNodes.find((n) => n.dir === r.dir)!;
    for (const l of r.links) queue.push({ node, alias: l.alias, real: l.real });
  }

  // Who resolves what, and at which level: placing a different copy above them later would shadow it.
  const resolutions: { node: Node; alias: string; level: Node }[] = [];
  const copies: Plan["copies"] = [];

  while (queue.length) {
    const { node, alias, real } = queue.shift()!;
    const chain: Node[] = [];
    for (let n: Node | undefined = node; n; n = n.parent) chain.push(n);

    const blockerIdx = chain.findIndex((lvl) => lvl.children.has(alias));
    if (blockerIdx >= 0 && chain[blockerIdx]!.children.get(alias)!.pkg!.real === real) {
      resolutions.push({ node, alias, level: chain[blockerIdx]! });
      continue;
    }
    const top = blockerIdx >= 0 ? blockerIdx - 1 : chain.length - 1;
    let target: Node | undefined;
    for (let i = top; i >= 0; i--) {
      const lvl = chain[i]!;
      const shadows = resolutions.some(
        (r) => r.alias === alias && r.level !== lvl && isUnder(r.node, lvl) && isAbove(r.level, lvl),
      );
      if (!shadows) {
        target = lvl;
        break;
      }
    }
    if (!target) {
      throw new Error(`Can't place ${alias} (${real}) for ${node.dir}: another copy is in the way.`);
    }
    const pkg = readPkg(real);
    const child: Node = { dir: join(target.dir, "node_modules", ...alias.split("/")), parent: target, children: new Map(), pkg };
    target.children.set(alias, child);
    resolutions.push({ node, alias, level: target });
    copies.push({ dest: child.dir, src: real, pkg });
    for (const [a, r] of pkg.deps) queue.push({ node: child, alias: a, real: r });
  }
  return { copies };
}

function isInside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !rel.includes(`:`);
}

/** True when `n` is `lvl` or below it in the install tree. */
function isUnder(n: Node, lvl: Node): boolean {
  for (let x: Node | undefined = n; x; x = x.parent) if (x === lvl) return true;
  return false;
}

/** True when `a` is a strict ancestor of `b`. */
function isAbove(a: Node, b: Node): boolean {
  for (let x = b.parent; x; x = x.parent) if (x === a) return true;
  return false;
}

/** Files and folders that a running app never reads. Licence files are always kept. */
export function pruneFilter(src: string): boolean {
  const name = basename(src);
  if (/^(licen[cs]e|copying|notice)/i.test(name)) return true;
  // TypeScript sources too: Node never runs .ts files from node_modules.
  if (/\.(ts|mts|cts|tsx|map|md|markdown|tsbuildinfo)$/i.test(name)) return false;
  if (/^(\.github|\.vscode|\.idea|\.husky|\.npmignore|\.eslintrc.*|\.prettierrc.*|\.editorconfig|\.travis\.yml)$/i.test(name)) return false;
  return true;
}

export interface CopyOptions {
  /** Leave out files a running app never reads (docs, type declarations, source maps). */
  prune?: boolean;
  /** Copy a package from somewhere else instead (for example the full package where only some files were traced). */
  source?: (pkg: Pkg) => string;
}

/** Copies every planned package. Folders named node_modules inside a source are skipped (they're planned too). */
export function applyHoist(plan: Plan, opts: CopyOptions = {}): void {
  for (const copy of plan.copies) {
    const { dest } = copy;
    const src = opts.source?.(copy.pkg) ?? copy.src;
    mkdirSync(dest, { recursive: true });
    cpSync(src, dest, {
      recursive: true,
      dereference: true,
      filter: (from) => {
        const rel = relative(src, from);
        if (rel.split(sep).includes("node_modules")) return false;
        if (rel.split(sep)[0]?.match(/^(test|tests|__tests__|docs|example|examples|benchmark|\.github)$/i) && opts.prune) return false;
        return opts.prune ? pruneFilter(from) : true;
      },
    });
  }
}

/**
 * Copies a folder tree that contains pnpm junctions (like Next.js standalone output) into `dest` as real
 * folders: ordinary files are copied as they are, every node_modules is rebuilt with planHoist.
 */
export function flattenTree(src: string, dest: string, opts: CopyOptions = {}): Plan {
  const roots: { dir: string; links: Link[] }[] = [{ dir: dest, links: [] }];
  const walk = (from: string, to: string) => {
    for (const entry of readdirSync(from)) {
      const p = join(from, entry);
      // Never copy settings files: Next.js standalone output includes the .env files the build loaded.
      if (/^\.env(\..*)?$/.test(entry) && entry !== ".env.example") continue;
      if (entry === "node_modules") {
        const links = listNodeModules(p);
        const existing = roots.find((r) => r.dir === to);
        if (existing) existing.links.push(...links);
        else roots.push({ dir: to, links });
        continue;
      }
      if (isLink(p)) {
        // A link outside node_modules: copy what it points to.
        cpSync(p, join(to, entry), { recursive: true, dereference: true });
        continue;
      }
      const st = statSync(p);
      if (st.isDirectory()) {
        mkdirSync(join(to, entry), { recursive: true });
        walk(p, join(to, entry));
      } else {
        mkdirSync(to, { recursive: true });
        cpSync(p, join(to, entry));
      }
    }
  };
  walk(src, dest);
  const plan = planHoist(roots);
  applyHoist(plan, opts);
  return plan;
}

/** Finds the node_modules link for a bare package name, walking up from a source file like Node does. */
export function findPackageFrom(fromFile: string, name: string): string | undefined {
  for (let dir = dirname(fromFile); ; dir = dirname(dir)) {
    const p = join(dir, "node_modules", ...name.split("/"));
    if (existsSync(p)) return realpathSync(p);
    if (dirname(dir) === dir) return undefined;
  }
}

/** "lodash/fp" -> "lodash", "@scope/pkg/sub" -> "@scope/pkg". */
export function packageName(spec: string): string {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/** True when a folder holds a native addon (.node file) anywhere inside it. */
export function hasNativeAddon(dir: string): boolean {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith(".node")) return true;
    if (e.isDirectory() && e.name !== "node_modules" && hasNativeAddon(join(dir, e.name))) return true;
  }
  return false;
}

/** The same package in another pnpm store: ".../.pnpm/<id>/node_modules/<name>" under `storeRoot`. */
export function storeEquivalent(real: string, storeRoot: string): string | undefined {
  const parts = real.split(sep);
  const i = parts.lastIndexOf(".pnpm");
  if (i < 0) return undefined;
  const p = join(storeRoot, ...parts.slice(i + 1));
  return existsSync(p) ? p : undefined;
}

/**
 * Removes packages from `nm` that `parentNm` (a node_modules further up, which Node also searches) already has in
 * the same version. Returns how many it removed.
 */
export function dedupeAgainst(nm: string, parentNm: string): number {
  let removed = 0;
  for (const l of listNodeModules(nm)) {
    const there = join(parentNm, ...l.alias.split("/"));
    if (!existsSync(join(there, "package.json"))) continue;
    const a = readPkg(l.real);
    const b = JSON.parse(readFileSync(join(there, "package.json"), "utf8")) as { name?: string; version?: string };
    if (a.version === b.version && a.name === b.name) {
      rmSync(l.real, { recursive: true, force: true });
      removed++;
    }
  }
  return removed;
}
