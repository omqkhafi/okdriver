// The files of a tree, the diff between two, and the import closure of a set of files (ADR 078).
// Git, Bun and the repository's own import scanner only: the planner runs before any install.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { scanSource } from "../../tests/architecture/scan.ts";

export interface Tree {
  readonly files: ReadonlySet<string>;
  read(path: string): string | undefined;
}

export const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;

const git = (root: string, ...args: string[]): string => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
const lines = (text: string): string[] => text.split("\0").filter((p) => p !== "");

/** The checkout as it is on disk, untracked files included. */
export function worktree(root: string): Tree {
  const files = new Set(lines(git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard")).filter((p) => existsSync(join(root, p))));
  return { files, read: (path) => (files.has(path) ? readFileSync(join(root, path), "utf8") : undefined) };
}

/** A commit, without a checkout. */
export function revision(root: string, rev: string): Tree {
  const blobs = new Map<string, string>();
  for (const entry of lines(git(root, "ls-tree", "-r", "-z", rev))) {
    const tab = entry.indexOf("\t");
    blobs.set(entry.slice(tab + 1), entry.slice(0, tab).split(" ")[2]!);
  }
  // Code and the few data files the planner compares, in one batch.
  const wanted = [...blobs].filter(([path]) => CODE.test(path) || /(^|\/)(package\.json|bun\.lock)$|^\.github\/workflows\/|alloc-jobs\.json$/.test(path));
  const batch = spawnSync("git", ["-C", root, "cat-file", "--batch"], { input: wanted.map(([, sha]) => `${sha}\n`).join(""), maxBuffer: 512 * 1024 * 1024 });
  if (batch.status !== 0) throw new Error(`git cat-file failed: ${String(batch.stderr)}`);
  const out = batch.stdout;
  const text = new Map<string, string>();
  let at = 0;
  for (const [path] of wanted) {
    const end = out.indexOf(10, at);
    const size = Number(out.subarray(at, end).toString().split(" ")[2]);
    text.set(path, out.subarray(end + 1, end + 1 + size).toString("utf8"));
    at = end + 1 + size + 1;
  }
  return { files: new Set(blobs.keys()), read: (path) => text.get(path) ?? (blobs.has(path) ? git(root, "cat-file", "blob", blobs.get(path)!) : undefined) };
}

export interface Change {
  readonly status: "added" | "modified" | "deleted" | "renamed";
  readonly path: string;
  /** The old path of a rename. */
  readonly from?: string;
}

/** `base` against `head`, or against the working tree when `head` is absent. */
export function changes(root: string, base: string, head?: string): Change[] {
  const fields = lines(git(root, "diff", "--name-status", "-z", "-M", base, ...(head === undefined ? [] : [head]), "--"));
  const out: Change[] = [];
  for (let i = 0; i < fields.length; ) {
    const code = fields[i++]![0]!;
    if (code === "R" || code === "C") {
      const from = fields[i++]!;
      const path = fields[i++]!;
      out.push(code === "R" ? { status: "renamed", path, from } : { status: "added", path });
    } else {
      out.push({ status: code === "A" ? "added" : code === "D" ? "deleted" : "modified", path: fields[i++]! });
    }
  }
  if (head === undefined) for (const path of lines(git(root, "ls-files", "-z", "--others", "--exclude-standard"))) out.push({ status: "added", path });
  return out;
}

export const matches = (glob: string, path: string): boolean => new Bun.Glob(glob).match(path);

export interface Closure {
  readonly files: ReadonlySet<string>;
  readonly reads: readonly string[];
  readonly packages: ReadonlySet<string>;
}

export interface Module {
  readonly local: readonly string[];
  readonly packages: readonly string[];
  /** `import()` whose argument the scanner cannot read. */
  readonly computed: boolean;
}

/** What one file imports, resolved against the tree. */
export function moduleOf(tree: Tree, path: string, cache: Map<string, Module>): Module {
  const known = cache.get(path);
  if (known !== undefined) return known;
  const local: string[] = [];
  const packages: string[] = [];
  let computed = false;
  const source = CODE.test(path) ? tree.read(path) : undefined;
  if (source !== undefined) {
    const scan = scanSource(source);
    computed = scan.unresolvable.length > 0;
    for (const { specifier } of scan.imports) {
      if (specifier.startsWith(".")) {
        const target = posix.normalize(posix.join(dirname(path), specifier));
        const found = [target, `${target}.ts`, `${target}/index.ts`].find((p) => tree.files.has(p));
        if (found !== undefined) local.push(found);
      } else if (!specifier.startsWith("node:") && !specifier.startsWith("bun:") && specifier !== "bun") {
        packages.push(specifier.split("/").slice(0, specifier.startsWith("@") ? 2 : 1).join("/"));
      }
    }
  }
  const module = { local, packages, computed };
  cache.set(path, module);
  return module;
}

/**
 * Every file the roots load, what the `declared` list says those files read, and the packages they
 * import. A declared read that names one file also loads it.
 */
export function closure(tree: Tree, roots: readonly string[], declared: Readonly<Record<string, readonly string[]>>, cache: Map<string, Module>, shallow: readonly string[] = []): Closure {
  const files = new Set<string>(shallow);
  const reads = new Set<string>();
  const packages = new Set<string>();
  const queue = roots.flatMap((root) => (root.includes("*") ? [...tree.files].filter((f) => matches(root, f)) : [root]));
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const module = moduleOf(tree, file, cache);
    queue.push(...module.local);
    for (const name of module.packages) packages.add(name);
    for (const glob of declared[file] ?? []) {
      reads.add(glob);
      if (CODE.test(glob) && !glob.includes("*")) queue.push(glob);
    }
  }
  return { files, reads: [...reads], packages };
}
