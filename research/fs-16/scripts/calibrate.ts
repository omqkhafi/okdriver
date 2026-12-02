// Instrument check before any cell: the wall clock and the peak-memory reading are tried on children whose answer is known.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib.ts";
async function child(args: string[]) { const t0 = performance.now(); const p = Bun.spawn(args, { stdout: "ignore", stderr: "ignore" }); await p.exited; return { s: (performance.now() - t0) / 1000, rss: p.resourceUsage()?.maxRSS ?? NaN } }
const sleeps: number[] = []; for (let i = 0; i < 5; i++) sleeps.push((await child(["sleep", "1"])).s);
const touch = await child(["python3", "-I", "-c", "b=bytearray(300*1024*1024)\nfor i in range(0,len(b),4096): b[i]=1"]);
const med = [...sleeps].sort((a, b) => a - b)[2]!;
const out = { sleepSeconds: Math.round(med * 1000) / 1000, sleepsSeconds: sleeps.map((x) => Math.round(x * 1000) / 1000), touchedMiB: 300, readMiB: Math.round(touch.rss / 1048576), note: "maxRSS read through Bun.spawn resourceUsage(), bytes; python3 -I touching a 300 MiB bytearray" };
writeFileSync(join(ROOT, "results/calibration.json"), JSON.stringify(out, null, 1) + "\n"); console.log(out);
