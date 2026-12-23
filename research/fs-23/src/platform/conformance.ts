// The checks of rules.json. Above the contract: no target names, no branch on a target.
import type { ServiceCore, ServiceError, Value } from "../../contracts/service-core.ts";
import { isServiceError } from "./failure.ts";
import { Session } from "./session.ts";
import { SQL } from "./statements.ts";

export interface Check {
  readonly name: string;
  readonly verdict: "pass" | "fail" | "skipped-by-capability";
  readonly observed: unknown;
}

const BIG = 9007199254740993n;
const never = () => new AbortController().signal;
const plain = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x instanceof Uint8Array ? `bytes(${[...x].join(",")})` : x)) ?? "null");

async function thrown(p: () => Promise<unknown>): Promise<ServiceError | { value: unknown }> {
  try {
    return { value: await p() };
  } catch (e) {
    if (isServiceError(e)) return e;
    throw e;
  }
}
const info = (e: ServiceError | { value: unknown }) =>
  e instanceof Error ? { class: e.class, outcome: e.outcome, code: e.code, batchIndex: e.batchIndex, message: e.message.slice(0, 160) } : { resolved: plain(e.value) };
const isErr = (e: ServiceError | { value: unknown }, cls: string) => e instanceof Error && e.class === cls;

export async function conformance(core: ServiceCore, options = { settleMs: 4000 }): Promise<{ capabilities: unknown; version: string | null; checks: Check[] }> {
  const checks: Check[] = [];
  const s = await Session.connect(core, never());
  const q = (sql: string, ...params: Value[]) => s.query({ sql, params }, never());
  const r = (sql: string, ...params: Value[]) => s.run({ sql, params }, never());
  const column = async (sql: string) => (await q(sql)).rows.map((row) => row[0]);

  const check = async (name: string, f: () => Promise<[boolean, unknown]>): Promise<void> => {
    try {
      const [ok, observed] = await f();
      checks.push({ name, verdict: ok ? "pass" : "fail", observed: plain(observed) });
    } catch (e) {
      checks.push({ name, verdict: "fail", observed: isServiceError(e) ? info(e) : { threw: String(e) } });
    }
  };

  for (const sql of SQL.reset) await r(sql);

  await check("open", async () => [true, { version: s.facts.version, capabilities: s.capabilities }]);

  await check("query", async () => {
    const d = await q(SQL.duplicateNames, "x");
    const names = d.columns.map((c) => c.name).join();
    const row = d.rows[0]!;
    return [names === "a,a,b" && Number(row[0]) === 1 && Number(row[1]) === 2 && row[2] === "x", { names, rows: d.rows }];
  });

  await check("values", async () => {
    await r(SQL.createValues);
    await r(SQL.insertValues, "héllo", new Uint8Array([0, 1, 255]), null);
    const got = await q(SQL.readValues, 1);
    const [n, real, text, blob, z] = got.rows[0]!;
    const basic = Number(n) === 42 && real === 1.5 && text === "héllo" && blob instanceof Uint8Array && blob.join() === "0,1,255" && z === null;
    await r(SQL.insertBig);
    const big = await thrown(() => q(SQL.readBig, 2));
    const exact = !(big instanceof Error) && (big.value as { rows: Value[][] }).rows[0]![0] === BIG;
    return [basic && (exact || isErr(big, "data")), { basic, reportedTypes: got.columns.map((c) => c.reportedType), big: info(big) }];
  });

  await check("bigint-parameter", async () => {
    const e = await thrown(() => r(SQL.insertBigParam, BIG));
    if (e instanceof Error) return [e.class === "capability" && (await column(SQL.countBigParam))[0]?.toString() === "0", info(e)];
    const text = (await q(SQL.readBigText, 3)).rows[0]![0];
    return [text === BIG.toString(), { stored: text }];
  });

  // Recorded, not judged: the storage class an integer-valued parameter gets on each target.
  await check("integer-parameter-type", async () => {
    await r(SQL.insertIntParam, 7);
    const asNumber = (await column(SQL.readIntParam))[0];
    return [true, { numberBoundAs: asNumber }];
  });

  await check("effects", async () => {
    await r(SQL.createEffects);
    const first = await r(SQL.insertEffect, 10);
    const second = await r(SQL.insertEffect, 20);
    const all = await r(SQL.updateAll);
    const none = await r(SQL.updateNone);
    await r(SQL.updateAll);
    const ddl = await r(SQL.createOther);
    const ok = (got: number | null, want: number) => got === null || got === want;
    return [
      ok(first.affectedRows, 1) && ok(all.affectedRows, 2) && ok(none.affectedRows, 0) && ok(ddl.affectedRows, 0) && Number(second.lastInsertId ?? 2) === 2,
      { first, second, all, none, ddl },
    ];
  });

  await check("batch-atomic", async () => {
    const ok = await s.batch([{ sql: SQL.insert, params: [1] }, { sql: SQL.insert, params: [2] }], never());
    const bad = await thrown(() => s.batch([{ sql: SQL.insert, params: [3] }, { sql: SQL.insert, params: [1] }], never()));
    const after = await column(SQL.read);
    return [bad instanceof Error && after.map(Number).join() === "1,2", { ok, bad: info(bad), after }];
  });

  await check("batch-error-index", async () => {
    const e = await thrown(() => s.batch([{ sql: SQL.insert, params: [4] }, { sql: SQL.insert, params: [1] }], never()));
    return [e instanceof Error && (e.batchIndex === null || e.batchIndex === 1), info(e)];
  });

  await check("errors", async () => {
    const unique = await thrown(() => r(SQL.insert, 1));
    const syntax = await thrown(() => q(SQL.syntax));
    return [isErr(unique, "constraint") && isErr(syntax, "syntax"), { unique: info(unique), syntax: info(syntax) }];
  });

  if (s.capabilities.interactiveTransactions) {
    await check("interactive-transaction", async () => {
      await r(SQL.createKept);
      const tx = await s.transaction(never());
      await tx.run({ sql: SQL.keep, params: [1] }, never());
      const inside = (await tx.query({ sql: SQL.countKept, params: [] }, never())).rows[0]![0];
      const outside = (await column(SQL.countKept))[0];
      await tx.commit(never());
      const second = await s.transaction(never());
      await second.run({ sql: SQL.keep, params: [2] }, never());
      await second.rollback(never());
      const after = await column(SQL.readKept);
      const late = await thrown(() => tx.run({ sql: SQL.keep, params: [3] }, never()));
      return [Number(inside) === 1 && Number(outside) === 0 && after.map(Number).join() === "1" && late instanceof Error, { inside, outside, after, afterCommit: info(late) }];
    });
  } else {
    await r(SQL.createKept);
    await s.batch([{ sql: SQL.keep, params: [1] }], never());
    const refused = await thrown(() => s.transaction(never()));
    checks.push({ name: "interactive-transaction", verdict: "skipped-by-capability", observed: plain(info(refused)) });
  }

  await check("abort-before-send", async () => {
    const e = await thrown(() => s.run({ sql: SQL.insert, params: [9] }, AbortSignal.abort()));
    const rows = await column(SQL.read);
    return [isErr(e, "cancelled") && (e as ServiceError).outcome === "not-sent" && !rows.map(Number).includes(9), info(e)];
  });

  await check("abort-in-flight", async () => {
    await r(SQL.createSlow);
    const controller = new AbortController();
    const started = Date.now();
    const timer = setTimeout(() => controller.abort(), 20);
    const e = await thrown(() => s.run({ sql: SQL.slow, params: [] }, controller.signal));
    const settledMs = Date.now() - started;
    clearTimeout(timer);
    // Give an abandoned statement time to finish before reading what it did.
    await new Promise((resolve) => setTimeout(resolve, options.settleMs));
    const written = Number((await column(SQL.countSlow))[0]);
    const released = isErr(e, "cancelled") && (e as ServiceError).outcome === "unknown";
    const completed = !(e instanceof Error) && written === 600000;
    return [released || completed, { released, settledMs, rowsAfterWait: written, result: info(e) }];
  });

  await check("close", async () => {
    await s.close();
    await s.close();
    const e = await thrown(() => q(SQL.read));
    return [e instanceof Error && e.outcome === "not-sent", info(e)];
  });

  return { capabilities: s.capabilities, version: s.facts.version, checks };
}
