// bun scripts/run.ts [target ...]. For each target, setting and delivery (startup parameter, or SET after login):
// what the backend holds for client A, what another client on the same pooled backend gets, and what A holds after
// the backend is terminated. Writes results/results.json and results/table.md (only for a run of every target).
import { mkdirSync, writeFileSync } from 'node:fs';
import type { ConnOptions } from '../../fs-21/scripts/lib/client.ts';
import { query, decodeDataRow, decodeError, decodeParameterStatus } from '../../fs-21/scripts/lib/wire.ts';
import { admin, bringUp, ensurePostgres, killBackends, PgConn, sh, TARGETS, type TargetId } from './env.ts';

const RUNS = 5;
const SETTINGS = {
  search_path: { a: '"app", "public"', b: '"other"' },
  TimeZone: { a: 'Asia/Riyadh', b: 'America/New_York' },
  application_name: { a: 'okd-a', b: 'okd-b' },
} as const;
type Name = keyof typeof SETTINGS;
type Delivery = 'startup' | 'set';

class Client {
  reported = new Map<string, string>();
  private constructor(private readonly c: PgConn) {}
  static async open(o: ConnOptions, params: Record<string, string> = {}): Promise<Client> {
    const c = await PgConn.connect({ ...o, params, connectTimeoutMs: 20000 });
    const x = new Client(c);
    for (const [k, v] of c.parameterStatus) x.reported.set(k, v);
    return x;
  }
  async run(sql: string): Promise<{ row?: string[]; error?: string }> {
    this.c.write(query(sql));
    const r = await this.c.collect(1, 20000);
    let row: string[] | undefined, error: string | undefined;
    for (const m of r.msgs) {
      if (m.type === 'S') this.reported.set(...decodeParameterStatus(m.body));
      else if (m.type === 'D') row = decodeDataRow(m.body) as string[];
      else if (m.type === 'E') { const e = decodeError(m.body); error = `${e.code} ${e.message}`; }
    }
    if (r.end !== 'ok') error ??= `${r.end} ${r.reason}`;
    return { row, error };
  }
  close() { this.c.close(); }
}

/** What the backend answering this client holds, and what the client was last told. */
interface Seen { value: string; reported: string; pid: string; error?: string }
async function see(c: Client, name: Name): Promise<Seen> {
  const r = await c.run(`select current_setting('${name}'), pg_backend_pid()::text`);
  return { value: r.row?.[0] ?? '', pid: r.row?.[1] ?? '', reported: c.reported.get(name) ?? '(never)', ...(r.error ? { error: r.error } : {}) };
}

interface Run {
  login: 'ok' | string;
  /** The server's own value, read on a direct connection with no parameter. */
  serverDefault: string;
  first?: Seen; other?: Seen; afterOther?: Seen; afterKill?: Seen;
  /** Direct only: after a later SET, then DISCARD ALL sent alone. */
  afterDiscardAll?: Seen;
}

async function scenario(target: TargetId, o: ConnOptions, name: Name, delivery: Delivery): Promise<Run> {
  const { a, b } = SETTINGS[name];
  const clients: Client[] = [];
  const open = async (value?: string): Promise<Client> => {
    const c = await Client.open(o, value !== undefined && delivery === 'startup' ? { [name]: value } : {});
    clients.push(c);
    if (value !== undefined && delivery === 'set') {
      const r = await c.run(`SET ${name} = ${name === 'search_path' ? value : `'${value}'`}`);
      if (r.error) throw new Error(r.error);
    }
    return c;
  };
  const serverDefault = (await admin(`select current_setting('${name}')`))[0]![0]!;
  try {
    let A: Client;
    try { A = await open(a); } catch (e: any) { return { login: e.message, serverDefault }; }
    const run: Run = { login: 'ok', serverDefault, first: await see(A, name) };
    const B = await open(); // no value of its own
    run.other = await see(B, name);
    const B2 = await open(b); // its own value, on the same pooled backend
    await see(B2, name);
    run.afterOther = await see(A, name);
    if (target === 'direct') {
      await A.run(`SET ${name} = ${name === 'search_path' ? b : `'${b}'`}`);
      await A.run('DISCARD ALL');
      run.afterDiscardAll = await see(A, name);
    } else {
      for (const c of clients.splice(1)) c.close();
      await killBackends();
      const s = await see(A, name);
      // A pooler may answer the first query after a kill with an error; the second one is then the new backend.
      run.afterKill = s.error ? { ...(await see(A, name)), error: s.error } : s;
    }
    return run;
  } finally { for (const c of clients) c.close(); }
}

// SET rewrites the quoting of search_path, and PgBouncer tells a client its own startup string, so quotes are ignored.
const plain = (v: string, name: Name) => (name === 'search_path' ? v.replaceAll('"', '') : v);
const told = (s: Seen | undefined, name: Name): string => (!s ? '-' : s.reported === '(never)' ? 'none' : plain(s.reported, name) === plain(s.value, name) ? 'accurate' : 'stale');
const word = (s: Seen | undefined, r: Run, name: Name): string => {
  if (!s) return '-';
  if (s.error && !s.pid) return `error ${s.error}`;
  const { a, b } = SETTINGS[name];
  return plain(s.value, name) === plain(a, name) ? 'A' : plain(s.value, name) === plain(b, name) ? 'B' : s.value === r.serverDefault ? 'default' : JSON.stringify(s.value);
};

const chosen = (process.argv.length > 2 ? process.argv.slice(2) : [...TARGETS]) as TargetId[];
mkdirSync(new URL('../results/', import.meta.url), { recursive: true });
await ensurePostgres();
const results: { target: TargetId; name: Name; delivery: Delivery; runs: Run[] }[] = [];
for (const target of chosen) {
  const t = await bringUp(target);
  try {
    for (const name of Object.keys(SETTINGS) as Name[]) for (const delivery of ['startup', 'set'] as const) {
      const runs: Run[] = [];
      for (let i = 0; i < RUNS; i++) { await t.fresh(); runs.push(await scenario(target, t.options, name, delivery)); }
      results.push({ target, name, delivery, runs });
      console.log(target, name, delivery, runs[0]!.login === 'ok' ? '' : runs[0]!.login);
    }
  } finally { t.down(); }
}
sh('docker rm -f p2t13-pg', true);
sh('docker network rm p2t13', true);

// One cell per distinct answer over the runs, with its count when the runs differ.
const cell = (runs: Run[], f: (r: Run) => string): string => {
  const n = new Map<string, number>();
  for (const r of runs) n.set(f(r), (n.get(f(r)) ?? 0) + 1);
  return [...n].map(([k, v]) => (n.size === 1 ? k : `${k} (${v}/${runs.length})`)).join(', ');
};
const rows = results.map(({ target, name, delivery, runs }) => `| ${[
  target, name, delivery,
  cell(runs, (r) => r.login),
  cell(runs, (r) => word(r.first, r, name)),
  cell(runs, (r) => told(r.first, name)),
  cell(runs, (r) => word(r.other, r, name)),
  cell(runs, (r) => word(r.afterOther, r, name)),
  cell(runs, (r) => r.afterKill ? `${word(r.afterKill, r, name)}${r.afterKill.pid !== r.first!.pid ? '' : ' (same pid)'}` : '-'),
  cell(runs, (r) => told(r.afterKill, name)),
  cell(runs, (r) => word(r.afterDiscardAll, r, name)),
].join(' | ')} |`);
const table = `| target | setting | delivery | login | A holds | A is told | client with no value | A after client B | A after backend kill | A is told then | A after DISCARD ALL |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${rows.join('\n')}
`;
if (chosen.length === TARGETS.length) {
  writeFileSync(new URL('../results/results.json', import.meta.url), JSON.stringify({ runsPerCell: RUNS, settings: SETTINGS, results }, null, 1) + '\n');
  writeFileSync(new URL('../results/table.md', import.meta.url), table);
}
console.log(table);
