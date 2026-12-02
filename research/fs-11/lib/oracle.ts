// Oracles: decoders the study did not write. Parsers here only read their TEXT output into one canonical form.
//   postgres: test_decoding through pg_logical_slot_peek_changes (second slot, different plugin)
//   mysql:    mysqlbinlog -vv --base64-output=DECODE-ROWS      mariadb: mariadb-binlog -vv --base64-output=DECODE-ROWS
import { cliSql, sh, type Running } from './servers.ts';
import { bigToLsn, lsnToBig } from './types.ts';

/** PostgreSQL 19 prints pg_lsn with a zero-padded low word (0/01BF4C90), 17 without (0/1BF4C90): positions are compared as numbers, kept in one text form. */
export const normLsn = (s: string): string => bigToLsn(lsnToBig(s));

/** Canonical cells: '∅' null, 'UNCHANGED', 'ABSENT', or 'class:value' (class: int dec text time bytes). */
export interface OpC { op: 'insert' | 'update' | 'delete' | 'ddl'; table: string; before: string[] | null; after: string[] | null; names?: string[]; text?: string; pos?: string; posSet?: string[]; opaque?: boolean }
export interface TxnC { id: string; time: number; ops: OpC[]; endPos?: string }

const hexOf = (s: string) => Buffer.from(s, 'utf8').toString('hex');

// ---------------------------------------------------------------- PostgreSQL / test_decoding
const PG_CLASS: Record<string, string> = { integer: 'int', bigint: 'int', smallint: 'int', text: 'text', 'character varying': 'text', numeric: 'dec', 'timestamp without time zone': 'time', bytea: 'bytes' };

/** Parses `col[type]:value ...` runs. Values are bare words or quoted with '' as the escape. */
function pgColumns(s: string): { names: string[]; cells: string[] } {
  const names: string[] = []; const cells: string[] = [];
  let i = 0;
  while (i < s.length) {
    while (s[i] === ' ') i++;
    if (i >= s.length) break;
    const br = s.indexOf('[', i);
    const name = s.slice(i, br);
    const en = s.indexOf(']:', br);
    const type = s.slice(br + 1, en);
    i = en + 2;
    let raw: string; let quoted = false;
    if (s[i] === "'") {
      quoted = true; let j = i + 1; let buf = '';
      for (;;) { if (s[j] === "'") { if (s[j + 1] === "'") { buf += "'"; j += 2; continue; } break; } buf += s[j]; j++; }
      raw = buf; i = j + 1;
    } else { let j = i; while (j < s.length && s[j] !== ' ') j++; raw = s.slice(i, j); i = j; }
    names.push(name);
    const cls = PG_CLASS[type] ?? 'text';
    if (!quoted && raw === 'null') cells.push('∅');
    else if (!quoted && raw === 'unchanged-toast-datum') cells.push('UNCHANGED');
    else if (cls === 'bytes') cells.push('bytes:' + raw.replace(/^\\x/, '').toLowerCase());
    else cells.push(`${cls}:${raw}`);
  }
  return { names, cells };
}

export async function pgOracle(r: Running, slot: string): Promise<{ txns: TxnC[]; rawLines: number; sample: string; text: string }> {
  const out = await cliSql(r, `select lsn, xid, data from pg_logical_slot_peek_changes('${slot}', NULL, NULL, 'include-xids', '1', 'include-timestamp', '1', 'skip-empty-xacts', '1');`, ['-F', '\t']);
  // test_decoding leaves NULL columns out of an old tuple: the table's replica identity says whether an omitted column is NULL (full) or was not sent (default)
  const ident = new Map((await cliSql(r, "select 'public.' || relname, relreplident from pg_class where relname in ('item','item_full');", ['-F', '\t'])).trim().split('\n').map((l) => l.split('\t') as [string, string]));
  const lastCols = new Map<string, string[]>();
  const lay = (table: string, printed: { names: string[]; cells: string[] }): string[] => (lastCols.get(table) ?? printed.names).map((n) => { const i = printed.names.indexOf(n); return i >= 0 ? printed.cells[i]! : ident.get(table) === 'f' ? '∅' : 'ABSENT'; });
  const txns: TxnC[] = []; let cur: TxnC | null = null; const lines = out.split('\n').filter(Boolean);
  for (const line of lines) {
    const [lsn0, xid, data] = line.split('\t') as [string, string, string]; const lsn = normLsn(lsn0);
    if (data.startsWith('BEGIN')) { cur = { id: xid, time: 0, ops: [] }; continue; }
    if (data.startsWith('COMMIT')) { const m = /\(at (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/.exec(data)!; cur!.time = Date.parse(m[1]!.replace(' ', 'T') + 'Z') / 1000; cur!.endPos = lsn; txns.push(cur!); cur = null; continue; }
    const m = /^table (\w+)\.(\w+): (INSERT|UPDATE|DELETE): (.*)$/.exec(data);
    if (!m) throw new Error('unparsed test_decoding line: ' + data.slice(0, 100));
    const op = m[3]!.toLowerCase() as 'insert' | 'update' | 'delete'; const rest = m[4]!;
    const table = `${m[1]}.${m[2]}`;
    if (op === 'update' && rest.startsWith('old-key: ')) {
      const k = rest.indexOf(' new-tuple: ');
      const b = pgColumns(rest.slice(9, k)); const a = pgColumns(rest.slice(k + 12));
      lastCols.set(table, a.names);
      cur!.ops.push({ op, table, before: lay(table, b), after: a.cells, names: a.names, pos: lsn });
    } else if (op === 'delete') { const c = pgColumns(rest); cur!.ops.push({ op, table, before: lay(table, c), after: null, names: c.names, pos: lsn }); }
    else { const c = pgColumns(rest); lastCols.set(table, c.names); cur!.ops.push({ op, table, before: null, after: c.cells, names: c.names, pos: lsn }); }
  }
  return { txns, rawLines: lines.length, text: out.replace(/\t/g, '|'), sample: out.replace(/\t/g, '|').split('\n').slice(0, 14).map((l) => l.slice(0, 200)).join('\n') };
}

// ---------------------------------------------------------------- mysqlbinlog / mariadb-binlog
const BIN_CLASS = (t: string): string => /^(INT|LONGINT|TINYINT|SMALLINT|MEDIUMINT|BIGINT)/.test(t) ? 'int' : /^(VARSTRING|STRING|VARCHAR)/.test(t) ? 'text' : /^DECIMAL|^NEWDECIMAL/.test(t) ? 'dec' : /^(DATETIME|TIMESTAMP)/.test(t) ? 'time' : /^(LONGBLOB|BLOB|MEDIUMBLOB|TINYBLOB)/.test(t) ? 'bytes' : 'text';

function binValue(raw: string, typ: string): { cell: string; opaque: boolean } {
  const cls = BIN_CLASS(typ);
  if (raw === 'NULL') return { cell: '∅', opaque: false };
  if (raw.startsWith("'")) {
    // mysqlbinlog escapes in a C-like way
    let s = ''; let opaque = false;
    const body = raw.slice(1, -1);
    for (let i = 0; i < body.length; i++) {
      const c = body[i]!;
      if (c === '\\') { const n = body[i + 1]!; if (n === 'x') { opaque = true; i += 3; continue; } s += ({ n: '\n', r: '\r', t: '\t', '0': '\0', "'": "'", '\\': '\\', '"': '"' } as Record<string, string>)[n] ?? n; i++; }
      else s += c;
    }
    if (/[^\x20-\x7e]/.test(s.replace(/[\u00a0-\u{10ffff}]/gu, ''))) opaque = true;
    if (s.includes('\ufffd')) opaque = true;
    return { cell: cls === 'bytes' ? 'bytes:' + hexOf(s) : `${cls}:${s}`, opaque };
  }
  // numbers: -1830383032 (18446744071879168584) shows signed and unsigned: take the first
  return { cell: `${cls}:${raw.split(' ')[0]}`, opaque: false };
}

export interface BinOracle { txns: TxnC[]; sample: string; text: string }

export async function binlogOracle(r: Running, files: string[]): Promise<BinOracle> {
  const tool = r.oracleTool;
  const x = await sh('docker', ['exec', r.name, tool, '-vv', '--base64-output=DECODE-ROWS', ...files.map((f) => '/var/lib/mysql/' + f)], { timeoutMs: 300000 });
  if (x.code) throw new Error(tool + ' failed: ' + x.err.slice(0, 300));
  const text = x.out;
  const lines = text.split('\n');
  const txns: TxnC[] = []; let cur: TxnC | null = null; let file = ''; let pendingOp: OpC | null = null; let img: 'before' | 'after' | null = null; let cells: string[] = []; let opaque = false;
  let gtidTime = 0; let lastTime = 0; let ddlTextNext = false; let inDdl = false; let rowRun: string[] = []; let useOrig = false;
  const flushImg = () => { if (pendingOp && img) { (pendingOp as any)[img] = cells; if (opaque) pendingOp.opaque = true; } cells = []; opaque = false; };
  const closeOp = () => { flushImg(); if (pendingOp && cur) cur.ops.push(pendingOp); pendingOp = null; img = null; };
  const close = (endPos: string | undefined) => { closeOp(); if (cur) { cur.endPos = endPos; cur.time = cur.time || lastTime; txns.push(cur); cur = null; } };
  let fileIdx = -1;
  for (const line of lines) {
    let m: RegExpExecArray | null;
    if ((m = /^# at (\d+)/.exec(line))) { void m; continue; }
    if (line.includes('Start: binlog v 4')) { fileIdx++; file = files[fileIdx] ?? files.at(-1)!; continue; }
    m = /^#(\d\d)(\d\d)(\d\d) +(\d+):(\d\d):(\d\d) server id \d+ +end_log_pos (\d+)/.exec(line);
    if (m) {
      lastTime = Date.UTC(2000 + Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) / 1000;
      const endPos = `${file}:${m[7]}`;
      if (/\tGTID\b|\tGTID /.test(line) || /\sGTID \d+-\d+-\d+/.test(line)) {
        const mg = /GTID (\d+-\d+-\d+)/.exec(line);
        if (mg) { close(undefined); cur = { id: mg[1]!, time: lastTime, ops: [] }; inDdl = / ddl\b/.test(line) || / standalone/.test(line); }
        else gtidTime = lastTime; // MySQL: the id comes on the following SET @@SESSION.GTID_NEXT line
        continue;
      }
      if (/\tXid = \d+/.test(line) && !/\tQuery\t/.test(line)) { if (cur && !useOrig) { cur.time = lastTime; } close(endPos); continue; }
      if (/\tQuery\t/.test(line)) { ddlTextNext = false; inDdl = inDdl || /Xid = \d+$/.test(line); ddlTextNext = true; if (cur && /Xid = \d+/.test(line) && !cur.time) cur.time = lastTime; (cur as any) && ((cur as any).queryEnd = endPos); continue; }
      if (/Table_map: `(\w+)`\.`(\w+)`/.test(line)) { rowRun = []; const t = /Table_map: `(\w+)`\.`(\w+)`/.exec(line)!; (cur as any).curTable = `${t[1]}.${t[2]}`; (cur as any).rowEnd = endPos; continue; }
      if (/(Write_rows|Update_rows|Delete_rows)/.test(line)) { (cur as any).rowEnd = endPos; rowRun.push(endPos); continue; }
      continue;
    }
    if ((m = /^SET @@SESSION\.GTID_NEXT= '([0-9a-f-]+:\d+)'/.exec(line))) { close(undefined); cur = { id: m[1]!, time: gtidTime, ops: [] }; continue; }
    if ((m = /^# original_commit_timestamp=(\d+)/.exec(line))) { useOrig = true; gtidTime = Math.floor(Number(m[1]) / 1e6); if (cur) cur.time = gtidTime; continue; }
    if ((m = /^### (INSERT INTO|UPDATE|DELETE FROM) `(\w+)`\.`(\w+)`/.exec(line))) {
      closeOp();
      pendingOp = { op: m[1]!.startsWith('INSERT') ? 'insert' : m[1]!.startsWith('UPDATE') ? 'update' : 'delete', table: `${m[2]}.${m[3]}`, before: null, after: null, pos: (cur as any)?.rowEnd, posSet: [...rowRun] };
      continue;
    }
    if (line === '### WHERE') { flushImg(); img = 'before'; continue; }
    if (line === '### SET') { flushImg(); img = 'after'; continue; }
    if ((m = /^###   @(\d+)=(.*) \/\* ([A-Z0-9/()_, ]+?) meta=\d+ nullable=\d is_null=\d \*\/$/.exec(line)) || (m = /^###   @(\d+)=(.*) \/\* ([A-Za-z0-9/()_, ]+?) meta=\d+ nullable=\d is_null=\d \*\/$/.exec(line))) {
      const v = binValue(m[2]!, m[3]!); cells.push(v.cell); if (v.opaque) opaque = true; continue;
    }
    if (/^### @/.test(line) || /^###   @/.test(line)) throw new Error('unparsed row line: ' + line.slice(0, 120));
    if (cur && ddlTextNext && line.length > 0 && !line.startsWith('#') && !line.startsWith('/*!') && !line.startsWith('SET ') && !line.startsWith('use ') && line !== 'BEGIN' && line !== 'COMMIT/*!*/;' && !line.startsWith('DELIMITER') && !line.startsWith('ROLLBACK')) {
      closeOp();
      // a Query event that is not BEGIN: DDL statement text (statement is printed up to the delimiter line)
      if (inDdl || /^(ALTER|CREATE|DROP|TRUNCATE) /i.test(line)) { cur.ops.push({ op: 'ddl', table: '', before: null, after: null, text: line.replace(/\/\*!\*\/;?$/, '').trim() }); ddlTextNext = false; const qe = (cur as any).queryEnd; close(qe); inDdl = false; }
      continue;
    }
    if (line === 'BEGIN') { ddlTextNext = false; continue; }
  }
  close(undefined);
  // drop the bookkeeping fields
  for (const t of txns) delete (t as any).curTable;
  return { txns, text, sample: lines.filter((l) => !l.startsWith('/*!') && !l.startsWith('DELIMITER')).slice(0, 80).map((l) => l.slice(0, 200)).join('\n') };
}
