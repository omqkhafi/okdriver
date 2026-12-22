// The recorded run: bun scripts/run.ts <target> [<target> ...]. Writes results/<target>.json; the per-scenario record
// goes to the ignored work/raw/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { PgConn, type ConnOptions } from './lib/client.ts';
import { parse, bind, execute, sync, query, decodeError, decodeParameterStatus, u8, type BackendMessage } from './lib/wire.ts';
import { TYPES, binary, strictText, lenientText, type TypeName } from './lib/codec.ts';
import { setupSql, corpusSql, referenceSql } from './lib/corpus.ts';
import { bringUp, admin, PG, USER, DB, TARGETS, WORK, sleep, type TargetId, type PgId, type Pooler } from './lib/env.ts';

export const GUCS = ['DateStyle', 'IntervalStyle', 'TimeZone', 'bytea_output'] as const;
type Guc = (typeof GUCS)[number];
type Profile = Record<Guc, string>;
const VALUES: Record<Guc, string[]> = {
  DateStyle: ['ISO, MDY', 'ISO, DMY', 'SQL, DMY', 'SQL, MDY', 'Postgres, DMY', 'Postgres, MDY', 'German, DMY', 'German, MDY'],
  IntervalStyle: ['postgres', 'iso_8601', 'sql_standard', 'postgres_verbose'],
  TimeZone: ['UTC', 'Asia/Riyadh', 'America/New_York', 'Asia/Kathmandu'],
  bytea_output: ['hex', 'escape'],
};
const baseline = Object.fromEntries(GUCS.map((g) => [g, VALUES[g][0]!])) as Profile;
const P = (d: string, i: string, z: string, b: string): Profile => ({ DateStyle: d, IntervalStyle: i, TimeZone: z, bytea_output: b });
export const selected: Profile[] = [
  baseline,
  ...GUCS.flatMap((g) => VALUES[g].slice(1).map((v) => ({ ...baseline, [g]: v }))),
  P('SQL, DMY', 'iso_8601', 'Asia/Riyadh', 'escape'), P('Postgres, DMY', 'sql_standard', 'America/New_York', 'hex'),
  P('German, DMY', 'postgres_verbose', 'Asia/Kathmandu', 'escape'), P('SQL, MDY', 'sql_standard', 'Asia/Kathmandu', 'escape'),
];
export const full: Profile[] = VALUES.DateStyle.flatMap((d) => VALUES.IntervalStyle.flatMap((i) => VALUES.TimeZone.flatMap((z) => VALUES.bytea_output.map((b) => P(d, i, z, b)))));
const FORCED = { DateStyle: 'ISO', IntervalStyle: 'postgres', bytea_output: 'hex' };

// ------------------------------------------------------------------------------------------------ one client
class Client {
  status = new Map<string, string>();
  login = new Map<string, string>();
  private constructor(readonly c: PgConn) {}
  static async open(o: ConnOptions, params?: Record<string, string>): Promise<Client> {
    const x = new Client(await PgConn.connect({ ...o, params, connectTimeoutMs: 20000 }));
    for (const [k, v] of x.c.parameterStatus) { x.status.set(k, v); x.login.set(k, v); }
    return x;
  }
  private absorb(msgs: BackendMessage[]) { for (const m of msgs) if (m.type === 'S') this.status.set(...decodeParameterStatus(m.body)); }
  async simple(sql: string): Promise<void> {
    this.c.write(query(sql));
    const r = await this.c.collect(1, 20000);
    this.absorb(r.msgs);
    const e = r.msgs.find((m) => m.type === 'E');
    if (e || r.end !== 'ok') throw new Error(`${sql}: ${e ? decodeError(e.body).message : r.end}`);
  }
  set(p: Profile): Promise<void> { return this.simple(GUCS.map((g) => `SET ${g} = '${p[g]}'`).join('; ')); }
  /** One flush, one Sync: the backend's settings and pid, then every corpus query in text, then in binary. */
  async fetch(): Promise<Fetched> {
    const stmts: [string, number][] = [[`select ${GUCS.map((g) => `current_setting('${g}')`).join(', ')}, pg_backend_pid()::text`, 0], ...TYPES.map((t): [string, number] => [corpusSql(t), 0]), ...TYPES.map((t): [string, number] => [corpusSql(t), 1])];
    this.c.write(u8(...stmts.flatMap(([sql, f]) => [parse('', sql), bind('', '', [], [f]), execute('')]), sync()));
    const r = await this.c.collect(1, 60000);
    this.absorb(r.msgs);
    const e = r.msgs.find((m) => m.type === 'E');
    if (e || r.end !== 'ok') return { error: e ? `${decodeError(e.body).code} ${decodeError(e.body).message}` : `${r.end} ${r.reason}` };
    const sets: Uint8Array[][][] = []; let cur: Uint8Array[][] = [];
    for (const m of r.msgs) {
      if (m.type === 'D') cur.push(cells(m.body));
      else if (m.type === 'C') { sets.push(cur); cur = []; }
    }
    if (sets.length !== stmts.length) return { error: `got ${sets.length} result sets` };
    const dec = new TextDecoder();
    const s = sets[0]![0]!.map((x) => dec.decode(x));
    return {
      actual: Object.fromEntries(GUCS.map((g, i) => [g, s[i]!])) as Profile, pid: s[4]!,
      text: Object.fromEntries(TYPES.map((t, i) => [t, sets[1 + i]!.map((row) => dec.decode(row[0]))])) as Record<TypeName, string[]>,
      bin: Object.fromEntries(TYPES.map((t, i) => [t, sets[7 + i]!.map((row) => row[0]!)])) as Record<TypeName, Uint8Array[]>,
    };
  }
  close() { this.c.close(); }
}
const cells = (b: Uint8Array): Uint8Array[] => {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength); const n = d.getInt16(0); const out: Uint8Array[] = []; let o = 2;
  for (let i = 0; i < n; i++) { const len = d.getInt32(o); o += 4; if (len < 0) throw new Error('NULL in corpus'); out.push(b.subarray(o, o + len)); o += len; }
  return out;
};
type Fetched = { error: string; actual?: undefined } | { error?: undefined; actual: Profile; pid: string; text: Record<TypeName, string[]>; bin: Record<TypeName, Uint8Array[]> };

// ------------------------------------------------------------------------------------------------ the rules
export type Outcome = 'ok' | 'wrong' | 'refused_gate' | 'parse_failure' | 'connection_refused' | 'server_error';
export type Rule = 'R1' | 'R2' | 'R2-login' | 'R2-gate-only' | 'R3' | 'T0';
export const gate = (t: TypeName, state: Map<string, string>): boolean =>
  t === 'interval' ? state.get('IntervalStyle') === 'postgres' : t === 'date' || t === 'timestamp' || t === 'timestamptz' ? (state.get('DateStyle')?.startsWith('ISO, ') ?? false) : true;
const attempt = (f: () => string, want: string): Outcome => { try { return f() === want ? 'ok' : 'wrong'; } catch { return 'parse_failure'; } };

// ------------------------------------------------------------------------------------------------ scenarios
export const MECHANISMS = ['set', 'role', 'database', 'handover', 'recycle'] as const;
type Mechanism = (typeof MECHANISMS)[number];
type Reference = Record<TypeName, string[]>;

async function reference(pg: PgId): Promise<Reference> {
  for (const sql of setupSql(PG[pg].major)) await admin(pg, sql);
  const out = {} as Reference;
  for (const t of TYPES) out[t] = (await admin(pg, referenceSql(t, PG[pg].major))).map((r) => r[0]!);
  return out;
}

const alter = async (pg: PgId, what: string, p: Profile) => { for (const g of GUCS) await admin(pg, `ALTER ${what} SET ${g} = '${p[g]}'`); };
const reset = async (pg: PgId) => { await admin(pg, `ALTER ROLE ${USER} RESET ALL`); await admin(pg, `ALTER DATABASE ${DB} RESET ALL`); };
const kill = async (pg: PgId) => {
  await admin(pg, `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${DB}' and pid <> pg_backend_pid()`);
  await sleep(100);
};

interface Scenario { fetched: Fetched | { error: string; refused: true }; login: Map<string, string>; status: Map<string, string>; otherPid?: string }

async function scenario(pg: PgId, pooler: Pooler | null, o: ConnOptions, mech: Mechanism, p: Profile, forced: boolean): Promise<Scenario> {
  await reset(pg); await kill(pg); await pooler?.fresh();
  const params = forced ? FORCED : undefined;
  const clients: Client[] = [];
  const open = async (pp?: Record<string, string>) => { const c = await Client.open(o, pp); clients.push(c); return c; };
  try {
    if (mech === 'role' || mech === 'database') {
      await alter(pg, mech === 'role' ? `ROLE ${USER}` : `DATABASE ${DB}`, p);
      await kill(pg); await pooler?.fresh();
    }
    let a: Client;
    try { a = await open(params); }
    catch (e: any) { return { fetched: { error: String(e.message), refused: true }, login: new Map(), status: new Map() }; }
    let otherPid: string | undefined;
    if (mech === 'set') await a.set(p);
    if (mech === 'handover') {
      await a.simple('select 1');
      const b = await open();
      await b.set(p);
      const seen = await b.fetch(); otherPid = seen.error === undefined ? seen.pid : undefined;
    }
    if (mech === 'recycle') { await a.simple('select 1'); await alter(pg, `ROLE ${USER}`, p); await kill(pg); if (pooler) await sleep(150); }
    let fetched = await a.fetch();
    return { fetched, login: a.login, status: a.status, otherPid };
  } catch (e: any) {
    return { fetched: { error: String(e.message) }, login: new Map(), status: new Map() };
  } finally { for (const c of clients) c.close(); }
}

async function runTarget(target: TargetId) {
  const { pg, pooler } = await bringUp(target);
  await reset(pg); // a previous run's defaults must not shape the corpus load
  const ref = await reference(pg);
  const o: ConnOptions = pooler?.options ?? { host: '127.0.0.1', port: PG[pg].port, user: USER, password: 'fs21pw', database: DB };
  const counts: Record<string, Partial<Record<Outcome, number>>> = {}; // "rule|mechanism|type"
  const add = (rule: Rule, mech: string, t: TypeName, out: Outcome, n = 1) => { const k = `${rule}|${mech}|${t}`; (counts[k] ??= {})[out] = (counts[k]![out] ?? 0) + n; };
  const examples: Record<string, unknown> = {}; // first of each distinct (rule, type, outcome, mechanism)
  const note = (key: string, v: unknown) => { examples[key] ??= v; };
  const observed: Record<string, unknown>[] = [];
  const mechs: Mechanism[] = pooler ? [...MECHANISMS] : ['set', 'role', 'database'];
  for (const mech of mechs) {
    const profiles = !pooler && mech === 'set' ? full : selected;
    for (const forced of [false, true]) {
      const rules: Rule[] = forced ? ['R3'] : ['R1', 'R2', 'R2-login', 'R2-gate-only', 'T0'];
      for (const p of profiles) {
        const s = await scenario(pg, pooler, o, mech, p, forced);
        const f = s.fetched;
        const head = { mech, forced, profile: p, otherPid: s.otherPid };
        if (f.error !== undefined) {
          const kind: Outcome = 'refused' in f ? 'connection_refused' : 'server_error';
          for (const rule of rules) for (const t of TYPES) add(rule, mech, t, kind, ref[t].length);
          note(`${forced ? 'R3' : 'plain'}|${mech}|${kind}`, { ...head, error: f.error });
          observed.push({ ...head, error: f.error });
          continue;
        }
        for (const t of TYPES) {
          if (f.text[t].length !== ref[t].length || f.bin[t].length !== ref[t].length) throw new Error(`${target} ${t}: row count`);
          ref[t].forEach((want, i) => {
            const text = f.text[t][i]!;
            const out: Partial<Record<Rule, Outcome>> = forced
              ? { R3: attempt(() => strictText[t](text), want) }
              : {
                  R1: attempt(() => binary[t](f.bin[t][i]!), want),
                  R2: gate(t, s.status) ? attempt(() => strictText[t](text), want) : 'refused_gate',
                  'R2-login': gate(t, s.login) ? attempt(() => strictText[t](text), want) : 'refused_gate',
                  // Added after the freeze, reported only: the gate with a parser that does not check the shape.
                  'R2-gate-only': gate(t, s.status) ? attempt(() => lenientText[t](text), want) : 'refused_gate',
                  T0: attempt(() => lenientText[t](text), want),
                };
            for (const [rule, v] of Object.entries(out) as [Rule, Outcome][]) {
              add(rule, mech, t, v);
              if (v !== 'ok') note(`${rule}|${t}|${v}|${mech}`, { ...head, row: i, want: want.slice(0, 60), text: text.slice(0, 80), actual: f.actual });
            }
          });
        }
        // Did the client's view of the reported settings follow the backend that answered?
        const reported = (m: Map<string, string>) => Object.fromEntries((['DateStyle', 'IntervalStyle', 'TimeZone'] as const).map((g) => [g, m.get(g) ?? null]));
        observed.push({
          ...head, actual: f.actual, pid: f.pid, login: reported(s.login), status: reported(s.status), byteaReported: s.status.has('bytea_output'),
          applied: GUCS.filter((g) => f.actual[g] === p[g]),
        });
      }
      console.log(`${target} ${mech} forced=${forced}: ${profiles.length} scenarios`);
    }
  }
  // Summaries over the plain-client scenarios: how often the backend really had the profile, and whether the client knew.
  const settings: Record<string, unknown> = {};
  for (const mech of mechs) {
    for (const forced of [false, true]) {
      const all = observed.filter((x: any) => x.mech === mech && x.forced === forced) as any[];
      const ran = all.filter((x) => !x.error);
      const stale = (g: 'DateStyle' | 'IntervalStyle' | 'TimeZone', key: 'status' | 'login') => ran.filter((x) => x[key][g] !== x.actual[g]).length;
      settings[`${mech}|${forced ? 'forced' : 'plain'}`] = {
        scenarios: all.length, fetched: ran.length,
        backend_had_profile: Object.fromEntries(GUCS.map((g) => [g, ran.filter((x) => x.actual[g] === x.profile[g]).length])),
        non_baseline_profile: Object.fromEntries(GUCS.map((g) => [g, ran.filter((x) => x.profile[g] !== baseline[g]).length])),
        backend_had_non_baseline: Object.fromEntries(GUCS.map((g) => [g, ran.filter((x) => x.profile[g] !== baseline[g] && x.actual[g] === x.profile[g]).length])),
        client_view_differs_from_backend: Object.fromEntries((['DateStyle', 'IntervalStyle', 'TimeZone'] as const).map((g) => [g, { latest: stale(g, 'status'), login: stale(g, 'login') }])),
        bytea_output_reported: ran.filter((x) => x.byteaReported).length,
        shared_backend: mech === 'handover' ? ran.filter((x) => x.pid === x.otherPid).length : undefined,
      };
    }
  }
  const rows = Object.fromEntries(TYPES.map((t) => [t, ref[t].length]));
  mkdirSync(new URL('../results/', import.meta.url).pathname, { recursive: true });
  mkdirSync(`${WORK}raw/`, { recursive: true });
  writeFileSync(`${WORK}raw/${target}.json`, JSON.stringify(observed));
  writeFileSync(new URL(`../results/${target}.json`, import.meta.url).pathname, JSON.stringify({ target, server: (await admin(pg, 'select version()'))[0]![0], corpus_rows: rows, counts, settings, examples }, null, 1) + '\n');
  await reset(pg);
  pooler?.down();
}

if (import.meta.main) {
  const targets = process.argv.slice(2) as TargetId[];
  for (const t of targets.length ? targets : TARGETS) await runTarget(t);
}
