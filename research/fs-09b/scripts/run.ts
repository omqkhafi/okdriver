// Correctness: every case, both wire formats, strict and lax decoders, under each session setting and mechanism.
// Usage: bun scripts/run.ts [server ids...]   writes results/correctness.json
import fs from 'node:fs';
import type { Connection, Statement } from '../wire/shared/connection.ts';
import type { Rows, Column } from '../wire/shared/result.ts';
import { interp, planColumn, ParseFail, Refused, type Col, type Fmt } from './lib/codec.ts';
import { casesFor, type Case } from './lib/corpus.ts';
import { canonRef, canonValue } from './lib/canon.ts';
import { fixedSession, load, reference, root, setupProxy, SERVERS, text, utf8Ids, viaProxy, type Server } from './lib/env.ts';
import { profiles, type Profile } from './lib/profiles.ts';

export type Outcome = 'ok' | 'wrong' | 'refused' | 'parse_failure' | 'server_error';
const DECODERS = ['text', 'binary', 'text-lax'] as const;
type Decoder = (typeof DECODERS)[number];

const counts = new Map<string, number>(); // server|path|mechanism|profile|case|decoder|outcome -> n
const examples = new Map<string, { row: number; got: string; want: string }>(); // server|path|case|decoder -> first wrong value
const notes: string[] = [];
const bump = (k: string, n = 1) => counts.set(k, (counts.get(k) ?? 0) + n);

class Blocked extends Error {}
const within = <T>(p: Promise<T>, ms = 8000): Promise<T> => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Blocked('no answer in time')), ms).unref())]);

interface Read { columns: Column[]; rows: Buffer[] }
async function readText(c: Connection, sql: string): Promise<Read> {
  c.rawRows = true;
  try { const r = (await c.query(sql)) as Rows; return { columns: r.columns, rows: r.rows.map((x) => x[0] as Buffer) }; } finally { c.rawRows = false; }
}
async function readBinary(c: Connection, st: Statement): Promise<Read> {
  c.rawRows = true;
  try { const r = (await st.execute([])) as Rows; return { columns: r.columns, rows: r.rows.map((x) => x[0] as Buffer) }; } finally { c.rawRows = false; }
}

function score(key: string, cs: Case, fmt: Fmt, lax: boolean, read: Read, ref: string[], ids: Set<number>, exKey: string): void {
  let cols: Col[];
  try { cols = read.columns.map((col) => planColumn(col, ids, !lax)); } catch (e) {
    if (!(e instanceof Refused)) throw e;
    bump(`${key}|refused`, ref.length);
    return;
  }
  const dec = interp(cols, fmt, 'parts', lax);
  read.rows.forEach((payload, i) => {
    let got: string;
    try {
      const u = new Uint8Array(payload.buffer, payload.byteOffset, payload.length);
      const row = dec(u, new DataView(u.buffer, u.byteOffset, u.length), 0);
      got = canonValue(cols[0]!, cs.ref, row[cols[0]!.name]);
    } catch (e) {
      if (!(e instanceof ParseFail) && !(e instanceof RangeError) && !(e instanceof TypeError) && !(e instanceof SyntaxError)) throw e;
      bump(`${key}|parse_failure`);
      return;
    }
    const want = ref[i]!;
    if (got === want) bump(`${key}|ok`);
    else {
      bump(`${key}|wrong`);
      if (!examples.has(exKey)) examples.set(exKey, { row: i, got: got.slice(0, 80), want: want.slice(0, 80) });
    }
  });
  if (read.rows.length !== ref.length) bump(`${key}|wrong`, Math.abs(ref.length - read.rows.length));
}

const sqlFor = (cs: Case) => `SELECT c FROM fs09b.t_${cs.id} ORDER BY id`;

async function applyProfile(c: Connection, p: Profile, s: Server): Promise<string | null> {
  for (const stmt of p.sql(s.family)) {
    try { await c.query(stmt); } catch (e) { return `${stmt}: ${(e as Error).message}`; }
  }
  return null;
}

interface Ctx { s: Server; path: 'direct' | 'proxysql'; open: () => Promise<Connection>; ids: Set<number>; refs: Map<string, string[]> }
type Mechanism = 'set' | 'set-cached' | 'handover';

async function scenario(x: Ctx, mech: Mechanism, p: Profile): Promise<void> {
  const cases = casesFor(x.s.family);
  const a = await x.open();
  const prepared = new Map<string, Statement>();
  let b: Connection | null = null;
  try {
    if (mech !== 'set') for (const cs of cases) prepared.set(cs.id, await a.prepare(sqlFor(cs)));
    if (mech === 'handover') {
      b = await x.open();
      try {
        const err = await within(applyProfile(b, p, x.s));
        if (err) { notes.push(`${x.s.id} ${x.path} ${mech} ${p.id}: ${err}`); return; }
        await within(b.rows('SELECT 1'));
        const admin = await root(x.s);
        const n = text((await admin.rows(`SELECT COUNT(*) FROM information_schema.processlist WHERE user = 'u${x.s.hg}'`))[0]![0]);
        await admin.close();
        bump(`${x.s.id}|${x.path}|${mech}|${p.id}|_backend|-|backends=${n}`);
      } catch (e) {
        // client A holds the only backend (multiplexing off for A): client B cannot run, so nothing can leak to A
        if (!(e instanceof Blocked) && !(e as { errno?: number }).errno) throw e;
        bump(`${x.s.id}|${x.path}|${mech}|${p.id}|_backend|-|pinned`);
        return;
      }
    } else {
      const err = await applyProfile(a, p, x.s);
      if (err) { notes.push(`${x.s.id} ${x.path} ${mech} ${p.id}: ${err}`); return; }
    }
    for (const cs of cases) {
      const ref = x.refs.get(cs.id)!;
      const base = `${x.s.id}|${x.path}|${mech}|${p.id}|${cs.id}`;
      const ex = (d: Decoder) => `${x.s.id}|${x.path}|${cs.id}|${d}`;
      try {
        const t = await within(readText(a, sqlFor(cs)));
        score(`${base}|text`, cs, 'text', false, t, ref, x.ids, ex('text'));
        score(`${base}|text-lax`, cs, 'text', true, t, ref, x.ids, ex('text-lax'));
      } catch (e) {
        if (!(e as { errno?: number }).errno) throw e;
        bump(`${base}|text|server_error`, ref.length);
        bump(`${base}|text-lax|server_error`, ref.length);
        notes.push(`${base} text: ${(e as Error).message.slice(0, 120)}`);
      }
      try {
        const st = prepared.get(cs.id) ?? (await within(a.prepare(sqlFor(cs))));
        score(`${base}|binary`, cs, 'binary', false, await within(readBinary(a, st)), ref, x.ids, ex('binary'));
        if (!prepared.has(cs.id)) await st.close();
      } catch (e) {
        if (!(e as { errno?: number }).errno) throw e;
        bump(`${base}|binary|server_error`, ref.length);
        notes.push(`${base} binary: ${(e as Error).message.slice(0, 120)}`);
      }
    }
  } catch (e) {
    if (!(e instanceof Blocked)) throw e;
    bump(`${x.s.id}|${x.path}|${mech}|${p.id}|_backend|-|blocked`);
    notes.push(`${x.s.id} ${x.path} ${mech} ${p.id}: no answer within 8 s, the only backend connection is held by the other client`);
  } finally {
    a.destroy();
    b?.destroy();
  }
}

/** What the client is told about its own session after a SET (session-state tracking), and what a
 *  computed value does under div_precision_increment (query semantics, not decoding). */
async function probes(x: Ctx, p: Profile): Promise<unknown> {
  const c = await x.open();
  try {
    const tracked: Record<string, string> = {};
    for (const stmt of p.sql(x.s.family)) {
      const ok = await c.query(stmt).catch(() => null);
      if (ok && ok.kind === 'ok') for (const e of ok.sessionState) if (e.type === 0) {
        const data = e.data; const n = data[0]!; const name = data.subarray(1, 1 + n).toString(); const vl = data[1 + n]!;
        tracked[name] = data.subarray(2 + n, 2 + n + vl).toString();
      }
    }
    const view = await c.rows("SELECT @@time_zone, @@sql_mode, @@character_set_results, @@div_precision_increment");
    const expr = await readText(c, 'SELECT CAST(1 AS DECIMAL(10,2)) / 7 AS q');
    return { tracked, session: view[0]!.map((v) => text(v)?.replace(/\0/g, '').slice(0, 60) ?? null), exprDecimals: expr.columns[0]!.decimals, exprValue: expr.rows[0]!.subarray(1).toString() };
  } finally { c.destroy(); }
}

const want = process.argv.slice(2);
const targets = SERVERS.filter((s) => !want.length || want.includes(s.id));
const meta: Record<string, unknown> = { startedAt: new Date().toISOString(), proxysql: (await setupProxy()).version };
const perServer: Record<string, unknown> = {};
for (const s of targets) {
  await load(s);
  const ref = await root(s);
  await fixedSession(ref);
  const refs = new Map<string, string[]>();
  for (const cs of casesFor(s.family)) {
    const bySql = (await reference(ref, cs)).map((v) => canonRef(cs.ref, v));
    if (cs.ref !== 'float') { refs.set(cs.id, bySql); continue; }
    // the literal's IEEE value; where the server's own text of the stored double differs, record it
    const lit = ['NULL', ...cs.values].map((v) => (v === 'NULL' ? 'NULL' : canonRef('float', String(cs.id === 'float' ? Math.fround(Number(v)) : Number(v)))));
    lit.forEach((v, i) => { if (v !== bySql[i]) notes.push(`${s.id} reference: server CAST(c+0e0 AS CHAR) of ${cs.id} literal ${cs.values[i - 1]} does not round-trip`); });
    refs.set(cs.id, lit);
  }
  const ids = await utf8Ids(ref, s.family);
  const version = text((await ref.rows('SELECT @@version'))[0]![0]);
  const systemTz = text((await ref.rows('SELECT @@system_time_zone'))[0]![0]);
  await ref.close();
  const probeOut: Record<string, unknown> = {};
  for (const path of ['direct', 'proxysql'] as const) {
    const x: Ctx = { s, path, open: async () => (path === 'direct' ? await root(s) : await viaProxy(s)), ids, refs };
    const mechs: Mechanism[] = path === 'direct' ? ['set', 'set-cached'] : ['set', 'handover'];
    for (const p of profiles) {
      if (process.env.PROGRESS) console.log(new Date().toISOString().slice(11, 19), s.id, path, p.id);
      for (const m of mechs) await scenario(x, m, p);
      probeOut[`${path}|${p.id}`] = await probes(x, p).catch((e) => ({ error: (e as Error).message.slice(0, 120) }));
    }
    console.log(s.id, path, 'done');
  }
  perServer[s.id] = { version, systemTz, values: Object.fromEntries([...refs].map(([k, v]) => [k, v.length])), probes: probeOut };
}
// per-scenario "ok" counts collapse to one number per (server, path, mechanism, decoder) to keep the file small
const slim = new Map<string, number>();
for (const [k, v] of counts) {
  const [srv, path, mech, profile, cs, dec, outcome] = k.split('|');
  const key = outcome === 'ok' && cs !== '_backend' ? `${srv}|${path}|${mech}|*|*|${dec}|ok` : `${srv}|${path}|${mech}|${profile}|${cs}|${dec}|${outcome}`;
  slim.set(key, (slim.get(key) ?? 0) + v);
}
const out = { ...meta, finishedAt: new Date().toISOString(), servers: perServer, counts: Object.fromEntries(slim), examples: Object.fromEntries(examples), notes: [...new Set(notes)].slice(0, 200) };
fs.writeFileSync(new URL('../results/correctness.json', import.meta.url), JSON.stringify(out));
console.log('wrote', JSON.stringify(out).length, 'bytes');
process.exit(0);
