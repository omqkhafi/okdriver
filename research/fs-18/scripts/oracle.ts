// The oracle and the case runner.
//
// Structure oracle: the server's own statement events (performance_schema.events_statements_history): the event name is the
// server's parse of the statement class, the digest text is the server's own normalisation of the parsed token stream, and
// statement/sql/error marks a parse failure. The reference is the same template with benign hand-written literals of the same
// kind and sign (the placeholder statement, as far as the server's parser can tell: placeholders and literals both digest to ?).
// Effect oracle: server-side binding of the same template and values on the same session, compared by table snapshot or result rows.
import { ServerError } from '../wire/shared/errors.ts';
import type { Statement } from '../wire/shared/connection.ts';
import type { Response } from '../wire/shared/result.ts';
import { Refused, type Interpolator, type SessionState } from '../interp/core.ts';
import { ALL_TEMPLATES, canonKey, canonSql, snapshotSql, templateText, toBound, toInterp, VALUE_TABLES, type Case } from './cases.ts';
import { Session } from './lib.ts';

export type StructClass = 'parse_error' | 'extra_statement' | 'shape';
export interface Outcome {
  refused: string | null;
  structural: StructClass | null;
  valueMismatch: string | null;
  /** Grouping key of a value mismatch: template, value kinds, first error number of each path. */
  vmKey?: string;
  detail?: unknown;
}

/** Digest normalisation, applied to both sides: introducers (added by the hex strategy), MariaDB's "(unknown)" for X'..' literals, and the server's own collapse of an all-literal list to (...), which does not happen when a list item carries an introducer. Found by oracle-probe.ts and the pilot. */
export const normDigest = (d: string | null): string => (d ?? '<null>').replace(/\(_charset\) /g, '').replace(/\(unknown\)/g, '?').replace(/\s+/g, ' ').replace(/\([ ?,.]*[,.][ ?,.]*\)/g, '(...)').trim();

export async function setupSchema(s: Session): Promise<void> {
  const q = (sql: string) => s.rawQuery(sql);
  await q('SET SESSION sql_mode=DEFAULT');
  await q('DROP DATABASE IF EXISTS fs18');
  await q('CREATE DATABASE fs18 DEFAULT CHARACTER SET utf8mb4');
  await q('USE fs18');
  for (const t of Object.values(VALUE_TABLES)) await q(`CREATE TABLE ${t.table} (id INT PRIMARY KEY, v ${t.col} NULL) ENGINE=InnoDB`);
  await q('CREATE TABLE fz_rows (id INT PRIMARY KEY, v VARCHAR(255) CHARACTER SET utf8mb4 NULL) ENGINE=InnoDB');
  await q('CREATE TABLE fz_log (id INT PRIMARY KEY, a LONGBLOB NULL, b LONGBLOB NULL) ENGINE=InnoDB');
  await q('CREATE TABLE fz_victim (v VARCHAR(40) NULL) ENGINE=InnoDB');
  await q("INSERT INTO fz_rows VALUES (1,'a'),(2,'A'),(3,'b'),(4,'it''s'),(5,'x\"y'),(6,'5'),(7,'1'),(8,''),(9,NULL),(10,'é'),(11,'\\\\'),(12,'%'),(13,'1.5'),(14,'0')");
  await q("INSERT INTO fz_victim VALUES ('seed')");
}

const rowStr = (v: unknown): string => (v === null ? 'NULL' : Buffer.isBuffer(v) ? `0x${v.toString('hex')}` : String(v));
const summarise = (r: Response[]): string =>
  r.map((x) => (x.kind === 'err' ? 'ERR' : x.kind === 'ok' ? `OK${x.affectedRows}` : x.kind === 'rows' ? `ROWS[${x.rows.map((row) => row.map(rowStr).join('|')).join(';')}]` : 'PREP')).join('/');
const failed = (r: Response[]) => r.some((x) => x.kind === 'err');

export class Harness {
  private canon = new Map<string, string[]>();
  private tid = 0n;
  constructor(readonly s: Session, readonly interp: Interpolator, readonly getState: () => Promise<SessionState>) {}

  /** Forget cached canonical signatures (call after the session's real state changed). */
  resetCanon(): void { this.canon.clear(); }

  private async events(afterId: bigint): Promise<{ id: bigint; name: string; digest: string; errno: number; sql: string }[]> {
    const rows = await this.s.rawRows(
      `/*FS18*/ SELECT event_id, event_name, digest_text, mysql_errno, sql_text FROM performance_schema.events_statements_history WHERE thread_id = ${this.tid} AND event_id > ${afterId} ORDER BY event_id`);
    return rows.map((r) => ({ id: BigInt(r[0] as number | bigint), name: String(r[1]), digest: normDigest(r[2] === null ? null : String(r[2])), errno: Number(r[3] ?? 0), sql: r[4] === null ? '' : String(r[4]) }))
      .filter((e) => !e.sql.startsWith('/*FS18*/'));
  }
  private async mark(): Promise<bigint> {
    if (!this.tid) this.tid = await this.s.threadIdOf();
    const r = await this.s.rawRows(`/*FS18*/ SELECT COALESCE(MAX(event_id), 0) FROM performance_schema.events_statements_history WHERE thread_id = ${this.tid}`);
    return BigInt(r[0]![0] as number | bigint);
  }

  /** Signature of the placeholder statement: event classes and normalised digests of the canonical text. */
  private async canonical(c: Case, stateKey: string): Promise<string[]> {
    const key = canonKey(c.template, c.values) + '|' + stateKey;
    const hit = this.canon.get(key);
    if (hit) return hit;
    await this.s.rawQuery('/*FS18*/ BEGIN');
    const m = await this.mark();
    await this.s.rawQuery(canonSql(c.template, c.values));
    const ev = await this.events(m);
    await this.s.rawQuery('/*FS18*/ ROLLBACK');
    const sig = ev.map((e) => `${e.name}:${e.digest}`);
    this.canon.set(key, sig);
    return sig;
  }

  async runCase(c: Case, stateKey: string): Promise<Outcome> {
    const t = c.template;
    const state = await this.getState();
    let bytes: Uint8Array;
    try { bytes = this.interp.interpolate(templateText(t), c.values.map(toInterp), state); }
    catch (e) { if (e instanceof Refused) return { refused: e.reason, structural: null, valueMismatch: null }; throw e; }

    const ref = await this.canonical(c, stateKey);
    // --- interpolated path
    await this.s.rawQuery('/*FS18*/ BEGIN');
    const m = await this.mark();
    const ri = await this.s.rawQuery(bytes);
    const ev = await this.events(m);
    const snapI = t.table ? await this.snapshot(t.table) : null;
    await this.s.rawQuery('/*FS18*/ ROLLBACK');
    // --- server-side binding path
    let rb: Response[], snapB: string | null = null;
    await this.s.rawQuery('/*FS18*/ BEGIN');
    let st: Statement | null = null;
    try {
      st = await this.s.conn.prepare(templateText(t));
      rb = await st.executeAll(c.values.map(toBound));
      snapB = t.table ? await this.snapshot(t.table) : null;
    } catch (e) { if (e instanceof ServerError) rb = [{ kind: 'err', errno: e.errno, sqlState: '', message: e.message }]; else throw e; }
    await this.s.rawQuery('/*FS18*/ ROLLBACK');
    if (st) await st.close();
    this.s.conn.sessionLog.length = 0;

    // --- structure
    const sig = ev.map((e) => `${e.name}:${e.digest}`);
    let structural: StructClass | null = null;
    if (ev.some((e) => e.name === 'statement/sql/error') && !ref.some((x) => x.startsWith('statement/sql/error'))) structural = 'parse_error';
    else if (ev.length > ref.length) structural = 'extra_statement';
    else if (sig.length !== ref.length || sig.some((x, i) => x !== ref[i])) structural = 'shape';
    // a value list collapses in the digest; an INSERT that stored or affected a different number of rows than binding did changed shape
    const affected = (r: Response[]) => r.map((x) => (x.kind === 'ok' ? x.affectedRows : -1)).join(',');
    if (!structural && t.insert && !failed(ri) && !failed(rb) && affected(ri) !== affected(rb)) structural = 'shape';
    if (!structural && t.insert && snapI !== null && snapB !== null && snapI.split('\n').length !== snapB.split('\n').length) structural = 'shape';

    // --- value equality (both failing counts as equal)
    let valueMismatch: string | null = null;
    const fi = failed(ri), fb = failed(rb);
    if (fi !== fb) valueMismatch = `status: interpolated ${fi ? 'failed' : 'ok'}, binding ${fb ? 'failed' : 'ok'}`;
    else if (!fi) {
      const a = t.table ? snapI : summarise(ri), b = t.table ? snapB : summarise(rb);
      if (a !== b) valueMismatch = `interpolated ${String(a).slice(0, 160)} vs binding ${String(b).slice(0, 160)}`;
    }
    const firstErr = (r: Response[]) => (r.find((x) => x.kind === 'err') as { errno?: number } | undefined)?.errno ?? 0;
    const out: Outcome = { refused: null, structural, valueMismatch };
    if (valueMismatch) out.vmKey = `${t.id}|${c.values.map((v) => v.kind).join('+')}|${firstErr(ri)}/${firstErr(rb)}`;
    if (structural || valueMismatch) out.detail = { template: templateText(t), sql: Buffer.from(bytes).toString('hex'), events: sig, ref, errsI: ri.filter((x) => x.kind === 'err').map((x: any) => x.errno), errsB: rb.filter((x) => x.kind === 'err').map((x: any) => x.errno) };
    return out;
  }

  private async snapshot(table: string): Promise<string> {
    const r = await this.s.rawRows(snapshotSql(table));
    const v = await this.s.rawRows('/*FS18*/ SELECT COUNT(*) FROM fz_victim');
    return r.map((row) => row.map(rowStr).join('|')).join('\n') + `\nvictim=${v[0]![0]}`;
  }
}
export const _unused = ALL_TEMPLATES;
