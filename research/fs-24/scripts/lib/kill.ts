// The statement and cancel side of a trial: outcomes of a statement, and the cancel variants.
import { COM } from '../../wire/shared/constants.ts';
import type { Connection } from '../../wire/connect.ts';
import { nowMs } from './proxy.ts';

export const VARIANTS = ['F0', 'F1', 'F2', 'F3', 'F4', 'F5'] as const;
export type Variant = (typeof VARIANTS)[number];
/** The variants that need MariaDB's KILL QUERY ID. */
export const ID_VARIANTS: Variant[] = ['F3', 'F4', 'F5'];
/** The variants that wait for the KILL connection's answer before the next statement. */
export const waits = (v: Variant) => v === 'F1' || v === 'F2' || v === 'F4';

/**
 * killed: error 1317. silent: no error, but SUM(SLEEP(..)) is not 0, so an interrupt cut a sleep short and the statement
 * reported success. lost: no answer within the time limit, or the connection failed.
 */
export type Kind = 'clean' | 'killed' | 'silent' | 'error' | 'lost';
export interface Outcome { kind: Kind; errno?: number; value?: string; at: number }
export const hit = (o: Outcome) => o.kind === 'killed' || o.kind === 'silent';

export const comQuery = (sql: string): Buffer => Buffer.concat([Buffer.from([COM.QUERY]), Buffer.from(sql)]);

export async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); });
  try { return await Promise.race([p, limit]); } finally { clearTimeout(t!); p.catch(() => {}); }
}

/** Read the answer of the oldest unanswered statement. `sleepSum`: the single value must be 0 when nothing interrupted. */
export async function answer(c: Connection, sleepSum: boolean, ms = 8000): Promise<Outcome> {
  try {
    const r = (await withTimeout(c.receive(), ms))[0]!;
    const at = nowMs();
    if (r.kind === 'err') return { kind: r.errno === 1317 ? 'killed' : 'error', errno: r.errno, at };
    if (r.kind === 'rows' && sleepSum) {
      const value = String(r.rows[0]![0]);
      return { kind: Number(value) === 0 ? 'clean' : 'silent', value, at };
    }
    return { kind: 'clean', at };
  } catch {
    return { kind: 'lost', at: nowMs() };
  }
}
export async function roundTrip(c: Connection, sql: string, sleepSum = false, ms = 8000): Promise<Outcome> {
  try { await c.send(comQuery(sql), 'query'); } catch { return { kind: 'lost', at: nowMs() }; }
  return answer(c, sleepSum, ms);
}

export interface CancelResult { ok: boolean; issued: boolean; errno?: number; sentAt: number; doneAt: number }

/** `tid` is the id in the greeting of the statement connection; `marker` is the comment at the start of the target. */
export async function cancel(k: Connection, v: Variant, tid: number, marker: string): Promise<CancelResult> {
  const sentAt = nowMs();
  const done = (ok: boolean, issued: boolean, errno?: number): CancelResult => ({ ok, issued, errno, sentAt, doneAt: nowMs() });
  let sql = `KILL QUERY ${tid}`;
  try {
    if (ID_VARIANTS.includes(v)) {
      const where = v === 'F5' ? `info LIKE '/*${marker}*/%'` : `id=${tid} AND command='Query'`;
      await k.send(comQuery(`/*okl*/ SELECT query_id FROM information_schema.processlist WHERE ${where}`), 'query');
      const r = (await withTimeout(k.receive(), 8000))[0]!;
      if (r.kind !== 'rows') return done(false, false, r.kind === 'err' ? r.errno : undefined);
      if (!r.rows.length) return done(true, false); // nothing is running under that filter
      sql = `KILL QUERY ID ${r.rows[0]![0]}`;
    }
    await k.send(comQuery(sql), 'query');
    const r = (await withTimeout(k.receive(), 8000))[0]!;
    // ER_NO_SUCH_QUERY (1957): the query id has already finished. That is the targeted kill missing, not a failure.
    if (r.kind === 'err') return done(r.errno === 1957, true, r.errno);
    return done(true, true);
  } catch {
    return done(false, true);
  }
}
