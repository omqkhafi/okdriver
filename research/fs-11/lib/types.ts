// The one event shape of FS-11 (frozen in rules.json before any run) and the typed positions.
export type Engine = 'postgres' | 'mysql' | 'mariadb';

export interface PgPosition { engine: 'postgres'; lsn: string }
export interface MySqlPosition { engine: 'mysql'; file: string; offset: number; gtidSet?: string }
export interface MariaPosition { engine: 'mariadb'; file: string; offset: number; gtid?: string }
export type Position = PgPosition | MySqlPosition | MariaPosition;

export type Value =
  | { t: 'null' }
  | { t: 'unchanged' }
  | { t: 'absent' }
  | { t: 'int' | 'dec' | 'text' | 'time' | 'bytes'; v: string };

export interface TableRef { schema: string; name: string }

interface Base { pos: Position; ext: Record<string, unknown> }
export interface BeginEvent extends Base { kind: 'begin'; txn: { id: string } }
export interface CommitEvent extends Base { kind: 'commit'; txn: { id: string }; time: number; resume: Position }
export interface RowEvent extends Base {
  kind: 'insert' | 'update' | 'delete';
  table: TableRef;
  before?: Value[];
  after?: Value[];
  columns?: string[];
}
export interface RelationEvent extends Base { kind: 'relation'; table?: TableRef; columns?: string[] }
export interface HeartbeatEvent extends Base { kind: 'heartbeat' }
export type CommonEvent = BeginEvent | CommitEvent | RowEvent | RelationEvent | HeartbeatEvent;

/** What a reader hands to the consumer: one whole transaction (begin..commit) at a time, or a heartbeat. */
export type Sink = (events: CommonEvent[]) => void;

export type Fault = 'drop-first-after-reconnect' | 'early-deliver' | 'plain-offset';

export interface ReaderOptions {
  host: string; port: number;
  /** PostgreSQL: slot name. */
  slot?: string;
  publication?: string;
  serverId?: number;
  fault?: Fault;
  /** Heartbeat period the reader asks the source for, milliseconds. */
  heartbeatMs?: number;
}

export interface RunEnd { how: 'closed' | 'stopped' | 'error'; error?: string; retriesSlotActive?: number }

export interface Reader {
  readonly engine: Engine;
  /** Streams from `from` (null = the source's own starting point) until the connection ends or stop() is called. */
  run(from: Position | null, sink: Sink): Promise<RunEnd>;
  /** The consumer reports a position as processed; PostgreSQL sends it to the server as the flush position. */
  ack(pos: Position): void;
  stop(): void;
}

export const T = {
  null: { t: 'null' } as Value,
  unchanged: { t: 'unchanged' } as Value,
  absent: { t: 'absent' } as Value,
  of: (t: 'int' | 'dec' | 'text' | 'time' | 'bytes', v: string): Value => ({ t, v }),
};

/** One canonical text per cell, the unit of comparison between readers and oracles. */
export const cell = (v: Value): string => (v.t === 'null' ? '∅' : v.t === 'unchanged' ? 'UNCHANGED' : v.t === 'absent' ? 'ABSENT' : `${v.t}:${v.v}`);

export const hexOf = (b: Uint8Array): string => Buffer.from(b).toString('hex');

/** PostgreSQL LSN text <-> bigint. */
export const lsnToBig = (s: string): bigint => { const [a, b] = s.split('/') as [string, string]; return (BigInt('0x' + a) << 32n) | BigInt('0x' + b); };
export const bigToLsn = (n: bigint): string => `${(n >> 32n).toString(16).toUpperCase()}/${(n & 0xffffffffn).toString(16).toUpperCase()}`;
