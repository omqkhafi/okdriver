// Reads one --generateTrace directory and condenses it: time per source file, per event class, per call site, and
// the number of types per alias family. The raw trace stays in work/ (types_N.json reaches hundreds of MB).
import { readFileSync, existsSync, readdirSync, createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { basename, join } from "node:path";

export interface TraceSummary {
  maxExprUs: number; maxExprSelfUs: number; maxVarDeclUs: number;
  checkSourceFileMs: Record<string, number>;
  events: Record<string, { n: number; totalMs: number; maxMs: number }>;
  sites: Record<string, number>;
  topSites: { site: string; ms: number }[];
  families: { family: string; n: number }[];
  typesPerChecker: number[];
}

export function siteRanges(callsText: string): { site: string; from: number; to: number }[] {
  const marks = [...callsText.matchAll(/^\/\/ @call (\d+)/gm)].map((m) => ({ site: m[1]!, at: m.index! }));
  return marks.map((m, i) => ({ site: m.site, from: m.at, to: marks[i + 1]?.at ?? Infinity }));
}

export async function analyzeTrace(traceDir: string, callsText: string): Promise<TraceSummary> {
  const trace = JSON.parse(readFileSync(join(traceDir, "trace.json"), "utf8")) as any[];
  const ranges = siteRanges(callsText);
  const events: TraceSummary["events"] = {}; const perSite = new Map<string, number>(); const fileMs: Record<string, number> = {};
  let maxExpr = 0, maxVar = 0, maxSelf = 0; const open = new Map<string, number>();
  // self time of an expression: its duration minus the checkExpression events nested in it (same thread)
  const byTid = new Map<number, any[]>();
  for (const e of trace) if (e.ph === "X" && e.name === "checkExpression") (byTid.get(e.tid) ?? byTid.set(e.tid, []).get(e.tid)!).push({ ts: e.ts, dur: e.dur, child: 0 });
  for (const evs of byTid.values()) { evs.sort((a, b) => a.ts - b.ts || b.dur - a.dur); const st: any[] = []; for (const e of evs) { while (st.length && st[st.length - 1].ts + st[st.length - 1].dur <= e.ts) st.pop(); if (st.length) st[st.length - 1].child += e.dur; st.push(e) } for (const e of evs) maxSelf = Math.max(maxSelf, e.dur - e.child) }
  for (const e of trace) {
    if (e.cat === "check" || e.cat === "checkTypes") {
      if (e.ph === "X") {
        const ms = e.dur / 1000; const x = (events[e.name] ??= { n: 0, totalMs: 0, maxMs: 0 });
        x.n++; x.totalMs += ms; x.maxMs = Math.max(x.maxMs, ms);
        if (e.name === "checkExpression") {
          maxExpr = Math.max(maxExpr, e.dur);
          if (basename(e.args.path) === "calls.ts") { const r = ranges.find((r) => e.args.pos >= r.from && e.args.pos < r.to); if (r) perSite.set(r.site, Math.max(perSite.get(r.site) ?? 0, ms)) }
        }
        if (e.name === "checkVariableDeclaration") maxVar = Math.max(maxVar, e.dur);
      } else if (e.name === "checkSourceFile") {
        const k = `${e.args.checkerId}:${e.args.path}`;
        if (e.ph === "B") open.set(k, e.ts); else { const f = basename(e.args.path); fileMs[f] = (fileMs[f] ?? 0) + (e.ts - (open.get(k) ?? e.ts)) / 1000 }
      }
    }
  }
  const fam = new Map<string, number>(); const perChecker: number[] = [];
  for (const f of readdirSync(traceDir).filter((f) => /^types_\d+\.json$/.test(f)).sort()) {
    let n = 0;
    for await (const line of createInterface({ input: createReadStream(join(traceDir, f)), crlfDelay: Infinity })) {
      if (line.length < 5 || line[0] !== "{") continue; n++;
      const sn = line.match(/"symbolName":"([^"]*)"/)?.[1]; const d = line.match(/"firstDeclaration":\{"path":"([^"]*)","start":\{"line":(\d+)/);
      let key: string;
      if (sn && d) key = `${sn} (${basename(d[1]!)}:${d[2]})`; else if (sn) key = sn; else key = `(${line.match(/"flags":\["([A-Za-z]+)"/)?.[1] ?? "none"})`;
      fam.set(key, (fam.get(key) ?? 0) + 1);
    }
    perChecker.push(n);
  }
  return {
    maxExprUs: maxExpr, maxExprSelfUs: maxSelf, maxVarDeclUs: maxVar,
    checkSourceFileMs: Object.fromEntries(Object.entries(fileMs).map(([k, v]) => [k, Math.round(v)])),
    events: Object.fromEntries(Object.entries(events).map(([k, v]) => [k, { n: v.n, totalMs: Math.round(v.totalMs), maxMs: Math.round(v.maxMs * 10) / 10 }])),
    sites: Object.fromEntries([...perSite].map(([k, v]) => [k, Math.round(v * 10) / 10]).sort()),
    topSites: [...perSite].map(([site, ms]) => ({ site, ms: Math.round(ms * 10) / 10 })).sort((a, b) => b.ms - a.ms).slice(0, 10),
    families: [...fam].map(([family, n]) => ({ family, n })).sort((a, b) => b.n - a.n).slice(0, 10),
    typesPerChecker: perChecker,
  };
}
if (import.meta.main) console.log(JSON.stringify(await analyzeTrace(process.argv[2]!, readFileSync(process.argv[3]!, "utf8")), null, 1));
