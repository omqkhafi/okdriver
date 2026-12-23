// The recorded run of one set on one runtime: every comparison of the set, one process each, over
// `processesPerComparison` rounds, so that drift spreads across comparisons. Server up, repository root:
//   bun research/fs-01c/scripts/run.ts before|after|full bun
//   bun research/fs-01c/scripts/run.ts before|after|full node /path/to/node24
// before and after: the A/A check and the four steps. full: direct against each whole path.
import { spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { frozenRules, ROOT } from "./frozen.ts";
import { mulberry32 } from "./stats.ts";

const { sha, rules } = frozenRules();
const [set, runtime, nodeBin] = process.argv.slice(2);
if (set !== "before" && set !== "after" && set !== "full") throw new Error("usage: run.ts before|after|full bun|node [node binary]");
if (runtime !== "bun" && runtime !== "node") throw new Error("usage: run.ts before|after|full bun|node [node binary]");
const bin = runtime === "bun" ? process.execPath : (nodeBin ?? "node");
const flags = runtime === "bun" ? [] : ["--expose-gc", "--experimental-transform-types", "--no-warnings"];
const version = spawnSync(bin, ["--version"], { encoding: "utf8" }).stdout.trim();
if (runtime === "node" && !version.startsWith("v24.")) throw new Error(`Node 24 required, got ${version}`);

const comparisons: [string, string][] = set === "full" ? [rules.wholePath.before, rules.wholePath.after] : [["1-direct", "1-direct"], ...rules.steps.map((s) => s[set])];
const { processesPerComparison: procs, pairsPerProcess: pairs, scenarios, clientCpus } = rules.run;
const [s1, s2] = [scenarios[0]!, scenarios[1]!];
const out = join(ROOT, `results/raw-${set}-${runtime}.jsonl`);
writeFileSync(out, "");
const rnd = mulberry32(rules.interval.seed + ["before", "after", "full"].indexOf(set) * 2 + (runtime === "bun" ? 1 : 2));
const started = Date.now();
for (let proc = 0; proc < procs; proc++) {
  const order = comparisons.slice();
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!]; }
  for (const [base, rung] of order) {
    const r = spawnSync("taskset", ["-c", clientCpus, bin, ...flags, join(ROOT, "scripts/pair.ts"), "--base", base, "--rung", rung, "--proc", String(proc), "--pairs", String(pairs),
      "--s1", String(s1.queries), "--w1", String(s1.warmup), "--s2", String(s2.queries), "--w2", String(s2.warmup)], { encoding: "utf8", maxBuffer: 1 << 24, timeout: 300_000 });
    if (r.status !== 0) throw new Error(`${runtime} ${base}>${rung} proc ${proc} failed: ${r.status} ${r.stderr}`);
    appendFileSync(out, r.stdout);
    console.log(`${set} ${runtime} round ${proc + 1}/${procs} ${base}>${rung} done, ${Math.round((Date.now() - started) / 1000)} s`);
  }
}
writeFileSync(join(ROOT, `results/env-${set}-${runtime}.json`), JSON.stringify({
  set, runtime: `${runtime} ${version}`, flags, rulesSha256: sha, cpu: os.cpus()[0]!.model, vcpu: os.cpus().length, kernel: os.release(),
  startedAt: new Date(started).toISOString(), seconds: Math.round((Date.now() - started) / 1000),
}) + "\n");
