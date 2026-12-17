import { copyFileSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, sha256 } from "./apply-rules.ts";
import { render, stats } from "./gen-schema.ts";

export { ROOT };
export const WORK = join(ROOT, "work");
export const REPO = join(ROOT, "../..");
export const TSC = join(REPO, "node_modules/@typescript/typescript-linux-x64/lib/tsc");
/** "baseline" is FS-16's generated formulation, measured again as a control; "A", "B", "C" are the formulations of this study (api/a, api/b, api/c). */
export type Formulation = "baseline" | "A" | "B" | "C";
export const FORMULATIONS: Formulation[] = ["baseline", "A", "B", "C"];
export const dirOf = (f: Formulation) => f.toLowerCase();

const TSCONFIG = (files: string[]) => JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve", moduleResolution: "bundler", lib: ["ESNext"], types: [], skipLibCheck: true },
  files,
}, null, 1);

export interface Plant { name: string; note: string; apply(files: Record<string, string>, f: Formulation): void }
export interface Built { dir: string; stats: ReturnType<typeof stats>; bytes: Record<string, number>; assertions: number; negatives: number; callSites: number }

/** Writes one program: schema, layer, builders, common, calls, tests and two tsconfigs. */
export function buildProgram(f: Formulation, size: number, name: string, plant?: Plant, tests = "tests.ts"): Built {
  const dir = join(WORK, name); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const { ts, text } = render(f, size);
  const files: Record<string, string> = {
    "schema.ts": text,
    "layer.ts": readFileSync(join(ROOT, `api/${dirOf(f)}/layer.ts`), "utf8"),
    "builders.ts": readFileSync(join(ROOT, `api/${dirOf(f)}/builders.ts`), "utf8"),
    "common.ts": readFileSync(join(ROOT, "fixtures/common.ts"), "utf8"),
    "calls.ts": readFileSync(join(ROOT, "fixtures/calls.ts"), "utf8"),
    "tests.ts": readFileSync(join(ROOT, `fixtures/${tests}`), "utf8"),
  };
  plant?.apply(files, f);
  for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t);
  writeFileSync(join(dir, "tsconfig.json"), TSCONFIG(["calls.ts"]));
  writeFileSync(join(dir, "tsconfig.tests.json"), TSCONFIG(["calls.ts", "tests.ts"]));
  const t = files["tests.ts"]!;
  return {
    dir, stats: stats(ts), bytes: Object.fromEntries(Object.entries(files).map(([f, s]) => [f, Buffer.byteLength(s)])),
    assertions: (t.match(/Expect<Equal</g) ?? []).length, negatives: (t.match(/^\/\/ @ts-expect-error/gm) ?? []).length,
    callSites: (files["calls.ts"]!.match(/^\/\/ @call/gm) ?? []).length,
  };
}

export interface TscResult { wallMs: number; rssBytes: number; exit: number | null; timedOut: boolean; killedForMemory: boolean; out: string; diag: { totalMs: number; checkMs: number; memUsedKB: number; types: number; instantiations: number; errors: number } }
export const MEM_CAP = 11_000_000_000;
export async function runTsc(dir: string, args: string[], timeoutS = 180, tsc = TSC): Promise<TscResult> {
  const t0 = performance.now();
  const p = Bun.spawn([tsc, ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
  let timedOut = false, killedForMemory = false;
  const timer = setTimeout(() => { timedOut = true; p.kill("SIGKILL") }, timeoutS * 1000);
  const watch = setInterval(() => { try { const rss = Number(readFileSync(`/proc/${p.pid}/statm`, "utf8").split(" ")[1]) * 4096; if (rss > MEM_CAP) { killedForMemory = true; p.kill("SIGKILL") } } catch {} }, 100);
  const [so, se] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  clearTimeout(timer); clearInterval(watch);
  const wallMs = performance.now() - t0; const out = so + se; const ru = p.resourceUsage();
  const num = (re: RegExp) => Number(out.match(re)?.[1] ?? NaN);
  return { wallMs, rssBytes: ru?.maxRSS ?? NaN, exit: p.exitCode, timedOut: timedOut || killedForMemory, killedForMemory, out,
    diag: { totalMs: num(/Total time:\s+([\d.]+)s/) * 1000, checkMs: num(/Check time:\s+([\d.]+)s/) * 1000, memUsedKB: num(/Memory used:\s+(\d+)K/), types: num(/Types:\s+(\d+)/), instantiations: num(/Instantiations:\s+(\d+)/), errors: (out.match(/error TS\d+/g) ?? []).length } };
}
/** sha256 of the three files that define a formulation's API (layer, builders) and of the generator source. */
export const formulationSha = (f: Formulation) => ({ layer: sha256(readFileSync(join(ROOT, `api/${dirOf(f)}/layer.ts`))), builders: sha256(readFileSync(join(ROOT, `api/${dirOf(f)}/builders.ts`))), generator: sha256(readFileSync(join(ROOT, "scripts/gen-schema.ts"))) });
export const rulesSha = () => sha256(readFileSync(join(ROOT, "rules.json"), "utf8"));
export const tscVersion = async () => (await runTsc(REPO, ["--version"])).out.trim();
export const tscSha = () => sha256(readFileSync(TSC));
export { existsSync };
