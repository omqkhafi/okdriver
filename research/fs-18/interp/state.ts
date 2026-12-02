// RESEARCH CODE. Session-state trackers: how an interpolator could know the character set and SQL mode in force.
//   poll         reads @@sql_mode and the character sets from the server before each statement (a round trip; right by construction)
//   ok           reads them once, asks the server to report changes (session_track_system_variables) and follows the OK packets
//   ok-hardened  ok, plus a re-read after every ERR packet and after COM_RESET_CONNECTION
//   naive        planted fault: learns only from the SET statements the client itself sent, and never sees a mutation made another way
import type { SessionState } from './core.ts';

export const TRACKED_VARS = ['sql_mode', 'character_set_client', 'character_set_connection'] as const;
export const TRACK_LIST = TRACKED_VARS.join(',');

export interface Obs { entries: { type: number; data: Buffer }[]; hadErr: boolean; sql: string | null; hidden: boolean; reset: boolean }
export interface StateReader { readState(): Promise<SessionState>; reassertTracking(): Promise<void> }

export interface Tracker {
  readonly name: 'poll' | 'ok' | 'ok-hardened' | 'naive';
  init(s: StateReader): Promise<void>;
  observe(o: Obs, s: StateReader): Promise<void>;
  /** The state the interpolator would use now. */
  current(s: StateReader): Promise<SessionState>;
}

/** Entries of type 0 (SESSION_TRACK_SYSTEM_VARIABLES): lenenc name, lenenc value. */
export function parseSysVars(entries: Obs['entries']): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of entries) {
    if (e.type !== 0) continue;
    const b = e.data;
    let p = 0;
    const lenenc = () => { const f = b[p++]!; if (f < 0xfb) return f; if (f === 0xfc) { const v = b.readUInt16LE(p); p += 2; return v; } if (f === 0xfd) { const v = b.readUIntLE(p, 3); p += 3; return v; } const v = Number(b.readBigUInt64LE(p)); p += 8; return v; };
    const nl = lenenc(); const name = b.subarray(p, p + nl).toString('latin1'); p += nl;
    const vl = lenenc(); const value = b.subarray(p, p + vl).toString('latin1'); p += vl;
    m.set(name, value);
  }
  return m;
}

export class PollTracker implements Tracker {
  readonly name = 'poll' as const;
  async init(): Promise<void> {}
  async observe(): Promise<void> {}
  current(s: StateReader) { return s.readState(); }
}

export class OkTracker implements Tracker {
  readonly name: 'ok' | 'ok-hardened';
  state: SessionState | null = null;
  constructor(private hardened = false) { this.name = hardened ? 'ok-hardened' : 'ok'; }
  async init(s: StateReader): Promise<void> { this.state = await s.readState(); }
  async observe(o: Obs, s: StateReader): Promise<void> {
    if (this.hardened && (o.hadErr || o.reset)) { await s.reassertTracking(); this.state = await s.readState(); return; }
    const vars = parseSysVars(o.entries);
    if (!this.state) return;
    const v = vars.get('sql_mode'); if (v !== undefined) this.state = { ...this.state, sqlMode: v };
    const c = vars.get('character_set_client'); if (c !== undefined) this.state = { ...this.state, clientCharset: c };
    const k = vars.get('character_set_connection'); if (k !== undefined) this.state = { ...this.state, connCharset: k };
  }
  async current(): Promise<SessionState> { if (!this.state) throw new Error('tracker not initialised'); return this.state; }
}

/** Planted fault: textual tracking of the client's own SET statements. */
export class NaiveTracker implements Tracker {
  readonly name = 'naive' as const;
  state: SessionState | null = null;
  async init(s: StateReader): Promise<void> { this.state = await s.readState(); }
  async observe(o: Obs): Promise<void> {
    if (!this.state || o.hidden || !o.sql) return;
    for (const stmt of o.sql.split(';')) {
      let m = /^\s*SET\s+(?:SESSION\s+|@@session\.)?sql_mode\s*=\s*'([^']*)'\s*$/i.exec(stmt);
      if (m) this.state = { ...this.state, sqlMode: m[1]! };
      m = /^\s*SET\s+NAMES\s+(\w+)\s*$/i.exec(stmt);
      if (m) this.state = { ...this.state, clientCharset: m[1]!, connCharset: m[1]! };
      m = /^\s*SET\s+character_set_client\s*=\s*(\w+)\s*$/i.exec(stmt);
      if (m) this.state = { ...this.state, clientCharset: m[1]! };
    }
  }
  async current(): Promise<SessionState> { if (!this.state) throw new Error('tracker not initialised'); return this.state; }
}

export const tokens = (m: string) => m.split(',').map((t) => t.trim().toUpperCase()).filter(Boolean).sort().join(',');
export type Field = 'sqlMode' | 'clientCharset' | 'connCharset';
export function sameState(a: SessionState, b: SessionState, fields: readonly Field[]): boolean {
  return fields.every((f) => (f === 'sqlMode' ? tokens(a.sqlMode) === tokens(b.sqlMode) : a[f].toLowerCase() === b[f].toLowerCase()));
}
