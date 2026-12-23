// sqlite3 CLI, bun:sqlite (in this process) and node:sqlite (a Node process). Every statement gets a fresh
// in-memory database. SQLite types belong to the cell, so columns carry no type.
import { Database } from 'bun:sqlite';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { floatCell, type Cell, type Result } from '../lib/canon.ts';
import { parseQuote } from '../lib/parse.ts';
import { run } from '../lib/proc.ts';
import type { Statement } from '../corpus.ts';
import type { Oracle } from './types.ts';

const columns = (names: string[]) => names.map((name) => ({ name, type: '' }));

export function sqliteCli(): Oracle {
  return {
    name: 'sqlite3-cli',
    async close() {},
    async run(s): Promise<Result> {
      const script = ['.headers on', '.mode quote', ...(s.setup ?? []).map((q) => q + ';'),
        s.sql + ';', ...(s.kind === 'write' ? ['select changes();'] : []), ''].join('\n');
      const r = await run('sqlite3', ['-batch', '-bail', ':memory:'], script);
      if (r.code !== 0) {
        const m = /(Parse|Runtime) error near line \d+:.*?(?:\((\d+)\))?$/m.exec(r.stderr);
        if (!m) throw new Error(`sqlite3: ${r.stderr.slice(0, 200)}`);
        return { kind: 'error', code: String(Number(m[2] ?? 1) & 0xff) };
      }
      const q = parseQuote(r.stdout);
      if (s.kind === 'write') return { kind: 'done', affected: Number(q.rows[0]![0]!.slice(2)) };
      return { kind: 'rows', columns: columns(q.header), rows: q.rows };
    },
  };
}

function bunCell(v: unknown): Cell {
  if (v === null) return null;
  if (typeof v === 'bigint') return 'i:' + v;
  if (typeof v === 'number') return floatCell(8, v);
  if (typeof v === 'string') return 't:' + Buffer.from(v, 'utf8').toString('hex');
  if (v instanceof Uint8Array) return 'b:' + Buffer.from(v).toString('hex');
  throw new Error('unknown value');
}

export function bunSqlite(): Oracle {
  return {
    name: 'bun:sqlite',
    async close() {},
    async run(s): Promise<Result> {
      const db = new Database(':memory:', { safeIntegers: true });
      try {
        for (const q of s.setup ?? []) db.run(q);
        const st = db.prepare(s.sql);
        if (s.kind === 'write') return { kind: 'done', affected: Number(st.run().changes) };
        const rows = st.values() as unknown[][] | null;
        return { kind: 'rows', columns: columns(st.columnNames), rows: (rows ?? []).map((r) => r.map(bunCell)) };
      } catch (e: any) {
        if (typeof e.errno !== 'number') throw e;
        return { kind: 'error', code: String(e.errno & 0xff) };
      } finally { db.close(); }
    },
  };
}

export function nodeSqlite(): Oracle {
  const p = spawn('node', ['--no-warnings', fileURLToPath(new URL('./node-sqlite.mjs', import.meta.url))], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: p.stdout! })[Symbol.asyncIterator]();
  return {
    name: 'node:sqlite',
    async close() { p.stdin!.end(); },
    async run(s: Statement): Promise<Result> {
      p.stdin!.write(JSON.stringify(s) + '\n');
      const { value, done } = await lines.next();
      if (done) throw new Error('node:sqlite process ended');
      const r = JSON.parse(value);
      if (r.harnessError) throw new Error(r.harnessError);
      return r;
    },
  };
}
