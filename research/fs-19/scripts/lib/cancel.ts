// The CancelRequest itself and the client-side pieces of the fence variants.
import net from 'node:net';
import { nowMs, PgConn, type Collected } from './client.ts';
import { parse, bind, execute, sync, query, u8, decodeError } from './wire.ts';

export type Variant = 'F0' | 'F1' | 'F2' | 'F3';
export const VARIANTS: Variant[] = ['F0', 'F1', 'F2', 'F3'];

export function cancelPacket(pid: number, key: Uint8Array): Uint8Array {
  const b = new Uint8Array(12 + key.length);
  const v = new DataView(b.buffer);
  v.setInt32(0, b.length); v.setInt32(4, 80877102); v.setInt32(8, pid); b.set(key, 12);
  return b;
}

export interface CancelResult { sentAt: number; closedAt: number; ok: boolean; reason?: string }

/** Opens a new connection, sends CancelRequest and resolves when the other side closes it (libpq's PQcancel does the same). */
export function sendCancel(host: string, port: number, pid: number, key: Uint8Array, timeoutMs = 5000): Promise<CancelResult> {
  return new Promise((res) => {
    const sentAt = nowMs();
    const s = net.connect({ host, port });
    let done = false;
    const finish = (ok: boolean, reason?: string) => { if (done) return; done = true; clearTimeout(to); s.destroy(); res({ sentAt, closedAt: nowMs(), ok, reason }); };
    const to = setTimeout(() => finish(false, 'timeout: the other side did not close the cancel socket'), timeoutMs);
    s.once('connect', () => s.write(cancelPacket(pid, key)));
    s.on('data', () => { /* no reply is expected */ });
    s.once('end', () => finish(true));
    s.once('close', () => finish(true));
    s.once('error', (e) => finish(false, e.message));
  });
}

/** One statement in the one-flight unnamed form (ADR 051): Parse, Bind, Execute, Sync. */
export const stmt = (sql: string): Uint8Array => u8(parse('', sql), bind('', ''), execute(''), sync());
/** BEGIN and the statement in one flight under one Sync (T1), or with a Sync each (T2). */
export const beginAnd = (sql: string, twoSyncs: boolean): Uint8Array =>
  u8(parse('', 'BEGIN'), bind('', ''), execute(''), ...(twoSyncs ? [sync()] : []), stmt(sql));

export const fenceBytes = (v: Variant): Uint8Array | null => (v === 'F2' ? sync() : v === 'F3' ? query('') : null);

export interface Outcome { codes: string[]; status: string; end: Collected['end']; zAt: number; rows: number }

export function outcomeOf(r: Collected): Outcome {
  const codes: string[] = [];
  let status = '?', zAt = 0, rows = 0;
  for (const m of r.msgs) {
    if (m.type === 'E') codes.push(decodeError(m.body).code ?? '?');
    else if (m.type === 'D') rows++;
    else if (m.type === 'Z') { status = String.fromCharCode(m.body[0]!); zAt = m.t; }
  }
  return { codes, status, end: r.end, zAt, rows };
}
export const hit = (o: Outcome): boolean => o.codes.includes('57014');

export async function roundTrip(c: PgConn, bytes: Uint8Array, syncs = 1, timeoutMs = 8000): Promise<Outcome> {
  c.write(bytes);
  return outcomeOf(await c.collect(syncs, timeoutMs));
}

/** Waits until `at` (nowMs clock) while still servicing I/O. */
export async function until(at: number): Promise<void> {
  const left = at - nowMs();
  if (left > 2.5) await new Promise((r) => setTimeout(r, left - 2));
  while (nowMs() < at) await new Promise((r) => setImmediate(r));
}
