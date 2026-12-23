// A stand-in for the decoder under test (PostgreSQL only): the FS-06 wire client and a small typed decoder that
// returns JavaScript values. It is compared with the oracles the way OKDriver's decoders would be. It is not OKDriver.
import { PgConn } from './client.ts';
import { query, decodeDataRow, decodeError, decodeRowDescription } from './wire.ts';
import { bytesCell, floatCell, textCell, type Cell, type Result } from '../lib/canon.ts';
import { DB, PASSWORD, PORTS } from '../lib/env.ts';
import type { TypeNames } from '../oracles/postgres.ts';
import type { Statement } from '../corpus.ts';

export type Value = null | boolean | number | bigint | string | Uint8Array;
export type Decoder = (type: string, text: string | null) => Value;

export const decode: Decoder = (type, s) => {
  if (s === null) return null;
  switch (type) {
    case 'smallint': case 'integer': return Number(s);
    case 'bigint': return BigInt(s);
    case 'real': case 'double precision': return Number(s);
    case 'boolean': return s === 't';
    case 'bytea': return Buffer.from(s.slice(2), 'hex');
    default: return s;
  }
};

export function canonicalise(type: string, v: Value): Cell {
  if (v === null) return null;
  if (type === 'real') return floatCell(4, v as number);
  if (type === 'double precision') return floatCell(8, v as number);
  if (type === 'boolean') return textCell(v ? 't' : 'f');
  if (v instanceof Uint8Array) return bytesCell(v);
  if (typeof v === 'number' && Object.is(v, -0)) return textCell('-0');
  return textCell(String(v));
}

export async function subject(types: TypeNames, decoder: Decoder = decode) {
  const c = await PgConn.connect({ host: '127.0.0.1', port: PORTS.postgres, user: 'postgres', password: PASSWORD, database: DB });
  const simple = async (sql: string) => {
    c.write(query(sql));
    const r = await c.collect(1, 30000);
    if (r.end !== 'ok') throw new Error(`subject: ${r.end} ${r.reason}`);
    return r.msgs;
  };
  return {
    close: () => c.close(),
    async run(s: Statement): Promise<Result> {
      for (const q of s.setup ?? []) await simple(q);
      const msgs = await simple(s.sql);
      const e = msgs.find((m) => m.type === 'E');
      if (e) return { kind: 'error', code: decodeError(e.body).code! };
      const d = msgs.find((m) => m.type === 'T');
      if (s.kind === 'write') {
        const tag = Buffer.from(msgs.find((m) => m.type === 'C')!.body).toString().replace('\0', '');
        return { kind: 'done', affected: Number(tag.split(' ').at(-1)) };
      }
      const columns = decodeRowDescription(d!.body).map((f) => ({ name: f.name, type: types.get(f.oid) ?? `oid ${f.oid}` }));
      const rows = msgs.filter((m) => m.type === 'D').map((m) => decodeDataRow(m.body).map((t, i) => canonicalise(columns[i]!.type, decoder(columns[i]!.type, t))));
      return { kind: 'rows', columns, rows };
    },
  };
}
