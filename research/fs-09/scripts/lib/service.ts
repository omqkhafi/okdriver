// The request handler shared by the Node/Bun server and the workerd worker: one function from (path, body) to a JSON-able answer.
import { loadFixture } from './gate.ts';
import { plantedGate, plantedTiming, alloc, allocKnown, retainedKnown, calibrate, cellList, craftedGate, load, oneTime, prep, probes, rowsPerCall, runtimePlan, timed, type Env } from './suite.ts';

export function handle(env: Env, info: Record<string, unknown>, path: string, a: any): unknown {
  switch (path) {
    case '/info': return { ...info, canGenerateNow: env.canGenerate(), cells: cellList(), rowsPerCall: (() => { try { return rowsPerCall(); } catch { return null; } })() };
    case '/probes': return probes(env);
    case '/load': return load(loadFixture(a));
    case '/prep': return prep(env, a.cell);
    case '/planted': return { gate: plantedGate(env), timing: plantedTiming(a.cell ?? 'M-4', a.rounds ?? 9) };
    case '/crafted': return craftedGate(env);
    case '/runtime-plan': return runtimePlan(env);
    case '/calibrate': return calibrate(a.cell, a.impl, a.targetMs);
    case '/run': return timed(a.cell, a.impl, a.n);
    case '/alloc': return alloc(env, a.cell, a.impl, a.calls);
    case '/alloc-known': return allocKnown(env, a.kind, a.count);
    case '/retained-known': return retainedKnown(env, a.kind, a.count);
    case '/one-time': return oneTime(env, a.reps ?? 20);
    default: return undefined;
  }
}
