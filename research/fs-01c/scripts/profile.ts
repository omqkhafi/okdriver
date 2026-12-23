// Where a rung spends its time. Not a timed run: nothing here enters a verdict.
//   profile.ts --rung <name> --callers 1|64 [--mode cpu|alloc|counts] [--n 200000]
// cpu: V8/JSC sampling profile, self time by function (us per query). alloc: V8 sampling heap profile with
// collected objects included, bytes and objects per query (Node only). counts: socket writes, data events,
// promises created (Node only), microtask turns from the data event to the caller resuming, max in flight.
import net from "node:net";
import { open, type Rung } from "./rungs.ts";

const arg = (k: string, d: string): string => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1]! : d; };
const rung = arg("rung", "1-direct") as Rung;
const callers = Number(arg("callers", "1"));
const conns = callers === 1 ? 1 : 8;
const mode = arg("mode", "cpu");
const n = Number(arg("n", "200000"));
const port = Number(arg("port", "55440"));
const isBun = (globalThis as { Bun?: unknown }).Bun !== undefined;

const runner = await open(rung, port, conns);
async function drive(total: number): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: callers }, async () => { while (next < total) await runner.query(next++); }));
}
await drive(Math.min(n, 100_000)); // warm-up

if (mode === "counts") {
  const m = 20_000;
  let writes = 0, writeBytes = 0, events = 0, inFlightMax = 0, turns = 0, turnSamples = 0;
  const inflight = new Map<net.Socket, number>();
  const probe = net.connect({ host: "127.0.0.1", port });
  const proto = net.Socket.prototype;
  probe.destroy();
  const write = proto.write;
  proto.write = function (this: net.Socket, chunk: any, ...rest: any[]): boolean {
    writes++; writeBytes += chunk.length;
    const d = (inflight.get(this) ?? 0) + 1; inflight.set(this, d); if (d > inFlightMax) inFlightMax = d;
    return (write as any).call(this, chunk, ...rest);
  };
  const emit = proto.emit;
  let turn = 0, ticking = false;
  proto.emit = function (this: net.Socket, name: string | symbol, ...rest: any[]): boolean {
    if (name === "data") {
      events++; inflight.set(this, 0);
      if (callers === 1) { turn = 0; ticking = true; const tick = (): void => { if (ticking && turn < 100) { turn++; queueMicrotask(tick); } }; queueMicrotask(tick); }
    }
    return (emit as any).call(this, name, ...rest);
  };
  if (callers === 1) {
    for (let i = 0; i < m; i++) { await runner.query(i); ticking = false; turns += turn; turnSamples++; }
  } else await drive(m);
  const snap = { writes, writeBytes, events };
  let promises: number | null = null;
  if (!isBun) {
    const { createHook } = await import("node:async_hooks");
    let count = 0;
    const hook = createHook({ init(_id, type) { if (type === "PROMISE") count++; } }).enable();
    if (callers === 1) { for (let i = 0; i < m; i++) await runner.query(i); } else await drive(m);
    hook.disable();
    promises = count / m;
  }
  console.log(JSON.stringify({ rung, callers, mode, writesPerQuery: snap.writes / m, bytesPerWrite: snap.writeBytes / snap.writes, dataEventsPerQuery: snap.events / m, maxInFlightPerSocket: inFlightMax, microtaskTurnsAfterData: turnSamples ? turns / turnSamples : null, promisesPerQueryInclCaller: promises }));
} else {
  const { Session } = await import("node:inspector/promises");
  const s = new Session();
  s.connect();
  if (mode === "cpu") {
    await s.post("Profiler.enable");
    await s.post("Profiler.setSamplingInterval", { interval: 100 });
    await s.post("Profiler.start");
    const c0 = process.cpuUsage();
    await drive(n);
    const c = process.cpuUsage(c0);
    const { profile } = (await s.post("Profiler.stop")) as any;
    const self = new Map<string, number>();
    const byId = new Map<number, any>(profile.nodes.map((x: any) => [x.id, x]));
    let total = 0;
    for (let i = 0; i < profile.samples.length; i++) {
      const f = byId.get(profile.samples[i]).callFrame;
      const dt = profile.timeDeltas[i] ?? 0;
      const key = `${f.functionName || "(anonymous)"} ${f.url.split("/").slice(-2).join("/")}${f.url ? `:${f.lineNumber + 1}` : ""}`;
      self.set(key, (self.get(key) ?? 0) + dt);
      total += dt;
    }
    const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([fn, us]) => ({ fn, usPerQuery: +(us / n).toFixed(3), share: +(us / total).toFixed(3) }));
    console.log(JSON.stringify({ rung, callers, mode, n, cpuUsPerQuery: +((c.user + c.system) / n).toFixed(2), sampledUsPerQuery: +(total / n).toFixed(2), top }));
  } else {
    await s.post("HeapProfiler.enable");
    await s.post("HeapProfiler.startSampling", { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true } as any);
    await drive(n);
    const { profile } = (await s.post("HeapProfiler.stopSampling")) as any;
    const sites = new Map<string, { bytes: number; count: number }>();
    const walk = (node: any): void => {
      const f = node.callFrame;
      const key = `${f.functionName || "(anonymous)"} ${f.url.split("/").slice(-2).join("/")}${f.url ? `:${f.lineNumber + 1}` : ""}`;
      if (node.selfSize > 0) { const e = sites.get(key) ?? { bytes: 0, count: 0 }; e.bytes += node.selfSize; sites.set(key, e); }
      node.children.forEach(walk);
    };
    walk(profile.head);
    const bytes = [...sites.values()].reduce((a, b) => a + b.bytes, 0);
    const top = [...sites].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 15).map(([fn, v]) => ({ fn, bytesPerQuery: Math.round(v.bytes / n) }));
    console.log(JSON.stringify({ rung, callers, mode, n, heapBytesPerQuery: Math.round(bytes / n), top }));
  }
}
await runner.close();
