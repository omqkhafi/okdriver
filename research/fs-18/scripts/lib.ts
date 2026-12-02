// Shared harness helpers: server list, a Session that feeds the trackers, results I/O, a seeded PRNG.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { connect } from '../wire/connect.ts';
import type { Connection } from '../wire/shared/connection.ts';
import { CHARSETS } from '../interp/charset.ts';
import type { ProfileSpec, SessionState } from '../interp/core.ts';
import { mariadbProfile } from '../interp/mariadb.ts';
import { mysqlProfile } from '../interp/mysql.ts';
import { NaiveTracker, OkTracker, PollTracker, TRACK_LIST, type Obs, type StateReader, type Tracker } from '../interp/state.ts';
import type { Response } from '../wire/shared/result.ts';

export const ROOT = join(import.meta.dir, '..');
export interface Server { id: string; profile: 'mysql' | 'mariadb'; image: string; port: number }
export const SERVERS: Server[] = JSON.parse(readFileSync(join(ROOT, 'scripts/servers.json'), 'utf8'));
export const profileOf = (s: Server): ProfileSpec => (s.profile === 'mysql' ? mysqlProfile : mariadbProfile);
export const PW = 'fs18pw';
export const RULES_PATH = join(ROOT, 'rules.json');
export const RULES = JSON.parse(readFileSync(RULES_PATH, 'utf8'));
export const RULES_SHA = createHash('sha256').update(readFileSync(RULES_PATH)).digest('hex');

export function writeJson(rel: string, v: unknown): void {
  const p = join(ROOT, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x), 2) + '\n');
}
export const readJson = (rel: string): any => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const seedOf = (s: string) => parseInt(createHash('sha256').update(s).digest('hex').slice(0, 8), 16);
export class Rng {
  private f: () => number;
  constructor(seed: string) { this.f = mulberry32(seedOf(seed)); }
  next() { return this.f(); }
  int(n: number) { return Math.floor(this.f() * n); }
  chance(p: number) { return this.f() < p; }
  pick<T>(a: readonly T[]): T { return a[this.int(a.length)]!; }
}

export const cellText = (r: Response[]) => r.map((x) => (x.kind === 'err' ? `ERR${x.errno}` : x.kind === 'ok' ? `OK${x.affectedRows}` : x.kind === 'rows' ? `ROWS${x.rows.length}` : 'PREP')).join(',');

/** A connection plus the trackers watching it. Statements sent with run() are seen by every tracker; hidden() ones only by the server. */
export class Session implements StateReader {
  conn!: Connection;
  trackers: Tracker[] = [];
  threadId = 0n;
  private constructor(readonly server: Server) {}

  static async open(server: Server, o: { collation?: number; multi?: boolean; trackers?: ('poll' | 'ok' | 'ok-hardened' | 'naive')[]; track?: boolean } = {}): Promise<Session> {
    const s = new Session(server);
    s.conn = await connect({ host: '127.0.0.1', port: server.port, user: 'root', password: PW, charset: o.collation ?? 45, multiStatements: o.multi ?? true });
    const need = o.trackers ?? [];
    if (need.some((n) => n === 'ok' || n === 'ok-hardened') || o.track) await s.rawQuery(`SET SESSION session_track_system_variables='${TRACK_LIST}'`);
    for (const n of need) s.trackers.push(n === 'poll' ? new PollTracker() : n === 'ok' ? new OkTracker(false) : n === 'ok-hardened' ? new OkTracker(true) : new NaiveTracker());
    for (const t of s.trackers) await t.init(s);
    s.conn.sessionLog.length = 0;
    return s;
  }

  /** Straight to the server: no tracker is told. */
  async rawQuery(sql: string | Uint8Array): Promise<Response[]> {
    const r = await this.conn.queryAllBytes(typeof sql === 'string' ? Buffer.from(sql, 'utf8') : Buffer.from(sql));
    this.conn.sessionLog.length = 0;
    return r;
  }
  async rawRows(sql: string): Promise<(null | number | bigint | string | Buffer)[][]> {
    const r = await this.rawQuery(sql);
    const x = r[0];
    if (!x || x.kind !== 'rows') throw new Error(`no rows from: ${sql} -> ${x ? x.kind + ((x as any).message ?? '') : 'nothing'}`);
    return x.rows;
  }

  /** A statement the client "knows about": trackers observe the OK packets, the naive one also reads the text. */
  async run(sql: string, hidden = false): Promise<Response[]> {
    const r = await this.conn.queryAllBytes(Buffer.from(sql, 'utf8'));
    await this.notify(r, sql, hidden, false);
    return r;
  }
  async notify(r: Response[], sql: string | null, hidden: boolean, reset: boolean): Promise<void> {
    const entries = this.conn.sessionLog.splice(0);
    const o: Obs = { entries, hadErr: r.some((x) => x.kind === 'err'), sql, hidden, reset };
    for (const t of this.trackers) await t.observe(o, this);
  }
  async resetConnection(): Promise<void> {
    await this.conn.resetConnection();
    await this.notify([], null, false, true);
  }

  async readState(): Promise<SessionState> {
    const r = await this.rawRows('/*FS18*/ SELECT @@session.sql_mode, @@session.character_set_client, @@session.character_set_connection');
    const row = r[0]!;
    return { sqlMode: String(row[0]), clientCharset: String(row[1]), connCharset: String(row[2]) };
  }
  async reassertTracking(): Promise<void> { await this.rawQuery(`SET SESSION session_track_system_variables='${TRACK_LIST}'`); }
  async threadIdOf(): Promise<bigint> {
    if (this.threadId) return this.threadId;
    const r = await this.rawRows('/*FS18*/ SELECT thread_id FROM performance_schema.threads WHERE processlist_id = CONNECTION_ID()');
    return (this.threadId = BigInt(r[0]![0] as number | bigint));
  }
  async close(): Promise<void> { try { await this.conn.close(); } catch { /* gone */ } }
}

export const collationOf = (cs: string) => CHARSETS[cs]!.collation;
export async function waitForServers(servers: Server[], ms = 120000): Promise<void> {
  const t0 = Date.now();
  for (const s of servers) {
    for (;;) {
      try { const c = await Session.open(s, { multi: false }); await c.close(); break; } catch (e) { if (Date.now() - t0 > ms) throw e; await Bun.sleep(1000); }
    }
  }
}
export const hex = (b: Uint8Array | Buffer) => Buffer.from(b).toString('hex');
