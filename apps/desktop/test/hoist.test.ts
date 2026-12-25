import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyHoist, dedupeAgainst, flattenTree, listNodeModules, packageName, planHoist } from "../scripts/hoist";

const root = mkdtempSync(join(tmpdir(), "echo-hoist-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A pnpm-like store: .pnpm/<name>@<version>/node_modules/<name>, with deps linked beside it (junctions). */
function storePkg(store: string, name: string, version: string, deps: Record<string, string> = {}): string {
  const holder = join(store, ".pnpm", `${name.replace("/", "+")}@${version}`, "node_modules");
  const dir = join(holder, ...name.split("/"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version }));
  writeFileSync(join(dir, "index.js"), `module.exports = ${JSON.stringify(`${name}@${version}`)};`);
  writeFileSync(join(dir, "README.md"), "docs");
  for (const [dep, v] of Object.entries(deps)) {
    const target = join(store, ".pnpm", `${dep.replace("/", "+")}@${v}`, "node_modules", ...dep.split("/"));
    const link = join(holder, ...dep.split("/"));
    mkdirSync(join(link, ".."), { recursive: true });
    symlinkSync(target, link, "junction");
  }
  return dir;
}

describe("planHoist", () => {
  const store = join(root, "store", "node_modules");
  // a@1 -> b@1, c@1 -> b@2: b@1 goes to the top, b@2 nests under c.
  storePkg(store, "b", "1.0.0");
  storePkg(store, "b", "2.0.0");
  const a = storePkg(store, "a", "1.0.0", { b: "1.0.0" });
  const c = storePkg(store, "@s/c", "1.0.0", { b: "2.0.0" });

  it("hoists shared packages and nests conflicting versions", () => {
    const out = join(root, "out1");
    const plan = planHoist([{ dir: out, links: [{ alias: "a", real: a }, { alias: "@s/c", real: c }] }]);
    applyHoist(plan, { prune: true });
    const read = (...p: string[]) => JSON.parse(readFileSync(join(out, ...p, "package.json"), "utf8")).version;
    expect(read("node_modules", "a")).toBe("1.0.0");
    expect(read("node_modules", "@s", "c")).toBe("1.0.0");
    expect(read("node_modules", "b")).toBe("1.0.0");
    expect(read("node_modules", "@s", "c", "node_modules", "b")).toBe("2.0.0");
    // pruned: docs are left out, code stays
    expect(existsSync(join(out, "node_modules", "a", "README.md"))).toBe(false);
    expect(existsSync(join(out, "node_modules", "a", "index.js"))).toBe(true);
    expect(listNodeModules(join(out, "node_modules")).map((l) => l.alias).sort()).toEqual(["@s/c", "a", "b"]);
  });

  it("flattens a tree with junctions (like Next.js standalone output) and skips .env files", () => {
    const tree = join(root, "tree");
    mkdirSync(join(tree, "app", "node_modules"), { recursive: true });
    writeFileSync(join(tree, "app", "server.js"), "// server");
    writeFileSync(join(tree, ".env"), "SECRET=1");
    symlinkSync(a, join(tree, "app", "node_modules", "a-hash123"), "junction");
    const out = join(root, "out2");
    flattenTree(tree, out);
    expect(existsSync(join(out, "app", "server.js"))).toBe(true);
    expect(existsSync(join(out, ".env"))).toBe(false);
    // The alias is placed where Node finds it from app/ (hoisted as high as it can go), with a's dependency beside it.
    expect(JSON.parse(readFileSync(join(out, "node_modules", "a-hash123", "package.json"), "utf8")).name).toBe("a");
    expect(existsSync(join(out, "node_modules", "b", "index.js"))).toBe(true);
  });

  it("drops packages a parent node_modules already has in the same version", () => {
    const child = join(root, "dedupe", "child", "node_modules");
    const parent = join(root, "dedupe", "node_modules");
    for (const [dir, v] of [
      [join(child, "x"), "1.0.0"],
      [join(child, "y"), "1.0.0"],
      [join(parent, "x"), "1.0.0"],
      [join(parent, "y"), "2.0.0"],
    ] as const) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: dir.split(/[\\/]/).pop(), version: v }));
    }
    expect(dedupeAgainst(child, parent)).toBe(1);
    expect(existsSync(join(child, "x"))).toBe(false);
    expect(existsSync(join(child, "y"))).toBe(true);
  });
});

describe("packageName", () => {
  it("takes the package from a deep import", () => {
    expect(packageName("lodash/fp")).toBe("lodash");
    expect(packageName("@scope/pkg/sub/path")).toBe("@scope/pkg");
    expect(packageName("pg")).toBe("pg");
  });
});
